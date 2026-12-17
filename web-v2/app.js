// Interface : sélection département → circonscription → commune, carte des priorités, GPS, gamification.
{
'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Math.round(n).toLocaleString('fr-FR');
const km = m => m >= 1000 ? (m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' km' : Math.round(m) + ' m';
const store = {
  get(k, d) { try { const v = localStorage.getItem('tt2.' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('tt2.' + k, JSON.stringify(v)); } catch (e) {} }
};
const probe = document.createElement('i'); probe.style.display = 'none'; document.body.append(probe);
const css = v => { probe.style.color = `var(${v})`; return getComputedStyle(probe).color; };
const TIER = { 1: { c: '--p1', n: 'Priorité 1', d: 'les rues les plus denses' }, 2: { c: '--p2', n: 'Priorité 2', d: 'densité moyenne' }, 3: { c: '--p3', n: 'Bonus', d: 'habitat dispersé' }, 0: { c: '--p0', n: 'Sans habitation', d: 'aucun bâtiment à moins de 60 m' } };
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];

// ---------- état ----------
let theme = store.get('theme', 'dark');
document.documentElement.dataset.theme = theme;
let doneAll = store.get('done', {}), marksAll = store.get('marks', {}), trace = store.get('trace', []);
let profile = Object.assign({ xp: 0, m: 0, days: [], badges: {}, sound: true, haptic: true, tiersDone: {} }, store.get('profile', {}));
let deps = [], packed = new Set(), depCache = {}, gridCache = {}, cur = null, undo = [], showHeat = false, showPark = true;
const saveDone = () => store.set('done', doneAll), saveProfile = () => store.set('profile', profile), saveMarks = () => store.set('marks', marksAll);

// ---------- carte ----------
const R = L.canvas({ padding: .5, tolerance: 12 });
const map = L.map('map', { zoomControl: false, renderer: R, attributionControl: true, maxZoom: 20, zoomSnap: .25 }).setView([46.6, 2.4], 6);
let tiles;
function setTiles() {
  tiles?.remove();
  tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 20, maxNativeZoom: 19, crossOrigin: true, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · INSEE · Overture' }).addTo(map);
}
setTiles();
const layers = { mask: L.layerGroup().addTo(map), bld: L.layerGroup().addTo(map), heat: L.layerGroup(), lines: L.layerGroup().addTo(map), park: L.layerGroup().addTo(map), labels: L.layerGroup().addTo(map), marks: L.layerGroup().addTo(map), trace: L.layerGroup().addTo(map) };
let traceLine = L.polyline(trace, { color: '#0a84ff', weight: 3, opacity: .55, interactive: false }).addTo(layers.trace);

// ---------- données ----------
const depOf = c => c.startsWith('97') ? c.slice(0, 3) : c.slice(0, 2);
async function getJSON(url) { const r = await fetch(url); if (!r.ok) throw new Error(r.status + ' ' + url); return r.json(); }
async function dep(code) { return depCache[code] ||= await getJSON(`data/index/${code}.json`); }
async function grid(code) { try { return gridCache[code] ||= await getJSON(`data/grid/${code}.json`); } catch (e) { return {}; } }
const idb = (() => {
  let db; const open = () => db ||= new Promise((ok, ko) => { const r = indexedDB.open('tournee', 1); r.onupgradeneeded = () => r.result.createObjectStore('packs'); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
  return {
    async get(k) { try { const d = await open(); return await new Promise(ok => { const q = d.transaction('packs').objectStore('packs').get(k); q.onsuccess = () => ok(q.result); q.onerror = () => ok(null); }); } catch (e) { return null; } },
    async set(k, v) { try { const d = await open(); d.transaction('packs', 'readwrite').objectStore('packs').put(v, k); } catch (e) {} }
  };
})();
async function rawPack(code, nom) {
  if (packed.has(code)) try { return await getJSON(`data/packs/${code}.json`); } catch (e) {}
  const cached = await idb.get(code); if (cached) return cached;
  const q = Engine.overpassQuery(code); let lastErr;
  for (const url of OVERPASS) {
    try {
      loading(`Téléchargement des rues de ${nom}`, 'OpenStreetMap, quelques secondes à une minute');
      const r = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      if (!r.ok) throw new Error('Overpass ' + r.status);
      const reader = r.body.getReader(), chunks = []; let got = 0;
      for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; $('loadSub').textContent = (got / 1048576).toFixed(1).replace('.', ',') + ' Mo reçus'; }
      const json = JSON.parse(new TextDecoder().decode(await new Blob(chunks).arrayBuffer()));
      const raw = Engine.fromOverpass(json, code, nom); idb.set(code, raw); return raw;
    } catch (e) { lastErr = e; }
  }
  throw new Error('OpenStreetMap injoignable (' + (lastErr?.message || 'réseau') + ')');
}
function loading(t, s) { $('loadTxt').textContent = t; $('loadSub').textContent = s || ''; $('loader').classList.add('on'); }
const loaded = () => $('loader').classList.remove('on');

// ---------- chargement d'une zone ----------
async function openUnit(code, circoId, whole) {
  const dc = depOf(code), D = await dep(dc), u = D.units.find(x => x.c === code);
  if (!u) return;
  const parent = u.parent ? D.units.find(x => x.c === u.parent) : null;
  const part = !whole && u.parts && circoId ? u.parts.find(p => p[0] === circoId) : null;
  const circo = D.circos.find(c => c.id === (circoId || u.ci[0]));
  loading(`Préparation de ${u.n}`, 'Rues, bâtiments et ménages INSEE');
  try {
    const raw = await rawPack(code, u.n);
    loading(`Calcul des priorités`, `${u.n} · carroyage INSEE 200 m`);
    const G = await grid(dc);
    await new Promise(r => setTimeout(r, 30));
    const clip = part ? circo.g : null;
    const model = Engine.build(raw, G[code] || [], clip);
    const id = code + (part ? ':' + circoId : '');
    cur = { id, u, D, circo, part, model, parent };
    doneAll[id] ||= {}; marksAll[id] ||= [];
    store.set('last', { code, circoId: circo?.id, whole: !part });
    render(); fit(); loaded(); updateHeader();
    if (!model.pieces.length) toast('Aucune rue trouvée dans cette zone');
  } catch (e) {
    loaded(); const onSite = window.Capacitor || /github\.io$|^localhost$/.test(location.hostname);
    toast(!e.message.includes('injoignable') ? 'Erreur : ' + e.message : onSite ? `OpenStreetMap ne répond pas pour ${u.n} (réseau faible ou serveurs saturés). Réessayez dans une minute.` : `${u.n} n\u2019est pas embarquée et OpenStreetMap est injoignable ici. Les communes marquées « prête » se chargent partout ; les autres, depuis le site ou l\u2019appli.`, 8000);
  }
}
function updateHeader() {
  if (!cur) return;
  const c = cur.circo, ord = c ? c.nom.split(' - ')[1] : '';
  $('whereSub').textContent = `${cur.D.meta.nom}${ord ? ' · ' + ord : ''}${cur.part ? ' · partie de commune' : ''}`;
  $('whereName').textContent = cur.u.n;
  progress();
}
function fit() { if (cur) map.fitBounds(L.latLngBounds(cur.model.clipLL && cur.model.pieces.length ? cur.model.pieces.flatMap(p => p.ll) : cur.model.zoneLL.flat()), { paddingTopLeft: [16, 110], paddingBottomRight: [70, 110] }); }

// ---------- rendu ----------
function styleOf(p) {
  const d = !!doneAll[cur.id][p.id], t = p.tier;
  if (d) return { color: css('--done'), weight: t ? 7 : 4, opacity: 1, dashArray: null };
  return { color: css(TIER[t].c), weight: [2.5, 7, 6, 4.5][t], opacity: t ? .95 : .55, dashArray: t ? null : '3 7' };
}
function render() {
  Object.values(layers).forEach(l => l !== layers.trace && l.clearLayers());
  const M = cur.model;
  const world = [[89, -179], [89, 179], [-89, 179], [-89, -179]];
  L.polygon([world, ...M.zoneLL], { stroke: false, fillColor: '#000', fillOpacity: theme === 'light' ? .12 : .45, interactive: false }).addTo(layers.mask);
  M.zoneLL.forEach(r => L.polyline(r, { color: css('--ink'), weight: 1.5, opacity: .5, dashArray: '2 6', interactive: false }).addTo(layers.mask));
  if (M.clipLL) M.clipLL.forEach(r => L.polyline(r, { color: '#bf5af2', weight: 2, opacity: .8, dashArray: '8 6', interactive: false }).addTo(layers.mask));
  const polys = M.buildings.filter(b => b.g).map(b => b.g);
  if (polys.length) L.polygon(polys, { stroke: false, fillColor: css('--bld'), fillOpacity: 1, interactive: false }).addTo(layers.bld);
  const order = [0, 3, 2, 1];
  order.forEach(t => M.pieces.filter(p => p.tier === t).forEach(p => {
    p.line = L.polyline(p.ll, Object.assign({ lineCap: 'round', lineJoin: 'round' }, styleOf(p))).addTo(layers.lines);
    p.line.on('click', () => toggle([p]));
  }));
  drawParking();
  M.places.forEach(p => L.marker(p.ll, { interactive: false, icon: L.divIcon({ className: 'lbl', html: esc(p.name) }) }).addTo(layers.labels));
  const mx = Math.max(1, ...M.heat.map(h => h.men));
  M.heat.forEach(h => {
    const dy = 100 / 110540, dx = 100 / (Math.cos(h.ll[0] * Math.PI / 180) * 111320), k = Math.sqrt(h.men / mx);
    L.rectangle([[h.ll[0] - dy, h.ll[1] - dx], [h.ll[0] + dy, h.ll[1] + dx]], { stroke: false, fillColor: k > .55 ? css('--p1') : k > .3 ? css('--p2') : css('--p3'), fillOpacity: .12 + .4 * k, interactive: false }).addTo(layers.heat);
  });
  renderMarks();
  map.removeLayer(layers.heat); if (showHeat) layers.heat.addTo(map);
  if (!showPark) map.removeLayer(layers.park);
}
// Parkings : un seul « P » par case de 56 px à l'écran, sinon une ville en est couverte.
function drawParking() {
  if (!cur) return;
  layers.park.clearLayers();
  const cells = new Map(), b = map.getBounds().pad(.2);
  for (const p of cur.model.parking) {
    if (!b.contains(p.ll)) continue;
    const pt = map.latLngToLayerPoint(p.ll), k = Math.floor(pt.x / 56) + ':' + Math.floor(pt.y / 56);
    const c = cells.get(k); c ? c.n++ : cells.set(k, { p, n: 1 });
  }
  for (const { p, n } of cells.values()) {
    const name = n > 1 ? `${n} parkings ici — zoomez` : (p.name || 'Parking');
    L.marker(p.ll, { icon: L.divIcon({ className: 'pk', html: n > 1 ? `P<sub>${n}</sub>` : 'P' }), title: name, keyboard: false })
      .bindTooltip(esc(name), { direction: 'top', offset: [0, -12] }).addTo(layers.park);
  }
}
map.on('zoomend moveend', () => { if (showPark) drawParking(); });
function restyle() { if (cur) cur.model.pieces.forEach(p => p.line?.setStyle(styleOf(p))); }

// ---------- avancement ----------
function stats() {
  const M = cur.model, D = doneAll[cur.id], t = { men: 0, menDone: 0, len: 0, lenDone: 0, tiers: {} };
  for (const p of M.pieces) {
    const tt = t.tiers[p.tier] ||= { men: 0, menDone: 0, len: 0, lenDone: 0 };
    tt.men += p.men; tt.len += p.len;
    if (D[p.id]) { tt.menDone += p.men; tt.lenDone += p.len; }
    if (p.tier) { t.men += p.men; t.len += p.len; if (D[p.id]) { t.menDone += p.men; t.lenDone += p.len; } }
  }
  return t;
}
function progress(bump) {
  const s = stats(), pct = s.men ? Math.floor(s.menDone / s.men * 100) : 0;
  $('ringArc').style.strokeDashoffset = 157 * (1 - (s.men ? s.menDone / s.men : 0));
  $('ringTxt').textContent = pct + '%';
  if (bump) { $('ring').classList.remove('pulse'); void $('ring').offsetWidth; $('ring').classList.add('pulse'); }
  if ($('sheet').classList.contains('on')) refreshSheet();
  return s;
}
function toggle(ps, forced, viaGps) {
  const D = doneAll[cur.id], v = forced ?? !D[ps[0].id], ch = ps.filter(p => !!D[p.id] !== v);
  if (!ch.length) return;
  const before = stats();
  ch.forEach(p => { if (v) D[p.id] = Date.now(); else delete D[p.id]; p.line?.setStyle(styleOf(p)); });
  const gain = ch.reduce((t, p) => t + Math.max(p.tier ? 1 : 0, Math.round(p.men)), 0), dist = ch.reduce((t, p) => t + p.len, 0);
  profile.xp = Math.max(0, profile.xp + (v ? gain : -gain)); profile.m = Math.max(0, profile.m + (v ? dist : -dist));
  const today = new Date().toLocaleDateString('sv-SE'); if (v && !profile.days.includes(today)) profile.days.push(today);
  undo.push({ id: cur.id, ids: ch.map(p => p.id), v });
  saveDone(); saveProfile();
  const after = progress(v);
  if (v) {
    feedback(gain ? 'piece' : 'tick');
    const mid = ch[0].ll[Math.floor(ch[0].ll.length / 2)], pt = map.latLngToContainerPoint(mid);
    if (gain) floatGain('+' + gain, pt);
    const st = ch[0].s, sDone = st.pieces.every(p => D[p.id] || !p.tier) && st.pieces.some(p => p.tier);
    toast(sDone ? `Rue terminée · ${st.label}` : `${viaGps ? 'GPS · ' : ''}${st.label} · +${gain} boîte${gain > 1 ? 's' : ''}`, 4000, true);
    if (sDone) feedback('street');
    milestones(before, after);
  } else toast(`${ch[0].s.label} · à refaire`, 3000, true);
}
function milestones(b, a) {
  const key = cur.id;
  [1, 2, 3].forEach(t => {
    const x = a.tiers[t]; if (!x || x.len < 1) return;
    const was = b.tiers[t] && b.tiers[t].lenDone >= b.tiers[t].len - 1, now = x.lenDone >= x.len - 1;
    if (now && !was && !profile.tiersDone[key + ':' + t]) {
      profile.tiersDone[key + ':' + t] = Date.now();
      celebrate('star', t === 3 ? 'Toute la zone habitée !' : `${TIER[t].n} terminée`, t === 1 ? `Vous avez déjà couvert ${Math.round(a.menDone / a.men * 100)} % des boîtes de ${cur.u.n}. Passez à l\u2019orange.` : t === 2 ? 'Il ne reste que le bonus en bleu : l\u2019habitat dispersé.' : `${cur.u.n} est entièrement couverte. Bravo.`);
      if (t === 3 || (a.menDone >= a.men - 0.5)) unlock('commune');
      if (t === 1) unlock('p1');
    }
  });
  const ds = Object.values(doneAll).reduce((t, d) => t + Object.keys(d).length, 0);
  if (ds >= 1) unlock('first');
  if (cur.model.streets.some(s => s.pieces.some(p => p.tier) && s.pieces.every(p => doneAll[key][p.id] || !p.tier))) unlock('street');
  if (profile.m >= 5000) unlock('km5');
  if (profile.xp >= 500) unlock('b500');
  if (streak() >= 3) unlock('streak3');
  const lv = level();
  if (lv.i > (profile.lv ?? 0)) { profile.lv = lv.i; saveProfile(); celebrate('up', `Niveau ${lv.i + 1} · ${lv.name}`, `${fmt(profile.xp)} boîtes distribuées au total.`); }
}
const LEVELS = [[0, 'Recrue'], [100, 'Éclaireur'], [400, 'Arpenteur'], [1000, 'Stratège'], [2500, 'Vétéran'], [5000, 'Légende'], [10000, 'Mythe']];
function level() {
  let i = 0; LEVELS.forEach(([x], j) => { if (profile.xp >= x) i = j; });
  const next = LEVELS[i + 1]; return { i, name: LEVELS[i][1], from: LEVELS[i][0], to: next ? next[0] : null, nextName: next?.[1] };
}
function streak() {
  const set = new Set(profile.days); let n = 0; const d = new Date();
  if (!set.has(d.toLocaleDateString('sv-SE'))) d.setDate(d.getDate() - 1);
  while (set.has(d.toLocaleDateString('sv-SE'))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
const BADGES = { first: ['Premier pas', 'Un premier tronçon'], street: ['Rue bouclée', 'Une rue terminée'], p1: ['Cœur de cible', 'Priorité 1 terminée'], commune: ['Grand chelem', 'Une commune à 100 %'], km5: ['Marcheur', '5 km parcourus'], b500: ['Facteur d\u2019or', '500 boîtes'], streak3: ['Régulier', '3 jours d\u2019affilée'], board: ['Afficheur', 'Un panneau couvert'] };
function unlock(k) { if (profile.badges[k]) return; profile.badges[k] = Date.now(); saveProfile(); celebrate('badge', BADGES[k][0], 'Badge débloqué : ' + BADGES[k][1].toLowerCase() + '.'); }

// ---------- retours sensoriels ----------
let actx;
function feedback(kind) {
  if (profile.haptic) navigator.vibrate?.(kind === 'street' ? [18, 60, 28] : kind === 'big' ? [30, 80, 30, 80, 60] : 12);
  if (!profile.sound) return;
  try {
    actx ||= new (window.AudioContext || window.webkitAudioContext)();
    const notes = { tick: [880], piece: [1046.5], street: [784, 1046.5, 1318.5], big: [523.3, 659.3, 784, 1046.5] }[kind] || [880];
    notes.forEach((f, i) => {
      const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime + i * .09;
      o.type = 'sine'; o.frequency.value = f; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.12, t + .01); g.gain.exponentialRampToValueAtTime(.0001, t + .35);
      o.connect(g).connect(actx.destination); o.start(t); o.stop(t + .4);
    });
  } catch (e) {}
}
function floatGain(txt, pt) { const el = document.createElement('div'); el.className = 'gain num'; el.textContent = txt; el.style.left = pt.x + 'px'; el.style.top = pt.y + 'px'; document.body.append(el); setTimeout(() => el.remove(), 1500); }
let toastT;
function toast(msg, ms = 3500, canUndo = false) {
  $('tmsg').textContent = msg; $('tundo').hidden = !canUndo; $('toast').classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => $('toast').classList.remove('on'), ms);
}
$('tundo').onclick = () => {
  const a = undo.pop(); if (!a || !cur || a.id !== cur.id) return;
  const ps = cur.model.pieces.filter(p => a.ids.includes(p.id)); toggle(ps, !a.v); undo.pop(); $('toast').classList.remove('on');
};
const ICONS = {
  star: '<svg viewBox="0 0 24 24" fill="#fff"><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z"/></svg>',
  up: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
  badge: '<svg viewBox="0 0 24 24" fill="#fff"><path d="M12 2l3 3h4v4l3 3-3 3v4h-4l-3 3-3-3H5v-4l-3-3 3-3V5h4z"/></svg>'
};
const celQ = [];
function celebrate(ico, title, txt) { celQ.push([ico, title, txt]); if (celQ.length === 1) showCel(); }
function showCel() {
  const c = celQ[0]; if (!c) return;
  $('celIco').innerHTML = ICONS[c[0]]; $('celTitle').textContent = c[1]; $('celTxt').textContent = c[2];
  $('celebrate').classList.add('on'); feedback('big'); confetti();
}
$('celOk').onclick = () => { $('celebrate').classList.remove('on'); celQ.shift(); setTimeout(showCel, 250); };
function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cv = $('fx'), cx = cv.getContext('2d'), W = cv.width = innerWidth * devicePixelRatio, H = cv.height = innerHeight * devicePixelRatio;
  const cols = ['#ff375f', '#ff9f0a', '#64d2ff', '#30d158', '#bf5af2', '#ffd60a'];
  const ps = Array.from({ length: 140 }, () => ({ x: W / 2, y: H * .42, vx: (Math.random() - .5) * 26 * devicePixelRatio, vy: (-Math.random() * 22 - 6) * devicePixelRatio, r: (Math.random() * 6 + 4) * devicePixelRatio, c: cols[Math.random() * 6 | 0], a: Math.random() * 6, va: Math.random() - .5 }));
  let f = 0; const step = () => {
    cx.clearRect(0, 0, W, H);
    ps.forEach(p => { p.x += p.vx; p.y += p.vy; p.vy += .9 * devicePixelRatio; p.vx *= .985; p.a += p.va; cx.save(); cx.translate(p.x, p.y); cx.rotate(p.a); cx.fillStyle = p.c; cx.globalAlpha = Math.max(0, 1 - f / 110); cx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); cx.restore(); });
    if (++f < 110) requestAnimationFrame(step); else cx.clearRect(0, 0, W, H);
  }; step();
}

// ---------- panneaux d'affichage libre ----------
const pinSvg = (state) => `<svg viewBox="0 0 30 30" width="30" height="30"><path d="M15 29s-9-9.2-9-16a9 9 0 0118 0c0 6.8-9 16-9 16z" fill="${state === 'done' ? '#30d158' : '#ffd60a'}" stroke="rgba(255,255,255,.8)" stroke-width="1.5"/><rect x="10" y="8" width="10" height="7" rx="1.5" fill="none" stroke="#06080d" stroke-width="1.8"/><path d="M12.5 15v3M17.5 15v3" stroke="#06080d" stroke-width="1.8"/></svg>`;
function renderMarks() {
  layers.marks.clearLayers();
  (marksAll[cur.id] || []).forEach(m => {
    L.marker(m.ll, { icon: L.divIcon({ className: 'pin', html: pinSvg(m.state) }), keyboard: false })
      .on('click', () => { m.state = m.state === 'done' ? 'todo' : 'done'; if (m.state === 'done') { feedback('piece'); unlock('board'); } saveMarks(); renderMarks(); toast(m.state === 'done' ? 'Panneau couvert' : 'Panneau à refaire', 2500); if (sheetTab === 'marks') refreshSheet(); })
      .addTo(layers.marks);
  });
}
map.on('contextmenu', e => {
  if (!cur) return;
  marksAll[cur.id].push({ id: Date.now(), ll: [+e.latlng.lat.toFixed(6), +e.latlng.lng.toFixed(6)], state: 'todo', t: Date.now() });
  saveMarks(); renderMarks(); feedback('tick'); toast('Panneau ajouté · touchez-le une fois couvert', 3500);
  if (sheetTab === 'marks') refreshSheet();
});

// ---------- feuilles ----------
let sheetTab = null, pick = { step: 'dep' };
function openSheet(tab) {
  sheetTab = tab; document.querySelectorAll('#dock .tab').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === tab));
  $('sheet').classList.add('on'); document.body.classList.add('sheet-open'); refreshSheet();
}
function closeSheet() { sheetTab = null; $('sheet').classList.remove('on'); document.body.classList.remove('sheet-open'); document.querySelectorAll('#dock .tab').forEach(b => b.setAttribute('aria-selected', false)); }
$('sheetClose').onclick = closeSheet;
document.querySelectorAll('#dock .tab').forEach(b => b.onclick = () => sheetTab === b.dataset.tab ? closeSheet() : (b.dataset.tab === 'pick' && (pick = { step: 'dep' }), openSheet(b.dataset.tab)));
$('where').onclick = () => { pick = cur ? { step: 'com', dep: depOf(cur.u.c), circo: cur.circo?.id } : { step: 'dep' }; openSheet('pick'); };

