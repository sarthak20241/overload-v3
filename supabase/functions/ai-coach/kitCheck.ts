// The equipment check (_shared/exerciseKit.ts) where ai-coach uses it: what a
// plan build is shown, what the catalog search says, and the cards with
// exercises on them.
//
// Pure: no I/O. Covered by kitCheck.test.ts.

import { askedFor, type Kit, kitFromWords, kitMissing, kitNamed, kitWord, readKit } from "../_shared/exerciseKit.ts";
import type { CatalogRow } from "./planCatalog.ts";

/** One request's equipment: the person's list, and what they typed. */
export interface KitState {
  kit: Kit;
  /** Their own words: an exercise named in them wins over the list. */
  words: string;
  rows: () => Promise<CatalogRow[]>;
  /** A card goes back once a request; the second one is accepted. */
  sentBack: boolean;
}

/**
 * The person's part of a build request. The app writes the request itself, and
 * "Design my training split" carries the program's note: Drona's words, which
 * must not read as kit they own or an exercise they asked for.
 */
export const typedPart = (message: unknown): string =>
  typeof message === "string" && !message.startsWith("Design my training split.") ? message : "";

/** "Design a workout for me" has an equipment answer of its own, for that one workout. */
function formKit(message: string): Kit | undefined {
  const m = message.startsWith("Design a workout for me.") ? message.match(/\bEquipment: ([^.]+)\./) : null;
  if (!m) return undefined;
  if (/^full gym$/i.test(m[1].trim())) return ["gym"];
  // "Home Gym" names nothing: the saved list says what is in it.
  return kitFromWords(`${m[1]} only`) ?? undefined;
}

/** The list for one request: the saved one, and any kit they name in it. */
export function requestKit(kit: Kit, message: unknown): Kit {
  const text = typedPart(message);
  const form = formKit(text);
  if (form !== undefined) return form;
  return kit && readKit([...kit, ...kitNamed(text)]);
}

/** The exercises on a card this check reads, with any kit given for that day. */
function cardOf(name: string, input: Record<string, unknown>): { items: { name?: string; id?: string }[]; today?: Kit } | null {
  const list = (v: unknown) => Array.isArray(v) ? v.filter((e): e is Record<string, unknown> => !!e && typeof e === "object") : [];
  if (name === "plan_day_workout" || name === "generate_workout") {
    return {
      items: list(input.exercises).map((e) => ({ name: String(e.name ?? "") })),
      ...(Array.isArray(input.equipment_today) ? { today: readKit(input.equipment_today) } : {}),
    };
  }
  if (name === "propose_app_action" && (input.action === "create_routine" || input.action === "edit_routine")) {
    return { items: list(input.slots).map((e) => ({ id: String(e.exercise_id ?? "") })) };
  }
  return null;
}

/** Cards this check reads. */
export const hasExercises = (name: string, input: Record<string, unknown>): boolean => cardOf(name, input) !== null;

/** Exercises on the card that need kit the person lacks and did not ask for by name. */
export function outsideKit(
  name: string, input: Record<string, unknown>, state: { kit: Kit; words: string }, rows: CatalogRow[],
): { name: string; missing: string[] }[] {
  const card = cardOf(name, input);
  if (!card) return [];
  const kit = card.today !== undefined ? card.today : state.kit;
  if (!kit) return [];
  const byName = new Map(rows.map((r) => [r.name.toLowerCase(), r]));
  const byId = new Map(rows.filter((r) => r.id).map((r) => [r.id, r]));
  const out: { name: string; missing: string[] }[] = [];
  for (const e of card.items) {
    const row = e.id ? byId.get(e.id) : byName.get((e.name ?? "").trim().toLowerCase());
    // Not in the catalog (their own, or invented): not labelled, never blocked.
    const missing = kitMissing(row?.equipment, kit);
    if (row && missing.length > 0 && !askedFor(row.name, state.words)) out.push({ name: row.name, missing });
  }
  return out;
}

/** The answer to a card that breaks the list: one per tool call of the turn. */
export function sendBack(
  toolUses: { id?: string; name?: string }[], card: { id?: string; name?: string },
  found: { name: string; missing: string[] }[], done: ReadonlySet<string>,
): { type: "tool_result"; tool_use_id: string; content: string }[] {
  const lines = found.map((f) => `${f.name} needs ${f.missing.map(kitWord).join(" and ")}`).join("; ");
  return answerCard(toolUses, card, {
    shown: false,
    reason: `The card was not shown. By their equipment list they do not have what this needs: ${lines}.`,
    next: `Call ${card.name} again now, with exercises they can do. Keep a line as it is if they asked for it, it was already in their routine, or they have that equipment for this day. Do not repeat the sentence you already wrote, and do not mention this check.`,
  }, done);
}

/** A card that goes back with `answer`: one result per tool call of the turn. */
export function answerCard(
  toolUses: { id?: string; name?: string }[], card: { id?: string; name?: string },
  answer: Record<string, unknown>, done: ReadonlySet<string>,
): { type: "tool_result"; tool_use_id: string; content: string }[] {
  return toolUses.map((b) => ({
    type: "tool_result" as const,
    tool_use_id: b.id ?? "",
    content: JSON.stringify(
      b === card
        ? answer
        : done.has(b.name ?? "") ? { done: true } : { note: "Not run. Call it again if you still need it." },
    ),
  }));
}

/** The catalog search's rows, each with the kit the person lacks for it. */
export function markSearch(result: unknown, kit: Kit, rows: CatalogRow[]): unknown {
  const matches = (result as { matches?: unknown } | null)?.matches;
  if (!kit || kit.includes("gym") || !Array.isArray(matches)) return result;
  const byName = new Map(rows.map((r) => [r.name.toLowerCase(), r.equipment]));
  return {
    ...(result as object),
    matches: matches.map((m) => {
      const missing = kitMissing(byName.get(String((m as { name?: unknown })?.name ?? "").toLowerCase()), kit);
      return missing.length > 0 ? { ...m, they_lack: missing.map(kitWord) } : m;
    }),
  };
}
