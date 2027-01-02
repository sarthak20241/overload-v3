/**
 * The lifts a person's plan or injury note says no to, read from the words.
 *
 * Drona writes the limits of a phase in its training line ("no barbell
 * pressing, back squats or heavy deadlifts") and people write theirs in the
 * injury note ("can't do deadlifts"). Until now only the model read them, so a
 * plan could say no barbell pressing and the swap list on that same plan still
 * put the barbell Bench Press first, as its best match.
 *
 * Used by the swap lists (rankSwaps puts these last, under their own heading)
 * and by the plan build (a slot that breaks a rule gets a stand-in).
 *
 * It reads only what is said outright: a "no", then a lift it knows. It does
 * not work out what an injury means ("lower back pain" alone rules nothing
 * out), and a limit on how a lift is done ("no squats below parallel", "no
 * grinding reps") is not a limit on the lift. When unsure, nothing is ruled
 * out. English only.
 *
 * Pure: no I/O. Covered by ruledOut.test.ts.
 */
import { type Kit } from './exerciseKit.ts';
import { rankSwaps, type SwapExercise } from './exerciseSwaps.ts';

/** What the check reads of an exercise. An invented one has a name and a category only. */
export type RuledExercise = Pick<SwapExercise, 'name' | 'category' | 'swap_pattern' | 'equipment' | 'target_muscle' | 'muscle_group' | 'metric_type'>;

export interface Rule {
  /** The words as they were written: "barbell pressing". */
  said: string;
  hits: (e: RuledExercise) => boolean;
}

const lower = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

// ── What an exercise is ──────────────────────────────────────────────────────

const pattern = (e: RuledExercise, ...p: string[]) => p.includes(lower(e.swap_pattern));
const named = (e: RuledExercise, re: RegExp) => re.test(lower(e.name));
/** No tag to go by, so the name has to say it. */
const untagged = (e: RuledExercise) => !lower(e.swap_pattern) || lower(e.swap_pattern) === 'other';
const move = (e: RuledExercise, p: string[], re: RegExp) => pattern(e, ...p) || (untagged(e) && named(e, re));

/** A free bar. Not a smith machine. Special gear only where it is lifted like a
 *  bar (trap bar, axle, log): a sled, chains or a belt squat is not one. */
const onBar = (e: RuledExercise) =>
  lower(e.category) === 'barbell' || /\bbarbell\b/.test(lower(e.name)) || !!e.equipment?.includes('barbell')
  || (!!e.equipment?.includes('special') && pattern(e, 'hinge', 'vertical_press'));

const KIT_WORDS: Record<string, (e: RuledExercise) => boolean> = {
  barbell: onBar,
  dumbbell: (e) => lower(e.category) === 'dumbbell' || named(e, /\bdumbbell/) || !!e.equipment?.some((x) => x.split('|').includes('dumbbells')),
  kettlebell: (e) => named(e, /\bkettlebell/) || !!e.equipment?.some((x) => x.split('|').includes('kettlebell')),
  smith: (e) => named(e, /\bsmith\b/),
  machine: (e) => lower(e.category) === 'machine',
  cable: (e) => lower(e.category) === 'cable',
};

// ── The lifts it knows by their words ────────────────────────────────────────

const isSquat = (e: RuledExercise) => move(e, ['squat'], /\bsquats?\b/) && named(e, /\bsquats?\b/);
const isPress = (e: RuledExercise) => move(e, ['horizontal_press', 'vertical_press'], /\bpress(es)?\b/) && !named(e, /push-?\s?ups?\b/);
const isOverhead = (e: RuledExercise) => move(e, ['vertical_press'], /\b(overhead|shoulder|military) press/) || named(e, /\boverhead .*squat/);

/** Named so, or a bar pressed on a bench under another name ("Incline Barbell Press"). */
const isBench = (e: RuledExercise) => move(e, ['horizontal_press'], /\bbench press/)
  && (named(e, /\bbench press|^bench$/) || (onBar(e) && !!e.equipment?.includes('bench')));

