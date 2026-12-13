/**
 * What would Drona have offered? Runs the real week plan and day check for one
 * person on real past mornings, each with only what was known that morning.
 * Reads the live database, writes nothing to it. API credit: 15 to 40 cents
 * a week plan, 3 to 10 cents for a morning with news, nothing for a quiet one.
 *
 *   export ANTHROPIC_API_KEY=...
 *   USER_ID=user_... FROM=2026-11-30 DAYS=8 OUT=/folder/outside/the/repo npx tsx scripts/today-engine/think.mts
 *   SAY="08:00 only 20 minutes" SAY_ON=2026-12-02  adds a made-up message on that day (before that morning's run)
 *   REUSE=1 keeps a week plan already saved in OUT
 *   PAGES=1 also saves the pages Drona read
 *
 * OUT gets one readable file per morning. It is private data: never commit it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { planTheDay, planTheWeek } from '../../supabase/functions/_shared/todayAgent.ts';
import { dayName } from '../../supabase/functions/_shared/todayBrief.ts';
import { readBrief } from '../../supabase/functions/_shared/todayBriefRead.ts';
import { type SavedDay, type SavedWeek, whereWeStand } from '../../supabase/functions/_shared/todayNews.ts';
import { addDaysISO } from '../../supabase/functions/_shared/plannedDays.ts';

const { USER_ID, FROM, OUT, ANTHROPIC_API_KEY } = process.env;
if (!USER_ID || !FROM || !OUT || !ANTHROPIC_API_KEY) throw new Error('needs USER_ID, FROM, OUT and ANTHROPIC_API_KEY');
if (resolve(OUT).startsWith(resolve(fileURLToPath(new URL('../..', import.meta.url))))) throw new Error('OUT must be outside the repo: it is private data');
mkdirSync(OUT, { recursive: true });
const file = process.env.ENV_FILE ?? new URL('../../.env.local', import.meta.url);
const env = Object.fromEntries(readFileSync(file, 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const db = createClient(env.EXPO_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const catalog: any[] = [];
for (let at = 0; ; at += 1000) {
  const { data, error } = await db.from('exercises').select('id, name, muscle_group, target_muscle, swap_pattern, category, metric_type, created_by').or(`created_by.is.null,created_by.eq.${USER_ID}`).order('id').range(at, at + 999);
  if (error) throw error;
  catalog.push(...data);
  if (data.length < 1000) break;
}

// Sonnet 5.5, dollars per million tokens.
let spent = 0;
const usage: string[] = [];
const deps = {
  anthropicKey: ANTHROPIC_API_KEY,
  logFaults: (step: string, faults: string[]) => { usage.push(`${step} sent back: ${faults.join(' ')}`); },
  logUsage: (u: any) => {
    const usd = (u.input_tokens * 2 + u.output_tokens * 10 + u.cache_read * 0.1 + u.cache_write * 2.5) / 1e6;
    spent += usd;
    usage.push(`${u.step}: ${u.input_tokens + u.cache_read + u.cache_write} in, ${u.output_tokens} out, ${(u.latency_ms / 1000).toFixed(0)} s, ${(usd * 100).toFixed(1)} cents${u.error ? `, ${u.error}` : ''}`);
  },
};

const workoutText = (w: SavedDay['workout']) => w?.exercises.map((e) => `   ${e.name} ${e.sets}x${e.target_duration_seconds ? `${e.target_duration_seconds}s` : `${e.reps_min}-${e.reps_max}`}${e.weight_kg ? ` at ${e.weight_kg} kg` : ''}`).join('\n') ?? '';
const wordsText = (l: any[]) => l.map((x) => `   ${x.refs.join(', ')} ${x.kind}, ${x.lasts}${x.from ? ` from ${x.from}` : ''}${x.until ? ` until ${x.until}` : ''}: ${x.means} -> ${x.used}`).join('\n');
const problemsText = (p: any[][]) => p.map((r, i) => `   round ${i + 1}: ${r.map((x) => `${x.ref} ${x.kind}: ${x.what} (${x.exercises.join(', ')})`).join(' | ')}`).join('\n');

let week: SavedWeek | null = null;
let mornings: SavedDay[] = [];
for (let i = 0; i < Number(process.env.DAYS ?? 7); i += 1) {
  const day = addDaysISO(FROM, i);
  // 01:30 UTC is early morning in India and the small hours in Europe.
  const b = await readBrief(db, USER_ID, new Date(`${day}T${process.env.AT_UTC ?? '01:30'}:00Z`));
  if (process.env.SAY && process.env.SAY_ON === b.today) b.chat.push({ at: `${b.today} ${process.env.SAY.slice(0, 5)}`, user: process.env.SAY.slice(6), drona: null });
  usage.length = 0;
  const out: string[] = [];
  if (!week || b.today > week.ends_on || mornings.at(-1)?.remake_week) {
    const saved = `${OUT}/${b.today}-week.json`;
    if (process.env.REUSE && existsSync(saved)) week = JSON.parse(readFileSync(saved, 'utf8')) as SavedWeek;
    else {
      const last = mornings.at(-1);
      const r = await planTheWeek({ ...b, readings: last?.readings ?? week?.readings ?? [], weekPlan: week ? `Focus was: ${week.focus}` : null }, catalog, deps, week ? whereWeStand(week, mornings, b.today).standing : []);
      if (process.env.PAGES) writeFileSync(`${OUT}/${b.today}-week-page.md`, r.page);
      if (!r.week) {
        console.log(`${b.today}: no week plan. ${r.faults.join(' ')}\n${usage.join('\n')}`);
        break;
      }
      week = r.week;
      writeFileSync(saved, JSON.stringify(week, null, 1));
      out.push(`WEEK PLAN, made ${dayName(b.today)}`, `Focus: ${week.focus}`, ...week.days.map((d) => `${dayName(d.day)}: ${d.session ? `${d.session} ${week!.sessions.find((s) => s.id === d.session)?.name}` : 'rest'}`),
        ...week.sessions.map((s) => `\n${s.id} ${s.name}. ${s.why}\n${s.exercises.map((e) => `   ${e.name} ${e.sets}x${e.seconds ? `${e.seconds}s` : `${e.reps_min}-${e.reps_max}`} (${e.load})`).join('\n')}`),
        `\nIf: ${week.if_then.join(' ')}`, `Question: ${week.question ? `${week.question.ask} ${week.question.options.map((o) => `[${o}]`).join(' ')}` : 'none'}`,
        `\nWhat they said, and how long it is true:\n${wordsText(r.words)}`, `Drona's own readings:\n${week.readings.map((x) => `   ${x.sure}: ${x.says} (because ${x.because}; until ${x.until})`).join('\n') || '   none'}`, `Second AI:\n${problemsText(r.problems) || '   nothing wrong'}`, '');
    }
    mornings = [];
  }
  const r = await planTheDay(b, catalog, week, mornings, deps);
  if (process.env.PAGES && r.page) writeFileSync(`${OUT}/${b.today}-page.md`, r.page);
  mornings.push(r.day);
  const d = r.day;
  out.push(`MORNING of ${dayName(b.today)} (${d.by}, ${d.change}, ${d.how_sure})`, `News: ${r.news.map((n) => n.text).join(' | ') || 'none, no AI used'}`,
    `Card: ${d.workout ? `${d.workout.name}. ` : ''}${d.card}${d.offer_lighter ? ' [Go lighter]' : ''}`, workoutText(d.workout), d.question ? `Question: ${d.question.ask} ${d.question.options.map((o) => `[${o}]`).join(' ')}` : '',
    r.what_happened ? `Drona's thinking: ${r.what_happened}` : '', r.words.length ? `Their words:\n${wordsText(r.words)}` : '', r.problems.length ? `Second AI:\n${problemsText(r.problems)}` : '',
    d.help !== 'none' ? `Help: ${d.help}` : '', d.remake_week ? 'The week will be planned again.' : '', usage.length ? `(${usage.join('; ')})` : '');
  const text = `${out.filter(Boolean).join('\n')}\n`;
  writeFileSync(`${OUT}/${b.today}.md`, text);
  console.log(text);
}
console.log(`About ${(spent * 100).toFixed(1)} cents in all.`);
