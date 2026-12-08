const appScope = new URL(self.registration.scope);
const shell = new URL("index.html", appScope).href;
const cachePrefix = `turnip-trader-pwa:${appScope.pathname}:`;
const cacheName = `${cachePrefix}v5`;
const assets = new Set([
  "favicon.png",
  "trades.css",
  "trades-ui.js",
  "trade-sync.js",
  "trades.js",
  "manifest.webmanifest",
  "icons/turnip-180.png",
  "icons/turnip-192.png",
  "icons/turnip-512.png",
  "vendor/chart-4.4.1.umd.js",
].map(path => new URL(path, appScope).href));

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll([shell, ...assets].map(url => new Request(url, { cache: "reload" })));
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(cachePrefix) && name !== cacheName)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== appScope.origin ||
      request.headers.has("Authorization")) return;

  if (request.mode === "navigate" &&
      (url.pathname === appScope.pathname || url.pathname === new URL(shell).pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(cacheName);
      let response;
      try {
        response = await fetch(request);
      } catch {
        // Do not rewrite the navigation URL: the app still reads snapshot queries
        // and private sync fragments from the address the user opened.
        return (await cache.match(shell)) || Response.error();
      }
      // Refresh the offline shell on ordinary visits, never on snapshot URLs.
      if (!url.search && response.ok && !response.redirected &&
          response.headers.get("content-type")?.includes("text/html")) {
        await cache.put(shell, response.clone()).catch(() => {});
      }
      return response;
    })());
  } else if (assets.has(request.url)) {
    event.respondWith((async () => {
      const cache = await caches.open(cacheName);
      return (await cache.match(request)) || fetch(request);
    })());
  }
});
