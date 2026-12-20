/**
 * Reads the rows behind the brief (todayBrief.ts) for one person, as they stood
 * at `now`. With a past `now` nothing later is read, so the agent can be tested
 * on a real old morning. (The database keeps no older copy of some things:
 * a note edited since then shows its new text, and a program ended or a routine
 * deleted since then is missing. So go back only within the current program.)
 *
 * Read only. `db` is a service-role client; every query names the user.
 */
import type { BriefInput, BriefPhase, BriefSession } from './todayBrief.ts';
import { addDaysISO } from './plannedDays.ts';
import { isTimeZone, wallClock } from './wallClock.ts';
import type { PlanRoutine } from './weekPlan.ts';
import { kitFromWords, readKit } from './exerciseKit.ts';
import { weekPatternFor } from './weekPattern.ts';

// deno-lint-ignore no-explicit-any
type Any = any;

const EX = 'id, name, muscle_group, target_muscle, swap_pattern, category, metric_type';
/** The chats that can say something about training. Food logs are not among them. */
const CHAT_MODES = ['chat', 'discuss_plan', 'discuss_program', 'discuss_workout', 'refine_plan', 'refine_program', 'refine_workout', 'live_workout'];
const CHAT_DAYS = 21;
const n = (v: unknown): number | null => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

