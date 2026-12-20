"""Open Food Facts (ODbL, source='off') -> candidate rows for Slovenia and the EU.

Reads the slim DuckDB table made by slim_off.py. Tiers, best first:
  0 sold in Slovenia    1 store brands (Lidl, Hofer/Aldi, Spar, dm, Kaufland, Eurospin) in the EU
  2 popular products in the other EU countries
US-only rows are NOT taken from here: many hold per-serving numbers in the per-100 g
fields (Fairlife milk '120 kcal'), so the US comes from USDA Branded (build_usda.py).
Usage: build_off.py <off.duckdb> <english_vocab.json> <out.jsonl>
"""
import collections
import json
import re
import sys
import duckdb
from rules import check_row, fold, key
from names import CHAIN_OF, brand_of, category, nice, pack_size, servings, slug, strip_size, unit_for

EU = ['slovenia', 'croatia', 'austria', 'italy', 'hungary', 'germany', 'czech-republic', 'slovakia', 'poland', 'france', 'spain',
      'netherlands', 'belgium', 'ireland', 'romania', 'bulgaria', 'greece', 'portugal', 'denmark', 'sweden', 'finland',
      'luxembourg', 'estonia', 'latvia', 'lithuania', 'cyprus', 'malta']
EU_PREF = {c: i for i, c in enumerate(EU)}
BAD_CAT = re.compile(r'pet-food|non-food|baby-milk|infant-formula|open-beauty|dietary-supplement|cosmetic')
FOREIGN = re.compile(r'\b(con|di|alla|alle|allo|ai|al|aux|au|avec|mit|und|des|du|senza|sans|ohne|sin|y|per|et|la|le|les|das|der|z|s|iz|in olio|od)\b')


def gloss(tags, counts):
    """English type of food from the source's own category tags, most specific common one."""
    for t in reversed(tags or []):
        if t.startswith('en:') and counts.get(t, 0) >= 150 and re.fullmatch(r'en:[a-z\-]+', t):
            g = t[3:].replace('-', ' ')
            if len(g) > 32 or re.search(r'\b(and|products?|foods?|groceries|other|undefined|unknown|based|snacks|dairies|desserts|spreads|beverages|meals)\b', g):
                continue
            for a, b in ((r'ookies$', 'ookie'), (r'ies$', 'y'), (r'(tomato|potato)es$', r'\1'), (r'(?<=[a-z]{2}[^siu])s$', '')):
                if re.search(a, g):
                    return re.sub(a, b, g)
            return g
    return None


