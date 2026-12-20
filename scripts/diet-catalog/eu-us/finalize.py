"""Merge candidates -> final rows: apply reviewer fixes, re-check, dedupe, take quotas.

Usage: finalize.py <existing.jsonl> <work dir> <out.jsonl>
Reads from the work dir when present: restaurants.jsonl, off_cand.jsonl, usda_cand.jsonl,
fixes*.jsonl (one per reviewed barcode: {barcode, drop} or {barcode, name?, food_category?}).
"""
import collections
import glob
import json
import os
import re
import sys
from names import servings, unit_for
from rules import Deduper, check_row, gtin, key

NEAR = {'croatia', 'austria', 'italy', 'hungary'}
QUOTA = {'store_brand_eu': 6500, 'popular_eu': 5000, 'usa': 12000}
PER_BRAND = {'store_brand_eu': 500, 'popular_eu': 60, 'usa': 150}


def load(p):
    return [json.loads(l) for l in open(p)] if os.path.exists(p) else []


def main(existing, work, out):
    dd = Deduper(load(existing))
    fixes = {}
    for p in sorted(glob.glob(f'{work}/fixes*.jsonl')):
        for x in load(p):
            fixes.setdefault(gtin(x['barcode']) or x['barcode'], {}).update(x)
    off, usda = load(f'{work}/off_cand.jsonl'), load(f'{work}/usda_cand.jsonl')
    # English names first; then foods from countries next to Slovenia; then popularity.
    rank = lambda r: -(r['pop'] + 1) * (4 if r['english'] else 1) * (4 if r['region'] in NEAR else 2 if r['region'] in ('germany', 'europe') else 1)
    groups = [('restaurants', load(f'{work}/restaurants.jsonl')),
              ('slovenia', [r for r in off if r['tier'] == 0]),
              ('usa', usda),
              ('store_brand_eu', sorted((r for r in off if r['tier'] == 1), key=rank)),
              ('popular_eu', sorted((r for r in off if r['tier'] == 2), key=rank))]
    final, stats = [], collections.defaultdict(collections.Counter)
    for g, rows in groups:
        per = collections.Counter()
        for r in rows:
            st = stats[g]
            fx = fixes.get(gtin(r.get('barcode')) or r.get('barcode'), {})
            if fx.get('drop'):
                st['reviewer_drop'] += 1
                continue
            r.update({k: fx[k] for k in ('name', 'food_category', 'brand') if fx.get(k)})
            if fx.get('food_category') and 'tags' in r:  # the reviewer's class can change the unit
                u = unit_for(r['food_category'], r['tags'], r['name'], r['kcal'], r['protein_g'])
                if u != r['base_unit']:
                    r['base_unit'] = u
                    r['servings'] = servings(u, r['sq'], r['st'], r['pack'])
            if r.get('chain') and fx.get('name'):  # chain labels were corrected after the review
                r['name'] = re.sub(r'\((?:Lidl|Hofer|Aldi|Mercator|Spar|Kaufland|Eurospin|dm)\)', f"({r['chain']})", r['name'], count=1)
            r['name'] = re.sub(r'^(\w+) \(\1\)', r'\1', r['name'])  # 'Lidl (Lidl) Ham' -> 'Lidl Ham'
            r['reviewed'] = bool(fx)
            why = check_row(r) or dd.why(r)
            if why:
                st[why] += 1
                continue
            if per[r['brand']] >= PER_BRAND.get(g, 10**9):
                st['brand_cap'] += 1
                continue
            per[r['brand']] += 1
            dd.add(r)
            r['group'] = g
            final.append(r)
            st['KEPT'] += 1
            if st['KEPT'] >= QUOTA.get(g, 10**9):
                break
    with open(out, 'w') as f:
        for r in final:
            f.write(json.dumps(r, ensure_ascii=False) + '\n')
    for g, c in stats.items():
        print(g, dict(c))
    print('TOTAL', len(final))


if __name__ == '__main__':
    main(*sys.argv[1:4])