function refreshSheet() {
  const T = { prio: 'Priorités', marks: 'Panneaux', profile: 'Profil', pick: 'Choisir une zone' };
  $('sheetTitle').textContent = T[sheetTab] || '';
  const b = $('sheetBody'), keep = b.querySelector('input.search'), had = keep && document.activeElement === keep, q = keep?.value || '';
  if (sheetTab === 'prio') b.innerHTML = cur ? prioHtml() : '<p class="lead">Choisissez d\u2019abord une commune.</p>';
  else if (sheetTab === 'marks') b.innerHTML = cur ? marksHtml() : '';
  else if (sheetTab === 'profile') b.innerHTML = profileHtml();
  else if (sheetTab === 'pick') { pickHtml(q).then(h => { b.innerHTML = h; const s = b.querySelector('input.search'); if (s) { s.value = q; if (had) { s.focus(); s.setSelectionRange(q.length, q.length); } } }); return; }
}
function prioHtml() {
  const s = stats(), M = cur.model, t1 = s.tiers[1] || { len: 0, men: 0 };
  const share = s.men ? Math.round(t1.men / s.men * 100) : 0;
  const tiers = [1, 2, 3, 0].map(t => {
    const x = s.tiers[t]; if (!x) return '';
    const p = x.len ? x.lenDone / x.len * 100 : 0;
    return `<div class="card tier"><div class="row"><span class="dot" style="color:var(${TIER[t].c});background:var(${TIER[t].c})"></span><div class="sp"><b>${TIER[t].n}</b><br><small>${TIER[t].d}</small></div><div class="num" style="text-align:right"><b>${t ? fmt(x.men) + ' boîtes' : '—'}</b><br><small>${km(x.len)} · ${Math.round(p)} % fait</small></div></div><div class="bar"><i style="width:${p}%;background:var(${t ? TIER[t].c : '--p0'})"></i></div></div>`;
  }).join('');
  const D = doneAll[cur.id];
  const todo = M.streets.map(st => ({ st, rem: st.pieces.filter(p => !D[p.id] && p.tier).reduce((a, p) => a + p.men, 0), len: st.pieces.filter(p => !D[p.id] && p.tier).reduce((a, p) => a + p.len, 0) }))
    .filter(x => x.rem >= 1).sort((a, b) => (a.st.tier - b.st.tier) || (b.rem / b.len - a.rem / a.len)).slice(0, 25);
  const me = meLL();
  return `<p class="lead">${s.men ? `Commencez par le <em>rose</em> : ${km(t1.len)} de rues pour ${share} % des boîtes.` : 'Pas de ménage recensé par l\u2019INSEE dans cette zone.'}</p>
  <div class="stat"><div><b class="num">${fmt(s.menDone)}</b><span>boîtes sur ${fmt(s.men)}</span></div><div><b class="num">${km(s.len - s.lenDone)}</b><span>restant (habité)</span></div><div><b class="num">${M.parking.length}</b><span>parkings</span></div></div>
  <h3>Zones</h3>${tiers}
  <div class="chips"><button class="chip" data-act="heat" aria-pressed="${showHeat}">Densité INSEE</button><button class="chip" data-act="park" aria-pressed="${showPark}">Parkings</button></div>
  <h3>À faire ensuite</h3><div class="list">${todo.map(x => `<button class="item" data-street="${x.st.i}"><span class="tag" style="background:var(${TIER[x.st.tier].c})">P${x.st.tier}</span><span class="sp"><span class="t">${esc(x.st.label)}</span><br><span class="s num">${fmt(x.rem)} boîtes · ${km(x.len)}${me ? ' · à ' + km(map.distance(me, x.st.pieces[0].ll[0])) : ''}</span></span><span class="k num">${(x.rem / x.len * 100).toFixed(0)}<br>/100 m</span></button>`).join('') || '<p class="lead">Tout est fait. Impressionnant.</p>'}</div>
  <p style="color:var(--faint);font-size:12px;margin-top:16px">Ménages : INSEE, carroyage Filosofi 2021 (200 m), répartis sur les rues au prorata des bâtiments. ${M.menLost ? fmt(M.menLost) + ' ménages sans rue à proximité. ' : ''}Rues et parkings : ${esc(cur.model && cur.u ? 'OpenStreetMap' : '')}.</p>`;
}
function marksHtml() {
  const ms = marksAll[cur.id] || [], d = ms.filter(m => m.state === 'done').length;
  return `<p class="lead">Appui long sur la carte pour placer un panneau d\u2019affichage libre. Touchez-le une fois couvert.</p>
  <div class="stat"><div><b class="num">${ms.length}</b><span>panneaux</span></div><div><b class="num">${d}</b><span>couverts</span></div><div><b class="num">${ms.length - d}</b><span>à faire</span></div></div>
  <h3>Liste</h3><div class="list">${ms.map((m, i) => `<div class="item"><span>${pinSvg(m.state)}</span><span class="sp"><span class="t">Panneau ${i + 1}</span><br><span class="s">${m.state === 'done' ? 'Couvert' : 'À couvrir'} · ajouté le ${new Date(m.t).toLocaleDateString('fr-FR')}</span></span><button class="chip" data-go="${i}">Voir</button><button class="chip" data-del="${i}">Retirer</button></div>`).join('') || '<p style="color:var(--mut)">Aucun panneau pour l\u2019instant.</p>'}</div>
  <p style="color:var(--faint);font-size:12px;margin-top:16px">Prochaine étape prévue : importer la liste officielle des panneaux de la mairie, et les partager entre militants.</p>`;
}
function profileHtml() {
  const lv = level(), pct = lv.to ? (profile.xp - lv.from) / (lv.to - lv.from) * 100 : 100;
  const comms = Object.values(doneAll).filter(d => Object.keys(d).length).length;
  return `<div class="card"><div class="row"><div class="sp"><small style="color:var(--mut);font-weight:600">Niveau ${lv.i + 1}</small><div class="big">${esc(lv.name)}</div></div><div style="text-align:right"><b class="num" style="font-size:22px">${fmt(profile.xp)}</b><br><small style="color:var(--mut)">boîtes</small></div></div>
  <div class="xp"><i style="width:${pct}%"></i></div><small style="color:var(--mut)">${lv.to ? `Encore ${fmt(lv.to - profile.xp)} boîtes pour « ${esc(lv.nextName)} »` : 'Niveau maximal'}</small></div>
  <div class="stat"><div><b class="num">${km(profile.m)}</b><span>parcourus</span></div><div><b class="num">${streak()} j</b><span>série en cours</span></div><div><b class="num">${comms}</b><span>zone${comms > 1 ? 's' : ''} entamée${comms > 1 ? 's' : ''}</span></div></div>
  <h3>Badges</h3><div class="badges">${Object.entries(BADGES).map(([k, [n, d]]) => `<div class="badge ${profile.badges[k] ? 'on' : ''}" title="${esc(d)}">${ICONS.badge.replace('fill="#fff"', `fill="${profile.badges[k] ? '#ffd60a' : 'currentColor'}"`)}${esc(n)}<br><span style="font-weight:500;color:var(--faint)">${esc(d)}</span></div>`).join('')}</div>
  <h3>Réglages</h3><div class="chips"><button class="chip" data-act="sound" aria-pressed="${profile.sound}">Sons</button><button class="chip" data-act="haptic" aria-pressed="${profile.haptic}">Vibrations</button></div>
  <h3>Sauvegarde</h3><p style="color:var(--mut);font-size:14px;margin:0 0 8px">Copiez ce code pour transférer votre progression sur un autre appareil.</p>
  <textarea id="bk" readonly>${esc(btoa(unescape(encodeURIComponent(JSON.stringify({ d: doneAll, p: profile, m: marksAll })))))}</textarea>
  <div class="row" style="margin-top:8px"><button class="btn ghost" data-act="copy">Copier</button><button class="btn ghost" data-act="restore">Restaurer</button></div>`;
}
async function pickHtml(q) {
  const nq = Engine.norm(q), steps = [`<button data-step="dep">${pick.dep ? esc((deps.find(d => d.code === pick.dep) || {}).nom || pick.dep) : 'Département'}</button>`];
  if (pick.dep) steps.push(`<button data-step="circo">${pick.circo ? esc(pick.circo === '*' ? 'Toutes' : ((await dep(pick.dep)).circos.find(c => c.id === pick.circo)?.nom.split(' - ')[1] || '')) : 'Circonscription'}</button>`);
  if (pick.circo) steps.push('<span>Commune</span>');
  let h = `<div class="steps">${steps.join('<span>›</span>')}</div><input class="search" type="search" placeholder="${pick.step === 'dep' ? 'Ain, 69, Gironde…' : pick.step === 'circo' ? 'Filtrer' : 'Nom de la commune'}" autocomplete="off">`;
  if (pick.step === 'dep') {
    h += `<div class="list">${deps.filter(d => !nq || Engine.norm(d.code + ' ' + d.nom).includes(nq)).map(d => `<button class="item" data-dep="${esc(d.code)}"><span class="tag" style="background:var(--blue)">${esc(d.code)}</span><span class="sp t">${esc(d.nom)}</span><span class="k num">${d.circos} circ.<br>${fmt(d.communes)} comm.</span></button>`).join('')}</div>`;
  } else if (pick.step === 'circo') {
    const D = await dep(pick.dep);
    h += `<div class="list"><button class="item" data-circo="*"><span class="sp"><span class="t">Toutes les communes</span><br><span class="s">Sans tenir compte des circonscriptions</span></span></button>${D.circos.filter(c => !nq || Engine.norm(c.nom).includes(nq)).map(c => `<button class="item" data-circo="${esc(c.id)}"><span class="tag" style="background:#bf5af2">${esc(c.id.slice(-2))}</span><span class="sp"><span class="t">${esc(c.nom.split(' - ')[1] || c.nom)}</span><br><span class="s num">${fmt(c.pop)} habitants · ${D.units.filter(u => u.ci.includes(c.id) && !u.parent).length} communes</span></span></button>`).join('')}</div>`;
  } else if (pick.step === 'com') {
    const D = await dep(pick.dep);
    let us = D.units.filter(u => (pick.circo === '*' || u.ci.includes(pick.circo)) && (!nq || Engine.norm(u.n).includes(nq)));
    if (pick.parent) us = us.filter(u => u.parent === pick.parent); else us = us.filter(u => !u.parent);
    us.sort((a, b) => b.p - a.p);
    h += pick.parent ? `<p class="lead">${esc(D.units.find(u => u.c === pick.parent).n)} se parcourt par arrondissement.</p>` : '';
    h += `<div class="list">${us.slice(0, 300).map(u => {
      const sh = u.parts && pick.circo !== '*' ? u.parts.find(p => p[0] === pick.circo) : null;
      return `<button class="item" data-unit="${esc(u.c)}"><span class="sp"><span class="t">${esc(u.n)}</span><br><span class="s num">${fmt(u.p)} hab. · ${fmt(u.men || 0)} ménages${u.arr ? ' · par arrondissement' : ''}</span></span>${packed.has(u.c) ? '<span class="tag" style="background:var(--done)">prête</span>' : ''}${sh ? `<span class="tag" style="background:#bf5af2">${Math.round(sh[1] * 100)} %</span>` : u.parts ? '<span class="tag" style="background:#bf5af2">partagée</span>' : ''}</button>`;
    }).join('') || '<p style="color:var(--mut)">Aucune commune.</p>'}</div>${us.length > 300 ? '<p style="color:var(--mut)">Affinez la recherche pour voir les autres.</p>' : ''}`;
  }
  return h;
}
$('sheetBody').addEventListener('input', e => { if (e.target.classList.contains('search')) refreshSheet(); });
$('sheetBody').addEventListener('click', async e => {
  const t = e.target.closest('button'); if (!t) return;
  const d = t.dataset;
  if (d.step || d.dep || d.circo || d.unit) { const s = $('sheetBody').querySelector('input.search'); if (s) s.value = ''; }
  if (d.step) { pick.step = d.step; if (d.step === 'dep') pick = { step: 'dep' }; if (d.step === 'circo') { pick.circo = null; pick.parent = null; } refreshSheet(); }
  else if (d.dep) { pick = { step: 'circo', dep: d.dep }; refreshSheet(); }
  else if (d.circo) { pick.circo = d.circo; pick.step = 'com'; pick.parent = null; refreshSheet(); }
  else if (d.unit) {
    const D = await dep(pick.dep), u = D.units.find(x => x.c === d.unit);
    if (u.arr) { pick.parent = u.c; refreshSheet(); return; }
    closeSheet(); openUnit(u.c, pick.circo === '*' ? null : pick.circo, pick.circo === '*');
  }
  else if (d.street) { const st = cur.model.streets[+d.street]; map.fitBounds(L.latLngBounds(st.pieces.flatMap(p => p.ll)), { padding: [60, 60], maxZoom: 18 }); flash(st); if (innerWidth < 900) closeSheet(); }
  else if (d.go) { map.setView(marksAll[cur.id][+d.go].ll, 18); if (innerWidth < 900) closeSheet(); }
  else if (d.del) { marksAll[cur.id].splice(+d.del, 1); saveMarks(); renderMarks(); refreshSheet(); }
  else if (d.act === 'heat') { showHeat = !showHeat; showHeat ? layers.heat.addTo(map) : map.removeLayer(layers.heat); $('tHeat').setAttribute('aria-pressed', showHeat); refreshSheet(); }
  else if (d.act === 'park') { $('tPark').click(); refreshSheet(); }
  else if (d.act === 'sound' || d.act === 'haptic') { profile[d.act] = !profile[d.act]; saveProfile(); refreshSheet(); }
  else if (d.act === 'copy') { const el = $('bk'); el.select(); try { await navigator.clipboard.writeText(el.value); toast('Code copié'); } catch (x) { toast('Code sélectionné : copiez-le'); } }
  else if (d.act === 'restore') {
    const el = $('bk'); el.readOnly = false; el.value = ''; el.focus(); t.textContent = 'Valider'; t.dataset.act = 'apply';
  } else if (d.act === 'apply') {
    try { const o = JSON.parse(decodeURIComponent(escape(atob($('bk').value.trim())))); doneAll = Object.assign(doneAll, o.d || {}); marksAll = Object.assign(marksAll, o.m || {}); if (o.p) profile = Object.assign(profile, o.p); saveDone(); saveMarks(); saveProfile(); if (cur) { render(); progress(); } toast('Progression restaurée'); refreshSheet(); }
    catch (x) { toast('Code non reconnu'); }
  }
});
let flashL;
function flash(st) { flashL?.remove(); flashL = L.featureGroup(st.pieces.map(p => L.polyline(p.ll, { color: '#fff', weight: 16, opacity: .35, interactive: false }))).addTo(map); setTimeout(() => flashL?.remove(), 2500); }

