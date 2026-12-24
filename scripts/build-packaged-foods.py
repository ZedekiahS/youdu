"""Build the packaged-food library from the pinned Open Food Facts subset.

python scripts/build-packaged-foods.py
No network access. Label values are never filled in or corrected: a product
whose identity, unit basis or numbers cannot be trusted is left out.
"""
import collections
import gzip
import hashlib
import json
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'data-source/openfoodfacts-zh.jsonl.gz'
PINNED = '8cfd63c860a0c762c74a34c081f8d4ede551a87fc9d5569c41aeb6d8ada65d21'
digest = hashlib.sha256(SOURCE.read_bytes()).hexdigest()
if digest != PINNED:
    raise ValueError('Open Food Facts subset differs from the audited snapshot; review before changing the version')
CJK = re.compile('[\u3400-\u9fff]')
KANA = re.compile('[\u3041-\u30fa]')
chars = {}
for line in (ROOT / 'scripts/vendor/opencc/TSCharacters.txt').read_text(encoding='utf-8').splitlines():
    if line and not line.startswith('#'):
        original, equivalents = line.split('\t')
        chars[original] = equivalents.split(' ')[0]


def simplified(text):
    return ''.join(chars.get(c, c) for c in text)


def number(text):
    try:
        return float(text)
    except ValueError:
        return None


def tidy(value):
    # The export stores float noise such as 1409.8000000000002.
    return None if value is None else float(f'{value:.6g}')


MILLILITRES = re.compile(r'\d\s*(ml|cl|dl|l)(?![a-z])|毫升|公升|\d\s*升', re.I)
GRAMS = re.compile(r'\d\s*(kg|g|公克|克|千克|公斤|斤)(?![a-z])', re.I)
# A bare number names no unit, so it says nothing about grams or millilitres.
BARE_NUMBER = re.compile(r'\d+(\.\d+)?')
# Names that may be a drink: without a printed quantity the label could be per
# 100 g or per 100 ml, and this project never assumes one from the other.
MAYBE_DRINK = re.compile(r'茶|奶|乳|汁|饮|可乐|可尔必思|咖啡|水$|拿铁|酒|露$|浆|汽水|苏打|优格|优酪|椰|饮料|雪碧|芬达|沙士|康普|汤$|醋$|生抽|老抽|酱油|油$|drink|juice|tea|milk|coffee|latte|soda|cola', re.I)
SOLID_FORM = re.compile(r'饼|糖$|糖果|软糖|奶糖|面包|吐司|蛋糕|酥|派$|卷|糕|冰淇淋|冰激凌|雪糕|冰棒|粉$|片$|干$|条$|棒$|月饼|酥饼|馒头|泡芙|巧克力|布丁|果冻|奶酪|起司|芝士|麻薯|沙琪玛|软糕|包$|面$|豆干|豆腐|茶叶蛋|鸡胸|曲奇|饼干')
SALTY = re.compile(r'酱|辣|椒|chil|sauce|料|腐乳|油|咸|汤|菜|盐|调味|汁|粉包|底料|味精|鸡精|干撒|榨菜|泡椒|萝卜|鱼露|豆豉|梅')
CATEGORIES = [  # first match wins; navigation groups only
    ('谷物与面食', r'(馒头|花卷|包子|叉烧包|奶黄包|豆沙包|饺|饺子|拌面|汤面|拉面|小面|刀削面|挂面|米线|粽|汤圆|饭|粥)$'),
    ('混合餐食', r'三明治|三文治|汉堡|披萨|饭团|沙拉$|便当'),
    ('汤与酱汁', r'酱$|酱（|剁椒|调料|底料|蘸料|腐乳|生抽|老抽|醋$|味精|鸡精|辣油|油辣子|油泼辣子|撒料|高汤|汤$|蚝油|咖喱块|料理包'),
    ('零食', r'辣条|魔芋爽|薯片|锅巴|瓜子|海苔|虾条|虾片|米饼|仙贝|爆米花|果冻|肉脯|牛肉干|猪肉干|肉干|凤爪|鸭脖|豆干|豆筋|山楂|果干|葡萄干|红枣|坚果|花生|核桃|腰果|杏仁|开心果|素肉|亲嘴烧|脆|蛋白棒|能量棒'),
    ('甜食', r'糖|巧克力|冰淇淋|冰激凌|雪糕|冰棒|布丁|蜂蜜|果酱|龟苓膏|凉粉$|仙草'),
    ('烘焙食品', r'饼|面包|吐司|蛋糕|酥$|派$|糕|沙琪玛|曲奇|蛋卷|泡芙|麻花|贝果|可颂|土司|月饼'),
    ('谷物与面食', r'面$|拉面|面条|米线|米粉|粉丝|螺蛳粉|酸辣粉|凉皮|饭|粥|麦片|燕麦|馒头|花卷|包$|包子|饺|馄饨|云吞|汤圆|粽|年糕|烧麦|手抓饼|米$|泡面|牛肉面|乌冬|青团|米糊|藜麦|藕粉'),
    ('加工肉', r'香肠|火腿|腊肠|腊肉|培根|午餐肉|红肠|肉松|热狗|卤'),
    ('禽肉', r'鸡|鸭|鹅'), ('牛肉', r'牛肉|牛腱|牛排'), ('猪肉', r'猪|排骨|红烧肉'),
    ('鱼虾贝类', r'鱼|虾|蟹|贝|海带|鱿|三文'), ('豆类', r'豆腐|豆皮|腐竹|黄豆|豆'),
    ('蛋奶', r'蛋|奶酪|芝士|起司|奶粉|酸奶|优格|牛奶|牛乳|纯奶|鲜乳|奶'),
    ('水果与果汁', r'果|梨|桃|芒|橙|莓|蕉'), ('蔬菜', r'菜|笋|菇|木耳|萝卜|玉米|薯|椒|瓜'),
]
# Reviewed by hand: the numbers cannot belong to the named food.
WRONG_LABEL = {'6970842020730'}  # fresh eggs at 46 kcal per 100 g
FIELDS = {'kcal': 'energy_100g', 'protein': 'proteins_100g', 'fat': 'fat_100g',
          'carbs': 'carbohydrates_100g', 'fiber': 'fiber_100g', 'sodium': 'sodium_100g'}

