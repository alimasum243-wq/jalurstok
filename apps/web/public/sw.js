// One-time cleanup worker for legacy JalurStok PWA registrations.
self.addEventListener("install", event => {
  event.waitUntil(self.skipWaiting());
});
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const registrations = await self.registration.scope && self.clients.matchAll({ type: "window", includeUncontrolled: true });
    await Promise.all((registrations ?? []).map(client => client.navigate(client.url).catch(() => undefined)));
    const all = await self.registration.unregister();
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames.filter(name => /workbox|vite-pwa|jalurstok/i.test(name)).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});
