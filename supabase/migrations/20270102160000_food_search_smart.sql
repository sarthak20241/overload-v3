-- Smarter search for the "Add food" screen.
--
-- WHY. From the searches people stopped on (45 days to 2027-01-02):
--   * one word the catalog does not know gave an empty list ("gobhi paratha",
--     "chicken briyani", "homemade plum cake"), because every word had to match;
--   * a spelling we do not store did the same, or matched a wrong food
--     ("briyani" gave Brie cheese);
--   * French and Slovenian packets stood between an Indian user and "roti";
--   * the rows came back with no portions, so the app showed "100 g" for a
--     banana, although 59,745 of 59,818 foods have portions.
--
-- WHAT. A new function, search_foods_smart. search_foods_ranked stays as it is:
-- Drona's food log uses it, and older app versions call it.
--   1. Each word also looks for its other spellings and names (food_search_words),
--      and a word with a typing mistake is corrected (food_vocabulary).
--   2. Foods with every word come first (is_close = false). Only when there are
--      fewer than 5 of them, near misses follow, marked is_close = true: a food
--      that has most of the words, or a word we could only guess.
--   3. Order: how well the words fit, then plain foods before packets, foods
--      this person logs, foods from their country.
--   4. The portions come back with the food, in one trip.
--
-- It runs as its owner, like search_foods_ranked (20261221150000), so it holds
-- the owner rule of `foods` itself: shared foods, or mine. Every value goes into
-- the dynamic SQL through %L. Keep it so.
--
-- Check: supabase/migrations/checks/food_search_smart.check.ts
-- Undo: drop function search_foods_smart; drop materialized view food_vocabulary;
--       drop table food_search_words; select cron.unschedule('food-vocabulary').

-- "chiken" is one letter from "chicken" and two from "chikki".
create extension if not exists fuzzystrmatch with schema extensions;

-- 1) Other spellings and names of one food word. To add one:
--      select public.add_food_search_words('biryani briyani biriyani');
create table if not exists public.food_search_words (
  word  text primary key,
  means text[] not null
);
alter table public.food_search_words enable row level security;
revoke all on public.food_search_words from public, anon, authenticated;

-- One group: every word in it finds the others.
create or replace function public.add_food_search_words(words text)
returns void language sql set search_path = public, pg_temp as $$
  with g as (select distinct w from regexp_split_to_table(lower(btrim(words)), '\s+') w where w <> '')
  insert into public.food_search_words as t (word, means)
  select a.w, array_agg(b.w order by b.w) from g a join g b on b.w <> a.w group by a.w
  on conflict (word) do update
    set means = (select array_agg(distinct m order by m) from unnest(t.means || excluded.means) m)
$$;
revoke all on function public.add_food_search_words(text) from public, anon, authenticated;

select public.add_food_search_words(g) from unnest(array[
  'biryani briyani biriyani biriani',
  'paratha parantha prantha paranta',
  'gobi gobhi cauliflower',
  'aloo alu aaloo potato',
  'bajra bhajra bajri',
  'roti chapati chapatti phulka',
  'dal daal dhal dahl',
  'chole chola cholle chhole',
  'chana channa chickpea garbanzo',
  'bhatura bhature bhatoora',
  'curd dahi',
  'yogurt yoghurt yogourt',
  'paneer panir',
  'milk doodh',
  'egg eggs anda',
  'rice chawal',
  'chai tea',
  'buttermilk chaas chaach',
  'khichdi khichri',
  'halwa halva',
  'ladoo laddu laddoo ladu',
  'palak spinach',
  'matar mattar mutter',
  'methi fenugreek',
  'bhindi okra',
  'baingan brinjal aubergine eggplant',
  'moong mung',
  'toor tur arhar',
  'chilla cheela chila',
  'idli idly',
  'sambar sambhar',
  'vada wada',
  'kebab kabab kabob',
  'pyaz pyaaz onion',
  'mooli radish',
  'gajar carrot',
  'sabzi sabji subzi',
  'khakhra khakra',
  'makhana foxnut',
  'jowar sorghum',
  'peanut groundnut',
  'cashew kaju',
  'almond badam',
  'raisin kishmish',
  'zucchini courgette',
  'shrimp prawn',
  'cilantro coriander dhania',
  'arugula rocket',
  'donut doughnut',
  'hummus houmous humus',
  'chowmein chowmin',
  'decaf decaff'
]) g;

