// Coquille de l'app en cache (hors ligne) ; données toujours demandées au réseau d'abord.
const SHELL = 'regwatch-shell-v10';
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('regwatch-') && k !== SHELL && k !== 'regwatch-data').map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/data/')) {
    const key = url.origin + url.pathname;
    e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open('regwatch-data').then(c => c.put(key, copy)); return r; })
      .catch(() => caches.match(key)));
    return;
  }
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(SHELL).then(c => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request)));
});
