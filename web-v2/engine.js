// Moteur : d'une commune brute (voies, bâtiments, parkings, contour) et du carroyage INSEE
// vers des tronçons de ~80 m, chacun avec ses ménages estimés et sa priorité.
// Aucun accès au DOM : testable tel quel dans Node.
(function (root) {
  'use strict';
  const D2R = Math.PI / 180;

  function projection(lat0, lon0) {
    const kx = Math.cos(lat0 * D2R) * 111320, ky = 110540;
    return { kx, ky, xy: (lat, lon) => [(lon - lon0) * kx, (lat - lat0) * ky], ll: (x, y) => [lat0 + y / ky, lon0 + x / kx] };
  }
  const dec = (a) => { const r = []; for (let i = 0; i < a.length; i += 2) r.push([a[i] / 1e5, a[i + 1] / 1e5]); return r; };

  // Pair-impair sur tous les anneaux : gère trous et multipolygones
  function inside(x, y, rings) {
    let c = false;
    for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  }
  function distToRings(x, y, rings) {
    let m = Infinity;
    for (const r of rings) for (let i = 0; i < r.length - 1; i++) m = Math.min(m, segDist(x, y, r[i], r[i + 1]));
    return m;
  }
  function segDist(x, y, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l)) : 0;
    return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
  }
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

  class Hash {
    constructor(size) { this.s = size; this.m = new Map(); }
    k(x, y) { return Math.floor(x / this.s) + ':' + Math.floor(y / this.s); }
    add(x, y, v) { const k = this.k(x, y); (this.m.get(k) || this.m.set(k, []).get(k)).push(v); }
    near(x, y, r) {
      const out = [], s = this.s;
      for (let i = Math.floor((x - r) / s); i <= Math.floor((x + r) / s); i++)
        for (let j = Math.floor((y - r) / s); j <= Math.floor((y + r) / s); j++) { const a = this.m.get(i + ':' + j); if (a) out.push(...a); }
      return out;
    }
  }

  /**
   * raw   : { boundary:[flat int rings], streets:[{n,k,g}], buildings:[flat rings | [lat,lon]], parking:[[lat,lon,name]], places:[[lat,lon,name,class]] }
   * cells : carreaux INSEE de la commune [[lat*1e5, lon*1e5, ménages*10, %collectif]]
   * clip  : anneaux [[lat,lon]] facultatifs (partie d'une commune coupée entre deux circonscriptions)
   */
  function build(raw, cells, clip) {
    const rings0 = raw.boundary.map(dec);
    let n = 0, sl = 0, so = 0;
    rings0[0].forEach(([a, b]) => { sl += a; so += b; n++; });
    const P = projection(sl / n, so / n);
    const zone = rings0.map(r => r.map(([a, b]) => P.xy(a, b)));
    const cz = clip ? clip.map(r => r.map(([a, b]) => P.xy(a, b))) : null;
    const isIn = (x, y) => (inside(x, y, zone) || distToRings(x, y, zone) < 15) && (!cz || inside(x, y, cz));
    const places = (raw.places || []).map(([a, b, name, cls]) => ({ name, cls, ll: [a / 1e5, b / 1e5], xy: P.xy(a / 1e5, b / 1e5) }));
    const nearPlace = (x, y) => { let best = null, d = Infinity; for (const p of places) { const e = Math.hypot(p.xy[0] - x, p.xy[1] - y); if (e < d) { d = e; best = p; } } return best ? best.name : raw.nom; };

    // 1. voies découpées sur la zone
    const runs = [];
    for (const s of raw.streets) {
      const pts = dec(s.g).map(([a, b]) => P.xy(a, b));
      let cur = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
        if (isIn(mx, my)) { if (!cur.length) cur.push(pts[i]); cur.push(pts[i + 1]); }
        else if (cur.length) { runs.push({ s, pts: cur }); cur = []; }
      }
      if (cur.length) runs.push({ s, pts: cur });
    }
    // 2. regroupement par nom de rue
    const groups = new Map();
    runs.forEach((r, i) => {
      const key = r.s.n ? 'n:' + norm(r.s.n) : 'u:' + i;
      if (!groups.has(key)) groups.set(key, { name: r.s.n, kind: r.s.k, runs: [] });
      const g = groups.get(key); g.runs.push(r.pts);
      if (r.s.k === 'main') g.kind = 'main'; else if (r.s.k === 'service' && g.kind === 'track') g.kind = 'service';
    });
    // 3. tronçons de ~80 m + points d'échantillonnage tous les 10 m
    const streets = [], pieces = [], hash = new Hash(40);
    for (const g of groups.values()) {
      const len = g.runs.reduce((t, r) => t + plen(r), 0);
      if (!g.name && len < 25) continue;
      const st = { i: streets.length, name: g.name, kind: g.kind, pieces: [], len: 0, men: 0 };
      if (!st.name) { const m = g.runs[0][Math.floor(g.runs[0].length / 2)]; st.label = ({ main: 'Voie sans nom', service: 'Desserte', track: 'Chemin' })[g.kind] + ' · ' + nearPlace(m[0], m[1]); }
      else st.label = st.name;
      for (const r of g.runs) for (const pp of splitRun(r, 80)) {
        const p = { s: st, xy: pp, len: plen(pp), men: 0, b: 0, coll: 0 };
        p.ll = pp.map(([x, y]) => P.ll(x, y));
        const a = p.ll[0], z = p.ll[p.ll.length - 1];
        p.id = [a[0], a[1], z[0], z[1]].map(v => Math.round(v * 1e5)).join(',');
        p.samples = sample(pp, 10);
        p.samples.forEach(([x, y]) => hash.add(x, y, p));
        st.pieces.push(p); pieces.push(p); st.len += p.len;
      }
      streets.push(st);
    }
    const nearest = (x, y, max) => {
      let best = null, d = max;
      for (const p of hash.near(x, y, max)) for (const s of p.samples) { const e = Math.hypot(s[0] - x, s[1] - y); if (e < d) { d = e; best = p; } }
      return best;
    };
    // 4. bâtiments -> tronçon le plus proche (≤ 60 m)
    const bld = [];
    for (const b of raw.buildings) {
      const c = b.length === 2 ? [b[0] / 1e5, b[1] / 1e5] : centroid(dec(b));
      const [x, y] = P.xy(c[0], c[1]);
      if (!isIn(x, y)) continue;
      const p = nearest(x, y, 60);
      bld.push({ x, y, p, g: b.length > 2 ? dec(b) : null });
      if (p) p.b++;
    }
    // 5. ménages INSEE : chaque carreau de 200 m est réparti entre les tronçons au prorata des bâtiments qu'il contient
    const bh = new Hash(100); bld.forEach(b => b.p && bh.add(b.x, b.y, b));
    let menTotal = 0, menLost = 0; const heat = [];
    for (const [la, lo, m10, coll] of cells || []) {
      const men = m10 / 10, [cx, cy] = P.xy(la / 1e5, lo / 1e5);
      if (!isIn(cx, cy) && !(cz ? false : distToRings(cx, cy, zone) < 100)) continue;
      menTotal += men; heat.push({ ll: [la / 1e5, lo / 1e5], men, coll });
      const inCell = bh.near(cx, cy, 100).filter(b => Math.abs(b.x - cx) <= 100 && Math.abs(b.y - cy) <= 100);
      if (inCell.length) inCell.forEach(b => { b.p.men += men / inCell.length; b.p.coll += men * coll / 100 / inCell.length; });
      else { const p = nearest(cx, cy, 150); if (p) { p.men += men; p.coll += men * coll / 100; } else menLost += men; }
    }
    // 6. priorités : tronçons classés par boîtes / 100 m ; P1 = 60 % des boîtes, P2 = 30 %, P3 = le reste
    const ranked = pieces.filter(p => p.men >= 0.5).sort((a, b) => b.men / b.len - a.men / a.len);
    const sum = ranked.reduce((t, p) => t + p.men, 0); let acc = 0;
    ranked.forEach(p => { p.tier = acc < sum * 0.6 ? 1 : acc < sum * 0.9 ? 2 : 3; acc += p.men; });
    pieces.forEach(p => { if (!p.tier) p.tier = p.b ? 3 : 0; p.men = Math.round(p.men * 10) / 10; });
    streets.forEach(s => { s.men = s.pieces.reduce((t, p) => t + p.men, 0); s.tier = Math.min(...s.pieces.map(p => p.tier || 9)); });
    const parking = (raw.parking || []).map(([a, b, name]) => ({ ll: [a / 1e5, b / 1e5], name, xy: P.xy(a / 1e5, b / 1e5) }))
      .filter(p => isIn(p.xy[0], p.xy[1]) || distToRings(p.xy[0], p.xy[1], zone) < 80);
    const tiers = [1, 2, 3, 0].map(t => { const ps = pieces.filter(p => p.tier === t); return { t, len: ps.reduce((a, p) => a + p.len, 0), men: ps.reduce((a, p) => a + p.men, 0), n: ps.length }; });
    return { P, zoneLL: rings0, clipLL: clip || null, streets, pieces, buildings: bld, parking, places, heat, menTotal: Math.round(menTotal), menLost: Math.round(menLost), tiers };
  }

  function plen(p) { let l = 0; for (let i = 1; i < p.length; i++) l += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return l; }
  function splitRun(pts, target) {
    const L = plen(pts), n = Math.max(1, Math.round(L / target)), step = L / n, out = [];
    let cur = [pts[0]], acc = 0, next = step;
    for (let i = 1; i < pts.length; i++) {
      let a = pts[i - 1]; const b = pts[i]; let d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      while (acc + d >= next - 1e-6 && out.length < n - 1) {
        const t = (next - acc) / d, m = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        cur.push(m); out.push(cur); cur = [m]; d -= next - acc; acc = next; a = m; next += step;
      }
      acc += d; cur.push(b);
    }
    out.push(cur); return out;
  }
  function sample(pts, step) {
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i], [x2, y2] = pts[i + 1], k = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / step));
      for (let j = 0; j < k; j++) out.push([x1 + (x2 - x1) * j / k, y1 + (y2 - y1) * j / k]);
    }
    out.push(pts[pts.length - 1]); return out;
  }
  function centroid(r) { let a = 0, b = 0; r.forEach(p => { a += p[0]; b += p[1]; }); return [a / r.length, b / r.length]; }

  // OpenStreetMap (Overpass) -> paquet brut
  function overpassQuery(code) {
    const hw = 'primary|secondary|tertiary|unclassified|residential|living_street|service|track|pedestrian|road|primary_link|secondary_link|tertiary_link';
    return `[out:json][timeout:180];
area["ref:INSEE"="${code}"]["boundary"="administrative"]->.a;
relation["ref:INSEE"="${code}"]["boundary"="administrative"];out geom;
way["highway"~"^(${hw})$"](area.a);out geom qt;
way["building"](area.a);out center qt;
nwr["amenity"="parking"](area.a);out center tags qt;
node["place"~"^(village|hamlet|isolated_dwelling|locality|neighbourhood|quarter|suburb)$"](area.a);out qt;`;
  }
  const KIND = { primary: 'main', secondary: 'main', tertiary: 'main', unclassified: 'main', residential: 'main', living_street: 'main', pedestrian: 'main', road: 'main', primary_link: 'main', secondary_link: 'main', tertiary_link: 'main', service: 'service', track: 'track' };
  function fromOverpass(json, code, nom) {
    const E = v => Math.round(v * 1e5), raw = { code, nom, src: 'OpenStreetMap', boundary: [], streets: [], buildings: [], parking: [], places: [] };
    for (const el of json.elements) {
      const t = el.tags || {};
      if (el.type === 'relation' && t.boundary === 'administrative') raw.boundary = assemble(el.members.filter(m => m.type === 'way' && m.role !== 'inner' && m.geometry).map(m => m.geometry.map(p => [p.lat, p.lon]))).map(r => r.flatMap(([a, b]) => [E(a), E(b)]));
      else if (el.type === 'way' && t.highway && el.geometry) { if (t.service === 'parking_aisle' || t.access === 'private') continue; raw.streets.push({ n: t.name || null, k: KIND[t.highway] || 'service', g: el.geometry.flatMap(p => [E(p.lat), E(p.lon)]) }); }
      else if (t.building && el.center) raw.buildings.push([E(el.center.lat), E(el.center.lon)]);
      else if (t.amenity === 'parking') { const c = el.center || el; if (c.lat && t.access !== 'private') raw.parking.push([E(c.lat), E(c.lon), t.name || null]); }
      else if (t.place && el.lat) raw.places.push([E(el.lat), E(el.lon), t.name, t.place]);
    }
    if (!raw.boundary.length) throw new Error('Contour de la commune introuvable dans OpenStreetMap');
    return raw;
  }
  // Rassemble les chemins d'une relation en anneaux fermés
  function assemble(ways) {
    const rings = [], left = ways.slice(), eq = (a, b) => Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7;
    while (left.length) {
      let ring = left.shift().slice(), grew = true;
      while (!eq(ring[0], ring[ring.length - 1]) && grew) {
        grew = false;
        for (let i = 0; i < left.length; i++) {
          const w = left[i], end = ring[ring.length - 1];
          if (eq(w[0], end)) ring = ring.concat(w.slice(1));
          else if (eq(w[w.length - 1], end)) ring = ring.concat(w.slice(0, -1).reverse());
          else continue;
          left.splice(i, 1); grew = true; break;
        }
      }
      if (ring.length > 3) rings.push(ring);
    }
    return rings;
  }

  root.Engine = { build, fromOverpass, overpassQuery, inside, norm, projection };
})(typeof window !== 'undefined' ? window : globalThis);
