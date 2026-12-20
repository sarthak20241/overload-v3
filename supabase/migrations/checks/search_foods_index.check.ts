// Food search uses the trigram index for an app user (20261221150000), against
// a real Postgres (PGlite). Not in CI: it downloads PGlite. Run before applying
// the migration:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/search_foods_index.check.ts
//
// What it pins: an app user's search no longer reads the whole table; another
// person's own food (and its servings) never comes back, the caller's own does;
// only the caller's own meals lift a food; same rows in the same order, same
// columns and same rights as before.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";
import { pg_trgm } from "npm:@electric-sql/pglite@0.2.17/contrib/pg_trgm";

const read = (f: string) => Deno.readTextFile(new URL(`../${f}`, import.meta.url));
const OLD = await read("0107_history_escapes_prefix_tier.sql");
const SERVINGS = await read("0083_search_foods_with_servings.sql");
const NEW = await read("20261221150000_search_foods_index.sql").catch(() => "");

const RULE = /\(f\.created_by is null or f\.created_by = %L\)/;
const QUERIES = ["milk", "toned milk", "oats", "oast", "secret shake", "m", "50%", "o'ats", "MILK ", "a_b", "back\\slash", "", "zzzz"];

type Who = { role: string; sub?: string };
const ANN: Who = { role: "authenticated", sub: "ann" };
const BOB: Who = { role: "authenticated", sub: "bob" };
const EVE: Who = { role: "authenticated", sub: "eve" }; // owns nothing, no meals
const ANON: Who = { role: "anon" };
const SERVICE: Who = { role: "service_role" };

async function db(filler = 2000) {
  const pg = new PGlite({ extensions: { pg_trgm } });
  await pg.exec(`
    create extension pg_trgm;
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; grant usage on schema auth to public;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
    create function public.immutable_unaccent(t text) returns text language sql immutable strict as $$ select t $$;

    create table foods (id uuid primary key default gen_random_uuid(), name text not null, brand text, food_category text,
      base_unit text default 'g', kcal numeric default 100, protein_g numeric, carb_g numeric, fat_g numeric, fiber_g numeric,
      sugar_g numeric, sat_fat_g numeric, sodium_mg numeric, created_by text, rank_boost real not null default 0,
      search_text text generated always as (public.immutable_unaccent(lower(name))) stored);
    create index foods_search_text_trgm on foods using gin (search_text gin_trgm_ops);
    create table food_servings (id uuid primary key default gen_random_uuid(), food_id uuid references foods, label text,
      grams numeric, is_default boolean default false, seq int default 0);
    create index on food_servings (food_id);
    create table food_log_stats (food_id uuid primary key, logs int);
    create table meals (id uuid primary key default gen_random_uuid(), user_id text);
    create table meal_entries (id uuid primary key default gen_random_uuid(), meal_id uuid references meals, food_id uuid);

    alter table foods enable row level security;
    alter table food_servings enable row level security;
    alter table food_log_stats enable row level security;
    alter table meals enable row level security;
    alter table meal_entries enable row level security;
    create policy "foods read global or own" on foods for select using (created_by is null or created_by = auth.jwt()->>'sub');
    create policy "food_servings read via food" on food_servings for select using (exists (select 1 from foods f
      where f.id = food_servings.food_id and (f.created_by is null or f.created_by = auth.jwt()->>'sub')));
    create policy food_log_stats_read on food_log_stats for select to anon, authenticated using (true);
    create policy "own meals select" on meals for select to authenticated using (user_id = auth.jwt()->>'sub');
    create policy "own meal_entries select" on meal_entries for select to authenticated using (exists (select 1 from meals m
      where m.id = meal_entries.meal_id and m.user_id = auth.jwt()->>'sub'));
    grant select on all tables in schema public to anon, authenticated, service_role;

    insert into foods (name) select 'Filler food ' || md5(i::text) from generate_series(1, ${filler}) i;
    insert into foods (name, rank_boost) values ('Milk', 0), ('Milk, whole', 0.5), ('Milk, malted', 0), ('Toned Milk', 0),
      ('Almond Milk', 0), ('Buttermilk', 0), ('Oats', 0), ('Rolled Oats', 1), ('Masala Oats', 0), ('50% Less Fat Milk', 0),
      ('O''ats Bar', 0), ('A_B Bar', 0), ('Back\\slash Bar', 0);
    insert into foods (name, created_by) values ('Ann Secret Shake', 'ann'), ('Ann Milk', 'ann'), ('Bob Secret Shake', 'bob'), ('Bob Milk', 'bob');
    insert into food_servings (food_id, label, grams, is_default, seq)
      select id, 'cup of ' || name, 240, true, 0 from foods where name not like 'Filler%';
    insert into food_servings (food_id, label, grams, seq) select id, 'spoon', 15, 1 from foods where name like '%Milk%';
    insert into food_log_stats select id, 30 from foods where name = 'Masala Oats';
    -- Ann drinks toned milk and her own milk; Bob almond milk. Bob's meals also hold Ann's food.
    insert into meals (user_id) values ('ann'), ('ann'), ('bob'), ('bob');
    insert into meal_entries (meal_id, food_id) select m.id, f.id from meals m, foods f
      where (m.user_id = 'ann' and f.name in ('Toned Milk', 'Ann Milk')) or (m.user_id = 'bob' and f.name in ('Almond Milk', 'Ann Milk'));
    analyze;
    set check_function_bodies = off;`);
  await pg.exec(OLD);
  await pg.exec(SERVINGS);
  await pg.exec("grant execute on function public.search_foods_ranked(text, int) to authenticated, anon;");
  return pg;
}

