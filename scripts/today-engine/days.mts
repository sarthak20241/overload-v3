/**
 * What does a normal day look like? On real past days of people with a phase
 * plan: how often is there news that morning, which kind, and after a missed
 * session, what do people really do next?
 *
 *   ENV_FILE=/path/.env.local npx tsx scripts/today-engine/days.mts     WHO=all adds admin accounts
 *
 * Read only, prints counts only. A day counts from the first session on the plan
 * to 7 days after the last one: later than that the person has left.
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { addDaysISO } from '../../supabase/functions/_shared/plannedDays.ts';
import { wallClock } from '../../supabase/functions/_shared/wallClock.ts';
import { daysApart } from '../../supabase/functions/_shared/weekPlan.ts';

const file = process.env.ENV_FILE ?? new URL('../../.env.local', import.meta.url);
const env = Object.fromEntries(readFileSync(file, 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const db = createClient(env.EXPO_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
// deno-lint-ignore no-explicit-any
type Any = any;
async function all(table: string, select: string, filter: (q: Any) => Any = (q) => q): Promise<Any[]> {
  const out: Any[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await filter(db.from(table).select(select)).order('id', { ascending: true }).range(from, from + 499);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...data);
    if (data.length < 500) return out;
  }
}

const { data: admins } = await db.from('admin_users').select('*');
const adminText = JSON.stringify(admins ?? []);
const programs = await all('coach_programs', 'id, user_id, start_date, created_at');
const routines = await all('routines', 'id, user_id, name, created_at, program_phase_id, routine_exercises(exercises(muscle_group))', (q) => q.not('program_phase_id', 'is', null));
const users = [...new Set(routines.map((r) => r.user_id as string))].filter((u) => process.env.WHO === 'all' || !adminText.includes(u));
const { data: firstTrace } = await db.from('coach_traces').select('request_at').order('request_at').limit(1);
const chatFrom = String(firstTrace?.[0]?.request_at ?? '').slice(0, 10);

const count: Record<string, number> = {};
const add = (k: string, by = 1) => { count[k] = (count[k] ?? 0) + by; };
const after: Record<string, { same: number; next: number; other: number }> = {};
const perPerson: { days: number; quiet: number; fresh: number }[] = [];

for (const u of users) {
  const { data: prof } = await db.from('user_profiles').select('timezone, weekly_target_sessions').eq('clerk_user_id', u).maybeSingle();
  const tz = prof?.timezone ?? 'Asia/Kolkata';
  const local = (t: string) => (wallClock(t, tz) ?? t).slice(0, 10);
  const start = programs.filter((p) => p.user_id === u).map((p) => p.start_date as string).sort()[0];
  if (!start) continue;
  const rows = (await all('workouts', 'id, routine_id, started_at, workout_sets(completed, set_type, exercises(muscle_group))', (q) => q.eq('user_id', u).not('finished_at', 'is', null)))
    .map((w) => ({ day: local(w.started_at), routine: w.routine_id as string | null, sets: (w.workout_sets ?? []).filter((s: Any) => s.completed !== false && s.set_type !== 'warmup' && s.exercises) }))
    .filter((w) => w.day >= start && w.sets.length >= 4).sort((a, b) => a.day.localeCompare(b.day));
  if (rows.length < 2) continue;
  const said = new Set((await all('coach_traces', 'id, request_at, mode, user_message, last_user_message_preview', (q) => q.eq('user_id', u).in('mode', ['chat', 'discuss_workout', 'refine_workout', 'refine_plan', 'discuss_plan'])))
    .filter((c) => (c.user_message ?? c.last_user_message_preview ?? '').trim()).map((c) => local(c.request_at)));
  const { data: ready } = await db.from('daily_metrics').select('metric_date, value').eq('user_id', u).eq('metric_type', 'readiness_score');
  const readiness = new Map((ready ?? []).map((r: Any) => [r.metric_date as string, Number(r.value)]));

  // After a session of the plan, which of the plan's sessions came next, and how many days later?
  const byId = new Map(routines.filter((r) => r.user_id === u).map((r) => [r.id as string, r]));
  const orderOf = (phase: string) => [...byId.values()].filter((r) => r.program_phase_id === phase).sort((a, b) => a.created_at.localeCompare(b.created_at)).map((r) => r.id as string);
  const planned = rows.filter((w) => w.routine && byId.has(w.routine));
  for (let i = 1; i < planned.length; i++) {
    const a = byId.get(planned[i - 1].routine!)!, b = byId.get(planned[i].routine!)!;
    const order = orderOf(a.program_phase_id);
    if (a.program_phase_id !== b.program_phase_id || order.length < 2) continue;
    const gap = daysApart(planned[i - 1].day, planned[i].day);
    const k = gap <= 2 ? '1-2 days later' : gap <= 4 ? '3-4 days later' : '5+ days later';
    after[k] ??= { same: 0, next: 0, other: 0 };
    const step = (order.indexOf(b.id) - order.indexOf(a.id) + order.length) % order.length;
    after[k][step === 0 ? 'same' : step === 1 ? 'next' : 'other'] += 1;
  }

  // Morning by morning. Expected rhythm: their own average over the last 28 days.
  const trained = new Map<string, typeof rows>();
  for (const w of rows) trained.set(w.day, [...(trained.get(w.day) ?? []), w]);
  const me = { days: 0, quiet: 0, fresh: 0 };
  const last = addDaysISO(rows[rows.length - 1].day, 7);
  const today = local(new Date().toISOString());
  for (let day = addDaysISO(rows[0].day, 1); day <= last && day < today; day = addDaysISO(day, 1)) {
    const before = rows.filter((w) => w.day < day);
    const lastW = before[before.length - 1];
    const gap = daysApart(lastW.day, day);
    const month = new Set(before.filter((w) => daysApart(w.day, day) <= 28).map((w) => w.day)).size;
    const span = Math.min(28, daysApart(rows[0].day, day) + 1);
    const usualGap = Math.max(1, span / Math.max(1, month));
    const yesterday = addDaysISO(day, -1);
    const news: string[] = [];
    // The same news a second morning is not news: the agent already answered it.
    let fresh = false;
    if (said.has(day) || said.has(yesterday)) { news.push('they wrote to Drona in the last day'); if (said.has(yesterday)) fresh = true; }
    if (gap >= 5) { news.push('5 or more days with no training'); if (gap === 5) fresh = true; }
    else if (gap > Math.ceil(usualGap) + 1) { news.push('later than their usual rhythm, no word why'); if (gap === Math.ceil(usualGap) + 2) fresh = true; }
    if (gap === 1 && !trained.get(yesterday)!.some((w) => w.routine && byId.has(w.routine))) { news.push('yesterday they did something outside the plan'); if (!before.some((w) => w.day < yesterday && daysApart(w.day, day) <= 8 && !(w.routine && byId.has(w.routine)))) fresh = true; }
    const base = [...readiness].filter(([d]) => d < day && daysApart(d, day) <= 28).map(([, v]) => v);
    if (readiness.has(day) && base.length >= 7 && readiness.get(day)! <= base.reduce((x, y) => x + y, 0) / base.length - 15) { news.push('recovery far below their own normal'); fresh = true; }
    me.days += 1;
    add('days');
    if (day >= chatFrom) add('days inside the chat record');
    if (news.length === 0) { me.quiet += 1; add('quiet'); }
    if (fresh) { add('NEW that morning, not yesterday\'s news again'); me.fresh += 1; }
    if (news.length > 1) add('two or more at once');
    for (const x of news) add(`- ${x}`);
    if (trained.has(day)) { add('trained that day'); if (news.length) add('trained, with news that morning'); }
  }
  perPerson.push(me);
}

const pct = (a: number, b: number) => `${Math.round((100 * a) / Math.max(1, b))}%`;
console.log(`${perPerson.length} people, ${count.days} days (chat words are kept since ${chatFrom}: ${count['days inside the chat record'] ?? 0} of the days)`);
console.log(`nothing new that morning: ${count.quiet} (${pct(count.quiet, count.days)}), mean over people ${Math.round((100 * perPerson.reduce((x, p) => x + p.quiet / p.days, 0)) / perPerson.length)}%`);
for (const [k, v] of Object.entries(count).sort((a, b) => b[1] - a[1])) if (k.startsWith('-') || k.startsWith('tr') || k.startsWith('two') || k.startsWith('NEW')) console.log(`  ${k}: ${v} (${pct(v, count.days)})`);
console.log('\nAfter one plan session, the next plan session they did was:');
for (const [k, v] of Object.entries(after).sort()) { const t = v.same + v.next + v.other; console.log(`  ${k}: the next in the order ${v.next} (${pct(v.next, t)}), the same again ${v.same}, another one ${v.other}`); }
console.log('per person (days, nothing new, really new):', perPerson.map((p) => `${p.days}/${p.quiet}/${p.fresh}`).join('  '));
