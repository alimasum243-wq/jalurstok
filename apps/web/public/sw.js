// One-time cleanup worker for legacy JalurStok PWA registrations.
self.addEventListener("install", event => { event.waitUntil(self.skipWaiting()); });
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames.filter(name => /workbox|vite-pwa|jalurstok/i.test(name)).map(name => caches.delete(name)));
    await self.registration.unregister();
    await self.clients.claim();
  })());
});
