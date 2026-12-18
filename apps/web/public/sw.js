self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames.map((cacheName) => caches.delete(cacheName)));
    await self.registration.unregister();

    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    await Promise.all(clients.map(async (client) => {
      client.postMessage({ type: "JALURSTOK_LEGACY_SERVICE_WORKER_REMOVED" });
      if ("navigate" in client) {
        await client.navigate(client.url);
      }
    }));
  })());
});
