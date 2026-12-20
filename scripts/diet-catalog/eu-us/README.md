# EU + US branded import

Adds branded foods for Slovenia, the EU and the US to `public.foods`. Values come only from
label data or a restaurant's own published table; nothing is estimated.

| Group | Numbers from | `source` |
|---|---|---|
| Slovenia, EU store brands (Lidl, Hofer/Aldi, Spar, dm, Kaufland, Eurospin), popular EU | Open Food Facts (ODbL) | `off` |
| US | USDA Branded Foods (CC0); Open Food Facts scan counts only choose which products | `usda` |
| Restaurants | the chain's own site or PDF, only where a weight is published | `web_verified` |

US rows are not taken from Open Food Facts: many of them hold per-serving numbers in the
per-100 g fields.

## Steps

```bash
pip install duckdb                       # in a venv
# inputs: OFF food.parquet (huggingface.co/datasets/openfoodfacts/product-database)
#         FoodData_Central_branded_food_csv_<date>.zip (fdc.nal.usda.gov/download-datasets)
python db.py work/existing.jsonl         # current catalog, for duplicate checks
python make_vocab.py work/existing.jsonl work/vocab.json
python slim_off.py <food.parquet> work/off.duckdb
python build_off.py work/off.duckdb work/vocab.json work/off_cand.jsonl
python build_usda.py <usda dir> work/off.duckdb work/usda_cand.jsonl
python finalize.py work/existing.jsonl work work/final.jsonl
python load.py work/final.jsonl <batch id>
VOYAGE_RPM=... npx tsx scripts/diet-catalog/backfill-food-embeddings.ts   # from the repo root
```

`vocab.json` is a list of English food words, used to tell English names from local ones.
`work/fixes*.jsonl` (optional, not in git) holds reviewer decisions per barcode: drop, rename or
new category. `usda_categories.py` maps USDA categories to the app's. US labels older than 2021
are left out.

## Rules (`rules.py`, the same for every source)

- kcal, protein, carbs and fat must all be present and possible; calories must match the macros
  within 8% (EU labels leave fibre out of carbs, US labels include it); kJ and kcal must agree.
- Energy must be normal for that type of food (`build_*.py`), which catches per-serving numbers.
- Duplicate if the barcode, the name, the same set of name words, or brand + similar name +
  same per-100 values already exist in the catalog or in this import.

## Undo a batch

```sql
delete from public.foods where 'batch:<batch id>' = any(sources);  -- servings go too
```
Diary entries keep their saved name and numbers (`food_id` becomes null).

## Batch `eu-us-2026-12-20`

27,693 rows loaded. After the load, 60 repeats were deleted: 32 read by hand (same product, a
different spelling or pack size) and 28 whose name differed only by a space or punctuation
(`squash` in `rules.py` now catches these before a load). 27,633 stay. Ids are fixed per barcode,
so loading the first `final.jsonl` again under this batch id would bring the 60 back.

Find repeats after a load: join the batch to the catalog on brand and equal per-100 values, and
read the pairs with `similarity(search_text, search_text) >= 0.6`. Many pairs are real flavours.