/** Matched at the start of an item, kit words and "heavy" taken off. First match wins. */
const LIFTS: [RegExp, (e: RuledExercise) => boolean][] = [
  [/^(conventional )?deadlift(s|ing)?( from the floor)?\b/, (e) => named(e, /\b(deadlifts?|dealift|rack pulls?|stiff legs)\b/)],
  [/^back squat(s|ting)?\b/, (e) => isSquat(e) && onBar(e) && !named(e, /front|overhead|zercher|jefferson|hack/)],
  [/^front squat(s|ting)?\b/, (e) => isSquat(e) && named(e, /front/)],
  [/^(bulgarian )?split squats?\b/, (e) => named(e, /split squat|bulgarian/)],
  [/^squat(s|ting)?\b/, isSquat],
  [/^good mornings?\b/, (e) => named(e, /\bgood mornings?\b/)],
  [/^bench(ing| press(es|ing)?)\b/, isBench],
  [/^(overhead|shoulder|military)( press(es|ing)?| work| loading| lifts?| lifting| moves?| movements?)?(?= |$)/, isOverhead],
  [/^leg press(es|ing)?\b/, (e) => named(e, /\bleg press/)],
  [/^press(es|ing)\b/, isPress],
  [/^push ?ups?\b/, (e) => named(e, /push-?\s?ups?\b/)],
  [/^(pull|chin) ?ups?\b/, (e) => named(e, /\b(pull|chin)-?\s?ups?\b/)],
  [/^dips?\b/, (e) => move(e, ['dip'], /\bdips?\b/)],
  [/^lung(es?|ing)\b/, (e) => move(e, ['lunge'], /\blunges?\b/)],
  [/^step ups?\b/, (e) => named(e, /\bstep-?\s?ups?\b/)],
  [/^(jump(s|ing)?|hop(s|ping)|plyo(s|metrics?)?|high impact|impact work)\b/,
    (e) => pattern(e, 'jump') || named(e, /\bjump|\bhops?\b|\bplyo|\bburpee/)],
  [/^(run(s|ning)?|jog(s|ging)?|sprint(s|ing)?)\b/, (e) => move(e, ['cardio'], /./) && named(e, /\b(run|running|jog|jogging|sprints?)\b/)],
  [/^burpees?\b/, (e) => named(e, /\bburpees?\b/)],
  [/^(spinal|spine|axial) (loading|load|compression|work)\b/, (e) => (onBar(e) || named(e, /\bsmith\b.*(squat|deadlift)/)) && move(e, ['squat', 'hinge', 'vertical_press'], /\b(squat|deadlift|good morning)s?\b/)],
  [/^(olympic lifts?|olympic lifting|cleans?|snatch(es)?)\b/, (e) => pattern(e, 'olympic')],
  [/^upright rows?\b/, (e) => move(e, ['upright_row'], /\bupright .*row/)],
  [/^(bent over|unsupported) rows?\b/, (e) => pattern(e, 'horizontal_pull') && onBar(e) && !named(e, /bench|lying|sled/)],
  [/^shrugs?\b/, (e) => move(e, ['shrug'], /\bshrugs?\b/)],
  [/^(crunch(es)?|sit ?ups?)\b/, (e) => move(e, ['crunch'], /\b(crunch(es)?|sit-?\s?ups?)\b/)],
  [/^leg extensions?\b/, (e) => move(e, ['leg_extension'], /\bleg extensions?\b/)],
  [/^planks?\b/, (e) => named(e, /\bplanks?\b/)],
  // Known, but no row says it: the list goes on after them.
  [/^(wrist extension|equipment|cutting|impact)\b/, () => false],
];

/** After a lift, these make it a limit on how, or a piece of kit, not on the lift. */
const HOW = /^(to(?! start)|below|past|over|above|beyond|under|with|without|before|after|until you|at(?! all\b)|in|on(?! the spine)|than|like|prs?|max(es)?|records?|sets?|reps?|days?|only|bars?|stations?|racks?|machines?|belts?|box|failure|variations?|late)\b/;

/** A later item in the list may end like this; anything else is a new thought. */
const SOFT_END = /^(yet|for now|at all|please|to start|on the spine|per your .*)$/;

/** In "no heavy squats or deadlifts" the deadlift is a heavy one too. */
const LOADED = /^(conventional )?(deadlift|back squat|front squat|squat|bench|press|lung|good morning)/;

/** Words on a lift that change nothing here. "deep" and "painful" do: then the lift itself is not out. */
const ADDED = /^(any|more|loaded|weighted|free|the|and|or|of|kind|all)\s+/;