// ---------- contrôles ----------
$('tHeat').onclick = () => { showHeat = !showHeat; showHeat ? layers.heat.addTo(map) : map.removeLayer(layers.heat); $('tHeat').setAttribute('aria-pressed', showHeat); };
$('tPark').onclick = () => { showPark = !showPark; if (showPark) { drawParking(); layers.park.addTo(map); } else map.removeLayer(layers.park); $('tPark').setAttribute('aria-pressed', showPark); };
$('tFit').onclick = () => { follow = false; fit(); };
$('tTheme').onclick = () => { theme = theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = theme; store.set('theme', theme); setTiles(); if (cur) render(); };

// ---------- GPS (natif dans l'APK, navigateur sinon) ----------
const CAP = window.Capacitor, NATIVE = !!CAP?.isNativePlatform?.(), BG = NATIVE ? CAP.Plugins?.BackgroundGeolocation : null;
let watch = null, me = null, meAcc = null, follow = true, prev = null, heading = 0, wake = null;
const meLL = () => me ? me.getLatLng() : null;
const meIcon = () => L.divIcon({ className: 'me', html: `<svg viewBox="0 0 40 40" style="transform:rotate(${heading}deg)"><circle cx="20" cy="20" r="18" fill="rgba(10,132,255,.18)"/><path d="M20 4l6 10H14z" fill="#0a84ff"/><circle cx="20" cy="20" r="9" fill="#0a84ff" stroke="#fff" stroke-width="3"/></svg>` });
function info(t) { $('gpsinfo').textContent = t; $('gpsinfo').classList.toggle('on', !!t); }
async function startGps() {
  follow = true; $('orb').setAttribute('aria-pressed', true); info('Recherche du signal GPS…'); store.set('gps', true);
  if (BG) {
    try {
      await CAP.Plugins.LocalNotifications?.requestPermissions?.();
      watch = await BG.addWatcher({ backgroundTitle: 'Tournée en cours', backgroundMessage: 'Les rues se marquent pendant que vous marchez.', requestPermissions: true, stale: false, distanceFilter: 2 }, (l, err) => {
        if (err) { if (err.code === 'NOT_AUTHORIZED') { info('Autorisez la localisation dans les réglages'); BG.openSettings?.(); stopGps(); } return; }
        if (l) onPos(l.latitude, l.longitude, l.accuracy, l.bearing, l.speed);
      });
    } catch (e) { info('GPS indisponible : ' + (e.message || e)); stopGps(); }
    return;
  }
  if (!navigator.geolocation) { info('GPS indisponible ici'); stopGps(); return; }
  try { wake = await navigator.wakeLock?.request('screen'); } catch (e) {}
  watch = navigator.geolocation.watchPosition(p => onPos(p.coords.latitude, p.coords.longitude, p.coords.accuracy, p.coords.heading, p.coords.speed),
    e => { info(e.code === 1 ? 'Position refusée : autorisez la localisation' : 'Signal GPS perdu…'); if (e.code === 1) stopGps(); }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
}
function stopGps() {
  if (watch !== null) { if (BG) BG.removeWatcher({ id: watch }).catch?.(() => {}); else navigator.geolocation.clearWatch(watch); }
  watch = null; $('orb').setAttribute('aria-pressed', false); store.set('gps', false); wake?.release?.().catch(() => {}); wake = null;
  setTimeout(() => { if (watch === null) info(''); }, 2500);
}
$('orb').onclick = () => { if (watch === null) startGps(); else if (!follow && me) { follow = true; map.setView(me.getLatLng(), Math.max(map.getZoom(), 17)); } else stopGps(); };
document.addEventListener('visibilitychange', async () => { if (document.visibilityState === 'visible' && watch !== null && !NATIVE) try { wake = await navigator.wakeLock?.request('screen'); } catch (e) {} });
map.on('dragstart', () => { if (watch !== null) { follow = false; info('Touchez la flèche bleue pour vous recentrer'); } });
function onPos(la, lo, acc, hd, speed) {
  const ll = [la, lo];
  if (prev && map.distance(prev, ll) > 3) {
    if (hd != null && !isNaN(hd) && speed > .5) heading = hd;
    else { const y = Math.sin((lo - prev[1]) * Math.PI / 180) * Math.cos(la * Math.PI / 180), x = Math.cos(prev[0] * Math.PI / 180) * Math.sin(la * Math.PI / 180) - Math.sin(prev[0] * Math.PI / 180) * Math.cos(la * Math.PI / 180) * Math.cos((lo - prev[1]) * Math.PI / 180); heading = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360; }
    prev = ll;
  } else if (!prev) prev = ll;
  if (!me) { meAcc = L.circle(ll, { radius: acc, color: '#0a84ff', weight: 1, fillOpacity: .08, interactive: false }).addTo(map); me = L.marker(ll, { icon: meIcon(), interactive: false, zIndexOffset: 1000 }).addTo(map); }
  me.setLatLng(ll); me.setIcon(meIcon()); meAcc.setLatLng(ll).setRadius(acc);
  if (follow && document.visibilityState !== 'hidden') map.setView(ll, Math.max(map.getZoom(), 17), { animate: true });
  if (acc > 40) { info(`Précision faible (${Math.round(acc)} m) · marquage en pause`); return; }
  if (follow) info(`GPS ±${Math.round(acc)} m${speed > .3 ? ' · ' + Math.round(speed * 3.6) + ' km/h' : ''}`);
  const last = trace[trace.length - 1];
  if (!last || map.distance(last, ll) > 5) { trace.push([+la.toFixed(6), +lo.toFixed(6)]); if (trace.length > 30000) trace.shift(); traceLine.setLatLngs(trace); store.set('trace', trace); }
  if (!cur) return;
  const [x, y] = cur.model.P.xy(la, lo), r = Math.min(Math.max(acc, 18), 28), D = doneAll[cur.id], hit = [];
  for (const p of cur.model.pieces) {
    if (D[p.id]) continue;
    p.cov ||= new Uint8Array(p.samples.length);
    let any = false;
    p.samples.forEach((s, i) => { if (Math.abs(s[0] - x) <= r && Math.abs(s[1] - y) <= r && Math.hypot(s[0] - x, s[1] - y) <= r) { p.cov[i] = 1; any = true; } });
    if (any && p.cov.reduce((a, v) => a + v, 0) >= p.cov.length * .6) hit.push(p);
  }
  if (hit.length) toggle(hit, true, true);
}

// ---------- démarrage ----------
(async () => {
  try { deps = await getJSON('data/index/departements.json'); } catch (e) { toast('Index des communes introuvable', 6000); return; }
  try { packed = new Set(await getJSON('data/packs/index.json')); } catch (e) {}
  const last = store.get('last', { code: '01424', circoId: '0102', whole: false });
  await openUnit(last.code, last.circoId, last.whole);
  if (store.get('gps', false)) startGps();
  if ('serviceWorker' in navigator && !NATIVE && location.protocol === 'https:' && !location.hostname.endsWith('claudeusercontent.com')) { navigator.serviceWorker.register('sw.js').catch(() => {}); const had = !!navigator.serviceWorker.controller; let once = false; navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !once && Date.now() - (+sessionStorage.swReload || 0) > 30000) { once = true; sessionStorage.swReload = Date.now(); location.reload(); } }); }
})();
}
