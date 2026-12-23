// The user_contacts migration (20261223120000) against a real Postgres (PGlite).
// Not in CI: it downloads PGlite.
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/user_contacts.check.ts

import { assertEquals } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261223120000_user_contacts.sql", import.meta.url));

async function db() {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema private;
    create table private.runtime_config (key text primary key, value text);
    create table user_profiles (clerk_user_id text primary key, name text not null default '', email text not null default '');
    insert into user_profiles values ('u1', '', ''), ('u2', 'Old', 'old@x.com'), ('u3', 'Same', 's@x.com');
  `);
  await pg.exec(SQL);
  await pg.exec(SQL); // re-runnable
  const sync = async (people: unknown) =>
    (await pg.query<{ n: number }>(`select sync_user_contacts($1::jsonb) n`, [JSON.stringify(people)])).rows[0].n;
  return { pg, sync };
}

Deno.test("fills blanks, takes changes, keeps ours when Clerk is blank, makes no row", async () => {
  const { pg, sync } = await db();
  const people = [
    { id: "u1", name: "Asha", email: "a@x.com" },
    { id: "u2", name: "", email: "new@x.com" },
    { id: "u3", name: "Same", email: "s@x.com" },
    { id: "gone", name: "Gone", email: "g@x.com" },
  ];
  assertEquals(await sync(people), 2);
  assertEquals((await pg.query(`select * from user_profiles order by 1`)).rows, [
    { clerk_user_id: "u1", name: "Asha", email: "a@x.com" },
    { clerk_user_id: "u2", name: "Old", email: "new@x.com" },
    { clerk_user_id: "u3", name: "Same", email: "s@x.com" },
  ]);
  assertEquals(await sync(people), 0); // nothing new: no write
});

Deno.test("server only; the secret must match", async () => {
  const { pg } = await db();
  for (const fn of ["sync_user_contacts(jsonb)", "user_sync_cron_ok(text)"]) {
    const { rows } = await pg.query(`select
      has_function_privilege('anon', 'public.${fn}', 'execute') a,
      has_function_privilege('authenticated', 'public.${fn}', 'execute') b,
      has_function_privilege('service_role', 'public.${fn}', 'execute') c`);
    assertEquals(rows[0], { a: false, b: false, c: true });
  }
  const secret = "x".repeat(64);
  const ok = async (s: string | null) => (await pg.query<{ ok: boolean }>(`select user_sync_cron_ok($1) ok`, [s])).rows[0].ok;
  assertEquals(await ok(secret), false);
  await pg.query(`insert into private.runtime_config values ('user_sync_cron_secret', $1)`, [secret]);
  assertEquals([await ok(secret), await ok("y".repeat(64)), await ok(""), await ok(null)], [true, false, false, false]);
});
