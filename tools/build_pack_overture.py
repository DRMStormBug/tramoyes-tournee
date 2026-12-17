"""Paquet « brut » d'une commune à partir d'Overture Maps (même format que celui que l'appli
fabrique elle-même depuis OpenStreetMap/Overpass). Sert de commune témoin hors connexion.
Usage: python3 build_pack_overture.py DATA_DIR CODE NOM OUT.json
DATA_DIR contient contour.geojson, seg.parquet, bld.parquet, div.parquet, infrastructure.parquet"""
import json, sys
import pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import shape
D, code, nom, out = sys.argv[1:5]
E = lambda v: round(v * 1e5)
c = shape(json.load(open(f'{D}/contour.geojson'))['geometry'])
zone = c.buffer(0.004)
KIND = {'primary':'main','secondary':'main','tertiary':'main','residential':'main','living_street':'main','unclassified':'main','pedestrian':'main','unknown':'service','service':'service','track':'track'}
streets = []
for r in pq.read_table(f'{D}/seg.parquet').to_pylist():
    if r['subtype'] != 'road' or r['class'] not in KIND: continue
    g = wkb.loads(r['geometry'])
    if not g.intersects(zone): continue
    streets.append({'n': (r['names'] or {}).get('primary') if r['names'] else None, 'k': KIND[r['class']], 'g': [v for x, y in g.coords for v in (E(y), E(x))]})
blds = []
for r in pq.read_table(f'{D}/bld.parquet').to_pylist():
    g = wkb.loads(r['geometry'])
    if g.geom_type != 'Polygon' or not zone.contains(g.centroid): continue
    g = g.simplify(0.00001)
    blds.append([v for x, y in g.exterior.coords[:-1] for v in (E(y), E(x))])
parking = []
for r in pq.read_table(f'{D}/infrastructure.parquet').to_pylist():
    if r['class'] != 'parking': continue
    p = wkb.loads(r['geometry']).centroid
    if zone.contains(p): parking.append([E(p.y), E(p.x), (r['names'] or {}).get('primary') if r['names'] else None])
places = []
for r in pq.read_table(f'{D}/div.parquet').to_pylist():
    p = wkb.loads(r['geometry'])
    if p.geom_type == 'Point': places.append([E(p.y), E(p.x), r['names']['primary'], r['class']])
rings = [[v for x, y in c.exterior.coords for v in (E(y), E(x))]]
json.dump({'code': code, 'nom': nom, 'src': 'Overture Maps (OpenStreetMap), décembre 2026', 'boundary': rings, 'streets': streets,
           'buildings': blds, 'parking': parking, 'places': places}, open(out, 'w'), separators=(',', ':'), ensure_ascii=False)
print(len(streets), 'voies', len(blds), 'bâtiments', len(parking), 'parkings', len(places), 'lieux-dits')
