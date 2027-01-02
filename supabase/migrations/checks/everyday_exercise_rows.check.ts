// The everyday exercise rows (20270102130000) on PGlite. Not in CI: it downloads PGlite.
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/everyday_exercise_rows.check.ts
import { assert, assertEquals } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";
import { everydaySteps } from "../../../lib/exerciseSteps.ts";
import { weightsHeld } from "../../functions/_shared/handWeights.ts";
import { KIT_ITEMS } from "../../functions/_shared/exerciseKit.ts";

const CLIPS = JSON.parse(await Deno.readTextFile(new URL("../../../scripts/exercise-clips/recipes.json", import.meta.url)));
const SQL = await Deno.readTextFile(new URL("../20270102130000_everyday_exercise_rows.sql", import.meta.url));

Deno.test("each row once, with its clip, steps and known equipment; a person's own row stays theirs", async () => {
  const pg = new PGlite();
  // Not null and defaults as on the live table: a looser copy here once let through steps the real one refuses.
  await pg.exec(`create table exercises (id uuid primary key default gen_random_uuid(), name text not null, muscle_group text not null,
      category text not null default 'Other', metric_type text not null default 'weight_reps', target_muscle text, swap_pattern text,
      equipment text[], instructions text[] not null default '{}', created_by text default 'caller');
    create unique index on exercises (lower(name)) where created_by is null;
    insert into exercises (name, muscle_group, created_by) values ('dead hang', 'Other', 'user_1');
    insert into exercises (name, muscle_group, created_by) values ('PENDLAY ROW', 'Back', null);`);
  await pg.exec(SQL);
  await pg.exec(SQL);
  const rows = (await pg.query(`select * from exercises`)).rows as any[];
  assertEquals(rows.filter((r) => /^dead hang$/i.test(r.name)).length, 2);
  assertEquals(rows.filter((r) => /^pendlay row$/i.test(r.name)).length, 1);
  const added = rows.filter((r) => r.created_by === null && r.name !== "PENDLAY ROW");
  // 103 in the file, less the Pendlay Row that was there already.
  assertEquals(added.length, 102);
  for (const r of added) {
    assertEquals(CLIPS[r.id]?.name, r.name, `${r.name}: no clip with its id`);
    const steps = r.instructions.length > 0 ? r.instructions : everydaySteps(r.name); // as the clip viewer does
    assert(steps.length >= 3 && steps.every((s: string) => s.length <= 130), `${r.name}: steps`);
    // Steps that say "dumbbells" and a volume that counts one would not agree.
    if (r.category === "Dumbbell" && /\bdumbbells\b/i.test(steps.join(" "))) assertEquals(weightsHeld(r), 2, r.name);
    assert(Array.isArray(r.equipment), `${r.name}: equipment`);
    for (const e of r.equipment) for (const x of e.split("|")) assert((KIT_ITEMS as readonly string[]).includes(x), `${r.name}: ${x}`);
  }
});
