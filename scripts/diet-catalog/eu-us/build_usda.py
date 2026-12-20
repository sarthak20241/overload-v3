"""USDA FoodData Central Branded Foods (CC0, source='usda') -> candidate US rows.

The numbers come from US labels (manufacturers send them to USDA). USDA has about 2 million
products and no popularity, so Open Food Facts scan counts (matched by barcode) only decide
WHICH products to take. Where both sources have the barcode and their numbers disagree, the
product is dropped: one of the two is out of date or wrong.
Usage: build_usda.py <usda csv dir> <off.duckdb> <out.jsonl>
"""
import collections
import glob
import json
import re
import sys
import duckdb
from rules import check_row, key
from names import brand_of, nice, servings, strip_size, unit_for
from usda_categories import usda_category

NUT = {1008: 'kcal', 1003: 'p', 1005: 'c', 1004: 'f', 1079: 'fib', 2000: 'sug', 1258: 'sat', 1093: 'na', 1086: 'polyols'}
NOT_FOOD = re.compile(r'pet food|baby|infant|vitamin|supplement|water$|alcohol', re.I)
NO_BRAND = re.compile(r'(?i)^(none|not a branded item|n/?a|no brand.*)$')
ALIAS = [(re.compile(a, re.I), b) for a, b in (
    (r"^kellogg.*", "Kellogg's"), (r'^wal-?mart.*', 'Walmart'), (r'^dr\.? ?pepper/.*', 'Dr Pepper'), (r'^general mills.*', 'General Mills'),
    (r'^nestl?e?.*usa.*|^nestl$', 'Nestle'), (r'^campbell soup.*', "Campbell's"), (r'^mars chocolate.*|^mars wrigley.*', 'Mars'),
    (r'^rag$', 'Ragu'), (r'^hagen-dazs$', 'Haagen-Dazs'))]
# USDA drops accented letters; these are the words it breaks
MEND = [(re.compile(a, re.I), b) for a, b in ((r'jalape?os?', 'Jalapeno'), (r'crme', 'Creme'), (r'pt(?= de| with)', 'Pate'),
        (r'nestl', 'Nestle'), (r'saut', 'Saute'), (r'pur', 'Puree'), (r'entre', 'Entree'))]


def squash(desc, brand):
    """USDA titles repeat themselves: 'CHEDDAR CHEESE, CHEDDAR' -> 'Cheddar Cheese'."""
    parts, out, seen = [x.strip() for x in desc.split(',')], [], set()
    for x in parts:
        t = set(key(x).split())
        if t and not t <= seen:
            out.append(x)
            seen |= t
    s = nice(', '.join(out))
    return re.sub(rf'^\W*{re.escape(brand)}\b[\s,:\-]*', '', s, flags=re.I).strip() or s


