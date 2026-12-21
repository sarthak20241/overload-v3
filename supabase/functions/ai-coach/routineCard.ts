/**
 * Routine cards (create_routine, edit_routine) made safe before they reach the app.
 *
 * What went wrong (Dec 20-21, two users): to edit a routine Drona had to read
 * it, copy every exercise back with its exact id and prescription, and find
 * the new exercise's id, three model steps and 10-15 seconds. Its working
 * notes ("I need the routine's ID and its exact slots") reached the user as if
 * they were questions, and a card the app could not read was dropped without
 * a word, so Drona said "tap to apply" under no card.
 *
 * Now Drona may name things the way the user does: the routine by its name,
 * exercises by their names, and an edit as a few changes (add, remove,
 * replace, update). This module turns that into the full card the app reads
 * (the routine's id and the complete, ordered list with exercise ids), and
 * checks it against the same limits the app's parser keeps
 * (lib/coachRoutineChange.ts). When something cannot be resolved, the card
 * goes back to Drona with what to fix, in the same reply: never a card the app
 * drops, and never a question to the user about an id.
 *
 * Pure: the database reads come in through RoutineCardStore.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface RoutineSlotRow {
  exercise_id: string;
  name: string;
  sets: number | null;
  reps_min: number | null;
  reps_max: number | null;
  rest_seconds: number | null;
  target_duration_seconds: number | null;
  target_distance_m: number | null;
  note: string | null;
  superset_group: number | null;
}

export interface RoutineRow {
  id: string;
  name: string;
  slots: RoutineSlotRow[];
}

export interface ExerciseRow {
  id: string;
  name: string;
  /** Null for the app's own library, a user id for their own exercise. */
  created_by: string | null;
  /** How it is recorded (lib/exercises.ts METRIC_TYPES); decides which targets fit. */
  metric_type?: string | null;
}

export interface RoutineCardStore {
  /** The user's saved routines, each with its exercises in order. */
  routines(): Promise<RoutineRow[]>;
  /** Exercises whose lower-cased name is one of these. */
  exercisesByName(lowerNames: string[]): Promise<ExerciseRow[]>;
  /** Exercises with these ids that the user can see. */
  exercisesById(ids: string[]): Promise<ExerciseRow[]>;
  /** A few catalog names close to what was asked, for the note back. */
  similar(name: string): Promise<string[]>;
}

/** A slot as the app's card carries it (APP_ACTION_TOOL_V2 slots). */
export interface CardSlot {
  exercise_id: string;
  sets?: number;
  reps_min?: number;
  reps_max?: number;
  rest_seconds?: number;
  duration_seconds?: number;
  distance_m?: number;
  note?: string;
  superset_group?: number;
}

export type RoutineCardResult =
  | { ok: true; input: Record<string, unknown>; changed: boolean }
  | { ok: false; problems: string[] };

const PRESCRIPTION = ["sets", "reps_min", "reps_max", "rest_seconds", "duration_seconds", "distance_m", "note", "superset_group"] as const;
// The app's limits (lib/coachRoutineChange.ts). A card outside them is dropped there.
const LIMITS: Record<string, [number, number]> = {
  sets: [1, 20], reps_min: [1, 200], reps_max: [1, 200], rest_seconds: [0, 1800],
  duration_seconds: [1, 86400], distance_m: [1, 1000000], superset_group: [1, 30],
};

const lower = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
const isRoutineCard = (input: Record<string, unknown>) => input.action === "create_routine" || input.action === "edit_routine";

/** Does this card need the routine check? */
export function needsRoutineCard(name: string, input: Record<string, unknown>): boolean {
  return name === "propose_app_action" && isRoutineCard(input);
}

/**
 * A saved slot as a card slot, kept exactly. A value the card cannot carry
 * (a long note, more than 30 minutes of rest, made in the routine editor) is
 * never shortened behind the user's back: it is reported, and the change is
 * not made by card.
 */
