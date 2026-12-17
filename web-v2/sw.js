// Offline: app files from cache (refreshed in the background), map tiles cache-first.
const APP = 'tournee-v2-app-1', TILES = 'tournee-v2-tiles-1', MAX_TILES = 4000;
const FILES = ['./', 'index.html', 'engine.js', 'app.js', 'leaflet/leaflet.js', 'leaflet/leaflet.css', 'manifest.webmanifest', 'icons/icon-192.png', 'data/index/departements.json'];
self.addEventListener('install', e => e.waitUntil(caches.open(APP).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== APP && k !== TILES).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.hostname.endsWith('basemaps.cartocdn.com')) {
    e.respondWith(caches.open(TILES).then(async c => {
      const hit = await c.match(e.request); if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok || r.type === 'opaque') { c.put(e.request, r.clone()); c.keys().then(k => { if (k.length > MAX_TILES) c.delete(k[0]); }); }
      return r;
    }));
    return;
  }
  if (u.origin === location.origin) {
    e.respondWith(caches.open(APP).then(async c => {
      const hit = await c.match(e.request, {ignoreSearch: true});
      const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
  }
});
