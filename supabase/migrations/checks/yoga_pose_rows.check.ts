// Yoga pose rows (20261221120000, 20261222120000) on PGlite. Not in CI: it downloads PGlite.
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/yoga_pose_rows.check.ts
import { assertEquals } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261221120000_yoga_pose_rows.sql", import.meta.url))
  + await Deno.readTextFile(new URL("../20261222120000_yoga_pose_rows_2.sql", import.meta.url));

Deno.test("24 poses once, no equipment needed; a person's own pose stays theirs", async () => {
  const pg = new PGlite();
  await pg.exec(`create table exercises (id serial, name text, muscle_group text, category text, metric_type text,
      target_muscle text, swap_pattern text, equipment text[], created_by text);
    create unique index on exercises (lower(name)) where created_by is null;
    insert into exercises (name, muscle_group, created_by) values ('cat-cow', 'Back', 'user_1');`);
  await pg.exec(SQL);
  await pg.exec(SQL);
  const n = await pg.query(`select count(*)::int as n from exercises where created_by is null
    and muscle_group = 'Other' and metric_type = 'duration' and swap_pattern = 'mobility' and equipment = '{}'`);
  assertEquals(n.rows, [{ n: 24 }]);
  assertEquals((await pg.query(`select muscle_group from exercises where created_by = 'user_1'`)).rows, [{ muscle_group: "Back" }]);
});
