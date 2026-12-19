// Tennis + Yoga Flow (20261219180000) on PGlite. Not in CI: it downloads PGlite.
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/tennis_yoga_rows.check.ts
import { assertEquals } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261219180000_tennis_yoga_rows.sql", import.meta.url));

Deno.test("both rows once; a person's own Tennis stays theirs", async () => {
  const pg = new PGlite();
  await pg.exec(`create table exercises (id serial, name text, muscle_group text, category text, metric_type text,
      target_muscle text, swap_pattern text, created_by text);
    create unique index on exercises (lower(name)) where created_by is null;
    insert into exercises (name, muscle_group, created_by) values ('tennis', 'Other', 'user_1');`);
  await pg.exec(SQL);
  await pg.exec(SQL);
  assertEquals((await pg.query(`select name, muscle_group, category, metric_type, swap_pattern, created_by from exercises order by id`)).rows, [
    { name: "tennis", muscle_group: "Other", category: null, metric_type: null, swap_pattern: null, created_by: "user_1" },
    { name: "Tennis", muscle_group: "Cardio", category: "Other", metric_type: "duration", swap_pattern: "cardio", created_by: null },
    { name: "Yoga Flow", muscle_group: "Other", category: "Other", metric_type: "duration", swap_pattern: "mobility", created_by: null },
  ]);
});
