/**
 * The brief: one page about one person, for the agent that makes today's
 * workout (.planning/today-agent.md, section 1).
 *
 * Code collects and counts here. It never judges: it does not say why a day was
 * skipped, which of two notes is right, or whether a muscle is ready. Those are
 * the agent's to read. So every line carries its date and where it came from,
 * two facts that disagree both stay, and a part with nothing in it says so
 * under NOT KNOWN instead of going missing.
 *
 * Their own words are quoted, never rewritten.
 *
 * Pure: `todayBriefRead.ts` reads the rows. Tested in todayBrief.test.ts; print
 * a real one with scripts/today-engine/brief.mts.
 */
import { addDaysISO } from './plannedDays.ts';
import {
  daysApart, exerciseMuscle, type LoggedSet, type MuscleSets, type PlanRoutine, routineSets, sumSets,
} from './weekPlan.ts';
import { liveNotes, pickTalk, type Reading, type Word, wordsOf } from './todayWords.ts';

export interface BriefSet extends LoggedSet {
  rpe?: number | null;
  seconds?: number | null;
  meters?: number | null;
}
export interface BriefSession {
  day: string;
  name: string | null;
  routine_id: string | null;
  /** Null = logged in the app; else the watch or app it came from. */
  source: string | null;
  minutes: number | null;
  note: string | null;
  exercises: { exercise: PlanRoutine['slots'][number]['exercise']; sets: BriefSet[] }[];
}
export interface BriefOffer {
  day: string;
  kind: string; // planned | rest | new
  routine_id: string | null;
}
export interface BriefPlannedDay {
  day: string;
  kind: string;
  routine_id: string | null;
  workout_name: string | null;
}
export interface BriefPhase {
  seq: number;
  name: string;
  start_offset_weeks: number;
  duration_weeks: number;
  job: string | null;
  training: string | null;
  low_readiness: string | null;
  emphasis: string | null;
  note: string | null;
  pattern: string[] | null;
  steps: number | null;
  cardio_per_week: number | null;
}
export interface BriefInput {
  /** The person's local day, YYYY-MM-DD, and their local time now, HH:MM. */
  today: string;
  time?: string | null;
  profile: {
    goal?: string | null; goal_detail?: string | null; focus?: string[] | null; experience?: string | null;
    sex?: string | null; age?: number | null; weight_kg?: number | null; goal_weight_kg?: number | null;
    minutes?: number | null; days_per_week?: number | null; preferences?: string | null; injuries?: string | null;
    /** What they can train with (exerciseKit.ts); null = not known. */
    equipment?: string[] | null;
    /** The day each answer was last written, when known. */
    dated?: { injuries?: string | null; preferences?: string | null; minutes?: string | null };
  };
  program: { title: string; objective: string | null; goal: string | null; start: string; total_weeks: number; target_date: string | null; made: string } | null;
  phases: BriefPhase[];
  metrics: { kind: string; label?: string | null; unit: string | null; start: number | null; target: number | null; now: number | null; status: string | null }[];
  /** The current phase's routines, in plan order. */
  routines: PlanRoutine[];
  /** Every routine the person has, so an old offer still has its name and work. */
  allRoutines: PlanRoutine[];
  /** Finished sessions of the last 12 weeks, oldest first. */
  sessions: BriefSession[];
  offers: BriefOffer[];
  plannedDays: BriefPlannedDay[];
  planChanges: { day: string; what: string; by: string | null }[];
  notes: { category: string; key: string; value: string; kind: string | null; until: string | null; noted: string }[];
  /** Oldest first, local time. `planning`: said while working on a plan or workout with Drona. */
  chat: { at: string; user: string; drona: string | null; planning?: boolean }[];
  cards: { day: string; title: string; answer: string }[];
  recovery: { day: string; sleep_min: number | null; sleep_is_default: boolean; quality: number | null; readiness: number | null; early_read: boolean; steps: number | null; rhr: number | null; hrv: number | null }[];
  food: { day: string; kcal: number | null; target_kcal: number | null; protein_g: number | null; target_protein_g: number | null; meals: number | null }[];
  weights: { day: string; kg: number }[];
  /** What Drona concluded before (todayWords.ts). Never mixed with what they said. */
  readings?: Reading[];
  /** This week's plan so far, or last week's, in a few lines. */
  weekPlan?: string | null;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Fri 11 Dec" */
export const dayName = (iso: string) => {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
};
const ago = (iso: string, today: string) => {
  const n = daysApart(iso.slice(0, 10), today);
  return n === 0 ? 'today' : n === 1 ? 'yesterday' : n < 0 ? `in ${-n} days` : `${n} days ago`;
};
const quote = (s: string, max: number) => {
  const t = s.replace(/\s+/g, ' ').replace(/"/g, "'").trim();
  return `"${t.length > max ? `${t.slice(0, max).trimEnd()}...` : t}"`;
};
const num = (n: number) => `${Math.round(n * 10) / 10}`;
const total = (m: MuscleSets) => [...m.values()].reduce((a, b) => a + b, 0);
const muscles = (m: MuscleSets) => [...m].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ');

/** Sets that make a session training, not one opened and left. */
const REAL = 4;
/** Full detail for this many days back; older days get one short line. */
const DETAIL_DAYS = 10;
const HISTORY_DAYS = 28;
const MAX_LIFTS = 18;
/** A timer left running overnight says nothing about the session's length. */
const MAX_MINUTES = 240;
/** The same muscles for this share of the offered sets: they did what was offered. */
const DID_OFFER = 60;

const isCardio = (s: BriefSession) => s.exercises.every((e) => exerciseMuscle(e.exercise) === 'cardio' || e.sets.length === 0);
const setsOf = (s: BriefSession): MuscleSets => {
  const out: MuscleSets = new Map();
  for (const e of s.exercises) {
    const m = exerciseMuscle(e.exercise);
    if (m && m !== 'cardio') out.set(m, (out.get(m) ?? 0) + e.sets.length);
  }
  return out;
};

/** "20 kg x 12, 12, 10" / "15, 12" / "45s": the sets as they were done. */
export function setsText(sets: BriefSet[]): string {
  const parts: string[] = [];
  let weight: number | null | undefined;
  for (const s of sets) {
    const w = s.weight_kg && s.weight_kg > 0 ? s.weight_kg : null;
    const what = s.reps ? `${s.reps}` : s.seconds ? `${s.seconds}s` : s.meters ? `${Math.round(s.meters)} m` : '?';
    const effort = s.rpe ? ` (effort ${num(s.rpe)})` : '';
    if (w !== weight && w) parts.push(`${num(w)} kg x ${what}${effort}`);
    else if (w !== weight && weight !== undefined) parts.push(`no weight x ${what}${effort}`);
    else parts.push(`${what}${effort}`);
    weight = w;
  }
  return parts.join(', ');
}

const slotText = (s: PlanRoutine['slots'][number]) => {
  const reps = s.reps_max > 0 ? (s.reps_min === s.reps_max || !s.reps_min ? `${s.reps_max}` : `${s.reps_min}-${s.reps_max}`)
    : s.target_duration_seconds ? `${s.target_duration_seconds}s` : s.target_distance_m ? `${s.target_distance_m} m` : '?';
  return `${s.exercise.name} ${s.sets}x${reps}, rest ${s.rest_seconds}s`;
};

/** The same session saved twice (a sync that ran again): one is enough to count. */
function withoutCopies(sessions: BriefSession[]): { sessions: BriefSession[]; copies: string[] } {
  const seen = new Set<string>();
  const copies: string[] = [];
  const kept = sessions.filter((s) => {
    if (s.exercises.length === 0) return true;
    const key = JSON.stringify([s.day, s.exercises.map((e) => [e.exercise.id, e.sets.map((x) => [x.weight_kg, x.reps, x.seconds, x.meters])])]);
    if (seen.has(key)) {
      copies.push(`${dayName(s.day)} "${s.name ?? 'a workout'}"`);
      return false;
    }
    seen.add(key);
    return true;
  });
  return { sessions: kept, copies };
}

export function buildBrief(input: BriefInput): string {
  const { sessions, copies } = withoutCopies(input.sessions);
  const b = { ...input, sessions };
  const { today } = b;
  const out: string[] = [];
  const unknown: string[] = [];
  const h = (t: string) => out.push('', `## ${t}`);
  const line = (t: string) => out.push(`- ${t}`);
  out.push(`# Brief for ${dayName(today)} ${today.slice(0, 4)}${b.time ? `, ${b.time} their time` : ''}`);

  // ── A. Goal ───────────────────────────────────────────────────────────────
  h('A. The goal');
  const p = b.profile;
  const who = [p.age ? `${p.age} years old` : null, p.sex, p.experience ? `${p.experience} lifter` : null].filter(Boolean).join(', ');
  if (who) line(`Who: ${who}`);
  line(`Goal in their profile: ${p.goal ?? 'not set'}${p.goal_detail ? `, in their words ${quote(p.goal_detail, 300)}` : ''}${p.focus?.length ? `; focus on ${p.focus.join(', ')}` : ''}`);
  const weighed = [...b.weights].sort((x, y) => x.day.localeCompare(y.day));
  if (weighed.length > 0) {
    const last = weighed[weighed.length - 1];
    const first = weighed[0];
    line(`Body weight: ${num(last.kg)} kg on ${dayName(last.day)}${first !== last ? `, ${num(first.kg)} kg on ${dayName(first.day)}` : ''}${p.goal_weight_kg ? `; wants ${num(p.goal_weight_kg)} kg` : ''}`);
  } else unknown.push('body weight in the last 4 weeks');
  const since = b.program ? daysApart(b.program.start, today) : 0;
  const week = Math.floor(since / 7);
  const phase = b.program ? b.phases.find((x) => week >= x.start_offset_weeks && week < x.start_offset_weeks + x.duration_weeks) ?? null : null;
  if (b.program) {
    line(`Program: "${b.program.title}" (goal ${b.program.goal ?? 'not set'}), made ${dayName(b.program.made)}, week ${week + 1} of ${b.program.total_weeks}${b.program.target_date ? `, ends ${b.program.target_date}` : ''}`);
    if (b.program.objective) line(`What it is for: ${quote(b.program.objective, 500)}`);
  } else unknown.push('a program: they follow none');
  if (phase) {
    line(`Phase now: "${phase.name}", week ${week - phase.start_offset_weeks + 1} of ${phase.duration_weeks}${phase.job ? `. Its job: ${phase.job}` : ''}`);
    if (phase.emphasis) line(`It puts first: ${phase.emphasis}`);
    if (phase.training) line(`Its training rule: ${phase.training}`);
    if (phase.low_readiness) line(`Its rule for a low day: ${phase.low_readiness}`);
    if (phase.note) line(`Note on the phase: ${phase.note}`);
    if (phase.steps || phase.cardio_per_week) line(`Also asks for: ${[phase.steps ? `${phase.steps} steps a day` : null, phase.cardio_per_week ? `${phase.cardio_per_week} cardio sessions a week` : null].filter(Boolean).join(', ')}`);
    const next = b.phases.find((x) => x.start_offset_weeks === phase.start_offset_weeks + phase.duration_weeks);
    if (next) line(`Next phase: "${next.name}" from ${dayName(addDaysISO(b.program!.start, next.start_offset_weeks * 7))}`);
  }
  for (const m of b.metrics) {
    line(`Phase number: ${m.label || m.kind.replace(/_/g, ' ')} ${m.target != null ? `target ${num(m.target)} ${m.unit ?? ''}`.trim() : ''}${m.now != null ? `, now ${num(m.now)}` : ', no reading yet'}${m.status && m.status !== 'set' ? ` (${m.status.replace(/_/g, ' ')})` : ''}`);
  }

  // ── B. Plan ───────────────────────────────────────────────────────────────
  h('B. What the phase plans');
  if (b.routines.length === 0) unknown.push('the routines of this phase: none are saved');
  if (phase?.pattern) line(`Week: ${phase.pattern.join(', ')} (day 1 is ${dayName(b.program!.start).slice(0, 3)})`);
  for (const r of b.routines) {
    out.push(`- **${r.name}** (${muscles(routineSets(r)) || 'no sets'})`);
    for (const s of r.slots) out.push(`    - ${slotText(s)}`);
  }
  const ahead = b.plannedDays.filter((d) => d.day >= today).sort((x, y) => x.day.localeCompare(y.day));
  const nameOf = new Map(b.allRoutines.map((r) => [r.id, r] as const));
  const planned = (d: BriefPlannedDay) => (d.kind === 'rest' ? 'rest' : d.workout_name ?? (d.routine_id ? nameOf.get(d.routine_id)?.name : null) ?? 'a session');
  for (const d of ahead) line(`Set by them for ${dayName(d.day)}${d.day === today ? ' (TODAY)' : ''}: ${planned(d)}. This wins.`);
  for (const c of b.planChanges) line(`Plan changed ${dayName(c.day)}: ${c.what}${c.by ? ` (by ${c.by})` : ''}`);

  // ── C. What happened ──────────────────────────────────────────────────────
  h(`C. What really happened, last ${HISTORY_DAYS} days`);
  const from = addDaysISO(today, -HISTORY_DAYS);
  const recent = b.sessions.filter((s) => s.day >= from && s.day <= today);
  const onWorkouts = wordsOf(b).filter((w) => w.ref.startsWith('W'));
  const noteOn = new Map(onWorkouts.map((w) => [b.sessions.find((s) => s.day === w.said && s.note?.trim() === w.text)!, w] as const));
  const label = (w: Word | undefined) => (w ? `[${w.ref}] ` : '');
  const offer = new Map(b.offers.map((o) => [o.day, o] as const));
  const byHand = new Map(b.plannedDays.map((d) => [d.day, d] as const));
  if (recent.length === 0) unknown.push('any workout in the last 4 weeks');
  if (b.offers.length === 0) unknown.push('what Today offered them');
  // Days with nothing logged are one line while the offer stays the same.
  let quiet: { what: string; days: string[] } = { what: '', days: [] };
  const flush = () => {
    const d = quiet.days;
    if (d.length > 0) line(`${d.length === 1 ? d[0] : `${d[0]} to ${d[d.length - 1]} (${d.length} days)`}: ${quiet.what}; nothing logged`);
    quiet = { what: '', days: [] };
  };
  const nothing = (day: string, what: string) => {
    if (quiet.what !== what) flush();
    quiet = { what, days: [...quiet.days, dayName(day)] };
  };
  let offeredDays = 0;
  let didOffer = 0;
  let run = { name: '', days: 0 };
  let longest = { name: '', days: 0 };
  for (let n = HISTORY_DAYS; n >= 0; n -= 1) {
    const day = addDaysISO(today, -n);
    const here = recent.filter((s) => s.day === day);
    const lifts = here.filter((s) => !isCardio(s));
    const cardio = here.filter(isCardio);
    const o = offer.get(day);
    const hand = byHand.get(day);
    const offered = o?.routine_id ? nameOf.get(o.routine_id) : undefined;
    const offeredText = !o ? 'nothing offered' : o.kind === 'rest' ? 'offered rest' : o.kind === 'new' ? 'offered no session' : `offered ${offered?.name ?? 'a session since deleted'}`;
    if (o?.kind === 'planned' && n > 0) {
      offeredDays += 1;
      const name = offered?.name ?? '?';
      run = { name, days: run.name === name ? run.days + 1 : 1 };
      if (run.days > longest.days) longest = run;
    } else if (n > 0) run = { name: '', days: 0 };
    if (!hand && here.length === 0 && n > 0) {
      nothing(day, offeredText);
      continue;
    }
    flush();
    const want = offered ? routineSets(offered) : null;
    const did = sumSets(lifts.map(setsOf));
    const bits: string[] = [];
    if (hand) bits.push(`they set ${planned(hand)}`);
    if (o) bits.push(offeredText);
    if (lifts.length === 0 && n > 0) bits.push(cardio.length > 0 ? 'no lifting' : 'nothing logged');
    if (n === 0 && here.length === 0) bits.push('nothing logged so far');
    for (const s of lifts) {
      bits.push(`did ${s.name ? `"${s.name}"` : 'a workout'}${s.minutes && s.minutes <= MAX_MINUTES ? `, ${s.minutes} min` : ', length unknown'}${s.source ? `, from ${s.source}` : ''} (${muscles(setsOf(s)) || 'no sets'})`);
    }
    if (want && o?.kind === 'planned' && total(did) >= REAL) {
      let hit = 0;
      for (const [m, k] of want) hit += Math.min(k, did.get(m) ?? 0);
      const share = Math.round((hit / Math.max(1, total(want))) * 100);
      if (share >= DID_OFFER) didOffer += 1;
      bits.push(`covers ${share}% of the offered sets, muscle by muscle`);
    }
    if (cardio.length > 0) {
      const min = cardio.reduce((a, s) => a + ((s.minutes ?? 0) <= MAX_MINUTES ? s.minutes ?? 0 : 0), 0);
      const kinds = [...new Set(cardio.map((s) => (s.name ?? 'cardio').toLowerCase()))].join(', ');
      bits.push(`${kinds}${cardio.length > 1 ? ` x${cardio.length}` : ''}${min ? `, ${min} min` : ''}`);
    }
    line(`${dayName(day)}${n === 0 ? ' (TODAY)' : ''}: ${bits.join('; ')}`);
    for (const s of lifts) {
      if (s.note) out.push(`    - ${label(noteOn.get(s))}their note: ${quote(s.note, 300)}`);
      if (n <= DETAIL_DAYS) for (const e of s.exercises) if (e.sets.length > 0) out.push(`    - ${e.exercise.name}: ${setsText(e.sets)}`);
    }
  }
  flush();
  if (offeredDays > 0) line(`Offers: a session on ${offeredDays} days, mostly done on ${didOffer}${longest.days >= 3 ? `; "${longest.name}" was offered ${longest.days} days in a row` : ''}`);
  for (const c of copies) line(`Saved twice, counted once: ${c}`);
  const trained = recent.filter((s) => !isCardio(s) && total(setsOf(s)) >= REAL);
  if (trained.length > 0) {
    const perDay = DAYS.map((d, i) => [d, new Set(trained.filter((s) => new Date(`${s.day}T00:00:00Z`).getUTCDay() === i).map((s) => s.day)).size] as const).filter(([, c]) => c > 0);
    const mins = trained.map((s) => s.minutes ?? 0).filter((m) => m >= 10 && m <= MAX_MINUTES).sort((x, y) => x - y);
    line(`Habit: ${num(new Set(trained.map((s) => s.day)).size / 4)} lifting days a week; by weekday ${perDay.map(([d, c]) => `${d} ${c}`).join(', ')}${mins.length ? `; usual length ${mins[Math.floor(mins.length / 2)]} min` : ''}`);
  }

  // ── D. Body ───────────────────────────────────────────────────────────────
  h('D. Where the body stands');
  const weekStart = b.program ? addDaysISO(b.program.start, week * 7) : addDaysISO(today, -6);
  const inRange = (a: string, z: string) => sumSets(b.sessions.filter((s) => s.day >= a && s.day <= z).map(setsOf));
  const thisWeek = inRange(weekStart, today);
  const last7 = inRange(addDaysISO(today, -7), addDaysISO(today, -1));
  const month = inRange(from, addDaysISO(today, -1));
  const target: MuscleSets = new Map();
  const trainDays = phase?.pattern?.filter((x) => !/^rest/i.test(x)).length ?? b.routines.length;
  for (const [m, n] of sumSets(b.routines.map(routineSets))) target.set(m, (n * trainDays) / b.routines.length);
  const lastDay = new Map<string, { day: string; sets: number }>();
  for (const s of b.sessions) for (const [m, n] of setsOf(s)) {
    const was = lastDay.get(m);
    lastDay.set(m, was && was.day === s.day ? { day: s.day, sets: was.sets + n } : { day: s.day, sets: n });
  }
  const all = [...new Set([...target.keys(), ...month.keys()])].sort((x, y) => (target.get(y) ?? 0) - (target.get(x) ?? 0));
  if (all.length > 0) {
    out.push(`Sets per muscle. This plan week began ${dayName(weekStart)}.`, '',
      '| muscle | plan, a week | done this plan week | last 7 days | usual week (4 weeks) | last worked |', '|---|---|---|---|---|---|');
    for (const m of all) {
      const l = lastDay.get(m);
      out.push(`| ${m} | ${target.has(m) ? Math.round(target.get(m)!) : '-'} | ${thisWeek.get(m) ?? 0} | ${last7.get(m) ?? 0} | ${Math.round((month.get(m) ?? 0) / 4)} | ${l ? `${ago(l.day, today)}, ${l.sets} sets` : 'not in 12 weeks'} |`);
    }
    out.push('');
  }
  let row = 0;
  for (let d = addDaysISO(today, -1); b.sessions.some((s) => s.day === d && !isCardio(s)); d = addDaysISO(d, -1)) row += 1;
  line(`Lifting days in a row up to yesterday: ${row}`);
  // Lifts: the plan's first, then what they do most. Last three times, as done.
  const times = new Map<string, { name: string; days: { day: string; sets: BriefSet[] }[] }>();
  for (const s of b.sessions) for (const e of s.exercises) {
    if (e.sets.length === 0 || exerciseMuscle(e.exercise) === 'cardio') continue;
    if (!times.has(e.exercise.id)) times.set(e.exercise.id, { name: e.exercise.name, days: [] });
    times.get(e.exercise.id)!.days.push({ day: s.day, sets: e.sets });
  }
  const inPlan = new Set(b.routines.flatMap((r) => r.slots.map((s) => s.exercise.id)));
  const lifts = [...times].filter(([id, t]) => inPlan.has(id) || t.days.filter((d) => d.day >= from).length >= 2)
    .sort((x, y) => Number(inPlan.has(y[0])) - Number(inPlan.has(x[0])) || y[1].days.length - x[1].days.length).slice(0, MAX_LIFTS);
  for (const [id, t] of lifts) {
    const heavy = (s: BriefSet[]) => {
      const top = Math.max(0, ...s.map((x) => x.weight_kg ?? 0));
      return setsText(s.filter((x) => (x.weight_kg ?? 0) === top));
    };
    line(`${t.name}${inPlan.has(id) ? ' (in the plan)' : ''}, top sets: ${t.days.slice(-3).map((d) => `${dayName(d.day).slice(4)} ${heavy(d.sets)}`).join(' | ')}`);
  }
  const planned28 = [...inPlan].filter((id) => times.get(id)?.days.some((d) => d.day >= from)).length;
  if (inPlan.size > 0) line(`Of the ${inPlan.size} exercises in the plan they did ${planned28} in the last 4 weeks`);
  const kit = new Map<string, number>();
  for (const s of recent) for (const e of s.exercises) {
    if (exerciseMuscle(e.exercise) !== 'cardio' && e.sets.length > 0) kit.set(e.exercise.category || 'Other', (kit.get(e.exercise.category || 'Other') ?? 0) + e.sets.length);
  }
  if (kit.size > 0) line(`Sets by equipment, last 4 weeks: ${[...kit].sort((x, y) => y[1] - x[1]).map(([k, c]) => `${k} ${c}`).join(', ')} (Other = an exercise they named themselves)`);
  const never = b.routines.flatMap((r) => r.slots.map((s) => s.exercise)).filter((e, i, a) => !times.has(e.id) && a.findIndex((x) => x.id === e.id) === i);
  if (never.length > 0) line(`In the plan, not done in 12 weeks (no weight known): ${never.map((e) => e.name).join(', ')}`);

  // ── E. Words ──────────────────────────────────────────────────────────────
  h('E. What they said');
  const words = wordsOf(b);
  const ofKind = (k: string) => words.filter((w) => w.ref.startsWith(k));
  const { said, left_out } = pickTalk(b.chat);
  if (left_out > 0) out.push(`${left_out} more messages are not shown (app commands and older talk).`);
  if (said.length === 0) unknown.push('anything said to Drona about training lately');
  const messages = ofKind('M');
  for (const c of said) {
    line(`${c.user.trim() ? label(messages.shift()) : ''}${dayName(c.at)} ${c.at.slice(11, 16)} (${ago(c.at, today)}), them: ${c.user.trim() ? quote(c.user, 500) : '(opened a chat from a card or from the "change today" box; their words are not saved)'}`);
    if (c.drona) out.push(`    - Drona: ${quote(c.drona, 220)}`);
  }
  const notes = liveNotes(b);
  const noteWords = ofKind('N');
  if (notes.length > 0) out.push('', 'Drona\'s notes, with the day each was written. A newer one can make an older one wrong:');
  else unknown.push('any note about them');
  for (const n of notes) line(`${label(noteWords.shift())}${n.category}, ${dayName(n.noted)} (${ago(n.noted, today)}), ${n.key}: ${quote(n.value, 400)}${n.kind && n.kind !== 'lasting' ? ` (${n.kind === 'event' ? 'a dated event' : 'for now'}${n.until ? `, until ${n.until}` : ''})` : ''}`);
  out.push('', 'Their settings and sign-up answers (with no date, a dated line above may be newer):');
  const on = (d?: string | null) => (d ? ` (written ${dayName(d)})` : '');
  line(`${label(words.find((w) => w.ref === 'P1'))}Injuries${on(p.dated?.injuries)}: ${p.injuries?.trim() ? quote(p.injuries, 400) : 'left empty'}`);
  line(`${label(words.find((w) => w.ref === 'P2'))}Training preferences${on(p.dated?.preferences)}: ${p.preferences?.trim() ? quote(p.preferences, 600) : 'left empty'}`);
  line(`Minutes a session${on(p.dated?.minutes)}: ${p.minutes ?? 'not set'}; days a week: ${p.days_per_week ?? 'not set'}`);
  if (!p.minutes) unknown.push('how long a session may take');
  if (!p.preferences?.trim() && !b.notes.some((n) => n.category === 'equipment')) unknown.push('where they train and with what');

  // ── F. Recovery ───────────────────────────────────────────────────────────
  h('F. Recovery');
  const rec = b.recovery.filter((r) => r.day > addDaysISO(today, -7) && r.day <= today).sort((x, y) => x.day.localeCompare(y.day));
  for (const r of rec) {
    const bits = [
      r.sleep_min != null ? `slept ${Math.floor(r.sleep_min / 60)}h ${String(r.sleep_min % 60).padStart(2, '0')}m${r.sleep_is_default ? ' (the number the form starts on, may not be real)' : ''}` : null,
      r.quality != null ? `sleep felt ${r.quality} of 5` : null,
      r.readiness != null ? `readiness ${r.readiness} of 100${r.early_read ? ' (early read, little history)' : ''}` : null,
      r.rhr != null ? `resting heart rate ${r.rhr}` : null,
      r.hrv != null ? `HRV ${r.hrv}` : null,
      r.steps != null ? `${r.steps} steps` : null,
    ].filter(Boolean);
    if (bits.length > 0) line(`${dayName(r.day)}${r.day === today ? ' (TODAY)' : ''}: ${bits.join(', ')}`);
  }
  if (!rec.some((r) => r.day === today && (r.sleep_min != null || r.readiness != null))) unknown.push('last night\'s sleep');
  for (const f of b.food) {
    if (f.kcal == null) continue;
    line(`Food ${dayName(f.day)}: ${Math.round(f.kcal)}${f.target_kcal ? ` of ${Math.round(f.target_kcal)}` : ''} kcal, ${Math.round(f.protein_g ?? 0)}${f.target_protein_g ? ` of ${Math.round(f.target_protein_g)}` : ''} g protein, ${f.meals ?? 0} meals logged${(f.meals ?? 0) < 3 ? ' (the day may not be complete)' : ''}`);
  }
  if (b.food.every((f) => f.kcal == null)) unknown.push('what they ate in the last days');

  // ── G. Drona ──────────────────────────────────────────────────────────────
  h('G. What Drona did');
  for (const c of b.cards) line(`${dayName(c.day)}, card "${c.title}": ${c.answer}`);
  line(b.weekPlan?.trim() ? `The week plan:\n${b.weekPlan.trim()}` : 'No week plan yet');
  if (b.readings?.length) {
    out.push('', 'What Drona concluded before. These are Drona\'s readings, NOT their words. They can be wrong, and their words always win:');
    for (const r of b.readings) line(`[${r.id}] ${dayName(r.made)}, ${r.sure}: ${r.says} (because: ${r.because}; kept until ${r.until})`);
  }

  h('NOT KNOWN');
  if (unknown.length === 0) line('nothing important is missing');
  for (const u of unknown) line(u);
  return `${out.join('\n').trim()}\n`;
}
