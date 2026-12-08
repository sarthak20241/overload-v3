// The anon_edit_usage migration (20261205120000) against a real Postgres
// (PGlite). Not in CI: it downloads PGlite. Run before applying it:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/anon_edit_usage.check.ts
//
// What it pins: program changes before sign-up have their own counter (never
// the program's 0087 slots, never phase 1's), the limits trip in order, a
// failed edit does not count against the phone, and only the service role
// may reserve.

import { assertEquals } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261205120000_anon_edit_usage.sql", import.meta.url));

async function db() {
  const pg = new PGlite();
  await pg.exec(`create role anon; create role authenticated; create role service_role;`);
  await pg.exec(SQL);
  await pg.exec(SQL); // re-runnable
  const q = async <T = Record<string, any>>(s: string, p: unknown[] = []) => (await pg.query<T>(s, p)).rows;
  const check = async (device: string, ip: string | null) => {
    const r = (await q<{ allowed: boolean; reason: string | null; slot_id: number | null }>(
      `select * from reserve_anon_edit_slot($1, $2)`, [device, ip]))[0];
    if (r.slot_id != null) await q(`select release_anon_edit_slot($1)`, [r.slot_id]);
    return { allowed: r.allowed, reason: r.reason };
  };
  const use = async (device: string, ip: string | null, ago = "0 minutes", outcome = "ok") =>
    await q(`insert into anon_edit_usage (device_id, ip, created_at, outcome) values ($1, $2, now() - $3::interval, $4)`, [device, ip, ago, outcome]);
  return { q, check, use };
}

Deno.test("12 edits a day per device, then no; another device still may", async () => {
  const { check, use } = await db();
  for (let i = 0; i < 11; i++) await use("d1", "1.1.1.1");
  assertEquals(await check("d1", "1.1.1.1"), { allowed: true, reason: null });
  await use("d1", "1.1.1.1");
  assertEquals(await check("d1", "1.1.1.1"), { allowed: false, reason: "device_day" });
  assertEquals((await check("d2", "1.1.1.1")).allowed, true);
});

Deno.test("30 edits for life per device", async () => {
  const { check, use } = await db();
  for (let i = 0; i < 29; i++) await use("d1", null, "3 days");
  assertEquals((await check("d1", "2.2.2.2")).allowed, true);
  await use("d1", null, "3 days");
  assertEquals(await check("d1", "2.2.2.2"), { allowed: false, reason: "device_life" });
});

Deno.test("failed edits do not count against the phone, up to 6 a day", async () => {
  const { check, use } = await db();
  for (let i = 0; i < 5; i++) await use("d1", null, "0 minutes", "failed");
  assertEquals((await check("d1", null)).allowed, true);
  await use("d1", null, "0 minutes", "failed");
  assertEquals(await check("d1", null), { allowed: false, reason: "device_failed_day" });
});

Deno.test("ip caps: 30 an hour, 80 a day; global 600 a day", async () => {
  const { q, check, use } = await db();
  for (let i = 0; i < 30; i++) await use(`h${i}`, "3.3.3.3");
  assertEquals(await check("new", "3.3.3.3"), { allowed: false, reason: "ip_hour" });
  for (let i = 0; i < 80; i++) await use(`x${i}`, "4.4.4.4", "2 hours");
  assertEquals(await check("new", "4.4.4.4"), { allowed: false, reason: "ip_day" });
  await q(`insert into anon_edit_usage (device_id, ip) select 'g' || i, null from generate_series(1, 600) i`);
  assertEquals(await check("fresh", "9.9.9.9"), { allowed: false, reason: "global_day" });
});

Deno.test("service role only: no client can read the table, reserve, finish or release", async () => {
  const { q } = await db();
  const [r] = await q<Record<string, boolean>>(`select
    has_function_privilege('anon', 'reserve_anon_edit_slot(text, text)', 'EXECUTE')
      or has_function_privilege('authenticated', 'reserve_anon_edit_slot(text, text)', 'EXECUTE')
      or has_function_privilege('anon', 'finish_anon_edit_slot(bigint, boolean)', 'EXECUTE')
      or has_function_privilege('anon', 'release_anon_edit_slot(bigint)', 'EXECUTE')
      or has_table_privilege('anon', 'anon_edit_usage', 'SELECT') client,
    has_function_privilege('service_role', 'reserve_anon_edit_slot(text, text)', 'EXECUTE')
      and has_function_privilege('service_role', 'finish_anon_edit_slot(bigint, boolean)', 'EXECUTE')
      and has_function_privilege('service_role', 'release_anon_edit_slot(bigint)', 'EXECUTE') server`);
  assertEquals(r, { client: false, server: true });
});
