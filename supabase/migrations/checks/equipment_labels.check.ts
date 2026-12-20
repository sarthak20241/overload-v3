// Equipment labels and kit lists (20261221100000) on a real Postgres (PGlite).
// Not in CI: it downloads PGlite. Run before applying the migration:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/equipment_labels.check.ts

import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";
import { changeKit } from "../../functions/_shared/exerciseKit.ts";

const SQL = await Deno.readTextFile(new URL("../20261221100000_equipment_labels.sql", import.meta.url));
const NONE = "Equipment: none, bodyweight only.";

async function db() {
  const pg = new PGlite();
  // The live grants and policy: every column open to the app's roles, rows held by row security.
  await pg.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    grant usage on schema auth, public to anon, authenticated, service_role;
    create table public.exercises (
      id serial primary key, name text not null, category text, muscle_group text, created_by text,
      name_lower text generated always as (lower(name)) stored);
    create table public.user_profiles (
      clerk_user_id text primary key, training_preferences text, xp int default 0);
    alter table public.user_profiles enable row level security;
    create policy own on public.user_profiles for all
      using (clerk_user_id = (auth.jwt() ->> 'sub')) with check (clerk_user_id = (auth.jwt() ->> 'sub'));
    grant select, insert, update on public.user_profiles to anon, authenticated;
    grant all on public.user_profiles to service_role;
    insert into exercises (name, category, muscle_group, created_by) values
      ('Bench Press', 'Barbell', 'Chest', null), ('Pull-up', 'Bodyweight', 'Back', null),
      ('Push-up', 'Bodyweight', 'Chest', null), ('Goblet Squat', 'Other', 'Quads', null),
      ('Farmer''s Walk', 'Other', 'Other', null), ('bench press', 'Other', 'Other', 'user_1'),
      ('my own lift', 'Other', 'Other', 'user_1');
    insert into user_profiles (clerk_user_id, training_preferences) values
      ('user_1', '${NONE} I like runs.'), ('user_2', null);`);
  await pg.exec(SQL);
  await pg.exec(SQL); // runs twice
  const q = async (s: string) => (await pg.query<Record<string, unknown>>(s)).rows;
  const kit = async (id = "user_1") => (await q(`select equipment from user_profiles where clerk_user_id = '${id}'`))[0].equipment;
  const as = async (role: string, sub: string) => {
    await pg.exec(`reset role; select set_config('request.jwt.claims', '${sub ? JSON.stringify({ sub }) : ""}', false); set role ${role};`);
  };
  return { pg, q, kit, as };
}

Deno.test("catalog names get their labels; nothing, a choice and unknown are three things", async () => {
  const { q } = await db();
  assertEquals(await q(`select name, category, muscle_group, equipment from exercises order by id`), [
    { name: "Bench Press", category: "Barbell", muscle_group: "Chest", equipment: ["barbell", "rack", "bench"] },
    { name: "Pull-up", category: "Bodyweight", muscle_group: "Back", equipment: ["pull_up_bar"] },
    { name: "Push-up", category: "Bodyweight", muscle_group: "Chest", equipment: [] },
    { name: "Goblet Squat", category: "Other", muscle_group: "Quads", equipment: ["dumbbells|kettlebell"] },
    { name: "Farmer's Walk", category: "Other", muscle_group: "Other", equipment: ["dumbbells|kettlebell"] },
    { name: "bench press", category: "Other", muscle_group: "Other", equipment: ["barbell", "rack", "bench"] },
    { name: "my own lift", category: "Other", muscle_group: "Other", equipment: null },
  ]);
});

Deno.test("a word outside the list is refused, on both tables", async () => {
  const { pg } = await db();
  await assertRejects(() => pg.exec(`update exercises set equipment = '{barbel}' where id = 1`));
  await assertRejects(() => pg.exec(`update exercises set equipment = '{"dumbbells|rope"}' where id = 1`));
  await assertRejects(() => pg.exec(`update exercises set equipment = array[null]::text[] where id = 1`));
  await assertRejects(() => pg.exec(`update exercises set equipment = '{gym}' where id = 1`));
  await assertRejects(() => pg.exec(`update user_profiles set equipment = '{sofa}'`));
  await pg.exec(`update user_profiles set equipment = '{gym}'`);
});

Deno.test("add, remove and replace; an unknown list stays unknown", async () => {
  const { q, kit } = await db();
  const change = (args: string) => q(`select coach_change_equipment(${args}, p_user_id => 'user_1')`);
  await change(`p_add => '{bands}'`);
  assertEquals(await kit(), null);
  await change(`p_all => '{}'`);
  assertEquals(await kit(), []);
  await change(`p_add => '{bench,dumbbells,bench}'`);
  assertEquals(await kit(), ["bench", "dumbbells"]);
  await change(`p_add => '{bands}', p_remove => '{bench}'`);
  assertEquals(await kit(), ["bands", "dumbbells"]);
  await change(`p_remove => '{bands,dumbbells}'`);
  assertEquals(await kit(), []);
  await change(`p_all => '{gym}'`);
  await change(`p_remove => '{gym}', p_add => '{bands}'`);
  assertEquals(await kit(), ["bands"]);
  await change(`p_all => '{gym}'`);
  await change(`p_remove => '{rack}'`);
  assertEquals(await kit(), changeKit(["gym"], { remove: ["rack"] }));
  await change(`p_all => '{gym}'`);
  await change(`p_remove => '{gym}'`);
  assertEquals(await kit(), null);
  assertEquals(await kit("user_2"), null);
});

Deno.test("the database function and changeKit give the same list", async () => {
  const { pg, q, kit } = await db();
  const arr = (v?: string[] | null) => v ? `array[${v.map((x) => `'${x}'`).join(",")}]::text[]` : "null";
  const lists = [[], ["bands"], ["gym"], ["gym", "rack"], ["bench", "rack"]];
  const some = [undefined, ["bands"], ["gym"], ["rack", "bench"]];
  for (const start of [null, ...lists]) {
    for (const all of [undefined, ...lists]) {
      for (const add of some) {
        for (const remove of some) {
          if (!all && !add && !remove) continue;
          await pg.exec(`update user_profiles set equipment = ${arr(start)} where clerk_user_id = 'user_1'`);
          await q(`select coach_change_equipment(${arr(all)}, ${arr(add)}, ${arr(remove)}, 'user_1')`);
          assertEquals(await kit(), changeKit(start, { all, add, remove }), JSON.stringify({ start, all, add, remove }));
        }
      }
    }
  }
});

Deno.test("a new sign-up answer starts the list again; other edits keep it", async () => {
  const { pg, kit } = await db();
  const set = (s: string) => pg.exec(`update user_profiles set ${s} where clerk_user_id = 'user_1'`);
  await set(`equipment = '{bands}'`);
  await set(`training_preferences = '${NONE} I like swims.'`);
  await set(`xp = 5`);
  assertEquals(await kit(), ["bands"]);
  await set(`training_preferences = 'Equipment: full gym.'`);
  assertEquals(await kit(), null);
  // Both in one write: the list that came with it wins.
  await set(`training_preferences = '${NONE}', equipment = '{straps}'`);
  assertEquals(await kit(), ["straps"]);
});

Deno.test("a person changes only their own row; the service role any; no account none", async () => {
  const { pg, q, kit, as } = await db();
  await as("authenticated", "user_1");
  await q(`select coach_change_equipment(p_all => '{bands}')`);
  await q(`select coach_change_equipment(p_all => '{bands}', p_user_id => 'user_2')`);
  assertEquals((await q(`select clerk_user_id from user_profiles`)).length, 1);
  await pg.exec(`reset role`);
  assertEquals([await kit("user_1"), await kit("user_2")], [["bands"], null]);

  await as("service_role", "");
  await q(`select coach_change_equipment(p_all => '{}', p_user_id => 'user_2')`);
  await pg.exec(`reset role`);
  assertEquals(await kit("user_2"), []);

  await as("anon", "");
  await assertRejects(() => q(`select coach_change_equipment(p_all => '{}', p_user_id => 'user_1')`));
  await pg.exec(`reset role`);
  // The list is on the profile row, so it goes with the account.
  await pg.exec(`delete from user_profiles where clerk_user_id = 'user_1'`);
  assertEquals((await q(`select 1 from user_profiles where equipment = '{bands}'`)).length, 0);
});
