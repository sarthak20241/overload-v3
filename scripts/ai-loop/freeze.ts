// Turns one real message into a replay case: the words, the card on screen, and
// the person's saved foods and diary as they were at that second.
import { gradeCase, type JudgedLine, type JudgedMessage, midOf, nameKey, readsHome, type ReplayCase, sameFood, type ServedItem, type TraceRow, type TrueTalk, zoneAt } from "./core.ts";
import { rows, rpc } from "./store.ts";
import { mealForHour } from "../../supabase/functions/ai-coach/parseMeal.ts";

const DAY = 86_400_000;
const MEMORY_DAYS = 10; // userFoodMemory.ts
const enc = encodeURIComponent;

/** Limit: a line logged before the message and edited after it shows its new
 *  numbers. Both runs of a gate read the same rows, so the comparison is fair. */
async function memoryAt(user: string, at: string): Promise<Record<string, unknown>[]> {
  const since = new Date(Date.parse(at) - MEMORY_DAYS * DAY).toISOString();
  const diary = await rows<Record<string, unknown> & { meals: { logged_at: string; meal_type: string } }>(
    `meal_entries?select=food_name,food_id,kcal,protein_g,carb_g,fat_g,fiber_g,grams_logged,quantity,serving_unit,source,logged_via,tier,origin,recipe,created_at,meals!inner(user_id,logged_at,meal_type)` +
      `&meals.user_id=eq.${enc(user)}&meals.logged_at=gte.${enc(since)}&created_at=lt.${enc(at)}&order=created_at.desc,id`,
  );
  // The saved row holds only its newest numbers. A row changed after the
  // message is left out: the diary lines above carry what it was then.
  const saved = await rows<Record<string, unknown>>(`user_food_cache?select=*&user_id=eq.${enc(user)}&confirmed_at=lt.${enc(at)}&order=confirmed_at.desc,id`);
  return [
    // As index.ts cachedMemoryEntry reads a saved row.
    ...saved.map((c) => ({
      food_name: c.food_name, food_id: c.food_id ?? null, kcal: Number(c.kcal), protein_g: Number(c.protein_g), carb_g: Number(c.carb_g), fat_g: Number(c.fat_g),
      fiber_g: c.fiber_g ?? null, grams: 100, quantity: c.serving_grams ? 100 / Number(c.serving_grams) : 100, serving_unit: c.serving_label ?? "g", source: c.source ?? null,
      logged_via: "ai", tier: String(c.tier), logged_at: c.last_logged_at, persistent: true, confirmed_at: c.confirmed_at, brand: c.brand ?? null, origin: c.origin ?? null,
      recipe: c.recipe ?? null, confirmed_aliases: c.aliases ?? [],
    })),
    ...diary.filter((e) => Date.parse(e.meals.logged_at) <= Date.parse(at)).map((e) => ({
      food_name: e.food_name, food_id: e.food_id, kcal: Number(e.kcal), protein_g: Number(e.protein_g) || 0, carb_g: Number(e.carb_g) || 0, fat_g: Number(e.fat_g) || 0,
      fiber_g: e.fiber_g, grams: e.grams_logged === null ? null : Number(e.grams_logged), quantity: e.quantity === null ? null : Number(e.quantity), serving_unit: e.serving_unit,
      source: e.source, logged_via: e.logged_via, tier: e.tier, origin: e.origin, recipe: e.recipe ?? null, logged_at: e.meals.logged_at, meal_type: e.meals.meal_type,
    })),
  ];
}

/** Why a message cannot be replayed, or null. */
export function cannotReplay(r: TraceRow, truth: TrueTalk | undefined, lines: JudgedLine[], before: ServedItem[] | null): string | null {
  if (before === null) return "the card on screen is not known";
  if (r.status !== "ok") return "the app gave no answer (a limit or an error)";
  if ("photo" in (r.request ?? {}) || /^From my photo:/i.test(r.input_text)) return "it has a photo";
  // A diary line keeps no history, so we cannot prove what it said then.
  const home = readsHome(r);
  if (home) return home;
  if (truth?.needs_history) return "it needs an older day that we do not hold";
  const said = (truth?.foods ?? []).filter((f) => f.mid === midOf(r.id));
  if (said.some((f) => !f.in_final)) return "a later message changed its foods, so its own true answer is not known";
  if (said.length && !lines.length) return "a food has no true value";
  if (!lines.length && !truth?.right_reply) return "there is no true answer to grade against";
  if (lines.some((l) => l.truth_doubt && l.verdict === "unsure")) return "our true value for a food is in doubt";
  if (lines.some((l) => l.fault !== "extra" && (l.true_low === null || l.true_high === null))) return "a food has no true value";
  return null;
}

const zones = new Map<string, Promise<string | null>>();
/** One read per person, also when many cases are made at once. */
function savedZone(user: string): Promise<string | null> {
  if (!zones.has(user)) zones.set(user, rows<{ timezone: string | null }>(`user_profiles?select=timezone&clerk_user_id=eq.${encodeURIComponent(user)}&order=clerk_user_id`).then((r) => r[0]?.timezone ?? null));
  return zones.get(user)!;
}

