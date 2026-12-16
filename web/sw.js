// Retirement only. Never registered by this viewer. A worker stuck serving
// old HTML cannot receive a prompt, so replace it on the browser's next
// script update. There is deliberately no fetch handler or offline cache.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  const names = await caches.keys();
  await Promise.all(names.filter(name => /^tailremote(?:[-_:]|$)/i.test(name)).map(name => caches.delete(name)));
  await self.clients.claim();
  const windows = await self.clients.matchAll({ type: 'window' });
  await self.registration.unregister();
  await Promise.allSettled(windows.map(client => client.navigate(client.url)));
})()));
