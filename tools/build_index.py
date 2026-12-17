"""Index national pour le sélecteur : département -> circonscription -> commune (ou arrondissement).
Sources, toutes INSEE :
  - Code officiel géographique 2026 (v_commune_2026.csv, v_departement_2026.csv)
  - Populations de référence 2023 (donnees_communes.csv)
  - Contours simplifiés des circonscriptions législatives (2022)
  - Carroyage Filosofi 2021 (sortie de build_grid.py) : position des ménages
Une commune est rattachée aux circonscriptions où se trouvent ses ménages ; elle est « partagée »
si elle a plus de 9 000 habitants et qu'au moins 5 % de ses ménages sont dans une autre circonscription.
Usage: python3 build_index.py COG_DIR POP_CSV CIRCO_SHP GRID_DIR OUT_DIR"""
import csv, json, os, sys
from collections import defaultdict
import shapefile
from shapely.geometry import shape, Point
from shapely.strtree import STRtree
cog, popf, shp, gridd, out = sys.argv[1:6]
os.makedirs(out, exist_ok=True)
deps = {r['DEP']: r['LIBELLE'] for r in csv.DictReader(open(f'{cog}/v_departement_2026.csv', encoding='utf-8'))}
pop = {r['COM']: int(r['PMUN'] or 0) for r in csv.DictReader(open(popf, encoding='utf-8'), delimiter=';')}
units = defaultdict(list)
for r in csv.DictReader(open(f'{cog}/v_commune_2026.csv', encoding='utf-8')):
    if r['TYPECOM'] not in ('COM', 'ARM'): continue
    u = {'c': r['COM'], 'n': r['LIBELLE'], 'p': pop.get(r['COM'], 0)}
    if r['TYPECOM'] == 'ARM': u['parent'] = r['COMPARENT']
    units[r['DEP']].append(u)
R = shapefile.Reader(shp); circos = {}
for sr in R.shapeRecords():
    circos[sr.record[0]] = {'dep': sr.record[1], 'nom': sr.record[2], 'g': shape(sr.shape.__geo_interface__).buffer(0)}
ids = list(circos); tree = STRtree([circos[i]['g'] for i in ids])
def circo_of(lon, lat):
    p = Point(lon, lat)
    for i in tree.query(p):
        if circos[ids[i]]['g'].contains(p): return ids[i]
    return ids[tree.nearest(p)]
summary, nogrid = [], 0
for dep, us in sorted(units.items()):
    gf = f'{gridd}/{dep}.json'
    grid = json.load(open(gf)) if os.path.exists(gf) else {}
    parents = {u['parent'] for u in us if 'parent' in u}
    for u in us:
        cells = grid.get(u['c'], [])
        if u['c'] in parents:  # Paris, Lyon, Marseille : cumul des arrondissements (rattachement fait plus bas)
            cells = [c for v in us if v.get('parent') == u['c'] for c in grid.get(v['c'], [])]
            u['arr'] = True
        if not cells:
            nogrid += 1; u['ci'] = []; continue
        w = sum(c[2] for c in cells) or 1
        lat = sum(c[0] * c[2] for c in cells) / w / 1e5; lon = sum(c[1] * c[2] for c in cells) / w / 1e5
        u['xy'] = [round(lat, 5), round(lon, 5)]
        u['bb'] = [min(c[0] for c in cells) / 1e5, min(c[1] for c in cells) / 1e5, max(c[0] for c in cells) / 1e5, max(c[1] for c in cells) / 1e5]
        u['men'] = round(w / 10)
        by = defaultdict(float)
        for c in cells: by[circo_of(c[1] / 1e5, c[0] / 1e5)] += c[2]
        sh = sorted(([k, round(v / w, 3)] for k, v in by.items()), key=lambda x: -x[1])
        if u['p'] >= 9000 and len(sh) > 1 and sh[1][1] >= 0.05:
            u['ci'] = [k for k, s in sh if s >= 0.05]; u['parts'] = [[k, s] for k, s in sh if s >= 0.05]
        else:
            u['ci'] = [sh[0][0]]
    for u in us:  # une ville à arrondissements figure dans toutes les circonscriptions de ses arrondissements
        if u.get('arr'): u['ci'] = sorted({ci for v in us if v.get('parent') == u['c'] for ci in v['ci']}); u.pop('parts', None)
    dc = sorted(k for k, v in circos.items() if v['dep'] == dep)
    cj = []
    for ci in dc:
        g = circos[ci]['g'].simplify(0.002)
        polys = [g] if g.geom_type == 'Polygon' else list(g.geoms)
        cj.append({'id': ci, 'nom': circos[ci]['nom'], 'pop': sum(u['p'] for u in us if ci in u['ci'] and not u.get('arr')),
                   'g': [[[round(y, 4), round(x, 4)] for x, y in p.exterior.coords] for p in polys]})
    meta = {'code': dep, 'nom': deps.get(dep, dep), 'circos': len(dc), 'communes': sum(1 for u in us if 'parent' not in u)}
    json.dump({'meta': meta, 'circos': cj, 'units': us}, open(f'{out}/{dep}.json', 'w'), separators=(',', ':'), ensure_ascii=False)
    summary.append(meta)
json.dump(summary, open(f'{out}/departements.json', 'w'), separators=(',', ':'), ensure_ascii=False)
print(len(summary), 'départements ;', nogrid, 'communes sans ménage dans le carroyage (non rattachées)')