with gzip.open(SOURCE, 'rt', encoding='utf-8') as f:
    meta = json.loads(next(f))
    rows = [dict(zip(meta['columns'], json.loads(line))) for line in f]


def has_cjk(text):
    return bool(CJK.search(text))


def brand_of(row):
    parts = [b.strip() for b in row['brands'].split(',') if b.strip()]
    return next((b for b in parts if has_cjk(b)), parts[0] if parts else '')


# Brands that some volunteers wrote only inside the product name.
known_brands = {'老干妈'} | {b for b in map(brand_of, rows) if len(b) >= 2 and has_cjk(b)}
dropped = collections.Counter()
index, foods, seen = [], {}, set()
for row in sorted(rows, key=lambda r: (-len(r['quantity'].strip() and 'x'), r['last_modified_datetime'], r['code']), reverse=False):
    name = re.sub(r'\s+', ' ', row['product_name']).strip(' -|,，')
    plain, brand = simplified(name), brand_of(row)
    raw = {k: number(row[c]) for k, c in FIELDS.items()}
    if any(raw[k] is None or raw[k] < 0 for k in ['kcal', 'protein', 'fat', 'carbs', 'sodium']):
        dropped['标签五项不全'] += 1
        continue
    if not brand and not any(simplified(b) in plain for b in known_brands):
        dropped['品牌不明'] += 1
        continue
    if not name or len(CJK.findall(name + brand)) < 2 or KANA.search(name) or len(name) > 60 or (simplified(brand) == plain):
        dropped['名称不足以识别'] += 1
        continue
    if row['code'] in WRONG_LABEL:
        dropped['数值与食品明显不符'] += 1
        continue
    quantity, tags = row['quantity'].strip(), row['categories_tags']
    drinkish = MAYBE_DRINK.search(plain) and not SOLID_FORM.search(plain) or 'en:beverages,' in tags + ','
    if MILLILITRES.search(quantity):
        unit = 'ml'
    elif GRAMS.search(quantity) or ((not quantity or BARE_NUMBER.fullmatch(quantity)) and not drinkish):
        unit = 'g'
    else:
        dropped['无法确定按克还是按毫升'] += 1
        continue
    kj, protein, fat, carbs, sodium = (raw[k] for k in ['kcal', 'protein', 'fat', 'carbs', 'sodium'])
    expected = 17 * protein + 37 * fat + 17 * carbs + 8 * (raw['fiber'] or 0)
    # China rounds each label value; beyond that a unit or a decimal was misread.
    if protein + fat + carbs > 101 or kj > 3780 or abs(kj - expected) > max(40, .12 * max(kj, expected)):
        dropped['能量与三大营养素对不上'] += 1
        continue
    if unit == 'g' and kj == 0 and not re.search('茶|水|代糖|盐', plain):
        dropped['数值全为零'] += 1
        continue
    if sodium > (.2 if unit == 'ml' and not SALTY.search(plain) else .5 if drinkish and not SALTY.search(plain) else 12 if SALTY.search(plain) else 3):
        dropped['钠含量不合理'] += 1
        continue
    identity = (re.sub(r'\W', '', simplified(brand) + plain).lower(), round(kj / 20), round(protein), round(fat), round(carbs))
    if identity in seen:
        dropped['同品牌同名同数值重复'] += 1
        continue
    seen.add(identity)
    code = row['code']
    title = name if not brand or simplified(brand).lower() in plain.lower() or not has_cjk(brand) and len(name) > 4 else f'{brand} {name}'
    kcal = kj / 4.184
    values = {}
    per = '每 100 毫升' if unit == 'ml' else '每 100 克'
    for key in FIELDS:
        value = raw[key]
        if value is None:
            values[key] = [None, 'missing', '标签或志愿者录入中没有这一项']
        elif key == 'kcal':
            values[key] = [tidy(round(kcal, 1)), 'reported' if value else 'reported-zero', f'录入值{per} {tidy(value):g} 千焦，按 4.184 折算为千卡']
        elif key == 'sodium':
            values[key] = [tidy(value * 1000), 'reported' if value else 'reported-zero', f'录入值{per} {tidy(value * 1000):g} 毫克']
        else:
            values[key] = [tidy(value), 'reported' if value else 'reported-zero', f'录入值{per} {tidy(value):g} 克']
    region = '大陆' if code.startswith('69') else '香港' if code.startswith('489') else '台湾'
    category = '饮料' if unit == 'ml' and not re.search('油|酱|醋|抽|汤', plain) else next(
        (c for c, p in CATEGORIES if re.search(p, plain)), '零食' if 'en:snacks' in tags else '混合餐食')
    index.append({'id': 'pack-' + code, 'sourceCode': code, 'name': title, 'originalName': row['product_name'],
                  'category': category, 'kcal': values['kcal'][0], **({'unit': 'ml'} if unit == 'ml' else {}),
                  'aliases': [a for a in dict.fromkeys([simplified(title), *(b.strip() for b in row['brands'].split(','))]) if a and a != title]})
    foods[code] = {'values': values, 'date': row['last_modified_datetime'][:10],
                   'url': 'https://world.openfoodfacts.org/product/' + code,
                   'description': ' · '.join(filter(None, [f'条形码 {code}（{region}注册前缀）', brand and f'品牌 {brand}', quantity and f'规格 {quantity}']))}