-- 2) The words our shared foods use, and in how many names. A word nobody uses
-- is corrected from this list ("yogart" -> yogurt) before the search runs.
create materialized view if not exists public.food_vocabulary as
  select w as word, count(*)::int as n
  from public.foods f, lateral (
    select distinct t w from regexp_split_to_table(translate(f.search_text, $$'’$$, ''), '[^[:alpha:]]+') t) x
  where f.created_by is null and length(w) between 4 and 24
  group by w having count(*) >= 3;
create unique index if not exists food_vocabulary_word on public.food_vocabulary (word);
create index if not exists food_vocabulary_trgm on public.food_vocabulary using gin (word gin_trgm_ops);
revoke all on public.food_vocabulary from public, anon, authenticated;

-- New foods bring new words: made again every Sunday night.
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('food-vocabulary', '20 21 * * 0', 'refresh materialized view concurrently public.food_vocabulary');
  end if;
end $$;

-- 3) The search.
create or replace function public.search_foods_smart(q text, lim integer default 40, country text default null)
 returns table(id uuid, name text, brand text, food_category text, base_unit text,
   kcal numeric, protein_g numeric, carb_g numeric, fat_g numeric,
   fiber_g numeric, sugar_g numeric, sat_fat_g numeric, sodium_mg numeric,
   servings jsonb, is_close boolean)
 language plpgsql
 security definer
 set search_path = public, pg_temp
 set jit = off  -- compiling the query takes longer than running it
as $function$
declare
  uid     text := nullif(auth.jwt() ->> 'sub', '');  -- from the signed token, never an argument
  nq      text;             -- the words, one space between, no punctuation
  words   text[];
  v       jsonb := '[]';    -- [{i, t, k}]: word number, text to find, how much it counts
  alts    text[];
  a       text;
  w       text;
  i       int := 0;
  one     text;
  all_of  text := '';       -- every word is in the name
  near    text := '';       -- any word is in the name, or almost
  home    text;
  heads   text[];           -- what the first part of a name can be: "milk" in "Milk, whole"
  hits    int;
  guess   text;
  guess_n int;
  n_lim   int := greatest(1, least(coalesce(lim, 40), 60));
  foreign_regions constant text[] := array['france','germany','slovenia','italy','austria','spain','hungary','croatia',
    'greece','belgium','romania','netherlands','bulgaria','poland','czech-republic','czechia','portugal','lithuania','denmark',
    'finland','sweden','slovakia','cyprus','estonia','malta','latvia','luxembourg'];
begin
  nq := btrim(regexp_replace(translate(public.immutable_unaccent(lower(left(coalesce(q, ''), 120))), $p$'’`$p$, ''), '[^[:alnum:]%]+', ' ', 'g'));
  nq := regexp_replace(nq, '\m7 up\M', '7up');
  if nq = '' then return; end if;

  -- Small words ("gajar ka halwa") and single letters only count when there is
  -- nothing else. A number counts ("5 star"): the app takes an amount out
  -- before it asks (lib/foodQuery.ts). "eggs" looks for "egg".
  select array_agg(x.t order by x.o) into words from (
    select case when length(t) > 4 and t ~ '[^s]s$' and t !~ '(us|is)$' then left(t, -1) else t end t, o
    from regexp_split_to_table(nq, ' ') with ordinality s(t, o)
    where nq !~ ' ' or ((length(t) >= 2 or t ~ '[0-9]') and t not in ('ka','ki','ke','of','the','an','and','with','in','my','some'))
    order by o limit 6) x;
  if words is null then return; end if;

  heads := array[nq, array_to_string(words, ' ')];

  home := case upper(coalesce(country, ''))
    when 'IN' then 'india' when 'US' then 'usa' when 'GB' then 'uk' when 'DE' then 'germany' when 'FR' then 'france'
    when 'IT' then 'italy' when 'ES' then 'spain' when 'AT' then 'austria' when 'SI' then 'slovenia' when 'HU' then 'hungary'
    when 'HR' then 'croatia' when 'IE' then 'ireland' when 'GR' then 'greece' when 'BE' then 'belgium' when 'RO' then 'romania'
    when 'NL' then 'netherlands' when 'BG' then 'bulgaria' when 'PL' then 'poland' when 'CA' then 'canada' when 'AU' then 'australia'
    when 'PT' then 'portugal' else '' end;

  perform set_config('pg_trgm.similarity_threshold', '0.25', true);

  foreach w in array words loop
    i := i + 1;
    select array[w] || coalesce((select means from public.food_search_words where word = w), '{}') into alts;
    if w ~ '^[a-z]{3,}s$' then alts := alts || (left(w, -1) || '''s'); end if;  -- "lays" is Lay's
    -- Typed with its apostrophe ("o'ats"): names keep theirs.
    select alts || array_agg(x.t) into alts from (
      select distinct t from regexp_split_to_table(translate(public.immutable_unaccent(lower(left(q, 120))), '’`', $p$''$p$), '[^[:alnum:]'']+') t
      where strpos(t, '''') > 0 and replace(t, '''', '') = w and t <> all(alts)) x;

    -- A word hardly any food has, next to one that many have: a typing mistake.
    guess := null;
    if length(w) >= 4 and cardinality(alts) <= 2 then
      execute format('select count(*) from (select 1 from public.foods f where f.search_text like %L limit 200) z',
                     '%' || replace(replace(w, '\', '\\'), '%', '\%') || '%') into hits;
      if hits < 200 then
        select c.word, c.n into guess, guess_n from (
          select fv.word, fv.n, extensions.levenshtein_less_equal(w, fv.word, 2) d
          from public.food_vocabulary fv where fv.word % w and abs(length(fv.word) - length(w)) <= 2) c
        where c.d between 1 and case when length(w) <= 5 then 1 else 2 end and c.n > hits * 50
        order by c.d, c.n desc limit 1;
      end if;
      -- Sure of it: search for it as if it was typed. Else it is a near miss.
      if length(w) >= 5 and guess_n >= 100 then alts := alts || guess; guess := null; end if;
    end if;

    if length(w) > 2 then heads := heads || alts || (w || 's'); end if;
    one := '';
    foreach a in array alts loop
      v := v || jsonb_build_object('i', i, 't', replace(a, '''', ''), 'k', case when a = w then 1 else 0.95 end);
      a := replace(replace(replace(a, '\', '\\'), '%', '\%'), '_', '\_');
      -- One letter: the start of the name. Two: the start of a word. Anywhere
      -- would be every food.
      one := one || case when one = '' then '' else ' or ' end || case
        when length(a) = 1 and a !~ '[0-9]' then format('f.search_text like %L', a || '%')
        when length(a) <= 2
        then format('f.search_text like %L or f.search_text like %L', a || '%', '% ' || a || '%')
        else format('f.search_text like %L', '%' || a || '%') end;
    end loop;
    all_of := all_of || case when i = 1 then '' else ' and ' end || '(' || one || ')';
    -- "as it is whey": "is" alone is no near miss.
    if length(w) > 2 or length(nq) <= 2 then
      if guess is not null then
        v := v || jsonb_build_object('i', i, 't', guess, 'k', 0.7);
        one := one || format(' or f.search_text like %L', '%' || guess || '%');
      end if;
      near := near || case when near = '' then '' else ' or ' end || one;
    end if;
  end loop;

  if near = '' then near := 'false'; end if;

  return query execute format($q$
    with v as materialized (
      select (e->>'i')::int i, e->>'t' t, (e->>'k')::real k from jsonb_array_elements(%L::jsonb) e
    ),
    mine as materialized (
      select me.food_id, count(*) n from public.meal_entries me join public.meals m on m.id = me.meal_id
      where m.user_id = %L and me.food_id is not null group by 1
    ),
    full_hit as materialized (
      select f.id, f.name, f.brand, f.source, f.region, f.rank_boost, f.search_text s
      from public.foods f where (f.created_by is null or f.created_by = %L) and (%s)
    ),
    hit as (
      select h.*, false c from full_hit h
      union all
      select f.id, f.name, f.brand, f.source, f.region, f.rank_boost, f.search_text, true
      from public.foods f
      where (select count(*) from (select 1 from full_hit limit 5) z) < 5
        and (f.created_by is null or f.created_by = %L) and (%s)
        and not exists (select 1 from full_hit h where h.id = f.id)
    ),
    txt as materialized (
      select h.*, ' ' || btrim(replace(replace(translate(h.s, $p$,.;:()[]/\-_&+"!*|'’$p$, repeat(' ', 18)), '  ', ' '), '  ', ' ')) || ' ' p
      from hit h
    ),
    fit as (
      -- Each word at its best: a whole word, the start of one, or inside one.
      select id, avg(b) fit, min(b) worst from (
        select x.id, v.i, max(v.k * case
          when strpos(x.p, ' ' || v.t || ' ') > 0 or strpos(x.p, ' ' || v.t || 's ') > 0 then 1.0
          when strpos(x.p, ' ' || v.t) > 0 then 0.8
          when strpos(x.p, v.t) > 0 then case when length(v.t) <= 3 then 0.1 else 0.45 end
          else 0 end) b
        from txt x cross join v group by x.id, v.i) y
      group by id
    ),
    -- The cheap part of the order for every food, the rest for the best 250.
    pre as (
      select x.*, length(x.name) len, u.n mine_n,
        fit.fit
        -- The name is the words and little else.
        + 0.30 * least(1, %s::real / greatest(1, length(x.p) - length(replace(x.p, ' ', '')) - 1))
        + case when x.p = ' ' || %L || ' ' then 0.35 else 0 end
        -- "Milk, whole" is milk. "Milk cake" is cake.
        + case when split_part(x.s, ',', 1) = any(%L::text[]) or btrim(split_part(x.s, '/', 1)) = any(%L::text[])
                 then 0.25 * case when x.c then fit.fit else fit.worst end
               when x.p like ' ' || %L || '%%' then 0.08 else 0 end
        -- The words stand together ("cheese burger", "cheeseburger").
        + case when %s > 1 and (strpos(x.p, ' ' || %L) > 0 or strpos(x.p, ' ' || %L) > 0) then 0.15 else 0 end
        + case when x.brand is null then 0.10 else 0 end
        + case when x.source = 'curated' then 0.12 else 0 end
        + case when split_part(x.s, ',', 1) = any(%L::text[]) then coalesce(x.rank_boost, 0) * 0.50 else 0 end
        + least(ln(1 + coalesce(l.logs, 0)) * 0.08, 0.25)
        + case when u.n >= 2 then 0.35 when u.n = 1 then 0.20 else 0 end
        + case when x.region = %L then 0.15 when x.region = any(%L::text[]) then -0.35 when x.region = 'india' then -0.08 else 0 end
        as score
      from txt x join fit on fit.id = x.id
      left join public.food_log_stats l on l.food_id = x.id
      left join mine u on u.food_id = x.id
      where case when x.c then fit.fit >= case when %s = 1 then 0.38 else 0.45 end else fit.worst > 0.1 end
      order by x.c, score desc limit 250
    ),
    top as (
      select id, c, len, name, pre.score
        -- A food with a real portion ("1 egg") is easier to log than "100 g".
        + case when exists (select 1 from public.food_servings s where s.food_id = pre.id and s.grams <> 100) then 0.03 else 0 end
        -- The everyday form first, the special ones after, unless they were asked for.
        + case when s ~ ', (raw|whole|plain|cooked|boiled|brewed|white|nfs)(,|$)' then 0.08 else 0 end
        - case when s ~ '(fried|coated|flavou?red|dried|decaffeinated|frozen|takeaway|retail|babyfood|infant|substitute|imitation|sheeps|goats)'
                and %L !~ '(fried|coated|flavou?red|dried|decaf|frozen|takeaway|retail|baby|infant|substitute|imitation|sheep|goat)' then 0.10 else 0 end
        as score
      from pre
      order by c, score desc, len, name
      limit %s
    )
    select f.id, f.name, f.brand, f.food_category, f.base_unit, f.kcal, f.protein_g, f.carb_g, f.fat_g,
           f.fiber_g, f.sugar_g, f.sat_fat_g, f.sodium_mg,
           coalesce((select jsonb_agg(jsonb_build_object('label', s.label, 'grams', s.grams, 'is_default', s.is_default) order by s.seq, s.label)
                     from public.food_servings s where s.food_id = f.id), '[]'::jsonb),
           t.c
    from (select t.*, row_number() over (partition by t.c order by t.score desc, t.len) r from top t) t
    join public.foods f on f.id = t.id
    where not t.c or t.r <= 12  -- a few near misses help, a long list of them does not
    order by t.c, t.score desc, t.len, f.name
  $q$,
    v, uid, uid, all_of, uid, near,
    array_length(words, 1), nq,
    heads, heads, array_to_string(words, ' '),
    array_length(words, 1), nq, replace(nq, ' ', ''),
    heads,
    home, foreign_regions,
    array_length(words, 1),
    nq, n_lim);
end
$function$;

revoke all on function public.search_foods_smart(text, integer, text) from public;
grant execute on function public.search_foods_smart(text, integer, text) to anon, authenticated, service_role;