/** Run as one person, the way PostgREST does: role and claims for one transaction. */
async function as<T = Record<string, unknown>>(pg: PGlite, who: Who, sql: string, args: unknown[] = []): Promise<T[]> {
  return await pg.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [who.sub ? JSON.stringify({ sub: who.sub, role: who.role }) : ""]);
    await tx.exec(`set local role ${who.role}`);
    return (await tx.query<T>(sql, args)).rows;
  }) as T[];
}

const names = async (pg: PGlite, who: Who, q: string, fn = "search_foods_ranked") =>
  (await as<{ name: string }>(pg, who, `select name from public.${fn}($1, 40)`, [q])).map((r) => r.name);

const rights = async (pg: PGlite) =>
  (await pg.query(`select proname, proacl::text, pg_get_function_arguments(oid) args, pg_get_function_result(oid) res
    from pg_proc where proname in ('search_foods_ranked', 'search_foods_ranked_with_servings') order by 1`)).rows;

/** How many rows of foods one search reads, by any path. The planner chooses freely. */
async function rowsRead(pg: PGlite, who: Who, q: string): Promise<number> {
  return await pg.transaction(async (tx) => {
    const seen = async () =>
      Number((await tx.query<{ n: number }>("select coalesce(seq_tup_read, 0) + coalesce(idx_tup_fetch, 0) n from pg_stat_xact_user_tables where relname = 'foods'")).rows[0].n);
    await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: who.sub, role: who.role })]);
    const before = await seen();
    await tx.exec(`set local role ${who.role}`);
    await tx.query("select * from public.search_foods_ranked_with_servings($1, 8)", [q]);
    await tx.exec("reset role");
    return await seen() - before;
  }) as number;
}

Deno.test("an app user's search uses the index: it does not read the whole table", async () => {
  const pg = await db(20_000);
  // The fault, so the number below means something.
  const old = await rowsRead(pg, ANN, "toned milk");
  assert(old >= 20_000, `the old search should read every food, it read ${old}`);
  await pg.exec(NEW);
  for (const q of ["toned milk", "oast"]) {
    const n = await rowsRead(pg, ANN, q);
    assert(n < 200, `"${q}" read ${n} rows`);
  }
});

Deno.test("another person's own food never comes back; the caller's own does, with its servings", async () => {
  const pg = await db();
  await pg.exec(NEW);
  await pg.exec(NEW); // re-runnable
  for (const fn of ["search_foods_ranked", "search_foods_ranked_with_servings"]) {
    assertEquals(await names(pg, ANN, "secret shake", fn), ["Ann Secret Shake"]);
    assertEquals(await names(pg, BOB, "secret shake", fn), ["Bob Secret Shake"]);
    // Nobody signed in, and the server with no person: shared foods only.
    for (const who of [EVE, ANON, SERVICE]) assertEquals(await names(pg, who, "secret shake", fn), []);
    // Bob logged Ann's food twice: still not his to see.
    assert(!(await names(pg, BOB, "milk", fn)).includes("Ann Milk"));
  }
  const [mine] = await as<{ servings: { label: string }[] }>(pg, ANN, "select servings from search_foods_ranked_with_servings('secret shake', 8)");
  assertEquals(mine.servings.map((s) => s.label), ["cup of Ann Secret Shake"]);
});

Deno.test("the check can fail: the same function without the owner rule does leak", async () => {
  const pg = await db();
  assert(RULE.test(NEW), "the migration must hold the owner rule");
  await pg.exec(NEW.replace(RULE, "(f.created_by is null or %L is null or true)"));
  assertEquals((await names(pg, EVE, "secret shake")).sort(), ["Ann Secret Shake", "Bob Secret Shake"]);
});

Deno.test("only the caller's own meals lift a food", async () => {
  const pg = await db();
  await pg.exec(NEW);
  const place = async (who: Who, food: string) => (await names(pg, who, "milk")).indexOf(food);
  assert(await place(ANN, "Toned Milk") < await place(EVE, "Toned Milk"));
  assertEquals(await place(BOB, "Toned Milk") > await place(BOB, "Almond Milk"), true);
  assert(await place(ANN, "Toned Milk") < await place(ANN, "Almond Milk"));
});

Deno.test("same rows, same order, same columns and rights as before, for everyone in the app", async () => {
  const pg = await db();
  const all = async () => {
    const out: Record<string, unknown> = {};
    for (const who of [ANN, BOB, EVE, ANON]) {
      for (const q of QUERIES) {
        for (const lim of [3, 40]) {
          out[`${who.sub ?? who.role}|${q}|${lim}`] = [
            await as(pg, who, "select * from public.search_foods_ranked($1, $2)", [q, lim]),
            await as(pg, who, "select * from public.search_foods_ranked_with_servings($1, $2)", [q, lim]),
          ];
        }
      }
    }
    return out;
  };
  const before = await all();
  const rightsBefore = await rights(pg);
  await pg.exec(NEW);
  assertEquals(await all(), before);
  assertEquals(await rights(pg), rightsBefore);
  assert((before["ann|milk|40"] as unknown[][])[0].length > 5, "the comparison must have rows in it");
});

Deno.test("the search path is fixed, so nobody can slip in their own tables", async () => {
  const pg = await db();
  await pg.exec(NEW);
  const { rows } = await pg.query(`select prosecdef, proconfig::text from pg_proc where proname = 'search_foods_ranked'`);
  assertEquals(rows, [{ prosecdef: true, proconfig: '{"search_path=public, pg_temp"}' }]);
});