index.sort(key=lambda e: e['id'])
foods = dict(sorted(foods.items()))


def write(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')


out = ROOT / 'public/data/packaged'
out.mkdir(parents=True, exist_ok=True)
write(out / 'index.json', index)
write(out / 'foods.json', foods)
sha = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
write(out / 'manifest.json', {
    'sourceId': 'off-20261224', 'revisionPrefix': 'off-20261224', 'label': '包装标签',
    'dataset': 'Open Food Facts 商品数据库', 'organization': 'Open Food Facts（志愿者照包装录入）',
    'version': '2026-12-24 全量导出', 'checked': '2026-12-24',
    'sourceUrl': 'https://world.openfoodfacts.org/data',
    'downloadUrl': 'https://openfoodfacts-ds.s3.eu-west-3.amazonaws.com/en.openfoodfacts.org.products.csv.gz',
    'exportSha256': meta['exportSha256'], 'exportRowCount': meta['exportRowCount'], 'subsetSha256': digest,
    'license': 'Open Database License (ODbL) 1.0', 'licenseUrl': 'https://opendatacommons.org/licenses/odbl/1-0/',
    'attribution': '© Open Food Facts contributors。本库是其数据的筛选子集，同样按 ODbL 1.0 提供。',
    'region': '按条形码对应的商品；同名不同规格、不同批次的配方可能不同',
    'verification': '数值是志愿者照包装营养标签录入的，不是官方检测，也未逐件核对实物。只做了自动筛查：剔除了能量与三大营养素对不上、单位基准不明或钠含量不合理的条目。请以手上包装为准。',
    'identityNote': '条形码决定是哪一件商品。标签没有标示的项目保持缺失；中国标签通常不标膳食纤维。',
    'count': len(index), 'screenedOut': dict(dropped.most_common()), 'subsetCount': meta['count'],
    'missingFields': sum(v[0] is None for f in foods.values() for v in f['values'].values()),
    'indexSha256': sha(out / 'index.json'), 'foodsSha256': sha(out / 'foods.json'),
})
print(json.dumps({'foods': len(index), 'dropped': dict(dropped)}, ensure_ascii=False))
