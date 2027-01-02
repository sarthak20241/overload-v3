// search_foods_smart (20270102160000) against a real Postgres (PGlite). Not in
// CI: it downloads PGlite. Run before applying the migration:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/food_search_smart.check.ts
//
// What it pins: another person's own food never comes back, the caller's own
// does; the word lists are not readable by the app; typed text is never run as
// SQL; other names and typing mistakes find the food; near misses come last,
// marked, and only when there is little else; the portions come along; the
// person's country and diary lift a food.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";
import { pg_trgm } from "npm:@electric-sql/pglite@0.2.17/contrib/pg_trgm";
import { fuzzystrmatch } from "npm:@electric-sql/pglite@0.2.17/contrib/fuzzystrmatch";

const NEW = await Deno.readTextFile(new URL("../20270102160000_food_search_smart.sql", import.meta.url));

type Who = { role: string; sub?: string };
const ANN: Who = { role: "authenticated", sub: "ann" };
const BOB: Who = { role: "authenticated", sub: "bob" };
const EVE: Who = { role: "authenticated", sub: "eve" };
const ANON: Who = { role: "anon" };

async function db(migration = NEW) {
  const pg = new PGlite({ extensions: { pg_trgm, fuzzystrmatch } });
  await pg.exec(`
    create schema extensions; grant usage on schema extensions to public;
    create extension pg_trgm;
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; grant usage on schema auth to public;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
    create function public.immutable_unaccent(t text) returns text language sql immutable strict as $$ select t $$;

    create table foods (id uuid primary key default gen_random_uuid(), name text not null, brand text, food_category text,
      base_unit text default 'g', kcal numeric default 100, protein_g numeric, carb_g numeric, fat_g numeric, fiber_g numeric,
      sugar_g numeric, sat_fat_g numeric, sodium_mg numeric, created_by text, rank_boost real not null default 0,
      source text default 'off', region text,
      search_text text generated always as (public.immutable_unaccent(lower(name))) stored);
    create index foods_search_text_trgm on foods using gin (search_text gin_trgm_ops);
    create table food_servings (id uuid primary key default gen_random_uuid(), food_id uuid references foods, label text,
      grams numeric, is_default boolean default false, seq int default 0);
    create table food_log_stats (food_id uuid primary key, logs int);
    create table meals (id uuid primary key default gen_random_uuid(), user_id text);
    create table meal_entries (id uuid primary key default gen_random_uuid(), meal_id uuid references meals, food_id uuid);
    alter table foods enable row level security;
    alter table meals enable row level security;
    grant select on foods, food_servings, food_log_stats, meals, meal_entries to anon, authenticated, service_role;

    insert into foods (name) select 'Filler food ' || md5(i::text) from generate_series(1, 300) i;
    insert into foods (name) select 'Chicken dish ' || md5(i::text) from generate_series(1, 120) i;
    insert into foods (name, brand) select 'Brie cheese ' || md5(i::text), 'Brie' from generate_series(1, 5) i;
    insert into foods (name, source) values ('Chicken, breast, raw', 'usda'), ('Chicken Biryani', 'curated'), ('Roti / Chapati', 'curated'),
      ('Aloo Paratha', 'curated'), ('Plain Paratha', 'curated'), ('Milk, whole', 'usda'), ('Toned Milk', 'curated'), ('Milk cake', 'off'),
      ('Cadbury 5 Star', 'off'), ('Star fruit', 'usda'), ('O''ats Bar', 'off'), ('50% Less Fat Spread', 'off'), ('A_B Bar', 'off');
    insert into foods (name, region) values ('Biscuit Alpha', 'france'), ('Biscuit Bravo', 'india'), ('Biscuit Cargo', 'usa');
    insert into foods (name, created_by) values ('Ann Secret Shake', 'ann'), ('Ann Secretword Secretword', 'ann'), ('Bob Secret Shake', 'bob');
    insert into food_servings (food_id, label, grams, is_default, seq)
      select id, '1 roti', 40, true, 0 from foods where name like 'Roti%' union all
      select id, '100 g', 100, false, 1 from foods where name like 'Roti%';
    insert into food_servings (food_id, label, grams, is_default) select id, 'my glass', 300, true from foods where created_by is not null;
    insert into meals (user_id) values ('bob'), ('bob');
    insert into meal_entries (meal_id, food_id) select m.id, f.id from meals m, foods f where f.name in ('Biscuit Cargo', 'Ann Secret Shake');
    analyze;`);
  await pg.exec(migration);
  return pg;
}

async function as<T = Record<string, unknown>>(pg: PGlite, who: Who, sql: string, args: unknown[] = []): Promise<T[]> {
  return await pg.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [who.sub ? JSON.stringify({ sub: who.sub, role: who.role }) : ""]);
    await tx.exec(`set local role ${who.role}`);
    return (await tx.query<T>(sql, args)).rows;
  }) as T[];
}

type Row = { name: string; is_close: boolean; servings: { label: string; grams: number; is_default: boolean }[] };
const find = (pg: PGlite, who: Who, q: string, country: string | null = "IN") =>
  as<Row>(pg, who, "select name, is_close, servings from public.search_foods_smart($1, 40, $2)", [q, country]);
