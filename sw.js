const CACHE = "tarpana-cf-v1";
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(["/", "/manifest.json"]))));
self.addEventListener("fetch", (e) => {
  if (e.request.url.includes("calendar.ics") || e.request.url.includes("open-meteo")) return;
  e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
});
