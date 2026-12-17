"""Paquets bruts de toutes les communes d'un département, depuis Overture Maps (OpenStreetMap).
Même format que ce que l'appli fabrique via Overpass ; bâtiments réduits à leur centre pour la taille.
Le contour de chaque commune est le polygone Overture du même nom qui contient le centre des ménages INSEE.
Usage: python3 build_packs_dep.py OVERTURE_DIR INDEX_DEP.json OUT_DIR [--skip CODE,...]
OVERTURE_DIR contient darea.parquet, div.parquet, seg.parquet, infra.parquet, bld.parquet (emprise du département)."""
import json, os, re, sys, unicodedata
import pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import Point, box
from shapely.strtree import STRtree
D, idx, out = sys.argv[1:4]
skip = set(sys.argv[sys.argv.index('--skip') + 1].split(',')) if '--skip' in sys.argv else set()
os.makedirs(out, exist_ok=True)
def norm(s):
    s = unicodedata.normalize('NFD', (s or '').lower().replace('’', "'"))
    return re.sub(r'[^a-z0-9]+', ' ', ''.join(c for c in s if unicodedata.category(c) != 'Mn')).strip()
E = lambda v: round(v * 1e5)
KIND = {'primary': 'main', 'secondary': 'main', 'tertiary': 'main', 'residential': 'main', 'living_street': 'main', 'unclassified': 'main', 'pedestrian': 'main', 'unknown': 'service', 'service': 'service', 'track': 'track'}

areas = [(norm(r['names']['primary']), wkb.loads(r['geometry']), r['subtype']) for r in pq.read_table(f'{D}/darea.parquet').to_pylist()
         if r['subtype'] in ('locality', 'localadmin') and r['class'] == 'land' and r['names']]
segs = [r for r in pq.read_table(f'{D}/seg.parquet', columns=['subtype', 'class', 'names', 'geometry']).to_pylist() if r['subtype'] == 'road' and r['class'] in KIND]
sg = [wkb.loads(r['geometry']) for r in segs]; st = STRtree(sg)
bc = [wkb.loads(r['geometry']).centroid for r in pq.read_table(f'{D}/bld.parquet', columns=['geometry']).to_pylist()]; bt = STRtree(bc)
pk = [(wkb.loads(r['geometry']).centroid, (r['names'] or {}).get('primary') if r['names'] else None) for r in pq.read_table(f'{D}/infra.parquet', columns=['class', 'names', 'geometry']).to_pylist() if r['class'] == 'parking']
pl = [(wkb.loads(r['geometry']), r['names']['primary'], r['class']) for r in pq.read_table(f'{D}/div.parquet', columns=['subtype', 'class', 'names', 'geometry']).to_pylist()
      if r['subtype'] in ('locality', 'neighborhood', 'microhood') and r['names'] and wkb.loads(r['geometry']).geom_type == 'Point']
units = json.load(open(idx))['units']
ok, miss = 0, []
for u in units:
    if u['c'] in skip or u.get('arr') or 'xy' not in u: continue
    pt = Point(u['xy'][1], u['xy'][0]); n = norm(u['n'])
    # « localadmin » peut être l'arrondissement (Bourg-en-Bresse, Belley…) : on préfère la commune (« locality »)
    # qui contient le centre des ménages ; homonymes voisins (Seyssel 01/74) écartés par ce même test
    cands = [(g, t) for nm, g, t in areas if nm == n and g.distance(pt) < 0.02]
    inside = [c for c in cands if c[0].contains(pt)]
    pool = [c for c in inside if c[1] == 'locality'] or inside or sorted(cands, key=lambda c: c[0].distance(pt))[:1]
    if not pool: miss.append(u['n']); continue
    poly = max(pool, key=lambda c: c[0].area)[0].buffer(0)
    zone = poly.buffer(0.0015)
    streets = [{'n': (segs[i]['names'] or {}).get('primary') if segs[i]['names'] else None, 'k': KIND[segs[i]['class']],
                'g': [v for x, y in sg[i].coords for v in (E(y), E(x))]} for i in st.query(zone) if sg[i].intersects(zone)]
    blds = [[E(bc[i].y), E(bc[i].x)] for i in bt.query(poly) if poly.contains(bc[i])]
    park = [[E(p.y), E(p.x), nm] for p, nm in pk if zone.contains(p)]
    places = [[E(p.y), E(p.x), nm, c] for p, nm, c in pl if poly.contains(p)]
    polys = [poly] if poly.geom_type == 'Polygon' else list(poly.geoms)
    rings = [[v for x, y in p.simplify(0.00003).exterior.coords for v in (E(y), E(x))] for p in polys]
    json.dump({'code': u['c'], 'nom': u['n'], 'src': 'Overture Maps (OpenStreetMap), décembre 2026', 'boundary': rings,
               'streets': streets, 'buildings': blds, 'parking': park, 'places': places},
              open(f'{out}/{u["c"]}.json', 'w'), separators=(',', ':'), ensure_ascii=False)
    ok += 1
print(ok, 'communes ;', len(miss), 'sans contour :', ', '.join(miss[:30]))
