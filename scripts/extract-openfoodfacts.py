"""Pin the Chinese-named packaged foods from the official Open Food Facts CSV export.

curl -s https://openfoodfacts-ds.s3.eu-west-3.amazonaws.com/en.openfoodfacts.org.products.csv.gz \
  | python scripts/extract-openfoodfacts.py YYYY-MM-DD

The export changes daily and is about 1.5 GB, so the repository keeps this raw,
unmodified subset (mainland, Hong Kong and Taiwan barcodes whose product name
or brand contains Chinese) with the SHA256 of the whole export it was taken from.
"""
import csv
import gzip
import hashlib
import json
import pathlib
import re
import sys
import zlib

ROOT = pathlib.Path(__file__).resolve().parents[1]
snapshot = sys.argv[1]
COLUMNS = ['code', 'last_modified_datetime', 'product_name', 'brands', 'quantity', 'categories_tags',
           'countries_tags', 'energy-kj_100g', 'energy-kcal_100g', 'energy_100g', 'proteins_100g',
           'fat_100g', 'carbohydrates_100g', 'fiber_100g', 'salt_100g', 'sodium_100g']
PREFIXES = re.compile(r'^(69\d{11}|489\d{10}|471\d{10})$')
CJK = re.compile('[\u4e00-\u9fff]')
digest = hashlib.sha256()


def lines():
    inflate, tail = zlib.decompressobj(31), b''
    while chunk := sys.stdin.buffer.read(1 << 20):
        digest.update(chunk)
        parts = (tail + inflate.decompress(chunk)).split(b'\n')
        tail = parts.pop()
        yield from (p.decode('utf-8', 'replace').replace('\0', '') for p in parts)


csv.field_size_limit(10 ** 9)
reader = csv.reader(lines(), delimiter='\t', quoting=csv.QUOTE_NONE)
header = next(reader)
at = [header.index(c) for c in COLUMNS]
rows, total = [], 0
for row in reader:
    total += 1
    if len(row) != len(header):
        continue
    if PREFIXES.match(row[at[0]]) and CJK.search(row[at[2]] + row[at[3]]):
        rows.append([row[i] for i in at])
rows.sort()
meta = {'snapshot': snapshot, 'exportSha256': digest.hexdigest(), 'exportRowCount': total,
        'columns': COLUMNS, 'count': len(rows)}
target = ROOT / 'data-source/openfoodfacts-zh.jsonl.gz'
text = '\n'.join(json.dumps(r, ensure_ascii=False, separators=(',', ':')) for r in [meta, *rows]) + '\n'
target.write_bytes(gzip.compress(text.encode('utf-8'), 9, mtime=0))
print(json.dumps({**meta, 'columns': len(COLUMNS), 'bytes': target.stat().st_size}))
