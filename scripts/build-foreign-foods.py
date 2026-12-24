"""Build the two foreign dish libraries from pinned official files.

python scripts/build-foreign-foods.py
No network access. scripts/fndds-names.txt and scripts/mext-names.txt choose the
foods and hold this project's Chinese names; every number is copied from the
official record with the same code.
"""
import csv
import hashlib
import io
import json
import pathlib
import re
import xml.etree.ElementTree as ET
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
FNDDS = ROOT / 'data-source/usda-fndds-2021-2023.zip'
MEXT = ROOT / 'data-source/mext-2023-supplement.xlsx'
PINNED = {
    FNDDS: '5ccc25ec2777a8982fbb61378a42f415316173eb11e48c9a8ba4cb19f5a4f29c',
    MEXT: '0d5a77077dd6cd91cbc2e6e317b8b218a38728c409eed452f1c10635a0d3099c',
}
KEYS = ['kcal', 'protein', 'fat', 'carbs', 'fiber', 'sodium']


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


for path, pinned in PINNED.items():
    if sha(path) != pinned:
        raise ValueError(f'{path.name} differs from the audited release')


def selection(name):
    category = None
    for line in (ROOT / 'scripts' / name).read_text(encoding='utf-8').splitlines():
        if line.startswith('['):
            category = line.strip('[]')
        elif line and not line.startswith('#'):
            code, title, aliases = (part.strip() for part in line.split('|'))
            yield code, title, aliases.split(), category


