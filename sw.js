// Cache-first con actualización en segundo plano: abre offline y se actualiza solo en la siguiente apertura.
const V = 'inv-v4';
const ASSETS = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest',
  'icons/192.png', 'icons/512.png', 'icons/apple-touch-180.png'];

self.addEventListener('install', e =>
  // cache:'reload' salta la caché HTTP: así una versión nueva nunca se llena con archivos viejos.
  e.waitUntil(caches.open(V).then(c => c.addAll(ASSETS.map(a => new Request(a, { cache: 'reload' })))).then(() => self.skipWaiting())));

self.addEventListener('activate', e =>
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k))))
    .then(() => self.clients.claim())));

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.open(V).then(async c => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request)
      .then(r => { if (r.ok) c.put(e.request, r.clone()); return r; })
      .catch(() => hit || c.match('index.html'));
    return hit || net;
  }));
});
