/*
 * Service worker: makes the app work offline.
 *
 * The app's own files (same origin) are served from the cache first and refreshed in the background, so the app starts
 * instantly and updates on the next visit. Requests to other origins (deck downloads, the model provider) are never
 * cached or touched: they go straight to the network.
 */
const CACHE = "anneal-shell-v1";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(["./", "./index.html", "./manifest.webmanifest", "./icon.svg"])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const refresh = fetch(req).then((res) => {
        if (res.ok) cache.put(req, res.clone());
        return res;
      });
      return cached ?? refresh.catch(() => cache.match("./index.html"));
    }),
  );
});