/** The case, or why there is none. */
export async function freeze(r: TraceRow, realUser: string, person: string, truth: TrueTalk | undefined, lines: JudgedLine[], before: ServedItem[], mark: JudgedMessage, o: { role: "fault" | "control"; issues: string[]; /** Only to see what the model read first, before any label. */ look?: boolean }): Promise<ReplayCase | string> {
  const mid = midOf(r.id);
  const q = r.request ?? {};
  const memory = await memoryAt(realUser, r.created_at);
  // The label the web gave then, so a replay costs no web search and does not drift.
  const labels: Record<string, unknown>[] = [];
  for (const s of r.steps ?? []) {
    if (s.tool !== "find_label") continue;
    const i = s.input as { name?: string; brand?: string | null };
    const res = s.result as { kcal?: number } | null;
    const hit = i?.name && res?.kcal ? (await rpc("precise_cache_candidates", { p_query: i.name, p_embedding: null, lim: 3 })).find((c) => nameKey(String(c.display_name)) === nameKey(i.name!)) : null;
    // The trace keeps a label's calories, not the rest. Without its row the replay would say "no label found".
    if (res?.kcal && !hit && !o.look) return "the web label it used was not saved";
    if (i?.name) labels.push({ asked: i.name, row: hit ? { ...hit, kcal: res!.kcal } : null });
  }
  const hour = typeof q.local_hour === "number" ? q.local_hour : null;
  const date = typeof q.local_date === "string" ? q.local_date : null;
  const zone = zoneAt(r.created_at, await savedZone(realUser), hour, date);
  const foods = lines.filter((l) => l.fault !== "extra" && l.true_low !== null && l.true_high !== null).map((l) => {
    const t = truth?.foods.find((f) => f.mid === l.mid && f.food === l.food);
    // The app's own name is a good second name, but not when it was the wrong food.
    const wrong = l.fault === "identity";
    return { names: [...new Set([l.food, t?.said, wrong ? null : l.app_name].filter((x): x is string => !!x))], low: l.true_low!, high: l.true_high!, ...(wrong && l.app_name ? { not: l.app_name } : {}) };
  });
  // The whole card is graded only on a fresh card: on an open one the other lines are not this message's.
  const total = !before.length && foods.length ? { low: foods.reduce((a, f) => a + f.low, 0), high: foods.reduce((a, f) => a + f.high, 0) } : null;
  // A test must fail on the answer it came from. When code sees no fault in
  // that answer, an agent has to read the new one.
  const want = { kind: foods.length ? "log" as const : "reply" as const, foods, total };
  const first = gradeCase({ want }, { kind: r.served?.items?.length ? "log" : "reply", items: r.served?.items ?? [] }, before.length > 0);
  if (o.role === "control" && first.length) return "a good answer that our own check would fail";
  // For a corrected card the reader also needs the true numbers of the whole talk.
  const facts = before.length ? (truth?.foods ?? []).filter((f) => f.in_final && f.kcal.low !== null && f.kcal.high !== null).map((f) => `${f.food} ${Math.round(f.kcal.low!)} to ${Math.round(f.kcal.high!)} kcal`) : [];
  const good = [truth?.right_reply, facts.length ? `True foods of this talk: ${facts.join("; ")}.` : null].filter(Boolean).join(" ") || null;
  const read = want.kind === "reply" || (o.role === "fault" && !first.length);
  return {
    id: `C-${mid}`, mid, person, at: r.created_at, role: o.role, issues: o.issues, set: "train", // placeCases decides
    input: {
      text: r.input_text, mode: r.speed === "fast" || r.speed === "super" ? r.speed : "auto", meal: r.meal_hint ?? mealForHour(hour), local_date: (q.local_date as string) ?? null, time_zone: zone,
      recent_turns: (q.recent_turns as { role: "user" | "drona"; text: string }[]) ?? [],
      // The trace keeps a card's calories, not its macros. Take them from the
      // diary where the food is there, else a common split that fits the calories.
      card: before.map((i) => {
        const d = memory.find((e) => Number(e.kcal) > 0 && sameFood(String(e.food_name), i.food_name));
        const k = d ? i.kcal / Number(d.kcal) : 0;
        return { ...i, ...(d ? { protein_g: Number(d.protein_g) * k, carb_g: Number(d.carb_g) * k, fat_g: Number(d.fat_g) * k } : { protein_g: i.kcal * 0.15 / 4, carb_g: i.kcal * 0.5 / 4, fat_g: i.kcal * 0.35 / 9 }) };
      }),
    },
    memory, labels, want: { ...want, read, right_reply: good, first_fault: o.role === "fault" ? [mark.why, ...lines.filter((l) => l.verdict === "wrong").map((l) => `${l.food}: ${l.why}`)].filter(Boolean).join("; ") || null : null },
  };
}
