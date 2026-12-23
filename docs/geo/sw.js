// Coquille et fond de carte en cache ; données demandées au réseau d'abord, dernière copie hors ligne.
const SHELL = 'geowatch-shell-v8';
const DATA = 'geowatch-data';
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'case.js', 'recap.js', 'kit.js', 'company.js', 'search.js', 'tools.js', 'manifest.webmanifest', 'icons/icon-192.png',
  'lib/leaflet.js', 'lib/leaflet.css', 'lib/exifr.js', 'lib/topojson-client.min.js', 'lib/countries-50m.json'];
self.addEventListener('install', e => {
  e.waitUntil(Promise.all([
    caches.open(SHELL).then(c => c.addAll(FILES)),
    caches.open(DATA).then(c => c.add('../data/geo.json')).catch(() => {})   // hors ligne dès la première visite
  ]));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('geowatch-') && k !== SHELL && k !== DATA).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const data = url.pathname.includes('/data/');
  if (url.pathname.includes('/lib/')) {   // bibliothèques figées : cache d'abord
    e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
    return;
  }
  const key = data ? url.origin + url.pathname : e.request;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(data ? DATA : SHELL).then(c => c.put(key, copy))); }
    return r;
  }).catch(() => caches.match(key, { ignoreSearch: true }).then(r => r || Response.error())));
});
