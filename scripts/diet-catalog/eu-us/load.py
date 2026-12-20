"""Load final rows into public.foods + public.food_servings, tagged with an import batch.

The tag is an extra entry in foods.sources: {off, batch:<id>}. Nothing in the app reads
foods.sources, so no schema change is needed. Ids are uuid5(batch, barcode or name), so a
second run inserts nothing twice. Each chunk is one statement: foods and their servings land
together or not at all. An existing row is never changed (on conflict do nothing).

Usage: load.py <final.jsonl> <batch id> [--limit N]
Undo:  delete from public.foods where 'batch:<id>' = any(sources);   (servings cascade)
"""
import json
import sys
import urllib.error
import uuid
from db import q
from rules import check_row

CHUNK = 400


def main():
    path, batch = sys.argv[1], sys.argv[2]
    rows = [json.loads(l) for l in open(path)]
    if '--limit' in sys.argv:
        rows = rows[:int(sys.argv[sys.argv.index('--limit') + 1])]
    bad = [r['name'] for r in rows if check_row(r)]
    if bad:
        sys.exit(f'{len(bad)} rows fail check_row, e.g. {bad[:3]}')
    ns = uuid.uuid5(uuid.NAMESPACE_URL, 'overload-foods/' + batch)
    total = 0
    for i in range(0, len(rows), CHUNK):
        data = [dict(id=str(uuid.uuid5(ns, r.get('barcode') or r['name'])),
                     sources=[r['source'], 'batch:' + batch],
                     **{k: r.get(k) for k in ('name', 'food_category', 'base_unit', 'kcal', 'protein_g', 'carb_g', 'fat_g', 'fiber_g',
                                              'sugar_g', 'sat_fat_g', 'sodium_mg', 'brand', 'barcode', 'source', 'region', 'servings')})
                for r in rows[i:i + CHUNK]]
        body = json.dumps(data, ensure_ascii=False)
        assert '$foods$' not in body
        n = q(f"""with d as (
            select * from jsonb_to_recordset($foods${body}$foods$::jsonb) as x(id uuid, name text, food_category text, base_unit text,
              kcal numeric, protein_g numeric, carb_g numeric, fat_g numeric, fiber_g numeric, sugar_g numeric, sat_fat_g numeric,
              sodium_mg numeric, brand text, barcode text, source text, sources text[], region text, servings jsonb)
          ), ins as (
            insert into public.foods (id, name, food_category, base_unit, kcal, protein_g, carb_g, fat_g, fiber_g, sugar_g, sat_fat_g,
              sodium_mg, brand, barcode, source, sources, region, created_by, last_verified_at)
            select id, name, food_category, base_unit, kcal, protein_g, carb_g, fat_g, fiber_g, sugar_g, sat_fat_g,
              sodium_mg, brand, barcode, source, sources, region, null, null from d
            on conflict do nothing returning id, source
          ), s as (
            insert into public.food_servings (food_id, label, grams, is_default, source, seq)
            select ins.id, v.label, v.grams, v.is_default, ins.source, v.seq
            from ins join d using (id), jsonb_to_recordset(d.servings) as v(label text, grams numeric, is_default boolean, seq int)
            returning 1
          ) select (select count(*) from ins) foods, (select count(*) from s) servings""")
        total += n[0]['foods']
        print(f"{i + len(data)}/{len(rows)} inserted {n[0]['foods']} foods {n[0]['servings']} servings", flush=True)
    print('TOTAL inserted', total)


if __name__ == '__main__':
    try:
        main()
    except urllib.error.HTTPError as e:
        sys.exit(f'HTTP {e.code}: {e.read()[:800]}')