def main(db, vocab_path, out):
    con = duckdb.connect(db, read_only=True)
    # Normal energy band per food type: catches per-serving numbers and typos that still "add up".
    band = {t: (lo - max(25, 1.5 * (hi - lo)), hi + max(25, 1.5 * (hi - lo))) for t, lo, hi in con.execute('''
        select t, quantile_cont(kcal, 0.1), quantile_cont(kcal, 0.9)
        from (select unnest(categories_tags) t, kcal from p where kcal between 1 and 902) group by 1 having count(*) >= 100''').fetchall()}
    vocab = set(json.load(open(vocab_path)))
    counts = dict(con.execute('select t, count(*) from (select unnest(categories_tags) t from p) group by 1').fetchall())
    cur = con.execute('select * from p')
    cols = [d[0] for d in cur.description]
    stats, rows = collections.Counter(), []
    while batch := cur.fetchmany(50000):
        for tup in batch:
            d = dict(zip(cols, tup))
            countries = {c[3:] for c in d['countries_tags'] or [] if c.startswith('en:')}
            eu = sorted(countries & EU_PREF.keys(), key=EU_PREF.get)
            if not eu:
                continue
            si = 'slovenia' in countries
            bslugs = [slug(b) for b in d['brands_tags'] or []]
            store_brand = bool(eu) and any(b in CHAIN_OF or b in ('lidl', 'hofer', 'spar', 'mercator', 'tus', 'kaufland', 'eurospin') for b in bslugs)
            tier = 0 if si else 1 if store_brand else 2
            if d['scans'] < (0, 1, 8)[tier]:
                continue
            stats[f'seen_t{tier}'] += 1

            def drop(why):
                stats[f'drop_{why}'] += 1
            tags = d['categories_tags'] or []
            if d['obsolete'] or d['no_nutrition_data'] in (True, 'on', 'true'):
                drop('obsolete_or_no_data'); continue
            if any(re.search(r'nutrition|energy', e) for e in d['dqe'] or []):
                drop('source_flags_bad_nutrition'); continue
            if any(BAD_CAT.search(t) for t in tags):
                drop('not_food'); continue
            names = {}
            for n in d['product_name'] or []:
                if n['text'] and n['text'].strip():
                    names.setdefault(n['lang'], n['text'].strip())
            brand, chain = brand_of(d['brands'], hofer=bool(countries & {'slovenia', 'austria'}), code=d['code'])
            if not brand:
                drop('no_brand'); continue
            bt = set(key(brand).split()) | set(key(chain or '').split())

            def is_en(s):
                if FOREIGN.search(key(s)):
                    return False
                w = [t for t in key(s).split() if len(t) > 2 and not t.isdigit() and t not in bt]
                return bool(w) and sum(t in vocab for t in w) / len(w) >= 0.6
            main_name = names.get('main') or names.get(d['lang']) or ''
            en = names.get('en') if names.get('en') and is_en(names['en']) else main_name if is_en(main_name) else None
            local = names.get('sl') if si else None
            local = local or (names.get('hr') if si else None) or main_name
            if not (en or local):
                drop('no_name'); continue
            g = gloss(tags, counts)
            base = nice(en or local)
            if not en:
                if g and not {w.rstrip('s') for w in key(g).split()} & {w.rstrip('s') for w in key(base).split()}:
                    base = f'{base} ({g})'
                elif not g and tier != 0:
                    drop('no_english_meaning'); continue
            elif si and local and not is_en(local) and key(local) != key(en) and len(local) <= 45:
                base = f'{base} ({nice(local)})'
            if re.search(r'[^\x00-\u024f\u2010-\u2026€℮™®°]', base):
                drop('non_latin_name'); continue
            base = strip_size(re.sub(r'[™®℮]', '', base))
            # brand once, at the front
            rest = base
            for w in filter(None, (brand, chain)):
                rest = re.sub(rf'\s*\(?\b{re.escape(w)}\b\)?[\s,:\-–]*', ' ', rest, flags=re.I).strip(' ,:-–') or rest
            if key(rest) == key(brand) or len(key(rest)) < 3:
                if g:
                    rest = g
                else:
                    drop('name_is_only_brand'); continue
            label = f'{brand} ({chain})' if chain and fold(chain) not in fold(brand) else brand
            name = f'{label} {rest[:1].upper() + rest[1:]}'
            cat = category(tags, name)
            unit = unit_for(cat, tags, name, d['kcal'], d['p'])
            r1 = lambda v: None if v is None else round(float(v), 1)
            na = d['na'] if d['na'] is not None else d['salt'] / 2.5 if d['salt'] is not None else None
            try:
                sq = float(d['serving_quantity'] or 0)
            except ValueError:
                sq = 0
            row = dict(name=name, brand=brand, barcode=d['code'], source='off',
                       region='slovenia' if si else eu[0] if len(eu) < 3 else 'europe', food_category=cat, base_unit=unit,
                       kcal=round(d['kcal']), protein_g=r1(d['p']), carb_g=r1(d['carb']), fat_g=r1(d['fat']),
                       fiber_g=r1(d['fib']), sugar_g=r1(d['sug']), sat_fat_g=r1(d['sat']),
                       sodium_mg=None if na is None else round(na * 1000),
                       servings=servings(unit, sq, d['serving_size'], pack_size(d['quantity'])),
                       src=f"openfoodfacts.org/product/{d['code']}", pop=d['scans'], tier=tier,
                       carb_basis='net', kj=d['kj'], polyols_g=r1(d['polyols']),
                       tags=tags, pack=pack_size(d['quantity']), sq=sq, st=d['serving_size'], english=bool(en), chain=chain, gloss=g,
                       names={k: v for k, v in names.items() if k in ('main', 'sl', 'hr', 'en', 'de', 'it')} if si else None)
            # alcohol: OFF gives % vol; 1 ml alcohol = 0.789 g
            if d['alcohol']:
                row['alcohol_g'] = round(d['alcohol'] * 0.789, 1)
            why = check_row(row)
            b = next((band[t] for t in reversed(tags) if t in band), None)
            if not why and b and not b[0] <= row['kcal'] <= b[1]:
                why = 'energy_odd_for_food_type'
            if why:
                drop(why); continue
            stats[f'keep_t{tier}'] += 1
            rows.append(row)
    rows.sort(key=lambda r: (r['tier'], -r['pop'], r['name']))
    with open(out, 'w') as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + '\n')
    for k, v in sorted(stats.items()):
        print(k, v)


if __name__ == '__main__':
    main(*sys.argv[1:4])
