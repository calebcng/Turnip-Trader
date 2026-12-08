import test from "node:test";
import assert from "node:assert/strict";
import { createTradeSync } from "../trade-sync.js";
import { TRADE_STORAGE_KEY, emptyTrades, savePurchase, saveSale, startTradeWeek, resetLifetime } from "../trades.js";

const link = { id: "a".repeat(22), secret: "b".repeat(43), endpoint: "https://example.test" };
const purchase = (qty, price = 100) => savePurchase(emptyTrades(), qty, price, new Date("2026-12-06T00:00:00Z"));
function harness() {
  const server = new Map();
  let fetchCount = 0;
  const time = () => new Promise(resolve => setImmediate(resolve));
  return {
    server, time, get fetchCount() { return fetchCount; },
    device(initial, confirm = () => true) {
      const values = new Map(initial ? [[TRADE_STORAGE_KEY, JSON.stringify(initial)]] : []);
      const storage = { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) };
      let online = true;
      const client = createTradeSync({ storage, confirm, notify() {}, async fetcher(url, options) {
        fetchCount++;
        if (!online) throw new Error("offline");
        const id = new URL(url).pathname.split("/").at(-2);
        assert.equal(options.headers.Authorization, "Bearer " + link.secret);
        assert.equal(options.cache, "no-store");
        assert.equal(url.includes(link.secret), false);
        const current = server.get(id) ?? { version: 0, state: null };
        if (options.method === "GET") return Response.json(current);
        const { version, state } = JSON.parse(options.body);
        if (version !== current.version) return Response.json(current, { status: 409 });
        const response = { version: version + 1, state };
        server.set(id, response);
        return Response.json(response);
      } });
      return { client, storage, online: value => { online = value; } };
    },
  };
}
test("connecting the private link starts Trades automatically; empty devices don’t seed the cloud", async () => {
  const h = harness();
  const first = h.device(purchase(500)), second = h.device();
  second.client.setConnection(link);
  await h.time();
  assert.equal(h.server.size, 0);
  assert.equal(second.client.view().status, "No trades to sync yet.");
  first.client.setConnection(link);
  await h.time();
  assert.equal(h.server.get(link.id).state.current.quantity, 500);
  await second.client.sync();
  assert.equal(second.client.snapshot().state.current.quantity, 500);
  assert.equal(second.client.view().conflict, false);
});

test("different existing device ledgers are preserved and cannot leak to another link", async () => {
  const h = harness();
  const first = h.device(purchase(500)), second = h.device(purchase(250));
  first.client.setConnection(link);
  await h.time();
  second.client.setConnection(link);
  await h.time();
  assert.equal(second.client.view().conflict, true);
  assert.equal(second.client.snapshot().state.current.quantity, 250);
  assert.equal(h.server.get(link.id).state.current.quantity, 500);
  await second.client.resolve(false);
  assert.equal(second.client.snapshot().state.current.quantity, 500);
  assert.equal(JSON.parse(second.storage.getItem(TRADE_STORAGE_KEY)).current.quantity, 250);
  assert.equal(second.client.view().backup.current.quantity, 250);
  second.client.setConnection({ ...link, id: "c".repeat(22) });
  await h.time();
  assert.equal(second.client.snapshot().state.current, null);
  assert.equal(h.server.size, 1);
  second.client.setConnection(null);
  assert.equal(second.client.snapshot().state.current.quantity, 250);
  second.client.setConnection(link);
  await h.time();
  assert.equal(second.client.snapshot().state.current.quantity, 500);
});

test("offline sales retry and archiving and lifetime reset reach a second device", async () => {
  const h = harness();
  const a = h.device(purchase(500)), b = h.device();
  a.client.setConnection(link);
  await h.time();
  b.client.setConnection(link);
  await h.time();
  a.online(false);
  const before = a.client.snapshot();
  a.client.save(before, saveSale(before.state, 125, 150));
  await a.client.sync();
  assert.equal(a.client.snapshot().state.current.sales.length, 1);
  assert.equal(h.server.get(link.id).state.current.sales.length, 0);
  a.online(true);
  await a.client.sync();
  await b.client.sync();
  assert.equal(b.client.snapshot().state.current.sales[0].quantity, 125);
  const selling = a.client.snapshot();
  a.client.save(selling, resetLifetime(startTradeWeek(selling.state)));
  await a.client.sync();
  await b.client.sync();
  assert.equal(b.client.snapshot().state.current, null);
  assert.equal(b.client.snapshot().state.past[0].sales.length, 1);
  assert.equal(b.client.snapshot().state.lifetimeAfter, 1);
});

test("conflicting offline changes do not overwrite the cloud; choosing shared keeps a backup", async () => {
  const h = harness();
  const a = h.device(purchase(500)), b = h.device();
  a.client.setConnection(link);
  await h.time();
  b.client.setConnection(link);
  await h.time();
  for (const [device, quantity] of [[a, 150], [b, 200]]) {
    const before = device.client.snapshot();
    device.client.save(before, saveSale(before.state, quantity, 150));
  }
  await a.client.sync();
  await b.client.sync();
  assert.equal(b.client.view().conflict, true);
  assert.equal(h.server.get(link.id).state.current.sales[0].quantity, 150);
  assert.equal(b.client.snapshot().state.current.sales[0].quantity, 200);
  await b.client.resolve(false);
  assert.equal(b.client.view().conflict, false);
  assert.equal(b.client.snapshot().state.current.sales[0].quantity, 150);
  assert.equal(b.client.view().backup.current.sales[0].quantity, 200);
});
