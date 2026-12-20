"""Open Food Facts food.parquet -> a small DuckDB table `p`: only products that have kcal and all
three macros, with per-100 values as plain columns. The build scripts read this table.
Usage: slim_off.py <food.parquet> <off.duckdb>
"""
import sys
import duckdb
c=duckdb.connect(sys.argv[2]); c.execute("set preserve_insertion_order=false")
N=lambda n:f"list_filter(nutriments, lambda x: x.name='{n}')[1].\"100g\""
c.execute(f"""create or replace table p as select * from (select code,product_name,brands,brands_tags,stores,stores_tags,lang,countries_tags,categories_tags,main_countries_tags,
 serving_size,serving_quantity,quantity,nutrition_data_per,coalesce(unique_scans_n,0) scans,completeness,last_modified_t,data_quality_errors_tags dqe,labels_tags,obsolete,no_nutrition_data,
 {N('energy-kcal')} kcal,{N('energy-kj')} kj,{N('energy')} energy,{N('proteins')} p,{N('carbohydrates')} carb,{N('fat')} fat,{N('fiber')} fib,{N('sugars')} sug,{N('saturated-fat')} sat,{N('salt')} salt,{N('sodium')} na,{N('polyols')} polyols,{N('alcohol')} alcohol
 from read_parquet('{sys.argv[1]}')) where p is not null and carb is not null and fat is not null and kcal is not null""")
print(c.sql('select count(*) from p').fetchall()[0][0])
