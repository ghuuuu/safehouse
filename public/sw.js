/* global self, caches, fetch */
// SafeHouse's service worker: an offline page, and nothing else.
//
// It never caches anything the vault serves. Records, pages and documents come
// from the server or not at all, so a lost or shared phone holds no copy of a
// passport in its browser cache. Only the offline page and the logo are kept.
const CACHE = "safehouse-offline-v1";
const KEEP = ["/offline.html", "/icons/icon-192.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(KEEP)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

// Pages only: when the vault cannot be reached, say so instead of the
// browser's dinosaur. Everything else goes to the network untouched.
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(fetch(event.request).catch(() => caches.match("/offline.html")));
});
