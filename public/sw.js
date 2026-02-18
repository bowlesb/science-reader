// Minimal service worker — enables PWA "Add to Home Screen" installability.
// No fetch interception to avoid breaking navigation or streaming responses.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  // Clean any caches from previous versions
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
  );
  self.clients.claim();
});
