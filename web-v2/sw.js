// Hors ligne : fichiers de l'appli en « réseau d'abord » (toujours la dernière version
// quand il y a du réseau, la copie locale sinon), tuiles de carte en « cache d'abord ».
const APP = 'tournee-v2-app-3', TILES = 'tournee-v2-tiles-2', MAX_TILES = 4000;
const FILES = ['./', 'index.html', 'engine.js', 'app.js', 'leaflet/leaflet.js', 'leaflet/leaflet.css', 'manifest.webmanifest', 'icons/icon-192.png', 'data/index/departements.json'];
// cache: 'reload' : sinon le navigateur peut resservir une ancienne copie (GitHub Pages : max-age=600).
self.addEventListener('install', e => e.waitUntil(caches.open(APP).then(c => Promise.all(FILES.map(f => fetch(new Request(f, { cache: 'reload' })).then(r => r.ok && c.put(f, r))))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== APP && k !== TILES).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.hostname === 'tile.openstreetmap.org') {
    e.respondWith(caches.open(TILES).then(async c => {
      const hit = await c.match(e.request); if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok) { c.put(e.request, r.clone()); c.keys().then(k => { if (k.length > MAX_TILES) c.delete(k[0]); }); }
      return r;
    }));
    return;
  }
  if (u.origin === location.origin) {
    e.respondWith(caches.open(APP).then(async c => {
      const hit = await c.match(e.request, { ignoreSearch: true });
      // URL seule : une requête de navigation ne peut pas être recopiée avec des options.
      const net = fetch(e.request.url, { cache: 'no-cache' }).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; });
      if (!hit) return net;
      // Réseau faible sur le terrain : au-delà de 4 s, on sert la copie locale (le réseau la mettra à jour).
      return Promise.race([net, new Promise(ok => setTimeout(() => ok(hit), 4000))]).catch(() => hit);
    }));
  }
});
