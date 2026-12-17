"""INSEE Filosofi 2021, carreaux 200 m -> un fichier par département, carreaux regroupés par commune.
Usage: python3 build_grid.py carreaux_200m_met.csv OUT_DIR
Chaque carreau : [lat*1e5, lon*1e5, ménages*10, % ménages en collectif]."""
import csv, json, os, re, sys
from collections import defaultdict
from pyproj import Transformer
src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
tr = Transformer.from_crs(3035, 4326, always_xy=True)
deps = defaultdict(lambda: defaultdict(list))
rx = re.compile(r'N(\d+)E(\d+)')
with open(src, newline='') as f:
    for r in csv.DictReader(f):
        men = float(r['men'] or 0)
        if men <= 0: continue
        n, e = map(int, rx.search(r['idcar_200m']).groups())
        lon, lat = tr.transform(e + 100, n + 100)
        coll = round(100 * float(r['men_coll'] or 0) / men)
        codes = r['lcog_geo'].split(',')
        for c in codes:  # cell shared by several communes: listed under each
            d = c[:3] if c.startswith('97') else c[:2]
            deps[d][c].append([round(lat * 1e5), round(lon * 1e5), round(men * 10 / len(codes)), coll])
for d, comms in deps.items():
    json.dump(comms, open(f'{out}/{d}.json', 'w'), separators=(',', ':'))
print(len(deps), 'départements', sum(len(v) for v in deps.values()), 'communes')
