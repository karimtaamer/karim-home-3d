/* Offline copy of the handover app shell. Network first (so a phone gets a new version as soon as it is online), the
   cached copy when the network fails or is too slow. /api/* (the cloud store) is never touched or cached here.
   Bump CACHE when the files change so old copies are dropped. */
const CACHE = 'handover-v3-20261218b';
const FILES = ['/handover/', '/handover/index.html', '/handover/app.js', '/handover/data.js'];
const SLOW = 4000;   // ms: on a weak site connection, fall back to the cached copy after this

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => {
    const old = ks.filter(k => k.startsWith('handover-') && k !== CACHE);
    return Promise.all(old.map(k => caches.delete(k))).then(() => self.clients.claim()).then(() => {
      // an older version was open: reload its pages once so they run this version
      if (old.length) return self.clients.matchAll({ type: 'window' }).then(cs => Promise.all(cs.map(c =>
        new URL(c.url).pathname.startsWith('/handover') && c.navigate ? c.navigate(c.url).catch(() => {}) : null)));
    });
  }));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/') || !u.pathname.startsWith('/handover')) return;
  const key = u.pathname === '/handover' || u.pathname === '/handover/index.html' ? '/handover/' : u.pathname;
  e.respondWith(caches.open(CACHE).then(c => {
    const net = fetch(u.pathname + u.search, { cache: 'no-cache', credentials: 'same-origin' }).then(r => {   // (a navigate Request can't take options)
      if (r && r.ok && r.type === 'basic') c.put(key, r.clone());
      return r;
    });
    const slow = new Promise(res => setTimeout(res, SLOW)).then(() => c.match(key)).then(hit => hit || net);
    return Promise.race([net.catch(() => c.match(key).then(hit => hit || Promise.reject(new Error('offline')))), slow]);
  }));
});