/** Where a "no" starts. "do not add sets" is not one; "do not do squats" is. */
const NO = /\b(?:no|avoid(?:ing)?|without|skip(?:ping)?|never(?: (?:do|perform|include|program))?|(?:can ?not|can'?t|don'?t|do not|must not|should not|shouldn'?t) (?:do|perform|include|program)|stay away from|leave out)\s+/gi;
/** "Never skip squats", "I don't want to go without squats": a no on a no asks for the lift. */
const TAKES_BACK = /\b(?:never|not|no longer|no need to|no reason to|without|stop(?:ped)?|can ?not|can't|don't|won't|wouldn't|shouldn't)(?:\s+(?:want|wish|like|need) to)?(?:\s+(?:go|train|be|live))?\s+$/i;
/** And where its list ends. */
const ENDS = /[.;:!?\n]|\s[-–]\s|\b(?:but|instead|keep|use|because|so|while|until|except|unless)\b/i;

/** The person's own words for the lift: the item with the tail's words and the signs around it off. */
function shownWords(item: string, tail: string): string {
  const words = tail ? tail.split(' ').length : 0;
  const cut = item.replace(new RegExp(`(?:[a-z0-9]+[^a-z0-9]*){${words}}$`, 'i'), '').replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, '');
  return cut || item;
}

function readItem(raw: string, afterHeavy: boolean): { rule: Rule; tail: string; heavy: boolean } | null {
  const said = raw.replace(/\s+/g, ' ').trim();
  let s = said.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const kit: ((e: RuledExercise) => boolean)[] = [];
  let heavy = false;
  for (;;) {
    const before = s;
    s = s.replace(ADDED, '');
    if (/^heavy\s/.test(s)) { heavy = true; s = s.slice(6); }
    const k = s.match(/^(barbell|dumbbell|kettlebell|smith machine|smith|machine|cable)s?\s+/);
    if (k) { kit.push(KIT_WORDS[k[1].split(' ')[0]]); s = s.slice(k[0].length); }
    if (s === before) break;
  }
  if (afterHeavy && LOADED.test(s)) heavy = true;
  for (const [re, is] of LIFTS) {
    const m = s.match(re);
    if (!m) continue;
    const tail = s.slice(m[0].length).trim();
    if (HOW.test(tail)) return null;
    // "From the floor" and "conventional" leave the pulls that start higher.
    const floor = /from the floor|conventional/.test(m[0]);
    return {
      tail,
      heavy,
      rule: {
        said: shownWords(said, tail),
        hits: (e) => is(e)
          && (!floor || !named(e, /romanian|stiff|rack/))
          // A heavy one is the bar: the machine or cable version stays.
          && (!heavy || onBar(e))
          && kit.every((f) => f(e)),
      },
    };
  }
  return null;
}

/** Every lift ruled out in these texts (a phase's training line, an injury note, a request). */
export function rulesFrom(words: readonly (string | null | undefined)[]): Rule[] {
  const rules: Rule[] = [];
  for (const text of words) {
    if (!text) continue;
    const clean = text.replace(/[’‘]/g, "'");
    const starts = [...clean.matchAll(NO)].map((m) => ({
      at: m.index!, from: m.index! + m[0].length,
      back: /^(?:avoid|skip|stay|leave|without)/i.test(m[0]) && TAKES_BACK.test(clean.slice(0, m.index!)),
    }));
    starts.forEach((start, i) => {
      if (start.back) return;
      const rest = clean.slice(start.from, starts[i + 1]?.at ?? clean.length);
      const end = rest.search(ENDS);
      const items = (end >= 0 ? rest.slice(0, end) : rest).split(/,|\/|\b(?:or|and|nor)\b/i).filter((x) => x.trim());
      let heavy = false;
      for (let n = 0; n < items.length; n += 1) {
        const got = readItem(items[n], heavy);
        // The first may go on ("jumping yet"). A later one must be a lift and
        // nothing else, or "no jumping, squats stay light" would lose squats.
        if (!got || (n > 0 && got.tail && !SOFT_END.test(got.tail))) break;
        rules.push(got.rule);
        heavy ||= got.heavy;
      }
    });
  }
  return rules;
}

/** The words this exercise breaks, or null when nothing rules it out. */
export function breaks(e: RuledExercise, rules: readonly Rule[]): string | null {
  return rules.find((r) => r.hits(e))?.said ?? null;
}

/** A plan's stand-in leads with what is steady and easy to load. */
const STEADY = ['machine', 'cable', 'dumbbell', 'bodyweight'];

/**
 * What a plan does in place of a lift that is ruled out: the closest exercise
 * (exerciseSwaps.ts) that nothing rules out, they have the kit for, and the
 * day does not hold already. A free bar lift only when there is nothing else. Inside a tier a machine comes first and then the
 * plainest name, which is the well-known one ("Leg Press"). Null = none.
 */
export function safeSwap<E extends SwapExercise>(
  from: SwapExercise, rows: E[], rules: readonly Rule[], usedNames: ReadonlySet<string>, kit: Kit,
): E | null {
  const all = rankSwaps({ from, exercises: rows.filter((r) => !usedNames.has(r.name) && !breaks(r, rules)), kit });
  // Someone with a limit does not go from one free bar lift to the next.
  const steady = all.filter((o) => !onBar(o.exercise));
  const options = steady.length > 0 ? steady : all;
  const best = options.filter((o) => o.tier === options[0]?.tier).map((o) => o.exercise);
  const place = (e: E) => { const i = STEADY.indexOf(lower(e.category)); return i < 0 ? STEADY.length : i; };
  return best.sort((a, b) => place(a) - place(b) || a.name.length - b.name.length || a.name.localeCompare(b.name))[0] ?? null;
}
