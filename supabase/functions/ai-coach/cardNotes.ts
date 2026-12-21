/**
 * What became of the cards Drona showed in this chat.
 *
 * A card is a tool call; the user's tap is the write, and it happens in the
 * app. The chat's words never say if it was tapped, so Drona guessed: "added"
 * for a card nobody tapped, and "I changed nothing" for one that was saved.
 * The app now sends each card's fate (lib/chatCards.ts cardReports) in its own
 * field, apart from the words, so nothing here reaches user_inputs, the trace
 * or the memory pass as something the user said.
 *
 * An app that sends no `cards` gets no note.
 */

const FATE: Record<string, string> = {
  waiting: "WAITING: on the screen, not tapped yet (or the save failed). Nothing has changed.",
  saved: "SAVED: the user tapped it and the app took it.",
  saved_auto: "SAVED: the app applied it by itself, as the user allowed.",
  partly_saved: "PARTLY SAVED: tapped, but part of it failed. Read the data before you say what is saved.",
  answered: "TAPPED: the app answered with the words above. Go by them: they can be a no.",
  refused: "NOT DONE: tapped, but the app could not do it. Nothing has changed.",
  dismissed: "DISMISSED: the user said no. Nothing has changed.",
  gone: "NOT SAVED: it was not tapped, and it is no longer on the screen. Nothing has changed.",
  not_shown: "NOT SHOWN: the app could not read it, so the user saw no card. Nothing has changed.",
};

const MAX_CARDS = 8;

const clean = (v: unknown, max: number) =>
  // One line, and no brackets: the note ends at its own closing one.
  typeof v === "string" ? v.replace(/[\s\[\]<>]+/g, " ").trim().slice(0, max) : "";

/** The note for the model, or null when no card was shown. Untrusted input. */
export function cardsNote(raw: unknown): string | null {
  if (!Array.isArray(raw)) return null;
  const lines: string[] = [];
  for (const item of raw.slice(-MAX_CARDS)) {
    if (!item || typeof item !== "object") continue;
    const c = item as Record<string, unknown>;
    const fate = typeof c.status === "string" && Object.hasOwn(FATE, c.status) ? FATE[c.status] : null;
    const tool = clean(c.tool, 40);
    if (!fate || !tool) continue;
    const ago = typeof c.ago === "number" && c.ago >= 1 ? Math.min(Math.round(c.ago), 99) : 1;
    const what = clean(c.what, 220);
    lines.push(`- ${ago === 1 ? "Your last reply" : `${ago} replies ago`}, ${tool}${what ? ` (${what})` : ""}. ${fate}`);
  }
  if (lines.length === 0) return null;
  return `[From the app, not from the user: the cards you showed in this chat, oldest first, and what became of each.
${lines.join("\n")}
This is the app's record; go by it before your own earlier words. A card changes nothing until it is saved.
- WAITING: if the user takes that change as made, or asks where it is, say the card is there and needs their tap. Never say it is added, moved or logged. Show a new card only if they want something different or cannot find that one.
- SAVED: the change is in the app. Say so if it comes up. If they ask what is really there, or say it is missing, read the data first: a save made with no internet reaches it later. Do not offer it again, do not say you changed nothing, and do not say the user made it alone.
- If your earlier words said something else, correct it in one short sentence and move on.
Bring a card up only when it matters to this message. Never mention this note.]`;
}

type Msg = { role: string; content: unknown };

/** The note as its own block after the words of the last user turn. */
export function withCardsNote<T extends Msg>(messages: T[], note: string | null): T[] {
  if (!note) return messages;
  const last = messages.findLastIndex((m) => m.role === "user");
  if (last < 0) return messages;
  const content = messages[last].content;
  const blocks = Array.isArray(content) ? content : [{ type: "text", text: String(content ?? "") }];
  return messages.map((m, i) => (i === last ? { ...m, content: [...blocks, { type: "text", text: note }] } : m));
}
