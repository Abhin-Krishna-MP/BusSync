/* global self, caches, fetch, URL, Request */
const cacheName = 'busync-shell-v2';
const shell = ['/', '/offline.html', '/icon-192.png', '/icon-512.png', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(cacheName).then(async (cache) => {
      await cache.addAll(shell);
      const index = await cache.match('/');
      const html = await index?.text();
      const assets = [
        ...(html ?? '').matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g),
      ].map((match) => match[1]);
      if (assets.length) await cache.addAll(assets);
    }),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('busync-shell-') && key !== cacheName)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (
    request.method !== 'GET' ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/') ||
    request.headers.has('Authorization')
  )
    return;
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cached = await caches.match('/');
        if (!cached) return caches.match('/offline.html');
        const html = await cached.clone().text();
        const entry = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
        return entry && (await caches.match(new Request(new URL(entry, self.location.origin))))
          ? cached
          : caches.match('/offline.html');
      }),
    );
    return;
  }
  if (
    !url.pathname.startsWith('/assets/') &&
    !shell.includes(url.pathname) &&
    url.pathname !== '/campus-shuttle.webp'
  )
    return;
  event.respondWith(
    caches.open(cacheName).then(async (cache) => {
      const value = await cache.match(request);
      if (value) return value;
      const response = await fetch(request);
      if (response.ok && response.type === 'basic') await cache.put(request, response.clone());
      return response;
    }),
  );
});

self.addEventListener('push', (event) => {
  let payload;
  try {
    payload = event.data?.json();
  } catch {
    return;
  }
  if (!payload) return;
  const href = typeof payload.data?.href === 'string' ? payload.data.href : '/';
  event.waitUntil(
    self.registration.showNotification('Busync update', {
      body: 'Open Busync to view the update.',
      data: { href },
      icon: '/icon-192.png',
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const origin = self.location.origin;
  const target = new URL(event.notification.data?.href ?? '/', origin);
  if (target.origin !== origin || target.pathname.startsWith('/api/')) return;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clients) => {
      const existing = clients.find((client) => client.url === target.href);
      return existing ? existing.focus() : self.clients.openWindow(target.href);
    }),
  );
});
