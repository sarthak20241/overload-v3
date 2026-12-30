// Free accounts: a correction to a food card that is still open does not use
// one of the daily AI food logs (AI_LIMITS.freeFood). It has its own small
// bucket, AI_LIMITS.freeFoodCorrections. SQL: migration
// 20261230120000_free_food_corrections.sql.
//
// Whether a message beside a card is a fix or new food ("and a banana") is
// known only from the answer. So it goes in two steps:
//   1. before any model call, reserveFreeCorrection holds a correction slot;
//   2. after the answer, settleFreeCorrection: when the answer added food, a
//      normal log is taken and the correction is given back. With no log left
//      the caller must not serve the food.
import { AI_LIMITS } from "../_shared/aiLimits.ts";
import { isMissingRpc, type Rpc } from "../_shared/aiCooldown.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const firstRow = (data: unknown) =>
  (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null | undefined;

export interface FreeCorrection {
  slotId: number;
  /** Lines on the card as the app sent it. */
  cardLines: number;
}

/**
 * A correction slot, or null: then the caller reserves a normal food log, as
 * for any message. Null when there is no card, for a photo, when the server
 * has no open card of this user to match it, when today's corrections are used
 * up, and on any database failure (never a free pass).
 * `rpc` must be the service role's.
 */
export async function reserveFreeCorrection(
  rpc: Rpc,
  userId: string,
  body: Record<string, unknown>,
): Promise<{ slot: FreeCorrection | null; reason: string }> {
  const cardLines = Array.isArray(body.previous_items) ? body.previous_items.length : 0;
  if (!cardLines) return { slot: null, reason: "no_card" };
  if (Array.isArray(body.images) && body.images.length) return { slot: null, reason: "photo" };
  const cardId = (body.thread as Record<string, unknown> | null | undefined)?.card_id;
  let res: Awaited<ReturnType<Rpc>>;
  try {
    res = await rpc("try_reserve_food_correction_slot", {
      p_user_id: userId,
      p_card_id: typeof cardId === "string" && UUID.test(cardId) ? cardId : null,
      p_cap: AI_LIMITS.freeFoodCorrections,
    });
  } catch (e) {
    res = { data: null, error: { message: String(e) } };
  }
  const { data, error } = res;
  if (error) return { slot: null, reason: isMissingRpc(error) ? "not_migrated" : "error" };
  const row = firstRow(data);
  if (!row?.inserted) return { slot: null, reason: String(row?.reason ?? "refused") };
  return { slot: { slotId: Number(row.slot_id), cardLines }, reason: "ok" };
}

/** Did the answer put MORE food on the card than it had? An answer that
 *  replaces the card (corrects_previous) adds food only when it has more
 *  lines; one the app appends always does. A reply, a save card or a lookup
 *  offered for review adds none. */
export function addsFood(
  action: string,
  parsed: { items: readonly unknown[]; corrects_previous?: boolean } | null | undefined,
  cardLines: number,
): boolean {
  if (action !== "log" || !parsed?.items.length) return false;
  return parsed.corrects_previous ? parsed.items.length > cardLines : true;
}

/** After the answer. Null: serve it. Otherwise no log was left for the new
 *  food, and `used` is the count of logs for the limit message. */
export async function settleFreeCorrection(
  rpc: Rpc,
  userId: string,
  slot: FreeCorrection | null,
  action: string,
  parsed: { items: readonly unknown[]; corrects_previous?: boolean } | null | undefined,
): Promise<{ used: number } | null> {
  if (!slot || !addsFood(action, parsed, slot.cardLines)) return null;
  let res: Awaited<ReturnType<Rpc>>;
  try {
    res = await rpc("settle_food_correction_as_log", {
      p_user_id: userId, p_slot_id: slot.slotId, p_log_cap: AI_LIMITS.freeFood,
    });
  } catch (e) {
    res = { data: null, error: { message: String(e) } };
  }
  if (res.error) {
    // The answer is made and the correction stays used: serve it.
    console.log(`[parse_meal] correction settle failed: ${(res.error.message ?? "").slice(0, 160)}`);
    return null;
  }
  const row = firstRow(res.data);
  return row?.inserted ? null : { used: Number(row?.current_count ?? AI_LIMITS.freeFood) };
}

/** The normal "out of free logs" 402. */
export function freeFoodCapBody(used: number) {
  return {
    error: "free_cap_hit",
    state: "free",
    feature: "parse",
    parses_today: used,
    parse_daily_limit: AI_LIMITS.freeFood,
  };
}

/** The same news for a stream, which has already answered 200. */
export const NO_LOG_LEFT_REPLY =
  `That adds new food, and your ${AI_LIMITS.freeFood} free logs for today are used. Your card is unchanged, and you can still fix what is on it.`;