export async function readBrief(db: Any, userId: string, now: Date): Promise<BriefInput> {
  const iso = now.toISOString();
  const back = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
  const rows = async (what: string, q: PromiseLike<{ data: Any; error: Any }>): Promise<Any[]> => {
    const { data, error } = await q;
    if (error) throw new Error(`brief, ${what}: ${error.message}`);
    return Array.isArray(data) ? data : data ? [data] : [];
  };

  const [u] = await rows('profile', db.from('user_profiles').select('goal, goals, goal_detail, goal_focus_areas, experience_level, gender, date_of_birth, weight_kg, goal_weight_kg, session_minutes, weekly_target_sessions, training_preferences, injury_notes, timezone').eq('clerk_user_id', userId).maybeSingle());
  // Apart from the row above: a database from before the column must not stop the brief.
  const { data: kitRow } = await db.from('user_profiles').select('equipment').eq('clerk_user_id', userId).maybeSingle();
  const tz = isTimeZone(u?.timezone) ? u.timezone as string : 'UTC';
  const clock = (t: string) => wallClock(t, tz) ?? t;
  const local = (t: string) => clock(t).slice(0, 10);
  const today = local(iso);
  const ago = (days: number) => addDaysISO(today, -days);

  const [programs, routineRows, workouts, offers, planned, changes, notes, chat, cards, metrics, recovery, food] = await Promise.all([
    rows('program', db.from('coach_programs').select('*').eq('user_id', userId).eq('status', 'active').lte('created_at', iso).order('created_at', { ascending: false }).limit(1)),
    rows('routines', db.from('routines').select(`id, name, created_at, program_phase_id, routine_exercises(sets, reps_min, reps_max, rest_seconds, order, note, target_duration_seconds, target_distance_m, exercises(${EX}))`).eq('user_id', userId).lte('created_at', iso).order('created_at')),
    rows('workouts', db.from('workouts').select(`name, routine_id, source, notes, started_at, finished_at, duration_seconds, workout_sets(completed, set_type, weight_kg, reps, rpe, duration_seconds, distance_m, order, exercises(${EX}))`).eq('user_id', userId).not('finished_at', 'is', null).gte('started_at', back(84)).lte('finished_at', iso).order('started_at', { ascending: false }).limit(300)),
    rows('offers', db.from('daily_suggestions').select('day, kind, routine_id').eq('user_id', userId).gte('day', ago(28)).lte('day', today)),
    rows('planned days', db.from('planned_days').select('day, kind, routine_id, workout, source').eq('user_id', userId).gte('day', ago(28)).lte('created_at', iso)),
    rows('plan changes', db.from('plan_changes').select('occurred_at, entity, action, source, label').eq('user_id', userId).gte('occurred_at', back(14)).lte('occurred_at', iso).order('occurred_at', { ascending: false }).limit(40)),
    rows('notes', db.from('coach_memory').select('category, key, value, kind, expires_on, updated_at').eq('user_id', userId).eq('status', 'active').lte('updated_at', iso).order('updated_at', { ascending: false }).limit(60)),
    rows('chat', db.from('coach_traces').select('request_at, mode, user_message, last_user_message_preview, response_text, response_preview').eq('user_id', userId).or('status.eq.success,user_message.not.is.null').in('mode', CHAT_MODES).gte('request_at', back(CHAT_DAYS)).lte('request_at', iso).order('request_at', { ascending: false }).limit(120)),
    rows('cards', db.from('drona_cards').select('title, status, created_at').eq('user_id', userId).gte('created_at', back(14)).lte('created_at', iso).order('created_at', { ascending: false }).limit(6)),
    rows('metrics', db.from('daily_metrics').select('metric_date, metric_type, value').eq('user_id', userId).gte('metric_date', ago(28)).lte('metric_date', today)),
    rows('recovery facts', db.from('drona_recovery_day_facts').select('day, sleep_matches_prefill, readiness_provisional').eq('user_id', userId).gte('day', ago(7)).lte('day', today)),
    rows('food', db.from('drona_day_facts').select('day, kcal, target_kcal, protein_g, target_protein_g, meals').eq('user_id', userId).gte('day', ago(3)).lt('day', today).order('day')),
  ]);

  const prog = programs[0] ?? null;
  // Dated answers, and what they asked for before sign-up (user_inputs). A
  // database without the table yet gives no dates, as before.
  const { data: inputRows } = await db.from('user_inputs').select('place, words, said_at').eq('user_id', userId)
    .or('place.like.profile.%,place.eq.onboarding_edit').lte('said_at', iso).order('said_at', { ascending: false }).limit(60);
  const inputs: Any[] = inputRows ?? [];
  const answered = (column: string): string | null => {
    const at = inputs.find((i) => i.place === `profile.${column}`)?.said_at;
    return at ? local(at) : null;
  };
  const beforeSignUp = inputs.filter((i) => i.place === 'onboarding_edit').map((i) => ({ at: clock(i.said_at), user: i.words as string, drona: null, planning: true }));

  const [phaseRows, metricRows] = prog
    ? await Promise.all([
      rows('phases', db.from('coach_program_phases').select('*').eq('program_id', prog.id).order('seq')),
      rows('phase metrics', db.from('coach_program_phase_metrics').select('phase_id, seq, kind, ref, unit, start_value, target_value, current_value, status').eq('program_id', prog.id).order('seq')),
    ])
    : [[], []];
  const week = prog ? Math.floor((Date.parse(today) - Date.parse(prog.start_date)) / (7 * 86_400_000)) : 0;
  const now_ = phaseRows.find((x: Any) => week >= x.start_offset_weeks && week < x.start_offset_weeks + x.duration_weeks);

  const toRoutine = (r: Any): PlanRoutine => ({
    id: r.id,
    name: r.name,
    slots: (r.routine_exercises ?? []).filter((x: Any) => x.exercises).sort((a: Any, b: Any) => (a.order ?? 0) - (b.order ?? 0)).map((x: Any) => ({
      exercise: x.exercises, sets: x.sets ?? 3, reps_min: x.reps_min ?? 0, reps_max: x.reps_max ?? 0, rest_seconds: x.rest_seconds ?? 90,
      note: x.note, target_duration_seconds: x.target_duration_seconds, target_distance_m: x.target_distance_m,
    })),
  });
  const toSession = (w: Any): BriefSession => {
    const per = new Map<string, BriefSession['exercises'][number]>();
    for (const s of [...(w.workout_sets ?? [])].sort((a: Any, b: Any) => (a.order ?? 0) - (b.order ?? 0))) {
      if (!s.exercises || s.completed === false || s.set_type === 'warmup') continue;
      if (!per.has(s.exercises.id)) per.set(s.exercises.id, { exercise: s.exercises, sets: [] });
      per.get(s.exercises.id)!.sets.push({ weight_kg: n(s.weight_kg), reps: n(s.reps), rpe: n(s.rpe), seconds: n(s.duration_seconds), meters: n(s.distance_m) });
    }
    return {
      day: local(w.started_at), name: w.name, routine_id: w.routine_id, source: w.source, note: w.notes,
      minutes: w.duration_seconds ? Math.round(w.duration_seconds / 60) : null, exercises: [...per.values()],
    };
  };
  const phases: BriefPhase[] = phaseRows.map((x: Any) => ({
    seq: x.seq, name: x.name, start_offset_weeks: x.start_offset_weeks, duration_weeks: x.duration_weeks, job: x.job_text,
    training: x.training_directive, low_readiness: x.readiness_directive, emphasis: x.training_block?.emphasis ?? null, note: x.training_block?.note ?? null,
    pattern: weekPatternFor(x.training_block) ?? null, steps: x.activity_steps_target, cardio_per_week: x.cardio_sessions_per_week,
  }));

  const dayOf = new Map<string, Any>();
  for (const m of metrics) dayOf.set(m.metric_date, { ...(dayOf.get(m.metric_date) ?? {}), [m.metric_type]: n(m.value) });
  const fact = new Map(recovery.map((r: Any) => [r.day, r] as const));
  // One line a day per kind of change: five routines saved at once are one event.
  const grouped = new Map<string, { day: string; by: string | null; names: string[]; what: string }>();
  for (const c of changes) {
    const day = local(c.occurred_at);
    const k = `${day}|${c.entity}|${c.action}|${c.source}`;
    if (!grouped.has(k)) grouped.set(k, { day, by: c.source, names: [], what: `${String(c.entity).replace(/_/g, ' ')} ${c.action}` });
    if (c.label && !grouped.get(k)!.names.includes(c.label)) grouped.get(k)!.names.push(c.label);
  }
  const age = u?.date_of_birth ? Math.floor((Date.parse(today) - Date.parse(u.date_of_birth)) / (365.25 * 86_400_000)) : null;

  return {
    today,
    time: clock(iso).slice(11, 16),
    profile: {
      goal: u?.goals?.length ? u.goals.join(', ') : u?.goal, goal_detail: u?.goal_detail, focus: u?.goal_focus_areas, experience: u?.experience_level, sex: u?.gender, age,
      weight_kg: n(u?.weight_kg), goal_weight_kg: n(u?.goal_weight_kg), minutes: n(u?.session_minutes), days_per_week: n(u?.weekly_target_sessions),
      preferences: u?.training_preferences, injuries: u?.injury_notes,
      equipment: readKit(kitRow?.equipment) ?? kitFromWords(u?.training_preferences, notes),
      dated: { injuries: answered('injury_notes'), preferences: answered('training_preferences'), minutes: answered('session_minutes') },
    },
    program: prog ? { title: prog.title, objective: prog.objective, goal: prog.goal, start: prog.start_date, total_weeks: prog.total_weeks, target_date: prog.target_date, made: local(prog.created_at) } : null,
    phases,
    metrics: metricRows.filter((m: Any) => m.phase_id === now_?.id).map((m: Any) => ({ kind: m.kind, label: m.ref && !/^[0-9a-f-]{36}$/i.test(m.ref) ? `${m.kind.replace(/_/g, ' ')} (${m.ref})` : null, unit: m.unit, start: n(m.start_value), target: n(m.target_value), now: n(m.current_value), status: m.status })),
    routines: routineRows.filter((r: Any) => now_ && r.program_phase_id === now_.id).map(toRoutine),
    allRoutines: routineRows.map(toRoutine),
    sessions: workouts.map(toSession).reverse(),
    // A day Drona's own daily run set is what the card offered, not a choice of theirs.
    offers: offers.filter((o: Any) => !planned.some((d: Any) => d.source === 'drona' && d.day === o.day))
      .concat(planned.filter((d: Any) => d.source === 'drona' && d.day <= today).map((d: Any) => ({ day: d.day, kind: d.kind === 'rest' ? 'rest' : 'planned', routine_id: d.routine_id }))),
    plannedDays: planned.filter((d: Any) => d.source !== 'drona').map((d: Any) => ({ day: d.day, kind: d.kind, routine_id: d.routine_id, workout_name: typeof d.workout?.name === 'string' ? d.workout.name : null })),
    planChanges: [...grouped.values()].slice(0, 8).map((g) => ({ day: g.day, what: `${g.what}${g.names.length ? `: ${g.names.slice(0, 8).join(', ')}` : ''}`, by: g.by })),
    notes: notes.map((m: Any) => ({ category: m.category, key: m.key, value: m.value, kind: m.kind, until: m.expires_on, noted: local(m.updated_at) })),
    chat: chat.map((c: Any) => ({ at: clock(c.request_at), user: c.user_message ?? c.last_user_message_preview ?? '', drona: c.response_text ?? c.response_preview, planning: c.mode !== 'chat' })).concat(beforeSignUp).sort((a: Any, b: Any) => String(a.at).localeCompare(String(b.at))),
    cards: cards.map((c: Any) => ({ day: local(c.created_at), title: c.title, answer: ({ pending: 'not answered', applied: 'they said yes', dismissed: 'they closed it' } as Record<string, string>)[c.status] ?? c.status })),
    recovery: [...dayOf].map(([day, m]) => ({
      day, sleep_min: m.sleep_minutes ?? null, sleep_is_default: !!fact.get(day)?.sleep_matches_prefill, quality: m.sleep_quality ?? null,
      readiness: m.readiness_score ?? null, early_read: !!fact.get(day)?.readiness_provisional, steps: m.steps ?? null, rhr: m.resting_hr_bpm ?? null, hrv: m.hrv_sdnn_ms ?? null,
    })),
    food: food.map((f: Any) => ({ day: f.day, kcal: n(f.kcal), target_kcal: n(f.target_kcal), protein_g: n(f.protein_g), target_protein_g: n(f.target_protein_g), meals: n(f.meals) })),
    weights: metrics.filter((m: Any) => m.metric_type === 'bodyweight_kg').map((m: Any) => ({ day: m.metric_date, kg: Number(m.value) })),
  };
}
