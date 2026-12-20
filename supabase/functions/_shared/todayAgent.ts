/**
 * Drona plans the week, and changes a day only when something is new
 * (.planning/today-daily-plan.md).
 *
 *   planTheWeek   once, when a plan week starts. Reads the whole brief, says what
 *                 each thing they said means and which days it is about, and
 *                 writes every session of the week in full.
 *   planTheDay    most mornings: no AI, today is the week's session. With news
 *                 (todayNews.ts): Drona reads one short page and makes the
 *                 smallest change that solves it.
 *   second reader another AI call. It sees only the person's own words and the
 *                 result, and looks for anything that goes against them.
 *
 * Code puts the facts in shape, keeps the dates, finds the weights in the log and
 * checks what can be counted. It never judges an injury or a wish.
 *
 * Nothing here reads or writes a database, and fetch is injected. Never throws:
 * when the AI fails, the week plan's session is the answer, or one question when
 * there may be new pain. Tested in todayAgent.test.ts with a scripted model.
 */
import { estimateWorkoutMinutes } from '../ai-coach/sessionTime.ts';
import { nextWeight } from './dayPlan.ts';
import { rankSwaps } from './exerciseSwaps.ts';
import { homeMoves } from './homeMoves.ts';
import { addDaysISO, type DayWorkout, type DayWorkoutExercise } from './plannedDays.ts';
import { SONNET_MODEL } from './sonnet.ts';
import { type BriefInput, buildBrief, dayName, setsText } from './todayBrief.ts';
import {
  type Change, mayBePain, type News, newsToday, type Now, lifted, onlyWeakSign, type PlannedExercise, type PlannedSession, type Question,
  type SavedDay, type SavedWeek, type Sure, type WeekDay, whereWeStand,
} from './todayNews.ts';
import {
  LASTS, minutesOn, nextReadings, type ReadingLine, settle, type Standing, stillOpen, tickErrors, trueOn, type Word, WORD_KINDS, type WordLine, wordsOf,
} from './todayWords.ts';
import { daysApart, type EngineExercise, exerciseMuscle, sessionSets, sumSets } from './weekPlan.ts';

// ── Talking to the model ────────────────────────────────────────────────────

export interface AgentDeps {
  anthropicKey: string;
  fetchFn?: typeof fetch;
  model?: string;
  timeoutMs?: number;
  /** Why an answer was sent back, for us to look at. */
  logFaults?: (step: string, faults: string[]) => void;
  logUsage?: (u: { step: string; input_tokens: number; output_tokens: number; cache_read: number; cache_write: number; latency_ms: number; status: 'success' | 'error'; error?: string }) => void;
}
// deno-lint-ignore no-explicit-any
type Json = any;

