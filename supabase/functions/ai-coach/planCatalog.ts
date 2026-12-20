// Which part of the exercise list a plan build is shown.
//
// The list is about 800 names (5,800 tokens) and most of it is barbell, cable
// and machine work. Someone who said at sign-up that they train with nothing,
// or with some weights at home, cannot do those, so the build is not shown
// them: fewer tokens, and fewer wrong names to pick from.
//
// Only a clear answer shortens it. Sign-up writes the kit as one fixed
// sentence (lib/trainingPlace.ts PLACE_LINE); anything else they wrote that
// names equipment, in their preferences, a memory or this request, means the
// full list. The names left out are still known to the code: a NEW exercise
// that is really a catalog one is folded back to it (generatePlan.ts
// groundSkeleton gets the full list).
//
// Pure: no I/O. Covered by planCatalog.test.ts.

export interface CatalogRow { name: string; category: string | null; metric_type?: string | null }

export type Kit = "none" | "weights";

const KIT_LINES: Record<Kit, string> = {
  none: "Equipment: none, bodyweight only.",
  weights: "Equipment: at home, with some weights.",
};

/** Kit named in their own words: the sentence may no longer be the whole story. */
const KIT_WORDS =
  /\b(gym|barbells?|dumb-?bells?|db|kettle-?bells?|bands?|cables?|machines?|rack|bench|pull-?up bar|chin-?up bar|bar|rings?|trx|straps?|smith|treadmill|(?:exercise|stationary|spin|assault|air|indoor) bike|rower|plates?|medicine ball|equipment|weights)\b/i;

/** Categories a kit can use. "Other" and an unlabelled row are mixed: usable() reads them one by one. */
const ALLOWED: Record<Kit, ReadonlySet<string>> = {
  none: new Set(["Bodyweight", "Other"]),
  weights: new Set(["Bodyweight", "Dumbbell", "Other"]),
};

/**
 * "Other" is where the catalog keeps strongman, sled, strap and throwing work
 * next to swimming and cycling. A row there that is measured with a weight
 * needs something to lift, so only the ones done with no load stay.
 */
const UNLOADED = new Set(["bodyweight_reps", "duration", "distance_duration"]);
const HAND_WEIGHT = /dumbbell|goblet/i;

/** Kit in the name of an unloaded row: nobody with no equipment, or only some weights, has it. */
const NAMED_KIT =
  /\b(suspended|suspension|trx|straps?|rings?|bands?|cables?|machines?|kettle-?bells?|barbells?|sled|prowler|battl(?:e|ing) ropes?|rope climb|muscle[- ]?ups?|chest dips?|exercise ball|physioball|weighted|medicine ball|ball leg curl|downward facing balance|balance board|hanging|parallel bars?|inverted row|pull[- ]?ups?|pullups?|chin[- ]?ups?|chins?|flat bench|decline (?:\w+ )?crunch)\b|^dips?\b|^hyperextensions?\b(?! with no)/i;
/** What someone with no equipment lacks on top of that. */
const NEEDS_SOMETHING = /dumbbell|\b(?:jump rope|rope jumping)\b/i;

function usable(row: CatalogRow, kit: Kit): boolean {
  const category = row.category ?? "Other";
  if (!ALLOWED[kit].has(category)) return false;
  // The category already says what a dumbbell row needs.
  if (category === "Dumbbell") return true;
  if (NAMED_KIT.test(row.name)) return false;
  if (kit === "none" && NEEDS_SOMETHING.test(row.name)) return false;
  if (category !== "Other" || !row.metric_type || UNLOADED.has(row.metric_type)) return true;
  return kit === "weights" && HAND_WEIGHT.test(row.name);
}

/** The kit the sign-up answer gives, or null when the full list is the safe one. */
export function kitOf(userContext: unknown, message: string): Kit | null {
  const ctx = (userContext && typeof userContext === "object" ? userContext : {}) as Record<string, unknown>;
  const prefs = typeof ctx.training_preferences === "string" ? ctx.training_preferences : "";
  const kit = (Object.keys(KIT_LINES) as Kit[]).find((k) => prefs.includes(KIT_LINES[k]));
  if (!kit) return null;
  if (KIT_WORDS.test(prefs.replace(KIT_LINES[kit], " "))) return null;
  // A memory is what they told us later: it may be a new gym membership.
  const memory = Array.isArray(ctx.memory) ? ctx.memory as Record<string, unknown>[] : [];
  if (memory.some((m) => m?.category === "equipment" || KIT_WORDS.test(`${m?.key ?? ""} ${m?.value ?? ""}`))) return null;
  if (KIT_WORDS.test(message.split(KIT_LINES[kit]).join(" "))) return null;
  return kit;
}

/** The names to show. Never an empty list: that would leave only inventions. */
export function catalogFor(rows: CatalogRow[], kit: Kit | null): string[] {
  const all = rows.map((r) => r.name);
  if (!kit) return all;
  const some = rows.filter((r) => usable(r, kit)).map((r) => r.name);
  return some.length > 0 ? some : all;
}