export function slotFromRow(row: RoutineSlotRow, problems: string[] = []): CardSlot {
  const out: CardSlot = { exercise_id: row.exercise_id };
  const keep = (v: number | null, key: string, field: keyof CardSlot) => {
    if (v == null || !Number.isFinite(Number(v))) return;
    const n = Number(v);
    const [lo, hi] = LIMITS[key];
    if (!Number.isInteger(n) || n < lo || n > hi) {
      // reps on a timed slot are filler the app always writes; they are never shown.
      if (key === "reps_min" || key === "reps_max") return;
      problems.push(`${row.name} has ${key} ${n} in the routine, which a card cannot carry, so this change cannot be made from chat. Say so in words and point them to the Routines screen.`);
      return;
    }
    (out as unknown as Record<string, number>)[field] = n;
  };
  keep(row.sets, "sets", "sets");
  keep(row.reps_min, "reps_min", "reps_min");
  keep(row.reps_max, "reps_max", "reps_max");
  if (out.reps_min != null && out.reps_max != null && out.reps_max < out.reps_min) {
    problems.push(`${row.name} has reps ${out.reps_min} to ${out.reps_max} in the routine, which a card cannot carry, so this change cannot be made from chat. Say so in words and point them to the Routines screen.`);
  }
  keep(row.rest_seconds, "rest_seconds", "rest_seconds");
  keep(row.target_duration_seconds, "duration_seconds", "duration_seconds");
  keep(row.target_distance_m, "distance_m", "distance_m");
  keep(row.superset_group, "superset_group", "superset_group");
  if (row.note && row.note.trim()) {
    if (row.note.trim().length > 250) {
      problems.push(`${row.name} has a note longer than a card can carry, so this change cannot be made from chat. Say so in words and point them to the Routines screen.`);
    } else out.note = row.note.trim();
  }
  return out;
}

const DURATION_TYPES = new Set(["duration", "duration_weight", "distance_duration", "resistance_duration"]);
const DISTANCE_TYPES = new Set(["distance_duration", "weight_distance"]);
/** Drop a time or distance the exercise does not record (the app refuses the card otherwise). */
function fitTargets(slot: Partial<CardSlot>, metric: string | null | undefined): void {
  if (!metric) return;
  if (!DURATION_TYPES.has(metric)) delete slot.duration_seconds;
  if (!DISTANCE_TYPES.has(metric)) delete slot.distance_m;
}
/** A time or distance asked for an exercise that does not record one. */
function targetProblem(label: string, ex: ExerciseRow, fields: Partial<CardSlot>): string | null {
  if (!ex.metric_type) return null;
  if (fields.duration_seconds != null && !DURATION_TYPES.has(ex.metric_type)) return `${label}: ${ex.name} is recorded without a time; give sets and reps, or pick a timed exercise.`;
  if (fields.distance_m != null && !DISTANCE_TYPES.has(ex.metric_type)) return `${label}: ${ex.name} is recorded without a distance.`;
  return null;
}

/** Pick one routine by id or by name. */
function findRoutine(routines: RoutineRow[], id: unknown, name: unknown): { routine?: RoutineRow; problem?: string } {
  if (typeof id === "string" && UUID.test(id)) {
    const hit = routines.find((r) => r.id === id);
    if (hit) return { routine: hit };
  }
  // An id that is not one of theirs may still be a name the model put there.
  const wanted = lower(typeof name === "string" && name.trim() ? name : typeof id === "string" && !UUID.test(id) ? id : "");
  const list = routines.map((r) => r.name).join(", ") || "none";
  if (!wanted) return { problem: `Say which routine with routine (its name as the user sees it). Their routines: ${list}.` };
  const exact = routines.filter((r) => lower(r.name) === wanted);
  if (exact.length === 1) return { routine: exact[0] };
  // The name inside theirs first ("monday" in "Monday: Full Body A"); then theirs
  // inside the words ("upper b day"), the longest name when several fit.
  // Too short to mean one routine ("a", "le"): only an exact name counts.
  const inside = wanted.length >= 3 ? routines.filter((r) => lower(r.name).includes(wanted)) : [];
  const around = routines.filter((r) => lower(r.name).length >= 3 && wanted.includes(lower(r.name))).sort((x, y) => y.name.length - x.name.length);
  const part = exact.length > 1 ? exact : inside.length ? inside
    : around.length > 1 && around[0].name.length > around[1].name.length ? [around[0]] : around;
  if (part.length === 1) return { routine: part[0] };
  if (part.length > 1) {
    return { problem: `"${String(name ?? id)}" fits more than one routine: ${part.map((r) => r.name).join(", ")}. Pick the one their words point to; if they could mean either, ask them which with a choices block naming these routines.` };
  }
  return { problem: `They have no routine called "${String(name ?? id)}". Their routines: ${list}. Use one of these names, or create_routine for a new one.` };
}

