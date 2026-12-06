import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const scope = "https://example.github.io/Turnip-Trader/";
const file = name => new URL(`../${name}`, import.meta.url);
const manifest = JSON.parse(readFileSync(file("manifest.webmanifest")));
const source = readFileSync(file("sw.js"), "utf8");
const shell = new URL("index.html", scope).href;
const html = () => new Response("app shell", { headers: { "content-type": "text/html" } });

function harness() {
  const handlers = new Map();
  const cached = new Map();
  const stores = new Set(["another-project", "turnip-trader-pwa:/Turnip-Trader/:v0"]);
  let offline = false;
  let networkCalls = 0;
  let claimed = false;
  const url = request => request.url ?? request;
  const cache = {
    addAll: async requests => requests.forEach(request => cached.set(url(request), html())),
    match: async request => cached.get(url(request))?.clone(),
    put: async (request, response) => cached.set(url(request), response),
  };
  runInNewContext(source, {
    self: {
      registration: { scope },
      addEventListener: (name, listener) => handlers.set(name, listener),
      clients: { claim: async () => { claimed = true; } },
    },
    caches: {
      open: async name => { stores.add(name); return cache; },
      keys: async () => [...stores],
      delete: async name => stores.delete(name),
    },
    URL, Request, Response,
    fetch: async () => {
      networkCalls++;
      if (offline) throw new Error("Offline");
      return html();
    },
  });
  return {
    cached, stores, offline: () => { offline = true; },
    claimed: () => claimed, calls: () => networkCalls,
    lifecycle(name) {
      let promise;
      handlers.get(name)({ waitUntil: value => { promise = value; } });
      return promise;
    },
    request(url, { method = "GET", mode = "navigate", headers = {} } = {}) {
      let response;
      handlers.get("fetch")({
        request: { url, method, mode, headers: new Headers(headers) },
        respondWith: value => { response = value; },
      });
      return response;
    },
  };
}

test("manifest remains scoped on GitHub Pages and ships correctly sized PNGs", () => {
  assert.equal(new URL(manifest.start_url, scope).href, scope);
  assert.equal(new URL(manifest.scope, scope).href, scope);
  assert.equal(manifest.display, "standalone");
  for (const icon of manifest.icons) {
    const image = readFileSync(file(icon.src));
    assert.equal(`${image.readUInt32BE(16)}x${image.readUInt32BE(20)}`, icon.sizes);
  }
});

test("offline launch and snapshot use the precached shell and chart", async () => {
  const sw = harness();
  await sw.lifecycle("install");
  await sw.lifecycle("activate");
  assert.equal(sw.claimed(), true);
  assert.equal(sw.stores.has("another-project"), true);
  assert.equal(sw.stores.has("turnip-trader-pwa:/Turnip-Trader/:v0"), false);
  sw.offline();
  assert.equal(await (await sw.request(scope)).text(), "app shell");
  assert.equal(await (await sw.request(shell + "?data=example")).text(), "app shell");
  const chart = sw.request(scope + "vendor/chart-4.4.1.umd.js", { mode: "cors" });
  assert.equal((await chart).ok, true);
  assert.equal(sw.cached.has(shell + "?data=example"), false);
});

test("the online shell refresh does not cache snapshot, API or authorized requests", async () => {
  const sw = harness();
  await sw.lifecycle("install");
  const priorShell = sw.cached.get(shell);
  await sw.request(scope + "?data=snapshot");
  assert.equal(sw.cached.get(shell), priorShell);
  await sw.request(scope);
  assert.notEqual(sw.cached.get(shell), priorShell);
  assert.equal(sw.request("https://worker.example/v1/weeks/abc", {mode: "cors"}), undefined);
  assert.equal(sw.request(scope, {method: "POST"}), undefined);
  assert.equal(sw.request(scope, {headers: {Authorization: "Bearer example"}}), undefined);
  assert.equal(sw.request(scope + "unknown-page"), undefined);
  assert.equal(sw.calls(), 2);
});