const names = async (pg: PGlite, who: Who, q: string, country: string | null = "IN") => (await find(pg, who, q, country)).map((r) => r.name);

Deno.test("another person's own food never comes back; the caller's own does, with its portion", async () => {
  const pg = await db();
  await pg.exec(NEW); // re-runnable
  assertEquals(await names(pg, ANN, "secret shake"), ["Ann Secret Shake"]);
  assertEquals((await find(pg, ANN, "secret shake"))[0].servings, [{ label: "my glass", grams: 300, is_default: true }]);
  assertEquals(await names(pg, BOB, "secret shake"), ["Bob Secret Shake"]); // he logged Ann's food, and still
  for (const who of [EVE, ANON]) {
    assertEquals(await names(pg, who, "secret shake"), []);
    assertEquals(await names(pg, who, "secret"), []);
    assertEquals(await names(pg, who, "secrat shaek"), []); // nor as a near miss
  }
});

Deno.test("the check can fail: without the owner rule it does leak", async () => {
  const broken = NEW.replaceAll("(f.created_by is null or f.created_by = %L)", "(f.created_by is null or %L is null or true)");
  assert(broken !== NEW);
  const pg = await db(broken);
  assertEquals((await names(pg, EVE, "secret shake")).sort(), ["Ann Secret Shake", "Bob Secret Shake"]);
});

Deno.test("a private food's words are in no shared list, and the app can not read the lists", async () => {
  const pg = await db();
  await pg.exec("insert into foods (name, created_by) select 'Ann Hiddenword', 'ann' from generate_series(1, 9); refresh materialized view food_vocabulary;");
  assertEquals((await pg.query("select 1 from food_vocabulary where word = 'hiddenword'")).rows.length, 0);
  assert((await pg.query("select 1 from food_vocabulary where word = 'chicken'")).rows.length === 1);
  for (const who of [ANN, ANON]) {
    for (const sql of ["select * from food_vocabulary", "select * from food_search_words", "select add_food_search_words('a b')"]) {
      let refused = false;
      await as(pg, who, sql).catch((e) => { refused = /permission denied/.test(String(e)); });
      assert(refused, `${who.role}: ${sql}`);
    }
  }
});

Deno.test("typed text is never run as SQL, and odd text never fails", async () => {
  const pg = await db();
  for (const q of ["'", "o'ats", "50%", "%", "a_b", "back\\slash", "'); drop table foods; --", "$q$ x $q$", "%s %L %I", "(((", "", "   ", "😀", "रोटी", "x".repeat(5000), "a b c d e f g h i j"]) {
    for (const who of [ANN, ANON]) await find(pg, who, q);
    await find(pg, ANN, "milk", q.slice(0, 50));
  }
  assert((await pg.query<{ n: number }>("select count(*)::int n from foods")).rows[0].n > 400);
  assertEquals(await names(pg, ANN, "o'ats"), ["O'ats Bar"]);
});

Deno.test("another name or a typing mistake finds the food", async () => {
  const pg = await db();
  assertEquals((await names(pg, ANN, "chapatti"))[0], "Roti / Chapati");
  assertEquals((await names(pg, ANN, "chicken briyani"))[0], "Chicken Biryani");
  const chiken = await find(pg, ANN, "chiken");
  assertEquals([chiken[0].name, chiken[0].is_close], ["Chicken, breast, raw", false]);
});

Deno.test("near misses: last, marked, and only when there is little else", async () => {
  const pg = await db();
  const rows = await find(pg, ANN, "gobhi paratha");
  assert(rows.length > 0 && rows.every((r) => r.is_close), JSON.stringify(rows.map((r) => r.name)));
  assert(rows.some((r) => r.name === "Plain Paratha"));
  assertEquals((await find(pg, ANN, "chicken")).filter((r) => r.is_close).length, 0);
  const mixed = (await find(pg, ANN, "toned milk")).map((r) => r.is_close);
  assertEquals(mixed[0], false);
  assertEquals(mixed, [...mixed].sort());
  assertEquals(await names(pg, ANN, "zzzzqqq"), []);
});

Deno.test("the order: plain food, then the person's country and diary", async () => {
  const pg = await db();
  assertEquals((await names(pg, ANN, "milk")).at(-1), "Milk cake");
  assertEquals(await names(pg, ANN, "biscuit", "IN"), ["Biscuit Bravo", "Biscuit Cargo", "Biscuit Alpha"]);
  assertEquals((await names(pg, ANN, "biscuit", "US"))[0], "Biscuit Cargo");
  assertEquals((await names(pg, ANN, "biscuit", "FR"))[0], "Biscuit Alpha");
  assertEquals((await names(pg, BOB, "biscuit", "IN"))[0], "Biscuit Cargo"); // he eats it
  assertEquals((await names(pg, ANN, "biscuit", null)).length, 3);
});

Deno.test("a number in the name counts, and the portions come along", async () => {
  const pg = await db();
  assertEquals((await names(pg, ANN, "5 star"))[0], "Cadbury 5 Star");
  const [roti] = await find(pg, ANON, "roti");
  assertEquals(roti.servings.map((s) => s.label), ["1 roti", "100 g"]);
  assertEquals(roti.servings[0].is_default, true);
});