def main(folder, offdb, out):
    con = duckdb.connect()
    con.execute(f"attach '{offdb}' as o (read_only)")
    con.execute("create macro gt(x) as nullif(ltrim(regexp_replace(x, '[^0-9]', '', 'g'), '0'), '')")  # = rules.gtin
    f = lambda n: glob.glob(f'{folder}/**/{n}.csv', recursive=True)[0]
    con.execute(f"""create temp table b as
      with x as (select *, gt(gtin_upc) g from read_csv('{f('branded_food')}', all_varchar=true))
      select x.*, d.description from x join read_csv('{f('food')}', all_varchar=true) d using (fdc_id)
      where g is not null and coalesce(discontinued_date, '') = '' and modified_date >= '2021-01-01'
      qualify row_number() over (partition by g order by coalesce(available_date, modified_date) desc, try_cast(fdc_id as bigint) desc) = 1""")
    con.execute("create temp table os as select gt(code) g, max(scans) scans, arg_max(kcal, scans) okcal, arg_max(p, scans) op, arg_max(carb, scans) oc, arg_max(fat, scans) ofat, arg_max(last_modified_t, scans) t from o.p where list_contains(countries_tags, 'en:united-states') group by 1")
    print('usda products', con.execute('select count(*) from b').fetchone(), 'with scans', con.execute('select count(*) from b join os using (g) where scans > 0').fetchone())
    con.execute(f"""create temp table n as select fdc_id, {', '.join(f"max(amount) filter (where nutrient_id = {i}) {c}" for i, c in NUT.items())}
      from read_csv('{f('food_nutrient')}', types={{'fdc_id': 'VARCHAR', 'nutrient_id': 'INTEGER', 'amount': 'DOUBLE'}})
      where nutrient_id in ({','.join(map(str, NUT))}) and fdc_id in (select fdc_id from b join os using (g) where scans > 0) group by 1""")
    cur = con.execute("""select b.*, os.scans, okcal, op, oc, ofat, n.* exclude (fdc_id),
        quantile_cont(n.kcal, 0.1) over w q1, quantile_cont(n.kcal, 0.9) over w q9, count(*) over w cnt
      from b join n using (fdc_id) join os using (g) window w as (partition by branded_food_category)""")
    cols = [x[0] for x in cur.description]
    stats, rows = collections.Counter(), []
    for tup in cur.fetchall():
        d = dict(zip(cols, tup))

        def drop(w):
            stats['drop_' + w] += 1
        bc = d['branded_food_category'] or ''
        if NOT_FOOD.search(bc) or (d['market_country'] or 'United States') not in ('United States', 'US'):
            drop('not_food_or_market'); continue
        if any(d[x] is None for x in ('kcal', 'p', 'c', 'f')):
            drop('missing_macro'); continue
        if d['okcal'] is not None and (abs(d['okcal'] - d['kcal']) > max(12, 0.08 * d['kcal'])
                or any(abs(a - b) > max(1.5, 0.12 * b) for a, b in ((d['op'], d['p']), (d['oc'], d['c']), (d['ofat'], d['f'])))):
            drop('sources_disagree'); continue
        raw = next((b.strip() for b in (d['brand_name'], d['brand_owner']) if b and b.strip() and not NO_BRAND.match(b.strip())), None)
        for rx, b in ALIAS:
            raw = rx.sub(b, raw) if raw else raw
        brand, _ = brand_of(raw)
        if not brand:
            drop('no_brand'); continue
        rest = strip_size(squash(d['description'], brand))
        for rx, b in MEND:
            rest = rx.sub(b, rest)
        loose = r"[\W_]*".join(re.escape(w) for w in key(brand).split())  # brand again, any punctuation
        rest = re.sub(rf"\b{loose}(?:'s|s)?\b[\s,:\-]*", '', rest.replace("'", ''), flags=re.I).strip(' ,-&') if re.search(rf"\b{loose}\b", rest.replace("'", ''), re.I) else rest
        rest = re.sub(r'(?i)[\s,]+(?:carton|canister|each|plastic (?:bag|bottle|jar)|bag|jar|box|bottle|can|family size|value size)$', '', rest)
        if key(rest) == key(brand) or len(key(rest)) < 3:
            drop('name_is_only_brand'); continue
        name = f'{brand} {rest[:1].upper() + rest[1:]}'
        if len(name) > 110:
            drop('name_too_long'); continue
        cat = usda_category(bc, name)
        unit = 'ml' if (d['serving_size_unit'] or '').lower() in ('ml', 'mlt', 'milliliter') else 'g'
        if unit == 'ml' and d['kcal'] > 150 and not re.search(r'(?i)oil|syrup|sauce|dressing|cream|coconut|milk|marinade|vinegar', rest):
            unit = 'g'
        elif unit == 'g' and cat in ('beverage', 'dairy') and bc not in ('Cheese', 'Yogurt', 'Yogurt/Yogurt Substitutes'):
            unit = unit_for(cat, ['en:milks'] if bc.startswith(('Milk', 'Plant Based Milk')) else [], name, d['kcal'], d['p'])
        try:
            sq = float(d['serving_size'] or 0)
        except ValueError:
            sq = 0
        if sq < 10:  # a tiny serving makes the per-100 g number mostly rounding error
            drop('serving_too_small_to_scale'); continue
        pack = None
        hh = re.sub(r'\bONZ\b', 'oz', d['household_serving_fulltext'] or '', flags=re.I)
        r1 = lambda v: None if v is None else round(float(v), 1)
        row = dict(name=name, brand=brand, barcode=d['gtin_upc'], source='usda', region='usa', food_category=cat,
                   base_unit=unit, kcal=round(d['kcal']), protein_g=r1(d['p']), carb_g=r1(d['c']), fat_g=r1(d['f']),
                   fiber_g=r1(d['fib']), sugar_g=r1(d['sug']), sat_fat_g=r1(d['sat']),
                   sodium_mg=None if d['na'] is None else round(d['na']), servings=servings(unit, sq, hh or ''),
                   src=f"fdc.nal.usda.gov/food-details/{d['fdc_id']}", pop=d['scans'], tier=3, carb_basis='total',
                   polyols_g=r1(d['polyols']), english=True, usda_category=bc)
        why = check_row(row)
        pad = max(25, 1.5 * (d['q9'] - d['q1'])) if d['cnt'] >= 50 else 999
        if not why and not d['q1'] - pad <= row['kcal'] <= d['q9'] + pad:
            why = 'energy_odd_for_food_type'
        if why:
            drop(why); continue
        stats['keep'] += 1
        rows.append(row)
    rows.sort(key=lambda r: (-r['pop'], r['name']))
    with open(out, 'w') as fh:
        for r in rows:
            fh.write(json.dumps(r, ensure_ascii=False) + '\n')
    for k, v in sorted(stats.items()):
        print(k, v)


if __name__ == '__main__':
    main(*sys.argv[1:4])