/** Find the slot in a routine that an exercise name (or id) refers to. */
function findSlot(slots: (CardSlot & { name: string })[], ref: unknown): number | string {
  const want = lower(ref);
  if (!want) return "an exercise in the routine was not named";
  const byId = slots.findIndex((s) => s.exercise_id === String(ref));
  if (byId >= 0) return byId;
  const exact = slots.findIndex((s) => lower(s.name) === want);
  if (exact >= 0) return exact;
  // One way only: "press" may mean "Leg Press", but "barbell row" never means a slot called "Row".
  const part = slots.map((s, i) => [s, i] as const).filter(([s]) => lower(s.name).includes(want));
  if (part.length === 1) return part[0][1];
  const names = slots.map((s) => s.name).join(", ");
  return part.length > 1
    ? `"${String(ref)}" fits more than one exercise in the routine (${part.map(([s]) => s.name).join(", ")})`
    : `"${String(ref)}" is not in the routine. It has: ${names}`;
}

/** The prescription fields a change or slot gives, checked against the app's limits. */
function prescription(src: Record<string, unknown>, label: string, problems: string[]): Partial<CardSlot> {
  const out: Record<string, unknown> = {};
  for (const key of PRESCRIPTION) {
    const v = src[key];
    if (v == null) continue;
    if (key === "note") {
      if (typeof v !== "string" || v.trim().length > 250) problems.push(`${label}: a note is text of at most 250 characters.`);
      else out.note = v.trim(); // "" clears a note (update); dropped before the card goes out
      continue;
    }
    const n = Number(v);
    const [lo, hi] = LIMITS[key];
    if (!Number.isFinite(n) || n < lo || n > hi) {
      problems.push(`${label}: ${key} must be a whole number from ${lo} to ${hi}.`);
      continue;
    }
    out[key] = Math.round(n);
  }
  return out as Partial<CardSlot>;
}

/** The exercise a name or id means, from the catalog the user can see. */
async function resolveExercises(
  refs: { id?: unknown; name?: unknown; label: string }[], store: RoutineCardStore, userId: string | null,
): Promise<{ map: Map<string, ExerciseRow>; problems: string[] }> {
  const ids = [...new Set(refs.map((r) => r.id).filter((v): v is string => typeof v === "string" && UUID.test(v)))];
  const names = [...new Set(refs.map((r) => lower(r.name)).filter(Boolean))];
  const [byId, byName] = await Promise.all([
    ids.length ? store.exercisesById(ids) : Promise.resolve([]),
    names.length ? store.exercisesByName(names) : Promise.resolve([]),
  ]);
  const map = new Map<string, ExerciseRow>();
  const problems: string[] = [];
  for (const ref of refs) {
    const key = refKey(ref);
    if (map.has(key)) continue;
    const hitById = typeof ref.id === "string" ? byId.find((e) => e.id === ref.id) : undefined;
    if (hitById) { map.set(key, hitById); continue; }
    const want = lower(ref.name);
    const hits = want ? byName.filter((e) => lower(e.name) === want) : [];
    // Their own exercise of that name before the library's.
    const hit = hits.find((e) => userId && e.created_by === userId) ?? hits[0];
    if (hit) { map.set(key, hit); continue; }
    if (!want) {
      problems.push(`${ref.label}: name the exercise with exercise (its name in the catalog).`);
      continue;
    }
    const close = await store.similar(String(ref.name));
    problems.push(
      `${ref.label}: the catalog has no exercise called "${String(ref.name)}".` +
        (close.length ? ` Close ones: ${close.join(", ")}.` : "") +
        " Use the catalog name that fits what they said. If their words fit two or more, ask them which with a choices block. If they want one the catalog lacks, offer create_custom_exercise first.",
    );
  }
  return { map, problems };
}

