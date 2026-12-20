/**
 * One check for "can this person do this exercise with what they have?".
 *
 * Used by the plan build, a day's workout, the exercises Drona names in chat,
 * and the swap lists (lib/exerciseKit.ts re-exports it for the app).
 *
 * Two lists (migration 20261221100000_equipment_labels.sql):
 *   exercises.equipment      all the kit a row needs; 'a|b' = either of the two
 *   user_profiles.equipment  what the person has; 'gym' = everything
 *
 * NULL is "not known" in both, and not known never hides anything: an exercise
 * the person made or Drona invented has no label, and stays. [] is "nothing".
 *
 * Pure: no I/O. Covered by exerciseKit.test.ts.
 */

/** The fixed set. The migration's checks hold the same names (a test compares). */
export const KIT_ITEMS = [
  'barbell', 'rack', 'bench', 'dumbbells', 'kettlebell', 'plates', 'pull_up_bar', 'dip_bars',
  'bands', 'cable', 'machine', 'cardio_machine', 'straps', 'ball', 'medicine_ball', 'jump_rope',
  'box', 'ab_wheel', 'special',
] as const;

/** What a person has: names from KIT_ITEMS, or 'gym' for all. null = not known. */
export type Kit = string[] | null;

const KNOWN: ReadonlySet<string> = new Set<string>(['gym', ...KIT_ITEMS]);

/** A saved or sent list, cleaned. Not a list, or only names we do not know = not known. */
export function readKit(v: unknown): Kit {
  if (!Array.isArray(v)) return null;
  const kit = [...new Set(v.filter((x): x is string => KNOWN.has(x as string)))].sort();
  return kit.length === 0 && v.length > 0 ? null : kit;
}

/** What the exercise needs and the person lacks. Empty = they can do it. */
export function kitMissing(needs: readonly string[] | null | undefined, kit: Kit | undefined): string[] {
  if (!needs || !kit || kit.includes('gym')) return [];
  const has = new Set(kit);
  if (has.has('barbell')) has.add('plates');
  return needs.filter((n) => !n.split('|').some((x) => has.has(x)));
}

export const kitAllows = (needs: readonly string[] | null | undefined, kit: Kit | undefined): boolean =>
  kitMissing(needs, kit).length === 0;

/** "pull_up_bar" -> "pull-up bar", "dumbbells|kettlebell" -> "dumbbells or kettlebell". */
export const kitWord = (item: string): string =>
  item.split('|').map((x) => x.replace('pull_up', 'pull-up').replace('special', 'special gym gear').replace(/_/g, ' ')).join(' or ');

// ── A change to the list ─────────────────────────────────────────────────────

export interface KitChange { all?: string[]; add?: string[]; remove?: string[] }

/** A change as Drona sends it, or null when it says nothing we know. */
export function readKitChange(v: unknown): KitChange | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const out: KitChange = {};
  // A list of only unknown words is not "nothing": ignore it.
  const all = readKit(o.all);
  if (all && (all.length > 0 || (o.all as unknown[]).length === 0)) out.all = all;
  const add = readKit(o.add), remove = readKit(o.remove);
  if (add?.length) out.add = add;
  if (remove?.length) out.remove = remove;
  return out.all || out.add || out.remove ? out : null;
}

/** The same rules as the database function coach_change_equipment. */
export function changeKit(kit: Kit, c: KitChange): Kit {
  let base = c.all ?? kit;
  if (!base) return null;
  const remove = c.remove ?? [];
  const leftGym = base.includes('gym') && remove.includes('gym');
  // "My gym has no rack": everything but the rack.
  if (base.includes('gym') && remove.length > 0 && !leftGym) base = [...KIT_ITEMS];
  const out = [...new Set([...base, ...(c.add ?? [])])].filter((x) => !remove.includes(x)).sort();
  return out.length === 0 && leftGym && !c.all ? null : out;
}