def write(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')


def publish(directory, prefix, names, records, manifest):
    """records: code -> (original name, values, extra detail fields)"""
    index, foods = [], {}
    for code, title, aliases, category in selection(names):
        if code in foods:
            raise ValueError('Listed twice: ' + code)
        original, values, extra = records[code]
        if any(values[key][0] is None for key in KEYS[:4]):
            raise ValueError('Energy or a macronutrient is missing: ' + code)
        index.append({'id': f'{prefix}-{code}', 'sourceCode': code, 'name': title, 'originalName': original,
                      'category': category, 'kcal': values['kcal'][0], 'aliases': aliases})
        foods[code] = {'values': values, **extra}
    out = ROOT / 'public/data' / directory
    out.mkdir(parents=True, exist_ok=True)
    write(out / 'index.json', index)
    write(out / 'foods.json', foods)
    write(out / 'manifest.json', {
        **manifest, 'checked': '2026-12-24', 'count': len(index),
        'missingFields': sum(v[0] is None for f in foods.values() for v in f['values'].values()),
        'indexSha256': sha(out / 'index.json'), 'foodsSha256': sha(out / 'foods.json'),
    })
    print(directory, len(index))


# --- USDA FNDDS -------------------------------------------------------------
with zipfile.ZipFile(FNDDS) as z:
    def table(name):
        member = next(n for n in z.namelist() if n.endswith('/' + name) or n == name)
        return csv.DictReader(io.TextIOWrapper(z.open(member), encoding='utf-8-sig'))

    wanted = {code for code, *_ in selection('fndds-names.txt')}
    code_of = {r['fdc_id']: r['food_code'] for r in table('survey_fndds_food.csv') if r['food_code'] in wanted}
    names = {code_of[r['fdc_id']]: r['description'] for r in table('food.csv') if r['fdc_id'] in code_of}
    # In this release food_nutrient.nutrient_id holds the nutrient number (nutrient_nbr).
    numbers = {'208': 'kcal', '203': 'protein', '204': 'fat', '205': 'carbs', '291': 'fiber', '307': 'sodium'}
    units = {r['nutrient_nbr']: r['unit_name'] for r in table('nutrient.csv')}
    if any(units[n] != ('KCAL' if k == 'kcal' else 'MG' if k == 'sodium' else 'G') for n, k in numbers.items()):
        raise ValueError('FNDDS units changed')
    values = {code: {} for code in wanted}
    for r in table('food_nutrient.csv'):
        if r['fdc_id'] in code_of and r['nutrient_id'] in numbers:
            values[code_of[r['fdc_id']]][numbers[r['nutrient_id']]] = [
                float(r['amount']), 'estimated', 'USDA 按配方原料或参考食品推算，每 100 克']
    fdc = {code: fdc_id for fdc_id, code in code_of.items()}
publish('fndds', 'fndds', 'fndds-names.txt', {
    code: (names[code], {k: values[code][k] for k in KEYS}, {
        'description': f'FNDDS 编号 {code}',
        'url': f'https://fdc.nal.usda.gov/food-details/{fdc[code]}/nutrients'}) for code in wanted
}, {
    'sourceId': 'usda-fndds-2021-2023', 'revisionPrefix': 'fndds-2021-2023', 'label': '美国膳食调查库',
    'dataset': 'USDA FNDDS 2021–2023（膳食调查食品数据库）', 'organization': '美国农业部农业研究局（USDA ARS）',
    'version': '2024-10-31 发布', 'sourceUrl': 'https://fdc.nal.usda.gov/',
    'downloadUrl': 'https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_survey_food_csv_2024-10-31.zip',
    'sourceSha256': PINNED[FNDDS],
    'license': '公有领域（CC0 1.0）', 'licenseUrl': 'https://creativecommons.org/publicdomain/zero/1.0/',
    'region': '美国常见做法；中餐、日餐等是美国的版本，与原产地做法可能差很多',
    'verification': '美国农业部为全国膳食调查编制的数值，大多按典型配方推算，不是逐道菜检测。具体餐厅和做法会有出入。',
    'identityNote': '中文名是本项目所译，以英文原名和编号为准。',
})


# --- Japan MEXT -------------------------------------------------------------
NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
with zipfile.ZipFile(MEXT) as z:
    # Only direct runs: phonetic guides (rPh) repeat the text in kana.
    shared = [''.join(t.text or '' for t in [*si.findall('m:t', NS), *si.findall('m:r/m:t', NS)])
              for si in ET.fromstring(z.read('xl/sharedStrings.xml')).findall('m:si', NS)]
    sheet = ET.fromstring(z.read('xl/worksheets/sheet1.xml'))


def cells(row):
    found = {}
    for c in row.findall('m:c', NS):
        column = 0
        for letter in re.match('[A-Z]+', c.get('r')).group():
            column = column * 26 + ord(letter) - 64
        v = c.find('m:v', NS)
        if v is not None:
            found[column - 1] = shared[int(v.text)] if c.get('t') == 's' else v.text
    return found


COLUMNS = {'kcal': 6, 'protein': 9, 'fat': 12, 'carbs': 20, 'fiber': 18, 'sodium': 23}
rows = [cells(row) for row in sheet.iterfind('m:sheetData/m:row', NS)]
CODES = {'kcal': 'ENERC_KCAL', 'protein': 'PROT-', 'fat': 'FAT-', 'carbs': 'CHOCDF-', 'fiber': 'FIB-', 'sodium': 'NA'}
if not any(all(row.get(COLUMNS[k], '').strip() == CODES[k] for k in KEYS) for row in rows[:14]):
    raise ValueError('MEXT columns moved')


def mext_value(text):
    text = (text or '').strip()
    if text in ('', '-'):
        return [None, 'missing', '原表未测定（-）']
    if 'Tr' in text:
        return [0, 'estimated', f'原表标注微量（{text}），低于最小记载量，按 0 计']
    value = float(f"{float(text.strip('()†')):.6g}")
    if text.startswith('('):
        return [value, 'estimated', f'原表推算值 {text}，每 100 克']
    return [value, 'reported' if value else 'reported-zero', '原表数值，每 100 克']


mext = {}
for row in rows:
    code = row.get(1, '')
    if re.fullmatch(r'\d{5}', code):
        note = re.sub(r'\s+', ' ', row.get(61, '')).strip()
        mext[code] = (re.sub(r'\s+', ' ', row[3]).strip(), {k: mext_value(row.get(COLUMNS[k])) for k in KEYS},
                      {'description': f'食品编号 {code}' + (f' · 原表备注：{note}' if note else '')})
publish('mext', 'mext', 'mext-names.txt', mext, {
    'sourceId': 'mext-2023', 'revisionPrefix': 'mext-2023', 'label': '日本文部科学省',
    'dataset': '日本食品標準成分表（八訂）増補2023年', 'organization': '日本文部科学省',
    'version': '2026-03-27 更新文件', 'sourceUrl': 'https://www.mext.go.jp/a_menu/syokuhinseibun/mext_00001.html',
    'downloadUrl': 'https://www.mext.go.jp/content/20260327-mxt_kagsei-mext-000029402_02.xlsx',
    'sourceSha256': PINNED[MEXT],
    'license': '可自由利用，须注明出处', 'licenseUrl': 'https://www.mext.go.jp/a_menu/syokuhinseibun/mext_00001.html',
    'attribution': '日本食品標準成分表（八訂）増補2023年から引用',
    'region': '日本常见做法和市售品；中餐、西餐是日本的版本',
    'verification': '日本政府公布的标准成分表。熟菜一章多为按配方推算的值，逐项标注；具体店家和做法会有出入。',
    'identityNote': '中文名是本项目所译，以日文原名和食品编号为准。',
})
