/* Offline cache for the handover checklist: serve from cache, refresh in the background (stale-while-revalidate).
   Bump CACHE when the files change so old copies are dropped. */
const CACHE = 'handover-v2-20261216b';
const FILES = ['/handover/', '/handover/index.html', '/handover/app.js', '/handover/data.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('handover-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith('/handover')) return;
  const key = u.pathname === '/handover' ? '/handover/' : u.pathname;
  e.respondWith(caches.open(CACHE).then(c => c.match(key).then(hit => {
    const net = fetch(e.request).then(r => { if (r && r.ok && r.type === 'basic') c.put(key, r.clone()); return r; }).catch(() => hit);
    if (hit) { e.waitUntil(net); return hit; }
    return net;
  })));
});