/** The field Drona's remember_fact tools carry. Unknown words in it are dropped (readKitChange). */
export const KIT_CHANGE_SCHEMA = {
  type: 'object',
  description: `Only with a lasting fact about the equipment they have, got, sold or lost, or where they train. It updates user_context.equipment. Names: gym (a full gym, all of it), ${KIT_ITEMS.join(', ')}. Send add and remove for one change ("bought bands": add ["bands"]; "sold my bench": remove ["bench"]; "my gym has no rack": remove ["rack"]). Send all only when they say everything they have ([] = nothing). Never for one day, a trip, a hotel, or something they only want.`,
  properties: {
    all: { type: 'array', items: { type: 'string' } },
    add: { type: 'array', items: { type: 'string' } },
    remove: { type: 'array', items: { type: 'string' } },
  },
} as const;

/**
 * The list change one saved fact makes, as coach_change_equipment's arguments,
 * or null. A lasting equipment fact sent without the field is read by its words.
 */
export function factKitArgs(f: { category?: unknown; value?: unknown; kind?: unknown; equipment_change?: unknown }): Record<string, string[]> | null {
  if (f.kind === 'for_now' || f.kind === 'event') return null;
  let c = readKitChange(f.equipment_change);
  if (!c && f.category === 'equipment') {
    const text = String(f.value ?? '');
    const s = said(text);
    const add = s.has.filter((x) => x !== 'vague');
    if (NOTHING.test(text) || (add.length > 0 && /\b(?:only|just)\b/i.test(text))) c = { all: add };
    else c = readKitChange({ add, remove: s.lacks });
  }
  return c && { ...(c.all ? { p_all: c.all } : {}), ...(c.add ? { p_add: c.add } : {}), ...(c.remove ? { p_remove: c.remove } : {}) };
}

// ── The list from their own words ────────────────────────────────────────────

const ITEM_WORDS: Record<string, string> = {
  barbell: String.raw`bar-?bell?s?|olympic bar|ez[- ]?bar|curl bar`,
  rack: String.raw`(?:(?:squat|power|half) )?(?:rack|cage)`,
  bench: String.raw`bench(?:es)?(?![- ]?(?:press|dips?|jump))`,
  dumbbells: String.raw`dumb?[- ]?bb?ell?s?|dbs?|hand weights`,
  kettlebell: String.raw`kettle?[- ]?bell?s?`,
  plates: String.raw`(?:weight |bumper )?plates`,
  pull_up_bar: String.raw`(?:pull|chin)[- ]?up (?:bar|station)|power tower`,
  dip_bars: String.raw`dip(?:ping)? (?:bars?|station|stand)|parallel bars|parallettes|power tower`,
  bands: String.raw`(?:resistance |loop |mini )?(?<!fitness |smart )bands?`,
  cable: String.raw`cables?|cable machine|functional trainer`,
  machine: String.raw`(?<!rowing |cable )machines?`,
  cardio_machine: String.raw`treadmill|walking pad|elliptical|cross[- ]?trainer|rower|rowing machine|(?:exercise|stationary|spin|assault|air|indoor) bike`,
  straps: String.raw`trx|suspension (?:trainer|straps?)|(?<!lifting )straps|(?:gym |gymnastics? )?rings`,
  ball: String.raw`(?:exercise|stability|swiss|yoga|gym) ball`,
  medicine_ball: String.raw`(?:medicine|med|slam|wall) ball`,
  jump_rope: String.raw`(?:jump|skipping|skip) rope`,
  box: String.raw`(?:plyo|jump) box`,
  ab_wheel: String.raw`ab (?:wheel|roller)`,
  special: String.raw`sled|sandbag|trap bar|battle ropes?`,
  gym: String.raw`(?<!home |garage )(?:gym|fitness cent(?:re|er)|health club)(?! (?:ball|rings?))`,
  // Says they have something, not what.
  vague: String.raw`(?:home|garage) gym|equipment|weights`,
};
// What the words around an item do to it. The first that matches wins.
const TURNS: [string, 'has' | 'lacks' | 'skip'][] = [
  [String.raw`(?:do(?:es)?n'?t|do(?:es)? not|did(?:n'?t| not)|no longer|never|can'?t|cannot|without|zero|no|not|sold|lost|broke|returned|gave away|got rid of|left|quit|cancell?ed)(?: (?:have|has|own|use|using|go(?:ing)? to|access|any|a|the|my))*`, 'lacks'],
  [String.raw`want|wants|wish|hate|hates|dislikes?|avoid|prefers?|likes?|loves?|enjoys?|need|buy|buying|used to|instead of|thinking of|planning|might|if`, 'skip'],
  [String.raw`have|has|had|got|own|owns|bought|joined|use|uses|using|with|only|just|but|except|plus`, 'has'],
  [String.raw`[.;!?\n]`, 'has'],
];
const SCAN = new RegExp(
  [...Object.entries(ITEM_WORDS).map(([, re]) => String.raw`\b(${re})\b`),
    ...TURNS.map(([re], i) => (i === TURNS.length - 1 ? `(${re})` : String.raw`\b(${re})\b`))].join('|'),
  'gi',
);
const ITEM_KEYS = Object.keys(ITEM_WORDS);

