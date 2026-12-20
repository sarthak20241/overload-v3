-- Food search uses its index for an app user.
--
-- WHY. `foods` has a row rule ("foods read global or own"). Postgres must apply
-- that rule before any test that could leak a row, and LIKE and <% are not
-- marked as safe. So for an app user the name match could not go to the trigram
-- index (foods_search_text_trgm): every search read all 59,811 foods.
-- Measured on live 2026-12-20, same words, same rows, same order:
--   as an app user  396 to 437 ms for every word
--   without the row rule, with the owner test below  15 to 39 ms for most
--   words, 116 ms for "milk" and "rice"
--   16 more words, one run each, as the person with the most logged food:
--   middle value 437 ms before, 56 ms after
--
-- WHAT. search_foods_ranked runs as its owner (security definer) and applies
-- the same rule itself: no owner, or mine. The body is 0107's, with two changes:
-- the header and the owner test. The meals read already names the caller
-- (m.user_id), so only the caller's own meals lift a food.
--
-- NOT CHANGED:
--   * name, arguments, columns and grants (create or replace keeps the grants),
--     so every app version works;
--   * search_foods_ranked_with_servings (0083). It still runs as the caller, so
--     the row rule on food_servings still guards the servings. That costs under
--     1 ms for 30 foods.
--
-- ONE DIFFERENCE: the service role used to skip the row rule and could get a
-- person's own food. Now a call with no person gets shared foods only. There
-- are no owned foods today.
--
-- Every value goes into the dynamic SQL through %L. Keep it so: this function
-- runs past the row rules.
--
-- Check: supabase/migrations/checks/search_foods_index.check.ts
--
-- Applied to live 2026-12-20. Still slow there: "milk" with no person (436 ms).
-- It matches 6,166 foods, so the planner picks a full read.

create or replace function public.search_foods_ranked(q text, lim integer default 40)
 returns table(id uuid, name text, brand text, food_category text, base_unit text, kcal numeric, protein_g numeric, carb_g numeric, fat_g numeric, fiber_g numeric, sugar_g numeric, sat_fat_g numeric, sodium_mg numeric)
 language plpgsql
 security definer
 set search_path = public, pg_temp
as $function$
declare
  nq    text;
  pat   text;
  words text[];
  conds text := '';
  w     text;
  we    text;
  i     int  := 0;
  uid   text;
begin
  nq := public.immutable_unaccent(lower(btrim(coalesce(q, ''))));
  if nq = '' then
    return;
  end if;
  pat := replace(replace(replace(nq, '\', '\\'), '%', '\%'), '_', '\_');

  -- Clerk user id when called with a user JWT; null for service/anon callers.
  -- It comes from the signed token, never from an argument.
  uid := coalesce(nullif(auth.jwt() ->> 'sub', ''), null);

  select coalesce(array_agg(t), '{}') into words
  from (
    select t from regexp_split_to_table(nq, '\s+') t
    where length(t) >= 2
    limit 5
  ) s;

  perform set_config('pg_trgm.word_similarity_threshold', '0.4', true);

  if coalesce(array_length(words, 1), 0) = 0 then
    conds := format('f.search_text like %L escape ''\''', '%' || pat || '%');
  else
    foreach w in array words loop
      i := i + 1;
      we := replace(replace(replace(w, '\', '\\'), '%', '\%'), '_', '\_');
      if i > 1 then conds := conds || ' and '; end if;
      conds := conds || format(
        '(f.search_text like %L escape ''\'' or %L <%% f.search_text)',
        '%' || we || '%', w);
    end loop;
  end if;

  return query execute format($q$
    with user_foods as (
      select me.food_id, count(*) as n
      from public.meal_entries me
      join public.meals m on m.id = me.meal_id
      where %L is not null and m.user_id = %L and me.food_id is not null
      group by me.food_id
      having count(*) >= 2
    )
    select f.id, f.name, f.brand, f.food_category, f.base_unit,
           f.kcal, f.protein_g, f.carb_g, f.fat_g,
           f.fiber_g, f.sugar_g, f.sat_fat_g, f.sodium_mg
    from public.foods f
    left join public.food_log_stats fls on fls.food_id = f.id
    left join user_foods uf on uf.food_id = f.id
    where (f.created_by is null or f.created_by = %L)
      and (%s)
    order by
      (case
         when f.search_text = %L                  then 0
         -- A food THIS user logs repeatedly rides in the prefix tier, so
         -- "Toned Milk" can be found by typing "milk".
         when uf.food_id is not null              then 1
         when f.search_text like %L escape '\'    then 1
         when f.search_text like %L escape '\'    then 2
         else 3
       end),
      ( word_similarity(%L, f.search_text)
        + (case when uf.food_id is not null then 0.30 else 0 end)
        + f.rank_boost * 0.15
        + least(ln(1 + coalesce(fls.logs, 0)) * 0.04, 0.20)
      ) desc,
      length(f.name),
      f.name
    limit %s
  $q$,
    uid, uid,
    uid,
    conds,
    nq,
    pat || '%',
    '%' || pat || '%',
    nq,
    greatest(1, least(lim, 60)));
end
$function$;
