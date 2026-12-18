// The anon_voice_usage migration (20261208120000) against a real Postgres
// (PGlite). Not in CI: it downloads PGlite. Run before applying it:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/anon_voice_usage.check.ts
//
// What it pins: a visitor's voice clips (the plan reveal's mic) have their own
// counter, the limits trip in order, a released slot no longer counts, and
// only the service role may reserve or release.

import { assertEquals } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261208120000_anon_voice_usage.sql", import.meta.url));

async function db() {
  const pg = new PGlite();
  await pg.exec(`create role anon; create role authenticated; create role service_role;`);
  await pg.exec(SQL);
  await pg.exec(SQL); // re-runnable
  const q = async <T = Record<string, any>>(s: string, p: unknown[] = []) => (await pg.query<T>(s, p)).rows;
  const reserve = async (device: string, ip: string) =>
    (await q<{ allowed: boolean; reason: string | null; slot_id: number | null }>(`select * from reserve_anon_voice_slot($1, $2)`, [device, ip]))[0];
  const check = async (device: string, ip: string) => {
    const r = await reserve(device, ip);
    if (r.slot_id != null) await q(`select release_anon_voice_slot($1)`, [r.slot_id]);
    return { allowed: r.allowed, reason: r.reason };
  };
  const use = async (device: string, ip: string, ago = "0 minutes", n = 1) => {
    for (let i = 0; i < n; i++) await q(`insert into anon_voice_usage (device_id, ip, created_at) values ($1, $2, now() - $3::interval)`, [device, ip, ago]);
  };
  return { q, reserve, check, use };
}

Deno.test("25 clips a day per device, then no; another device still may", async () => {
  const { check, use } = await db();
  await use("d1", "1.1.1.1", "0 minutes", 24);
  assertEquals(await check("d1", "1.1.1.1"), { allowed: true, reason: null });
  await use("d1", "1.1.1.1");
  assertEquals(await check("d1", "1.1.1.1"), { allowed: false, reason: "device_day" });
  assertEquals((await check("d2", "2.2.2.2")).allowed, true);
  // A day later the device may again.
  const fresh = await db();
  await fresh.use("d1", "1.1.1.1", "25 hours", 25);
  assertEquals((await fresh.check("d1", "1.1.1.1")).allowed, true);
});

Deno.test("60 clips for life per device", async () => {
  const { check, use } = await db();
  await use("d1", "1.1.1.1", "3 days", 60);
  assertEquals(await check("d1", "9.9.9.9"), { allowed: false, reason: "device_life" });
});

Deno.test("an address: 40 an hour, 120 a day", async () => {
  const { check, use } = await db();
  for (let i = 0; i < 40; i++) await use(`h${i}`, "5.5.5.5");
  assertEquals(await check("new", "5.5.5.5"), { allowed: false, reason: "ip_hour" });
  const day = await db();
  for (let i = 0; i < 120; i++) await day.use(`x${i}`, "6.6.6.6", "3 hours");
  assertEquals(await day.check("new", "6.6.6.6"), { allowed: false, reason: "ip_day" });
});

Deno.test("1000 clips a day for all visitors, then no", async () => {
  const { check, q } = await db();
  await q(`insert into anon_voice_usage (device_id, ip) select 'g' || i, 'ip' || i from generate_series(1, 1000) i`);
  assertEquals(await check("new", "7.7.7.7"), { allowed: false, reason: "global_day" });
});

Deno.test("a released slot no longer counts", async () => {
  const { reserve, q } = await db();
  const r = await reserve("d1", "1.1.1.1");
  assertEquals(r.allowed, true);
  await q(`select release_anon_voice_slot($1)`, [r.slot_id]);
  assertEquals((await q(`select count(*)::int as n from anon_voice_usage`))[0].n, 0);
});

Deno.test("only the service role may reserve or release; clients see no rows", async () => {
  const { q } = await db();
  const grants = await q<{ fn: string; anon: boolean; auth: boolean; svc: boolean }>(`
    select p.proname as fn,
      has_function_privilege('anon', p.oid, 'execute') as anon,
      has_function_privilege('authenticated', p.oid, 'execute') as auth,
      has_function_privilege('service_role', p.oid, 'execute') as svc
    from pg_proc p where p.proname like '%anon_voice_slot' order by 1`);
  assertEquals(grants, [
    { fn: "release_anon_voice_slot", anon: false, auth: false, svc: true },
    { fn: "reserve_anon_voice_slot", anon: false, auth: false, svc: true },
  ]);
  const table = await q<{ anon: boolean }>(`select has_table_privilege('anon', 'anon_voice_usage', 'select') as anon`);
  assertEquals(table[0].anon, false);
});
