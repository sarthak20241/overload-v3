// workouts.effort (20261231090000) against a real Postgres (PGlite). Not in CI:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/workouts_effort.check.ts
import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261231090000_workouts_effort.sql", import.meta.url));

Deno.test("effort takes 1 to 10 or nothing; old workouts stay empty; safe to run twice", async () => {
  const pg = new PGlite();
  await pg.exec("create table workouts (id int primary key); insert into workouts values (1);");
  await pg.exec(SQL);
  await pg.exec(SQL);
  await pg.exec("insert into workouts values (2, 1), (3, 10);");
  for (const bad of [0, 11]) await assertRejects(() => pg.exec(`insert into workouts values (9, ${bad})`), Error, "workouts_effort_check");
  const { rows } = await pg.query("select effort from workouts order by id");
  assertEquals(rows, [{ effort: null }, { effort: 1 }, { effort: 10 }]);
});
