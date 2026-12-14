import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { PGlite } from "npm:@electric-sql/pglite@0.3.15";

Deno.test("Today history: ownership, admin read, immutable de-duplication and account cleanup", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create table user_profiles (clerk_user_id text primary key);
      create table daily_suggestions (user_id text, day date, primary key (user_id, day));
      grant select, insert, update on daily_suggestions to service_role;
      insert into user_profiles values ('u1'), ('u2');
      create function current_clerk_user_id() returns text language sql stable as
        $$ select current_setting('test.sub', true) $$;
      create function is_admin() returns boolean language sql stable as
        $$ select public.current_clerk_user_id() = 'admin' $$;
    `);
    await db.exec(await Deno.readTextFile(new URL("../20261214150000_today_recommendation_history.sql", import.meta.url)));
    const snapshot = `'{"kind":"planned","source":"history","name":"Push","exercises":[{"name":"Bench","sets":3}]}'::jsonb`;
    const event = (user: string, kind: string) =>
      `insert into today_recommendation_history (user_id, day, event, snapshot)
       values ('${user}', (now() at time zone 'UTC')::date, '${kind}', ${snapshot})
       on conflict (user_id, day, event, fingerprint) do nothing`;
    await db.exec(`set role authenticated; set test.sub = 'u1'`);
    await db.exec(event("u1", "seen"));
    await db.exec(event("u1", "seen"));
    await db.exec(event("u1", "opened"));
    await db.exec(event("u1", "started"));
    await assertRejects(() => db.exec(event("u2", "seen")));
    await assertRejects(() => db.exec(event("u1", "suggested")));
    await assertRejects(() => db.exec(`update today_recommendation_history set snapshot = ${snapshot}`));
    assertEquals((await db.query("select event from today_recommendation_history order by event")).rows,
      [{ event: "opened" }, { event: "seen" }, { event: "started" }]);
    await db.exec(`set test.sub = 'u2'`);
    assertEquals((await db.query("select event from today_recommendation_history")).rows, []);
    await db.exec(`set role service_role`);
    await db.exec(`insert into daily_suggestions values ('u1', (now() at time zone 'UTC')::date, ${snapshot})`);
    await db.exec(`update daily_suggestions set recommendation_snapshot = ${snapshot} where user_id = 'u1'`);
    await db.exec(`update daily_suggestions set recommendation_snapshot = ${snapshot} || '{"reason":"phase rotation"}'::jsonb where user_id = 'u1'`);
    await db.exec(`set role authenticated; set test.sub = 'admin'`);
    assertEquals((await db.query("select event from today_recommendation_history order by event")).rows,
      [{ event: "opened" }, { event: "seen" }, { event: "started" }, { event: "suggested" }, { event: "suggested" }]);
    assertEquals((await db.query("select count(distinct prescription_key)::int as keys from today_recommendation_history")).rows, [{ keys: 1 }]);
    await db.exec(`set test.sub = 'u1';
      insert into today_recommendation_history (user_id, day, event, snapshot)
      select 'u1', (now() at time zone 'UTC')::date, 'seen', ${snapshot} || jsonb_build_object('reason', n)
      from generate_series(1, 60) as n`);
    assertEquals((await db.query("select count(*)::int as visits from today_recommendation_history where event <> 'suggested'")).rows, [{ visits: 48 }]);
    await db.exec(`reset role; delete from user_profiles where clerk_user_id = 'u1'`);
    assertEquals((await db.query("select event from today_recommendation_history")).rows, []);
  } finally {
    await db.close();
  }
});
