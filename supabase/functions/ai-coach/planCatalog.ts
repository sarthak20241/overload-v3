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

export interface CatalogRow { name: string; category: string | null }

export type Kit = "none" | "weights";

const KIT_LINES: Record<Kit, string> = {
  none: "Equipment: none, bodyweight only.",
  weights: "Equipment: at home, with some weights.",
};

/** Kit named in their own words: the sentence may no longer be the whole story. */
const KIT_WORDS =
  /\b(gym|barbells?|dumb-?bells?|db|kettle-?bells?|bands?|cables?|machines?|rack|bench|pull-?up bar|chin-?up bar|bar|rings?|trx|straps?|smith|treadmill|bike|rower|plates?|medicine ball|equipment|weights)\b/i;

/** Categories a kit can use. "Other" and an unlabelled row stay in: they mix. */
const ALLOWED: Record<Kit, ReadonlySet<string>> = {
  none: new Set(["Bodyweight", "Other"]),
  weights: new Set(["Bodyweight", "Dumbbell", "Other"]),
};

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
  const some = rows.filter((r) => ALLOWED[kit].has(r.category ?? "Other")).map((r) => r.name);
  return some.length > 0 ? some : all;
}