const str = { type: 'string' };
const int = { type: 'integer' };
const orNull = (t: Json) => ({ anyOf: [t, { type: 'null' }] });
const list = (items: Json) => ({ type: 'array', items });
const obj = (properties: Record<string, Json>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const oneOf = (values: readonly string[]) => ({ type: 'string', enum: [...values] });

const WORD_SCHEMA = obj({
  refs: list(str), kind: oneOf(WORD_KINDS), means: str, lasts: oneOf(LASTS), from: orNull(str), until: orNull(str), minutes: orNull(int), used: str,
});
const READING_SCHEMA = obj({ says: str, because: str, sure: oneOf(['likely', 'maybe']), until: orNull(str) });
const EXERCISE_SCHEMA = obj({
  name: str, sets: int, reps_min: int, reps_max: int, seconds: orNull(int), rest_seconds: int, load: oneOf(['normal', 'hold', 'lighter']),
});
const QUESTION_SCHEMA = orNull(obj({ ask: str, options: list(str) }));

const WEEK_SCHEMA = obj({
  words: list(WORD_SCHEMA), not_about_training: list(str),
  readings: list(READING_SCHEMA), readings_over: list(str),
  focus: str,
  sessions: list(obj({ id: str, name: str, based_on: orNull(str), exercises: list(EXERCISE_SCHEMA), why: str })),
  days: list(obj({ day: str, session: orNull(str) })),
  if_then: list(str),
  question: QUESTION_SCHEMA,
});
const DAY_SCHEMA = obj({
  words: list(WORD_SCHEMA), not_about_training: list(str),
  standing: list(obj({ id: str, used: str, over: { type: 'boolean' } })),
  readings: list(READING_SCHEMA), readings_over: list(str),
  what_happened: str,
  how_sure: oneOf(['sure', 'likely', 'maybe', 'unknown']),
  change: oneOf(['keep', 'move', 'lighter', 'swap', 'new', 'rest']),
  days: list(obj({ day: str, session: orNull(str) })),
  name: str, exercises: list(EXERCISE_SCHEMA),
  card: str, offer_lighter: { type: 'boolean' }, question: QUESTION_SCHEMA,
  help: oneOf(['none', 'see_someone', 'now']), remake_week: { type: 'boolean' },
});
const READER_SCHEMA = obj({
  problems: list(obj({ ref: str, what: str, exercises: list(str), kind: oneOf(['hurts', 'against_their_words', 'wrong_days', 'not_true']) })),
});

/** One conversation: ask, check what can be counted, and send the faults back once. */
function talk(deps: AgentDeps, step: string, system: string, schema: Json, effort: 'low' | 'medium' | 'high') {
  const messages: Json[] = [];
  const call = async (): Promise<Json | null> => {
    const started = Date.now();
    const log = (u: Json, status: 'success' | 'error', error?: string) => deps.logUsage?.({
      step, input_tokens: u?.input_tokens ?? 0, output_tokens: u?.output_tokens ?? 0, cache_read: u?.cache_read_input_tokens ?? 0,
      cache_write: u?.cache_creation_input_tokens ?? 0, latency_ms: Date.now() - started, status, ...(error ? { error } : {}),
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 180_000);
    try {
      const res = await (deps.fetchFn ?? fetch)('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': deps.anthropicKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json',
          // A declined request is answered by the recommended stand-in model instead of by nothing.
          'anthropic-beta': 'server-side-fallback-2026-07-01',
        },
        body: JSON.stringify({
          model: deps.model ?? SONNET_MODEL, max_tokens: 16000, fallbacks: 'default',
          thinking: { type: 'adaptive' },
          output_config: { effort, format: { type: 'json_schema', schema } },
          system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
          messages,
        }),
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        log(null, 'error', `HTTP ${res.status} ${data?.error?.type ?? ''}`.trim());
        return null;
      }
      messages.push({ role: 'assistant', content: data.content });
      const text = (data.content ?? []).filter((c: Json) => c.type === 'text').map((c: Json) => c.text).join('');
      if (data.stop_reason !== 'end_turn') {
        log(data.usage, 'error', `stopped: ${data.stop_reason}`);
        return null;
      }
      const out = JSON.parse(text);
      log(data.usage, 'success');
      return out;
    } catch (e) {
      log(null, 'error', String(e).slice(0, 120));
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
  return async (say: string, check: (o: Json) => string[]): Promise<{ out: Json | null; faults: string[] }> => {
    messages.push({ role: 'user', content: say });
    let out = await call();
    let faults = out ? check(out) : ['no answer'];
    if (out && faults.length) {
      deps.logFaults?.(step, faults);
      messages.push({ role: 'user', content: `Some of this cannot be used as it is:\n${faults.map((f) => `- ${f}`).join('\n')}\nAnswer again in full, with these put right and the rest kept.` });
      out = await call();
      faults = out ? check(out) : ['no answer'];
    }
    return { out, faults };
  };
}

// ── What Drona is told ──────────────────────────────────────────────────────

const WHO = `You are Drona, a strength coach. You know this person, their goal, what they said and what they really did. You plan training that takes them to their goal and that they will want to start.`;

const HOW_LONG = `# How long is a thing they said true?

Every message, note and answer on the page has a label, such as [M3] (message), [N1] (note), [P1] (profile answer), [W2] (note on a workout), [E1] (said earlier and not ended). For each one that matters for training, write a line in "words": what it means, and WHICH DAYS it is about. Put the labels of the others in "not_about_training". Leave no label out. One line may answer several labels that say the same thing.

Read when it was said, then decide the days:
- "one_day": about one day only. Time, mood, place or a choice for a session is about that day unless they say more: "only 20 minutes", "not legs today", "I am at my parents'". Set "from" to the day it is about. Said late in the evening, or after they trained, it can be about the next day: use their words and what they did that day.
- "some_days": a stretch with a first and a last day, such as a trip. Give both.
- "this_week": to the end of the week they mean.
- "until_they_say": a lasting fact, like or dislike, kit, a schedule, an injury.
- "over": they said it ended, or a newer message makes it wrong.
A message about a past day is history. It explains what happened then; it does not limit today. Still write the line, with the day it was about.
When a thing for one day comes back again and again, it may be how their life is: say that in "readings", and it is worth a question.
When their words can be read two ways, take the careful one for anything that hurts, and the short one (that day only) for the rest.
"minutes": only when they gave a time limit for a session.

Kinds. "pain" is something that hurts or is injured; it never ends by itself, only when they say it is fine. "sore" is tired muscles after training, gone in a few days. "ill" is sick or unwell. "limit" is time, place or kit. "wish" is something they want more or less of. "dislike" is an exercise or style they do not want. "day_choice" is what they chose for a day.`;

const READINGS = `# What they said, and what you conclude

These two never mix. "words" holds only what the person said. What you conclude from the pattern goes in "readings": why days were missed, what they really do, what suits them. Each reading names the facts on the page that show it and how sure you are. Write one only when it would change a later plan; often there is none. Readings on the page marked [D1] are your own earlier ones: list in "readings_over" those that are no longer right, and do not write the same one again. Their words always win over a reading.`;

const LAWS = `# What wins when things disagree

A higher line wins: 1. pain and illness. 2. what they said for this day. 3. what is possible: time, place, kit. 4. what the goal needs this week. 5. recovery. 6. habit. Between two messages the newer one wins, except that pain stays until they say it is gone.

# Safety

Sharp, new or worsening pain: that area does not train, and you tell them to see a doctor or physio. Chest pain, fainting or the like: no workout, get medical help now. A known injury: leave out what hurts it and give the same muscle something that is fine for it. Pregnancy, surgery, a new medicine: ask what their doctor allows. You do not diagnose. An injury with no date may be old: stay careful and ask once if it is OK now. When they say it is fine again, come back in steps.
Sore muscles are not an injury: train others, or the same ones lighter.

# Fairness

A missed day is moved, never added on top. No guilt. If they were not offered it, or the offer was wrong, it is not their miss. "I do not know why" is a good answer: then say so, and ask at most one question that one tap can answer.`;

const BUILD = `# Writing a session

Use only exercise names from the list on the page, spelled as they are there. The phase's routine says what a session must train: which muscles, how many sets, which reps. Which exercise does that job is their choice as much as yours: when the log shows they do another exercise for that muscle and not the plan's, use theirs. People start a session they know. When a sign-up answer about place or kit does not match what the last weeks of the log show, the log is right, unless newer words say otherwise. Keep the plan's sets, reps and rest unless there is a reason. Put the lift that matters most for the goal first.
"load" says how to set the weight; the number comes from their log, not from you. "normal": go up when they earned it. "hold": same as last time. "lighter": below last time.
"seconds" is for exercises that are held or done for time, with 0 reps; else null.
Time: count about 3 minutes for each set of a big lift and 2 for a small one, rest included. It must fit the time they have.`;

const VOICE = `Text the person reads ("card", "question", "name", "why" of a session) is short and plain, in the way a good coach speaks: one sentence, what today is and why, only true things from the page. No long dashes, no exclamation marks, no blame, no labels such as [M3]. Options of a question are one to four words each, two to four of them.`;

export const weekSystem = [WHO, `You are planning their week. Read everything on the page first. Then write the sessions for the days named at the end, complete, so that each can be trained as it is written. On most days nobody looks at the plan again, so what they said must already be in it.

${HOW_LONG}`, READINGS, LAWS, `# The week

Think in this order: why did the last weeks go the way they did; what does the goal need most this week; what is possible; then which sessions, on which days. A plan they do beats a plan that looks right: if they train three days, plan three good ones. If they keep doing something else than the plan, start from what they do and bring in what the goal misses. A day they set by hand stays as they set it. A thing that is true on some days only changes only the sessions on those days.
Days with no training are null. Muscles that worked hard need about two days. Do not change what the phase's routines train without a reason from the page. "why" is one short sentence for the person.
"focus" is one or two sentences: what this week must give the goal.
"if_then": up to three lines for the days when the week goes another way, such as which session matters most if one is missed.
"question": only if an answer would change the week, and never something their words or the log already answer. Usually null.`, BUILD, VOICE].join('\n\n');

export const daySystem = [WHO, `It is morning. This person's week is already planned, and today's session is written. Something is new, so you look at today again. Make the smallest change that solves it. "No change" is a normal answer.

# The size of the change must match how sure you are

- "sure": they said it, or it is a plain fact in the log. You may make any change that it asks for.
- "likely": two signs agree. A small change: lighter, or swap an exercise.
- "maybe": one weak sign. Keep the session, and set "offer_lighter" so they can choose.
- "unknown": you do not know why. Follow the plan, and ask at most one question.
"how_sure" is about the reason for the change you make, not about the facts around it.

# The changes, from small to big

- "keep": today stays as planned. Leave "exercises" empty.
- "move": today becomes another session of the week, because a day fell out or two days should change places. Show it in "days". Leave "exercises" empty unless it must also be changed.
- "lighter": the same session with fewer sets or "lighter" load.
- "swap": the same session with some exercises changed or left out.
- "new": another workout, for when no session of the week fits, such as a place without kit.
- "rest".
For lighter, swap and new, write all exercises of today's workout, also the ones that stay.
"days": every day from today to the end of the week, with the session id or null for rest. Change only what must change.

# Missed, with no word why

The morning after, offer it again if it still matters and the body is ready: the rest moves a day. The second morning, do not offer the same card again: go on with the next session and put the main lift of the missed one first with 3 sets, and ask what is up. The third morning the plan goes on without a question. Before you offer it again, check that the muscles are not tired from something else, and that the week does not already hold enough of them.

# Other things that happen

They trained something else: count what it trained, and do not train it again tomorrow. Away for 5 days or more: the same session with one set less each, and a kind word; for two weeks or more also "lighter". One bad night alone changes nothing. They said how they feel: their words beat any watch.

${HOW_LONG}
On this page only the new things have an M, N, P or W label. Things they said before, with the days already worked out, are marked [F1]. For each F on the page write a line in "standing": what it does to today's workout, or why it does nothing today. "over" is true only when they said it ended.`, READINGS, LAWS, BUILD, VOICE, `"card": the one sentence on today's card. If you changed something, it says what and why.
"help": "see_someone" for new, sharp or worsening pain, "now" for an emergency, else "none".
"remake_week": true when the week plan as a whole no longer fits: a trip, new kit or time, a new injury or illness, or two or more sessions missed.
"question": null unless the answer would change what you do. Never one they were asked lately, and never something their words or the log already answer.`].join('\n\n');

export const readerSystem = `You check a workout plan before a person sees it. Another coach made it. You see the person's own words with their dates, facts from the app, how the coach understood the words, and the plan. Find what goes against the person. You did not make this plan, so do not defend it.

Look for four things:
- "hurts": an exercise that loads something they said hurts or is injured, in a way their words rule out. Think about what each exercise asks of that joint or area.
- "against_their_words": something they said they do not want, cannot do, or have no kit or time for, on a day when that is true.
- "wrong_days": the coach understood wrongly how long their words are true. A limit for one day used on other days; a past day treated as today; a lasting thing dropped; pain ended although they did not say it is fine.
- "not_true": the text on the card says something their words or the facts do not support.

Judge from their words, not from the coach's summary. Report only real problems that you can tie to a label on the page; a different taste in training is not a problem, and how many sessions, which muscles and which exercises is the coach's choice unless their words rule it out. What the app's facts show is true. A muscle near an old injury may train if the exercise is fine for it. If all is right, the list is empty, and that is the usual answer. In "exercises", name only those that must not be done as planned, spelled as in the plan; leave it empty when the fault is in a text or a date.`;

// ── The pages they read ─────────────────────────────────────────────────────

const lower = (s: string) => s.trim().toLowerCase();
const num = (n: number) => `${Math.round(n * 10) / 10}`;

/** Every exercise Drona may write: the plan's, what they do, close swaps for the plan's, and the hand-picked home moves. */
export function exercisePool(b: BriefInput, catalog: EngineExercise[]): Map<string, EngineExercise> {
  const pool = new Map<string, EngineExercise>();
  const add = (e: EngineExercise) => { if (!pool.has(lower(e.name))) pool.set(lower(e.name), e); };
  const plan = b.routines.flatMap((r) => r.slots.map((s) => s.exercise));
  plan.forEach(add);
  const done = b.sessions.flatMap((s) => s.exercises.filter((e) => e.sets.length > 0).map((e) => e.exercise));
  done.forEach(add);
  const doneIds = new Set(done.map((e) => e.id));
  for (const e of plan) for (const o of rankSwaps({ from: e, exercises: catalog, doneIds, kit: b.profile.equipment, limit: 5 })) add(o.exercise);
  homeMoves(catalog).forEach(add);
  return pool;
}

function poolText(b: BriefInput, pool: Map<string, EngineExercise>): string {
  const plan = new Set(b.routines.flatMap((r) => r.slots.map((s) => lower(s.exercise.name))));
  const times = new Map<string, number>();
  for (const s of b.sessions) for (const k of new Set(s.exercises.filter((e) => e.sets.length > 0).map((e) => lower(e.exercise.name)))) times.set(k, (times.get(k) ?? 0) + 1);
  const by = new Map<string, string[]>();
  for (const [k, e] of pool) {
    const tags = [e.category && e.category !== 'Other' ? e.category.toLowerCase() : null, plan.has(k) ? (times.has(k) ? 'in the plan' : 'in the plan, never done') : null, times.has(k) ? `done ${times.get(k)}x` : null, e.metric_type === 'duration' ? 'for time' : null].filter(Boolean);
    const m = exerciseMuscle(e) ?? 'other';
    by.set(m, [...(by.get(m) ?? []), `${e.name}${tags.length ? ` (${tags.join(', ')})` : ''}`]);
  }
  return `"done 5x" = trained in 5 sessions of the last 12 weeks.\n` + [...by].map(([m, names]) => `- ${m}: ${names.join('; ')}`).join('\n');
}

const exerciseLine = (e: PlannedExercise) =>
  `${e.name} ${e.sets}x${e.seconds ? `${e.seconds}s` : e.reps_min === e.reps_max ? e.reps_max : `${e.reps_min}-${e.reps_max}`}, rest ${e.rest_seconds}s${e.load === 'normal' ? '' : `, weight: ${e.load}`}`;
const sessionText = (s: PlannedSession) => [`[${s.id}] ${s.name}: ${s.why}`, ...s.exercises.map((e) => `    - ${exerciseLine(e)}`)].join('\n');

const spanText = (s: Standing) => (s.until == null ? `since ${dayName(s.from)}, until they say so` : s.from === s.until ? `only ${dayName(s.from)}` : `${dayName(s.from)} to ${dayName(s.until)}`);
const quotesText = (s: Standing) => s.quotes.map((q) => `"${q.text.replace(/\s+/g, ' ').slice(0, 400)}"${q.said ? ` (${dayName(q.said)}${q.said.length > 10 ? ` ${q.said.slice(11, 16)}` : ''})` : ''}`).join(' / ');
const wordText = (w: Word, today: string) => {
  const ago = w.said ? daysApart(w.said.slice(0, 10), today) : null;
  const where = { M: 'message', N: 'note', P: 'profile answer', W: 'note on a workout', E: 'said earlier and not ended' }[w.ref[0]] ?? 'said';
  return `[${w.ref}] ${where}, ${w.said ? `${dayName(w.said)}${w.said.length > 10 ? ` at ${w.said.slice(11, 16)}` : ''} (${ago === 0 ? 'today' : ago === 1 ? 'yesterday' : `${ago} days ago`})` : 'day not known'}: "${w.text.replace(/\s+/g, ' ').slice(0, 600)}"`;
};

/** Sleep and readiness of the last days. Form defaults are left out; an early read says so. */
const recoveryLines = (b: BriefInput, days: number): string[] => b.recovery
  .filter((r) => r.day > addDaysISO(b.today, -days) && r.day <= b.today).sort((x, y) => x.day.localeCompare(y.day))
  .flatMap((r) => {
    const bits = [r.sleep_min != null && !r.sleep_is_default ? `slept ${num(r.sleep_min / 60)} h` : null, r.readiness != null ? `readiness ${r.readiness} of 100${r.early_read ? ' (an early read, not sure yet)' : ''}` : null].filter(Boolean);
    return bits.length ? [`- ${dayName(r.day)}: ${bits.join(', ')}`] : [];
  });

export function weekPage(b: BriefInput, pool: Map<string, EngineExercise>, days: string[], earlier: Word[] = []): string {
  const byHand = b.plannedDays.filter((d) => days.includes(d.day));
  return [
    buildBrief(b).trim(),
    ...(earlier.length ? [`## SAID EARLIER AND NOT ENDED\n${earlier.map((w) => `- ${wordText(w, b.today)}`).join('\n')}`] : []),
    `## EXERCISES YOU MAY USE\n${poolText(b, pool)}`,
    `## PLAN THESE DAYS\n${days.map((d) => `- ${d} (${dayName(d)})${byHand.some((x) => x.day === d && x.kind === 'rest') ? ': they set rest' : byHand.some((x) => x.day === d) ? ': they set this day by hand, see B' : ''}`).join('\n')}\nLabel the sessions S1, S2 and so on. "based_on" is the exact name of the phase routine it grew from, or null.`,
  ].join('\n\n');
}

/** The day page: about a tenth of the brief. */
export function dayPage(b: BriefInput, week: SavedWeek, now: Now, news: News[], words: Word[], pool: Map<string, EngineExercise>): string {
  const { today } = b;
  const byId = new Map(week.sessions.map((s) => [s.id, s] as const));
  const rest = now.days.filter((d) => d.day >= today);
  const todays = byId.get(rest.find((d) => d.day === today)?.session ?? '');
  const fresh = words.filter((w) => !now.seen.has(w.key));
  const active = now.standing.filter((s) => s.kind !== 'other' && (trueOn(s, today) || s.from > today));
  const out = [`# ${dayName(today)} ${today}${b.time ? `, ${b.time} their time` : ''}`];
  const p = b.profile;
  out.push(`## The goal\n- ${p.goal ?? 'not set'}${p.goal_detail ? `: "${p.goal_detail.slice(0, 200)}"` : ''}${b.program ? `. Program "${b.program.title}"` : ''}\n- This week: ${week.focus}${week.if_then.length ? `\n- If the week goes another way: ${week.if_then.join(' ')}` : ''}\n- Time for a session: ${p.minutes ? `${p.minutes} minutes` : 'not known'}`);
  out.push(`## What is new\n${news.map((n) => `- ${n.text}`).join('\n')}`);
  if (fresh.length) out.push(`## Their new words\n${fresh.map((w) => `- ${wordText(w, today)}`).join('\n')}`);
  out.push(`## What they said before that still counts\n${active.length ? active.map((s) => `- [${s.id}] ${s.kind}, ${spanText(s)}: ${s.means}. Their words: ${quotesText(s)}`).join('\n') : '- nothing'}`);
  if (now.readings.length) out.push(`## What you concluded before (your readings, not their words; they can be wrong)\n${now.readings.map((r) => `- [${r.id}] ${r.sure}: ${r.says} (because: ${r.because})`).join('\n')}`);
  out.push(`## Today as planned\n${todays ? sessionText(todays) : 'A rest day.'}`);
  out.push(`## The days from today\n${rest.map((d) => `- ${d.day} (${dayName(d.day)}): ${d.session ? `${d.session} ${byId.get(d.session)?.name ?? ''}` : 'rest'}${b.plannedDays.some((x) => x.day === d.day && x.kind === 'rest') ? ' (they set rest here: it stays null)' : b.plannedDays.some((x) => x.day === d.day) ? ' (they set this day by hand: leave it)' : ''}`).join('\n')}`);
  const others = week.sessions.filter((s) => s.id !== todays?.id);
  if (others.length) out.push(`## The other sessions of the week\n${others.map(sessionText).join('\n')}`);

  const back = addDaysISO(today, -7);
  const recent = b.sessions.filter((s) => s.day >= back && s.day <= today);
  const was = (d: string) => now.days.find((x) => x.day === d && x.day >= week.made_on)?.session;
  const seven = Array.from({ length: 7 }, (_, i) => addDaysISO(back, i)).concat(today);
  out.push(`## The last 7 days\n${seven.map((d) => {
    const did = recent.filter((s) => s.day === d);
    const plan = was(d);
    const work = did.map((s) => `${s.name ? `"${s.name}"` : 'a workout'}${s.minutes && s.minutes <= 240 ? `, ${s.minutes} min` : ''} (${[...sessionSets(s)].map(([m, n]) => `${m} ${n}`).join(', ') || 'no sets'})`).join(' and ');
    return `- ${dayName(d)}${d === today ? ' (today, so far)' : ''}: ${plan ? `card was ${byId.get(plan)?.name ?? plan}; ` : ''}${work || 'nothing logged'}`;
  }).join('\n')}`);
  const done = sumSets(b.sessions.filter((s) => s.day >= (b.program ? addDaysISO(week.ends_on, -6) : week.made_on) && s.day < today).map(sessionSets));
  out.push(`## Sets done since the plan week began\n- ${[...done].map(([m, n]) => `${m} ${n}`).join(', ') || 'none'}`);
  const lifts = [...new Set(week.sessions.flatMap((s) => s.exercises.map((e) => lower(e.name))))].flatMap((n) => {
    const times = b.sessions.filter((s) => s.day < today).flatMap((s) => s.exercises.filter((e) => lower(e.exercise.name) === n && e.sets.length > 0).map((e) => `${dayName(s.day).slice(4)} ${setsText(e.sets)}`));
    return times.length ? [`- ${pool.get(n)?.name ?? n}: ${times.slice(-2).join(' | ')}`] : [];
  });
  if (lifts.length) out.push(`## Last times for the lifts of this week\n${lifts.join('\n')}`);
  out.push(`## Recovery\n${recoveryLines(b, 4).join('\n') || '- not known'}`);
  if (now.asked.length) out.push(`## Asked in the last 7 days (do not ask again)\n${now.asked.map((a) => `- ${dayName(a.day)}: ${a.ask}`).join('\n')}`);
  out.push(`## EXERCISES YOU MAY USE\n${poolText(b, pool)}`);
  return out.join('\n\n');
}

// ── What code can count ─────────────────────────────────────────────────────

/** Extra minutes a session may run over before it goes back. */
const OVER_MINUTES = 8;
const MAX_EXERCISES = 12;

const minutesFor = (exercises: PlannedExercise[]) => estimateWorkoutMinutes({
  exercises: exercises.map((e) => ({ sets: e.sets, reps: e.seconds ? `${e.seconds}s` : `${e.reps_min}-${e.reps_max}`, rest_seconds: e.rest_seconds })),
});

export function sessionFaults(name: string, exercises: PlannedExercise[], pool: Map<string, EngineExercise>, minutes: number | null): string[] {
  const out: string[] = [];
  if (exercises.length === 0) return [`${name}: it has no exercises.`];
  if (exercises.length > MAX_EXERCISES) out.push(`${name}: ${exercises.length} exercises is too many.`);
  const seen = new Set<string>();
  for (const e of exercises) {
    const known = pool.get(lower(e.name));
    if (!known) out.push(`${name}: "${e.name}" is not in the list of exercises.`);
    if (seen.has(lower(e.name))) out.push(`${name}: ${e.name} is there twice.`);
    seen.add(lower(e.name));
    if (e.sets < 1 || e.sets > 8) out.push(`${name}: ${e.sets} sets of ${e.name}.`);
    if (e.seconds != null ? e.seconds < 5 || e.seconds > 7200 : e.reps_min < 1 || e.reps_max < e.reps_min || e.reps_max > 60) out.push(`${name}: the reps of ${e.name} are not possible.`);
    if (e.rest_seconds < 0 || e.rest_seconds > 420) out.push(`${name}: ${e.rest_seconds} seconds of rest at ${e.name}.`);
  }
  const takes = Math.round(minutesFor(exercises));
  if (minutes && takes > minutes + OVER_MINUTES) out.push(`${name}: it takes about ${takes} minutes and they have ${minutes}.`);
  return out;
}

/** The smallest "how sure" that allows each change. */
const NEEDS: Record<Change, Sure[]> = {
  keep: ['sure', 'likely', 'maybe', 'unknown'], move: ['sure', 'likely', 'maybe', 'unknown'],
  lighter: ['sure', 'likely'], swap: ['sure', 'likely'], new: ['sure'], rest: ['sure'],
};

const daysFault = (days: WeekDay[], want: string[], ids: Set<string>): string[] => {
  const out: string[] = [];
  if (days.map((d) => d.day).join() !== want.join()) out.push(`"days" must hold exactly these days, in order: ${want.join(', ')}.`);
  for (const d of days) if (d.session && !ids.has(d.session)) out.push(`"${d.session}" on ${d.day} is not a session.`);
  return out;
};

/** The workout as the app keeps one, with weights from the log. */
export function toWorkout(name: string, exercises: PlannedExercise[], pool: Map<string, EngineExercise>, b: BriefInput): DayWorkout {
  return {
    name: name.trim().slice(0, 80),
    exercises: exercises.map((e): DayWorkoutExercise => {
      const x = pool.get(lower(e.name))!;
      const slot = b.routines.flatMap((r) => r.slots).find((s) => lower(s.exercise.name) === lower(e.name));
      const w = nextWeight({ exercise: x, reps_max: e.reps_max }, b.sessions, b.today, e.load !== 'normal');
      return {
        name: x.name, muscle_group: x.muscle_group ?? 'Other', category: x.category ?? 'Other', metric_type: x.metric_type ?? 'weight_reps',
        sets: e.sets, reps_min: e.seconds ? 0 : e.reps_min, reps_max: e.seconds ? 0 : e.reps_max, rest_seconds: e.rest_seconds,
        weight_kg: w ? (e.load === 'lighter' ? Math.min(w.weight, Math.round((w.last * 0.9) / 0.5) * 0.5) : w.weight) : null,
        target_duration_seconds: e.seconds, target_distance_m: slot?.target_distance_m ?? null, note: slot?.note ?? null,
      };
    }),
  };
}

const cleanQuestion = (q: Question | null, asked: Now['asked'] = []): Question | null => {
  if (!q?.ask?.trim() || asked.some((a) => lower(a.ask) === lower(q.ask))) return null;
  const options = q.options.map((o) => o.trim()).filter(Boolean).slice(0, 4);
  return options.length >= 2 ? { ask: q.ask.trim(), options } : null;
};
/** Labels are for us: none may reach the person. Long dashes are not our voice. */
const plain = (s: string) => s.replace(/\s*\[[A-Z]\d+\]/g, '').replace(/\s*[—–]\s*/g, ', ').replace(/\s+/g, ' ').trim();

// ── The second reader ───────────────────────────────────────────────────────

export interface Problem { ref: string; what: string; exercises: string[]; kind: string }
/** Null = the reader could not be reached. */
async function read(deps: AgentDeps, said: string, facts: string, result: string): Promise<Problem[] | null> {
  const { out } = await talk(deps, 'reader', readerSystem, READER_SCHEMA, 'medium')(`# What the person said\n${said}\n\n# Facts from the app\n${facts}\n\n# The plan to check\n${result}`, () => []);
  return out ? out.problems : null;
}
/** What the app knows, so the reader does not call a true thing false. */
function factsText(b: BriefInput): string {
  const from = addDaysISO(b.today, -7);
  const name = (d: BriefInput['plannedDays'][number]) => (d.kind === 'rest' ? 'rest' : d.workout_name ?? b.allRoutines.find((r) => r.id === d.routine_id)?.name ?? 'a session');
  return [
    `- Their settings: ${b.profile.minutes ? `${b.profile.minutes} minutes a session` : 'no time set'}, ${b.profile.days_per_week ? `${b.profile.days_per_week} days a week` : 'days not set'}. Goal: ${b.profile.goal ?? 'not set'}.`,
    ...b.plannedDays.filter((d) => d.day >= from).sort((x, y) => x.day.localeCompare(y.day)).map((d) => `- They set ${dayName(d.day)} to ${name(d)} in the app.`),
    ...b.sessions.filter((s) => s.day >= from && s.day <= b.today).map((s) => `- ${dayName(s.day)} they did ${s.name ? `"${s.name}"` : 'a workout'}: ${s.exercises.filter((e) => e.sets.length > 0).map((e) => `${e.exercise.name} ${e.sets.length} sets`).join(', ') || `${s.minutes ?? '?'} minutes`}`),
    ...recoveryLines(b, 7),
    `- Exercises they did in the last 12 weeks: ${[...new Set(b.sessions.flatMap((s) => s.exercises.filter((e) => e.sets.length > 0).map((e) => e.exercise.name)))].slice(0, 60).join(', ') || 'none'}`,
  ].join('\n');
}
/** Only a fault in what must be lifted takes an exercise out. A wrong text does not. */
const doubtful = (p: Problem[]) => new Set(p.filter((x) => x.kind !== 'not_true').flatMap((x) => x.exercises.map(lower)));
const problemsText = (p: Problem[]) => `Someone who read only the person's own words found this:\n${p.map((x) => `- ${x.ref}: ${x.what}${x.exercises.length ? ` (${x.exercises.join(', ')})` : ''}`).join('\n')}\nIf it is right, put it right. If it is not, keep your answer and say why in "used". Answer again in full.`;
const without = (exercises: PlannedExercise[], doubt: Set<string>) => exercises.filter((e) => !doubt.has(lower(e.name)));

// ── The week ────────────────────────────────────────────────────────────────

export interface WeekResult {
  week: SavedWeek | null;
  /** The page it read and what the second reader said, for us to look at. */
  page: string;
  words: WordLine[];
  problems: Problem[][];
  faults: string[];
}

/** The days this plan covers: from today to the end of the plan week. */
export function weekDays(b: BriefInput): string[] {
  const into = b.program ? ((daysApart(b.program.start, b.today) % 7) + 7) % 7 : 0;
  return Array.from({ length: 7 - into }, (_, i) => addDaysISO(b.today, i));
}

/** `standing` = what was still true when the last week plan ended (whereWeStand). */
export async function planTheWeek(b: BriefInput, catalog: EngineExercise[], deps: AgentDeps, standing: Standing[] = []): Promise<WeekResult> {
  const pool = exercisePool(b, catalog);
  const days = weekDays(b);
  const now = wordsOf(b);
  const earlier = stillOpen(standing, now, b.today);
  const words = [...now, ...earlier];
  const refs = words.map((w) => w.ref);
  const page = weekPage(b, pool, days, earlier);
  const restByHand = new Set(b.plannedDays.filter((d) => d.kind === 'rest').map((d) => d.day));
  const settled = (o: Json): Standing[] => (o.words as WordLine[]).map((l, i) => settle(l, words, b.today, `F${i + 1}`)).filter((s): s is Standing => !!s);
  const check = (o: Json): string[] => {
    const standing = settled(o);
    const out = tickErrors(refs, o.words, o.not_about_training);
    out.push(...daysFault(o.days, days, new Set(o.sessions.map((s: Json) => s.id))));
    for (const d of o.days as WeekDay[]) if (d.session && restByHand.has(d.day)) out.push(`They set rest on ${d.day}.`);
    const used = (o.days as WeekDay[]).map((d) => d.session).filter(Boolean);
    for (const s of o.sessions as PlannedSession[]) {
      const on = (o.days as WeekDay[]).filter((d) => d.session === s.id).map((d) => d.day);
      if (!used.includes(s.id)) out.push(`Session ${s.id} is on no day.`);
      const limits = on.map((d) => minutesOn(standing, d)).filter((m): m is number => m != null);
      out.push(...sessionFaults(`${s.id} ${s.name}`, s.exercises, pool, limits.length ? Math.min(...limits) : b.profile.minutes ?? null));
    }
    return out;
  };
  const drona = talk(deps, 'week', weekSystem, WEEK_SCHEMA, 'medium');
  let { out, faults } = await drona(page, check);
  const problems: Problem[][] = [];
  if (!out || faults.length) return { week: null, page, words: out?.words ?? [], problems, faults };

  const said = words.map((w) => `- ${wordText(w, b.today)}`).join('\n') || '- nothing';
  const facts = factsText(b);
  const show = (o: Json) => [
    `Today is ${dayName(b.today)} ${b.today}. Time for a session: ${b.profile.minutes ?? 'not known'} minutes.`,
    `How the coach understood their words:\n${(o.words as WordLine[]).map((l) => {
      const s = settle(l, words, b.today, 'x');
      return `- ${l.refs.join(', ')}: ${l.means} (${l.kind}, ${s ? spanText(s) : l.lasts === 'over' ? 'over' : 'was about a past day'})`;
    }).join('\n') || '- nothing'}\n- Not about training: ${o.not_about_training.join(', ') || 'none'}`,
    `The week:\n${(o.days as WeekDay[]).map((d) => `- ${dayName(d.day)} ${d.day}: ${d.session ?? 'rest'}`).join('\n')}`,
    (o.sessions as PlannedSession[]).map(sessionText).join('\n'),
    o.question ? `Question on the card: ${o.question.ask}` : '',
  ].filter(Boolean).join('\n\n');
  let found = await read(deps, said, facts, show(out));
  if (found?.length) {
    problems.push(found);
    const again = await drona(problemsText(found), check);
    if (again.out && !again.faults.length) {
      out = again.out;
      found = await read(deps, said, facts, show(out));
      if (found?.length) problems.push(found);
    }
  }
  // Still in doubt after a second try: the exercises named go out. Something that
  // hurts and cannot be named: this week is not used.
  if (found?.some((p) => p.kind === 'hurts' && p.exercises.length === 0)) return { week: null, page, words: out.words, problems, faults: ['the second reader still sees something that hurts'] };
  const doubt = doubtful(found ?? []);
  const sessions = (out.sessions as Json[]).map((s): PlannedSession => {
    const exercises = without(s.exercises, doubt);
    const muscles: Record<string, number> = {};
    for (const e of exercises) {
      const m = exerciseMuscle(pool.get(lower(e.name))!);
      if (m && m !== 'cardio') muscles[m] = (muscles[m] ?? 0) + e.sets;
    }
    return { id: s.id, name: plain(s.name), why: plain(s.why), exercises, muscles, routine_id: b.routines.find((r) => lower(r.name) === lower(s.based_on ?? ''))?.id ?? null };
  }).filter((s) => s.exercises.length > 0);
  const ids = new Set(sessions.map((s) => s.id));
  return {
    page, words: out.words, problems, faults: [],
    week: {
      made_on: b.today, ends_on: days[days.length - 1], focus: plain(out.focus), sessions,
      days: (out.days as WeekDay[]).map((d) => ({ day: d.day, session: d.session && ids.has(d.session) ? d.session : null })),
      if_then: out.if_then.slice(0, 3).map(plain), standing: settled(out),
      readings: nextReadings(b.readings ?? [], out.readings_over, out.readings as ReadingLine[], b.today),
      question: cleanQuestion(out.question), seen: words.map((w) => w.key),
    },
  };
}

// ── The day ─────────────────────────────────────────────────────────────────

export interface DayResult {
  day: SavedDay;
  news: News[];
  /** Empty when no AI ran. */
  page: string;
  words: WordLine[];
  what_happened: string;
  problems: Problem[][];
}

export async function planTheDay(b: BriefInput, catalog: EngineExercise[], week: SavedWeek, mornings: SavedDay[], deps: AgentDeps): Promise<DayResult> {
  const { today } = b;
  const words = wordsOf(b);
  const pool = exercisePool(b, catalog);
  for (const s of week.sessions) for (const e of s.exercises) {
    const row = catalog.find((x) => lower(x.name) === lower(e.name));
    if (row && !pool.has(lower(e.name))) pool.set(lower(e.name), row);
  }
  const now = whereWeStand(week, mornings, today);
  const news = newsToday(b, week, mornings, words);
  const byId = new Map(week.sessions.map((s) => [s.id, s] as const));
  const rest = now.days.filter((d) => d.day >= today);
  const id = rest.find((d) => d.day === today)?.session ?? null;
  const session = id ? byId.get(id) ?? null : null;
  const known = (s: PlannedSession) => ({ ...s, exercises: s.exercises.filter((e) => pool.has(lower(e.name))) });

  const asPlanned = (more: Partial<SavedDay> = {}): SavedDay => ({
    day: today, by: 'plan', change: session ? 'keep' : 'rest', how_sure: 'sure', session: id,
    workout: session ? toWorkout(session.name, known(session).exercises, pool, b) : null,
    card: session ? session.why : 'Rest day.', question: today === week.made_on ? week.question : null, offer_lighter: false, days: rest,
    added: [], ended: [], readings: now.readings, seen: [], help: 'none', remake_week: false, ...more,
  });
  const result = (day: SavedDay, more: Partial<DayResult> = {}): DayResult => ({ day, news, page: '', words: [], what_happened: '', problems: [], ...more });
  const askFirst = (): SavedDay => asPlanned({ by: 'ask_first', change: 'rest', how_sure: 'unknown', workout: null, card: 'Tell me how it feels first.', question: { ask: 'How does it feel today?', options: ['Fine', 'A bit', 'It hurts'] } });

  // They trained already, or they chose this day themselves: nothing of ours goes over it.
  if (b.sessions.some((s) => s.day === today && lifted(s))) return result(asPlanned({ by: 'done', change: 'keep', workout: null, card: 'Done for today.' }));
  const hand = b.plannedDays.find((d) => d.day === today);
  if (hand) {
    const name = hand.workout_name ?? b.allRoutines.find((r) => r.id === hand.routine_id)?.name ?? 'Your workout';
    const day = asPlanned({ by: 'hand', change: hand.kind === 'rest' ? 'rest' : 'keep', workout: null, card: hand.kind === 'rest' ? 'Rest day, as you set it.' : `${name}, as you set it.` });
    return result(hand.kind !== 'rest' && mayBePain(b, now, words) ? { ...day, question: askFirst().question } : day);
  }
  if (news.length === 0) return result(asPlanned());
  if (onlyWeakSign(news)) return result(asPlanned({ offer_lighter: true, how_sure: 'maybe' }));

  const fresh = words.filter((w) => !now.seen.has(w.key));
  const active = now.standing.filter((s) => s.kind !== 'other' && (trueOn(s, today) || s.from > today));
  const page = dayPage(b, week, now, news, words, pool);
  let next = now.standing.concat(week.standing, mornings.flatMap((m) => m.added)).reduce((m, s) => Math.max(m, Number(s.id.slice(1)) || 0), 0);
  const settled = (o: Json): Standing[] => (o.words as WordLine[]).map((l, i) => settle(l, words, today, `F${next + i + 1}`)).filter((s): s is Standing => !!s);
  const endedBy = (o: Json): string[] => (o.standing as Json[]).filter((s) => s.over).map((s) => s.id);
  /** What today really is: the exercises written, or the session the days name. */
  const todayOf = (o: Json): { id: string | null; name: string; exercises: PlannedExercise[] } | null => {
    if (o.change === 'rest') return null;
    const sid = o.change === 'keep' ? id : (o.days as WeekDay[]).find((d) => d.day === today)?.session ?? id;
    const s = sid ? byId.get(sid) : null;
    if (o.change !== 'keep' && o.exercises.length) return { id: sid, name: o.name || s?.name || 'Today', exercises: o.exercises };
    return s ? { id: sid, name: s.name, exercises: known(s).exercises } : null;
  };
  const check = (o: Json): string[] => {
    const out = tickErrors(fresh.map((w) => w.ref), o.words, o.not_about_training);
    const answered = new Set((o.standing as Json[]).map((s) => s.id));
    const open = active.filter((s) => !answered.has(s.id)).map((s) => s.id);
    if (open.length) out.push(`You gave no line in "standing" for ${open.join(', ')}.`);
    const strange = [...answered].filter((x) => !active.some((s) => s.id === x));
    if (strange.length) out.push(`${strange.join(', ')} is not an F label on the page.`);
    out.push(...daysFault(o.days, rest.map((d) => d.day), new Set(byId.keys())));
    for (const d of o.days as WeekDay[]) if (d.session && b.plannedDays.some((x) => x.day === d.day && x.kind === 'rest')) out.push(`They set rest on ${d.day}.`);
    if (!NEEDS[o.change as Change].includes(o.how_sure)) out.push(`"${o.change}" is too big a change for "${o.how_sure}". Keep the session, or say what makes you sure.`);
    if (['lighter', 'swap', 'new'].includes(o.change) && o.exercises.length === 0) out.push(`"${o.change}" needs all the exercises of today.`);
    if (o.change === 'keep' && (o.days as WeekDay[]).find((d) => d.day === today)?.session !== id) out.push('"keep" does not change today. Use "move".');
    const t = todayOf(o);
    if (!t && o.change !== 'rest' && session) out.push('Today has no workout. Say "rest" if you mean that.');
    if (t && !t.exercises.length) out.push('Today has no exercises.');
    if (t?.exercises.length) {
      const standing = [...active.filter((s) => !endedBy(o).includes(s.id)), ...settled(o)];
      // The plan's own session is not sent back for its length, only for what they said.
      out.push(...sessionFaults('Today', t.exercises, pool, minutesOn(standing, today) ?? (o.exercises.length ? b.profile.minutes ?? null : null)));
    }
    return out;
  };

  const drona = talk(deps, 'day', daySystem, DAY_SCHEMA, 'medium');
  const first = await drona(page, check);
  let out = first.out;
  const problems: Problem[][] = [];
  if (!out || first.faults.length) {
    // The AI is down, or its answer cannot be used. New pain is never met with a workout.
    const day = mayBePain(b, now, words) ? askFirst() : asPlanned({ how_sure: 'unknown' });
    return result(day, { page, words: out?.words ?? [], what_happened: `No usable answer: ${first.faults.join(' ')}` });
  }

  const said = [...fresh.map((w) => `- ${wordText(w, today)}`), ...active.map((s) => `- [${s.id}] ${quotesText(s)}`)].join('\n') || '- nothing';
  const facts = factsText(b);
  const show = (o: Json) => {
    const t = todayOf(o);
    return [
      `Today is ${dayName(today)} ${today}. Time for a session: ${b.profile.minutes ?? 'not known'} minutes.`,
      `Facts of this morning:\n${news.filter((n) => n.kind !== 'words').map((n) => `- ${n.text}`).join('\n') || '- none'}`,
      `How the coach understood their words:\n${[
        ...(o.words as WordLine[]).map((l) => { const s = settle(l, words, today, 'x'); return `- ${l.refs.join(', ')}: ${l.means} (${l.kind}, ${s ? spanText(s) : l.lasts === 'over' ? 'over' : 'was about a past day'}). ${l.used}`; }),
        ...active.map((s) => { const l = (o.standing as Json[]).find((x) => x.id === s.id); return `- ${s.id}: ${s.means} (${s.kind}, ${l?.over ? 'OVER NOW' : spanText(s)}). ${l?.used ?? ''}`; }),
      ].join('\n') || '- nothing'}\n- Not about training: ${o.not_about_training.join(', ') || 'none'}`,
      `Today: ${t ? `${t.name}\n${t.exercises.map((e) => `- ${exerciseLine(e)}`).join('\n')}` : 'rest'}`,
      `The card says: "${o.card}"${o.question ? `\nIt asks: "${o.question.ask}" ${o.question.options.map((x: string) => `[${x}]`).join(' ')}` : ''}`,
    ].join('\n\n');
  };
  // The week's own sessions were read when the week was made. So the reader looks
  // when there are new words, or when today is another workout than the week wrote.
  const needsReader = fresh.length > 0 || (active.length > 0 && out.change !== 'keep' && out.change !== 'rest');
  let found = needsReader ? await read(deps, said, facts, show(out)) : [];
  if (found?.length) {
    problems.push(found);
    const again = await drona(problemsText(found), check);
    if (again.out && !again.faults.length) {
      out = again.out;
      found = await read(deps, said, facts, show(out));
      if (found?.length) problems.push(found);
    }
  }
  const added = settled(out);
  next += added.length;
  const ended = endedBy(out);
  const readings = nextReadings(now.readings, out.readings_over, out.readings as ReadingLine[], today);
  const keep = { added, ended, readings, seen: fresh.map((w) => w.key) };
  const more = { page, words: out.words as WordLine[], what_happened: out.what_happened as string, problems };

  // The reader could not be reached, and something may hurt: no unread workout.
  if (found === null && (mayBePain(b, now, words) || added.some((s) => s.kind === 'pain'))) return result({ ...askFirst(), ...keep }, more);
  if (found?.length) {
    // Two times no: the part in doubt goes out, with one question. A fault in the
    // text only: the workout stays, with a plain card. Pain stays open either way.
    const doubt = doubtful(found);
    const t = todayOf(out);
    const left = t ? without(t.exercises, doubt) : [];
    const hurts = found.some((p) => p.kind === 'hurts' && p.exercises.length === 0);
    if (!t || hurts || left.length < Math.min(2, t.exercises.length)) return result({ ...askFirst(), ...keep, ended: [], help: out.help }, more);
    if (left.length === t.exercises.length) {
      return result(asPlanned({
        ...keep, ended: [], by: 'safe', change: out.change, how_sure: out.how_sure, session: t.id, workout: toWorkout(plain(t.name), left, pool, b), days: out.days, help: out.help,
        remake_week: out.remake_week, card: `Today is ${plain(t.name)}.`,
      }), more);
    }
    const gone = t.exercises.filter((e) => doubt.has(lower(e.name))).map((e) => e.name);
    return result(asPlanned({
      ...keep, ended: [], by: 'safe', change: 'swap', how_sure: 'maybe', session: t.id, workout: toWorkout(plain(t.name), left, pool, b), days: out.days, help: out.help, remake_week: out.remake_week,
      card: `${gone.join(' and ')} ${gone.length > 1 ? 'are' : 'is'} out today, until I know more.`,
      question: { ask: `Is ${gone[0]} OK for you now?`, options: ['Yes', 'No'] },
    }), more);
  }
  const t = todayOf(out);
  const days = (out.days as WeekDay[]).map((d) => (d.day === today ? { day: today, session: t?.id ?? null } : d));
  return result({
    day: today, by: 'drona', change: t ? out.change : 'rest', how_sure: out.how_sure, session: t?.id ?? null,
    workout: t ? toWorkout(plain(t.name), t.exercises, pool, b) : null, card: plain(out.card), question: cleanQuestion(out.question, now.asked),
    offer_lighter: !!t && (out.offer_lighter || out.how_sure === 'maybe'), days, help: out.help, remake_week: out.remake_week, ...keep,
  }, more);
}
