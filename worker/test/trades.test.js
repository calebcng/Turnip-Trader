import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/index.js";
import { emptyTrades, savePurchase, saveSale } from "../../trades.js";

test("trade ledger migration, authorized writes, conflict, and untouched forecasts", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    const schema = readFileSync(new URL("../schema.sql", import.meta.url), "utf8");
    db.exec(schema.split("-- Additive migration")[0]);
    const env = { DB: { prepare(sql) {
      const s = db.prepare(sql);
      return { bind: (...values) => ({ first: async () => s.get(...values), run: async () => s.run(...values) }) };
    } }, ALLOWED_ORIGINS: "https://calebcng.github.io" };
    const request = async (path, method, body, token) => {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const res = await worker.fetch(new Request("https://worker.example/v1/weeks" + path, {
        method, headers, ...(body ? { body: JSON.stringify(body) } : {}),
      }), env);
      assert.equal(res.headers.get("Cache-Control"), "no-store");
      return [res.status, await res.json()];
    };
    const forecast = { lastPattern: "", firstTime: false, buyPrice: null, prices: Array(12).fill(null) };
    const [created, { id, secret }] = await request("", "POST", { state: forecast });
    assert.equal(created, 201);
    const migration = readFileSync(new URL("../trades-schema.sql", import.meta.url), "utf8");
    db.exec(migration);
    db.exec(migration);
    const path = `/${id}/trades`;
    assert.deepEqual(await request(path, "GET", null, secret), [200, { state: null, version: 0 }]);
    assert.equal((await request(path, "GET", null, "a".repeat(43)))[0], 404);
    assert.equal((await request(path, "PUT", { state: {}, version: 0 }, secret))[0], 400);
    const state = saveSale(savePurchase(emptyTrades(), 400, 110), 250, 170);
    assert.equal((await request(path, "PUT", { state, version: 0 }, "a".repeat(43)))[0], 404);
    assert.deepEqual(await request(path, "PUT", { state, version: 0 }, secret), [200, { state, version: 1 }]);
    assert.deepEqual(await request(path, "PUT", { state: emptyTrades(), version: 0 }, secret), [409, { state, version: 1 }]);
    const forecastRead = await request(`/${id}`, "GET", null, secret);
    assert.deepEqual(forecastRead[1].state, forecast);
    assert.equal(forecastRead[1].version, 1);
    assert.equal((await request(`/${id}`, "PUT", { state: forecast, version: 1, epoch: 0, reset: true }, secret))[0], 200);
    assert.deepEqual(await request(path, "GET", null, secret), [200, { state, version: 1 }]);
    assert.deepEqual(await request(path, "PUT", { state, version: 1 }, secret), [200, { state, version: 2 }]);
  } finally { db.close(); }
});