interface Said { has: string[]; lacks: string[] }

/** Walk the text: each item is owned, lacked, or only talked about. */
function said(text: string): Said {
  const has = new Set<string>(), lacks = new Set<string>();
  let turn: 'has' | 'lacks' | 'skip' = 'has';
  for (const m of text.replace(/[\u2018\u2019]/g, "'").matchAll(SCAN)) {
    const i = m.slice(1).findIndex((g) => g !== undefined);
    if (i >= ITEM_KEYS.length) {
      // "I prefer only dumbbells" is still a wish.
      if (!(turn === 'skip' && /^(?:only|just)$/i.test(m[0]))) turn = TURNS[i - ITEM_KEYS.length][1];
      continue;
    }
    if (turn === 'skip') continue;
    const keys = /^power tower$/i.test(m[0]) ? ['pull_up_bar', 'dip_bars'] : [ITEM_KEYS[i]];
    for (const k of keys) {
      (turn === 'has' ? has : lacks).add(k);
      (turn === 'has' ? lacks : has).delete(k);
    }
  }
  return { has: [...has], lacks: [...lacks] };
}

/** The three fixed sentences sign-up writes (lib/trainingPlace.ts PLACE_LINE). */
const PLACE_KITS: [string, string[]][] = [
  ['Equipment: full gym.', ['gym']],
  ['Equipment: at home, with some weights.', ['dumbbells']],
  ['Equipment: none, bodyweight only.', []],
];
const NOTHING = /\b(?:no|without|zero|don'?t have(?: any)?) equipment\b|\bbody ?-?weight only\b|\bonly body ?-?weight\b/i;
const SOME_DAYS = /\b(?:sometimes|some days|week ?days?|week ?ends?|mon|tues?|wed|thurs?|fri|sat|sun)(?:days?|nesdays?|urdays?)?\b/i;

/** Kit the text says they have. For one request: "build it with kettlebells". */
export const kitNamed = (text: string): string[] => said(text).has.filter((x) => x !== 'vague');

/**
 * The first list for a person with none saved: their sign-up answer, then what
 * they wrote, then Drona's lasting notes. null whenever the words are not
 * clear: hiding the wrong things is worse than hiding nothing.
 */
export function kitFromWords(trainingPreferences: unknown, memory?: unknown): Kit {
  const prefs = typeof trainingPreferences === 'string' ? trainingPreferences : '';
  const place = PLACE_KITS.find(([line]) => prefs.includes(line));
  const words = said(place ? prefs.split(place[0]).join(' ') : prefs);
  let kit: Kit;
  if (place) {
    kit = place[1];
    // "weights" adds nothing to the weights answer; anywhere else it is a riddle.
    if (words.has.includes('vague') && kit[0] !== 'gym' && (kit.length === 0 || /\b(?:home|garage) gym|equipment\b/i.test(prefs.split(place[0]).join(' ')))) kit = null;
    // In a gym, "no machines" is a wish about the plan, not about the gym.
    else kit = changeKit(kit, kit[0] === 'gym' ? {} : { add: words.has.filter((x) => x !== 'vague'), remove: words.lacks });
  } else if (SOME_DAYS.test(prefs) || words.has.includes('vague')) kit = null;
  else if (words.has.includes('gym')) kit = ['gym'];
  else if (NOTHING.test(prefs)) kit = changeKit([], { add: words.has });
  else if (words.has.length > 0 && /\b(?:only|just|at home|home)\b/i.test(prefs)) kit = changeKit([], { add: words.has });
  else kit = null;

  const notes = (Array.isArray(memory) ? memory as Record<string, unknown>[] : [])
    .filter((n) => n && n.kind !== 'for_now' && n.kind !== 'event')
    .sort((a, b) => String(a.noted ?? a.updated_at ?? '').localeCompare(String(b.noted ?? b.updated_at ?? '')));
  for (const n of notes) {
    const text = String(n.value ?? '');
    const s = said(text);
    if (n.category !== 'equipment') {
      // A new gym is often noted as a schedule or a preference.
      if (s.has.includes('gym')) kit = kit ? changeKit(kit, { add: ['gym'] }) : ['gym'];
      continue;
    }
    const has = s.has.filter((x) => x !== 'vague');
    if (NOTHING.test(text)) kit = changeKit([], { add: has });
    else if (s.has.includes('vague') || (has.length === 0 && s.lacks.length === 0)) kit = null;
    else if (has.includes('gym')) kit = ['gym'];
    else if (has.length > 0 && /\b(?:only|just)\b/i.test(text)) kit = changeKit([], { add: has });
    else kit = changeKit(kit, { add: has, remove: s.lacks });
  }
  return readKit(kit);
}

/**
 * Is this list just the sign-up answer, with nothing read out of free text? Only
 * then is it saved without being asked: a wrong reading of their words must not
 * stick. Any other first list is worked out again each time, from their words
 * and notes as they are then.
 */
export function fromSignUpAnswer(trainingPreferences: unknown, kit: Kit): boolean {
  const prefs = typeof trainingPreferences === 'string' ? trainingPreferences : '';
  const place = PLACE_KITS.find(([line]) => prefs.includes(line));
  return !!place && !!kit && place[1].join() === kit.join();
}

/** The answer the "Generate a workout" form starts on. "Home Gym" = the saved list as it is. */
export function formAnswer(kit: Kit): string {
  if (!kit || kit.includes('gym')) return 'Full Gym';
  if (kit.length === 0) return 'Bodyweight';
  if (kit.length > 1) return 'Home Gym';
  return kit[0] === 'dumbbells' ? 'Dumbbells Only' : kit[0] === 'bands' ? 'Resistance Bands' : 'Home Gym';
}

// ── Asked for by name ────────────────────────────────────────────────────────

const plain = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\b([a-z]{2,}?)s\b/g, '$1')} `;
/** Names that are also plain words, or any version of the move. */
const LOOSE = new Set([' squat ', ' clean ', ' butterfly ']);
const REFUSED = /\b(?:no|not|don t|dont|never|without|hate|avoid|skip|can t|cant|cannot|stop|remove|drop)\b[^.;!?\n]*$/;

/** They asked for this exercise by name, so it wins over the kit check. */
export function askedFor(name: string, words: string): boolean {
  const n = plain(name);
  if (!words || LOOSE.has(n)) return false;
  return words.split(/[.;!?\n]|\bbut\b/i).some((part) => {
    const p = plain(part);
    const at = p.indexOf(n);
    return at >= 0 && !REFUSED.test(p.slice(0, at + 1));
  });
}
