/* Service worker — network-first with cache fallback so the app keeps
 * working offline but always picks up new deployments immediately. */

const CACHE = "tarpana-cf-v10";

/* Cache busting: index.html and app.js must always come from the SAME
 * deployment. Cloudflare serves /app.js with `max-age=14400`, so a browser
 * can pair a fresh index.html with a stale app.js after a deploy (which
 * breaks the app). Two safeguards:
 *   1. app.js is requested with a version query string (?v=N) - bump N
 *      whenever app.js changes, so the URL is new and never stale;
 *   2. the service worker always revalidates with the origin
 *      (cache: "no-cache"), instead of trusting the 4 hour HTTP cache.
 * Bump APP_VERSION in index.html and APP_CACHE here together. */
const APP_VERSION = "9";
const PRECACHE = [
  "/", "/index.html", "/app.js?v=" + APP_VERSION,
  "/js/astro-core.js", "/js/eclipse-data.js",
  "/manifest.json", "/icon.svg",
  "/icons/icon.svg", "/icons/icon-192.png", "/icons/icon-512.png",
  "/icons/icon-maskable-192.png", "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png", "/icons/favicon-32.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (request.method !== "GET") return;

  /* Same-origin only: never touch third-party API calls. */
  if (url.origin !== self.location.origin) return;

  /* The calendar feeds must always be live. */
  if (url.pathname === "/calendar.ics" || url.pathname === "/calendar" ||
      url.pathname === "/auspicious.ics" || url.pathname === "/auspicious") return;

  event.respondWith(
    fetch(request, { cache: "no-cache" })
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => { });
        return response;
      })
      .catch(() => caches.match(request).then((cached) => cached || caches.match("/index.html")))
  );
});