const refKey = (ref: { id?: unknown; name?: unknown }) =>
  typeof ref.id === "string" && UUID.test(ref.id) ? `id:${ref.id}` : `name:${lower(ref.name)}`;

/**
 * Turn Drona's routine card into the one the app reads, or say what to fix.
 * Cards that are not create_routine or edit_routine pass through untouched.
 */
export async function prepareRoutineCard(
  input: Record<string, unknown>, store: RoutineCardStore, userId: string | null,
): Promise<RoutineCardResult> {
  if (!isRoutineCard(input)) return { ok: true, input, changed: false };
  const editing = input.action === "edit_routine";
  const problems: string[] = [];
  const changes = Array.isArray(input.changes) ? input.changes as Record<string, unknown>[] : null;
  const fullList = Array.isArray(input.slots) ? input.slots as Record<string, unknown>[] : null;

  const name = input.name;
  if ((!editing || name !== undefined) && (typeof name !== "string" || !name.trim() || name.trim().length > 80)) {
    problems.push(editing ? "name is the routine's NEW name (1 to 80 characters); leave it out to keep the name." : "A new routine needs a name of 1 to 80 characters.");
  }
  const description = input.description;
  if (description != null && (typeof description !== "string" || description.trim().length > 500)) {
    problems.push("description is text of at most 500 characters.");
  }

  let routine: RoutineRow | undefined;
  if (editing) {
    const found = findRoutine(await store.routines(), input.id, input.routine);
    if (found.problem) problems.push(found.problem);
    routine = found.routine;
  }

  // Slots as they stand before the changes, each with its exercise's name.
  let slots: (CardSlot & { name: string })[] | null = null;

  if (changes && changes.length > 0) {
    if (editing && !routine) return { ok: false, problems };
    slots = editing ? routine!.slots.map((r) => ({ ...slotFromRow(r, problems), name: r.name })) : [];
    // The exercises the changes bring in, resolved in one read.
    const incoming = changes
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => c?.op === "add" || c?.op === "replace")
      .map(({ c, i }) => ({ id: c.op === "add" ? c.exercise_id : c.with_id, name: c.op === "add" ? c.exercise : c.with, label: `change ${i + 1}` }));
    const { map, problems: missing } = await resolveExercises(incoming, store, userId);
    problems.push(...missing);
    changes.forEach((c, i) => {
      const label = `change ${i + 1} (${String(c?.op ?? "?")})`;
      if (!c || typeof c !== "object") return problems.push(`${label}: not an object.`);
      const fields = prescription(c, label, problems);
      if (c.op === "add") {
        const ex = map.get(refKey({ id: c.exercise_id, name: c.exercise }));
        if (!ex) return;
        if (slots!.some((s) => s.exercise_id === ex.id)) {
          return problems.push(`${label}: ${ex.name} is already in the routine; use update to change its sets or reps.`);
        }
        const wrong = targetProblem(label, ex, fields);
        if (wrong) return problems.push(wrong);
        const slot = { exercise_id: ex.id, name: ex.name, ...fields };
        const at = c.after != null ? findSlot(slots!, c.after) : c.position === "start" ? -1 : slots!.length - 1;
        if (typeof at === "string") return problems.push(`${label}: ${at}.`);
        slots!.splice(at + 1, 0, slot);
      } else if (c.op === "remove" || c.op === "update" || c.op === "replace") {
        const at = findSlot(slots!, c.exercise_id ?? c.exercise);
        if (typeof at === "string") return problems.push(`${label}: ${at}.`);
        if (c.op === "remove") { slots!.splice(at, 1); return; }
        if (c.op === "update") {
          if (Object.keys(fields).length === 0) return problems.push(`${label}: say what changes (sets, reps_min, reps_max, rest_seconds, duration_seconds, distance_m or note).`);
          slots![at] = { ...slots![at], ...fields };
          return;
        }
        const ex = map.get(refKey({ id: c.with_id, name: c.with }));
        if (!ex) return;
        if (slots!.some((s, j) => j !== at && s.exercise_id === ex.id)) return problems.push(`${label}: ${ex.name} is already in the routine.`);
        // The new exercise keeps the old one's place and prescription unless told otherwise.
        const wrong = targetProblem(label, ex, fields);
        if (wrong) return problems.push(wrong);
        const { name: _old, exercise_id: _id, ...kept } = slots![at];
        // A time or distance the new exercise does not record goes; what was asked stays.
        fitTargets(kept, ex.metric_type);
        slots![at] = { ...kept, ...fields, exercise_id: ex.id, name: ex.name };
      } else {
        problems.push(`${label}: op is add, remove, replace or update.`);
      }
    });
  } else if (fullList) {
    const refs = fullList.map((s, i) => ({ id: s?.exercise_id, name: s?.exercise, label: `slot ${i + 1}` }));
    const { map, problems: missing } = await resolveExercises(refs, store, userId);
    problems.push(...missing);
    slots = [];
    fullList.forEach((s, i) => {
      const ex = map.get(refKey({ id: s?.exercise_id, name: s?.exercise }));
      const fields = prescription(s ?? {}, `slot ${i + 1}`, problems);
      if (!ex) return;
      const wrong = targetProblem(`slot ${i + 1}`, ex, fields);
      if (wrong) return problems.push(wrong);
      slots!.push({ ...fields, exercise_id: ex.id, name: ex.name });
    });
    // A "complete list" that keeps none of a routine's exercises was almost
    // always only the new part of an edit, which would wipe the rest.
    if (routine && input.replace_all !== true && routine.slots.length >= 2 && slots.length > 0 &&
      !slots.some((s) => routine!.slots.some((r) => r.exercise_id === s.exercise_id))) {
      problems.push(`This list would replace all of ${routine.name} (${routine.slots.map((r) => r.name).join(", ")}). To add or change a few exercises send changes instead of slots; send slots with replace_all true only when they asked for the whole routine to be replaced.`);
    }
  } else if (!editing || (name === undefined && description === undefined)) {
    problems.push(editing
      ? "Say what changes: changes (add, remove, replace, update), or a new name or description."
      : "A new routine needs its exercises in slots (each with exercise and its sets and reps).");
  }

  if (slots) {
    // A superset left with one exercise (its partner removed or replaced) is no superset.
    const groups = new Map<number, number>();
    for (const sl of slots) if (sl.superset_group != null) groups.set(sl.superset_group, (groups.get(sl.superset_group) ?? 0) + 1);
    for (const sl of slots) if (sl.superset_group != null && (groups.get(sl.superset_group) ?? 0) < 2) delete sl.superset_group;
    if (slots.length < 1 || slots.length > 30) problems.push(`A routine holds 1 to 30 exercises; this one would have ${slots.length}.`);
    const seen = new Set<string>();
    for (const s of slots) {
      if (seen.has(s.exercise_id)) problems.push(`${s.name} is in the list twice; a routine has each exercise once (more sets instead).`);
      seen.add(s.exercise_id);
      const lo = s.reps_min ?? s.reps_max;
      const hi = s.reps_max ?? s.reps_min;
      if (lo != null && hi != null && hi < lo) problems.push(`${s.name}: reps_max is below reps_min.`);
    }
  }

  if (problems.length > 0) return { ok: false, problems };

  const out: Record<string, unknown> = { ...input };
  delete out.routine;
  delete out.changes;
  delete out.replace_all;
  if (routine) out.id = routine.id;
  if (slots) out.slots = slots.map(({ name: _n, ...slot }) => (slot.note === "" ? (({ note: _x, ...rest }) => rest)(slot) : slot));
  return { ok: true, input: out, changed: true };
}

/** The tool result that sends a card back to Drona to fix, in the same reply. */
export function routineCardBackText(problems: string[]): string {
  return [
    "NOT SHOWN: the app could not build this routine card, so the user sees no card. Fix it and call propose_app_action again now, in this reply.",
    "Everything below is yours to sort out with your tools. Never ask the user for an id, a slot, an order number or any other app detail, and never mention them: the user knows their routines and exercises only by name.",
    ...problems.map((p) => `- ${p}`),
  ].join("\n");
}
