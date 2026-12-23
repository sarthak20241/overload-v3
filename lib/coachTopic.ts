/**
 * Coach topics: the chat opened from something in the app (a "Coach noticed"
 * card, a Drona card's "Talk it through", the readiness line, a health metric,
 * a session preview).
 *
 * These used to auto-send a question in the user's voice ("My bench hasn't
 * improved in 4 sessions..."), so the chat opened on the user telling Drona
 * what Drona had just shown them. Now the app hands Drona the topic as a hidden
 * turn and Drona speaks first: he already knows, so he opens with it.
 *
 * The hidden turn is stored with the conversation (flagged by `context` on the
 * message), so a follow-up after an app restart still carries it. The chat
 * never renders it.
 *
 * Pure: no React, no network.
 */

export type CoachTopicSource =
  | 'insight'
  | 'drona_card'
  | 'readiness'
  | 'metric'
  | 'routine_preview'
  | 'today_edit'
  | 'still_open';

export interface CoachTopic {
  /** Which surface the user tapped. Tells Drona where they came from. */
  source: CoachTopicSource;
  /** Short name of the topic. Titles the chat in Past chats. */
  title: string;
  /** What the app showed the user, as plain facts. */
  facts: string[];
  /** The question this raises, as the user might ask it. Never sent as their words. */
  ask: string;
  /**
   * Words the user wrote themselves on that surface (the dashboard box). They
   * are a request, so Drona acts on them in the first reply and does not open
   * with a greeting and a question.
   */
  wrote?: string;
}

const WHERE: Record<CoachTopicSource, string> = {
  insight: 'a "Coach noticed" card on their dashboard',
  drona_card: 'a card from you ("Talk it through")',
  readiness: "today's readiness line on the Health screen",
  metric: 'one of their health numbers on the Health screen',
  routine_preview: 'the Ask Drona AI button on a session preview',
  today_edit: "the box under today's session on their dashboard, where they tell you what to change today",
  still_open: '"Replan my week" on the card about a session that is still open',
};

/** Marks the hidden turn. The chat UI keys off the message flag, not this text. */
export const TOPIC_MARKER = '[OPENED FROM THE APP. The user did not type this.]';

/** The hidden user-role turn that opens a topic chat. */
export function coachTopicContext(topic: CoachTopic): string {
  // A fact can come from a row the type says is a string but the database
  // left empty (readiness rationale), so read it defensively.
  const facts = topic.facts
    .map((f) => (typeof f === 'string' ? f.trim() : ''))
    .filter(Boolean)
    .map((f) => (f.length > FACT_MAX ? `${f.slice(0, FACT_MAX - 1)}…` : f));
  const wrote = topic.wrote?.trim();
  const head = [
    TOPIC_MARKER,
    `The user tapped ${WHERE[topic.source]} and this chat opened. ${wrote ? 'Nothing else has been said yet.' : 'Nothing has been said yet.'}`,
    '',
    'What the app showed them:',
    ...(facts.length ? facts.map((f) => `- ${f}`) : [`- ${topic.title}`]),
    '',
  ];
  // Their own words: a request to act on, not a topic to open a talk about.
  // The greet-then-ask opening below made Drona hold the change for a turn.
  if (wrote) {
    return [
      ...head,
      `This note is from the app, but the words ${topic.source === 'still_open' ? 'on the button' : 'from the box'}, listed above, are the user's own. Treat them as their message to you:`,
      '- Act on it in your first reply. If it calls for a change to a day, that reply carries the change card.',
      '- A few short lines with it: what you are offering and why. No greeting, and no question the card already asks.',
      '- Ask only when you cannot tell what they want.',
      '- Do not quote or mention this note.',
    ].join('\n');
  }
  return [
    ...head,
    `What they most likely want to know, as they might ask it: "${topic.ask.trim()}"`,
    '',
    'You speak first. You already know this, so open with it:',
    '- If you check their data with your tools, do it before you write anything, so your message is written once, with the numbers in hand.',
    '- Your first words are a short greeting that names what you noticed.',
    '- Then say why it matters and give one clear next step. Under about 120 words: they can ask for more.',
    '- End with one question about what they want to do.',
    '- Do not say they asked, and do not quote or mention this note.',
  ].join('\n');
}

/** Longest line isOpeningNarration can match. The chat holds back this much. */
export const NARRATION_MAX = 160;
// One fact is a card line or two; this only bounds a runaway row.
const FACT_MAX = 400;
// First-person "I am about to look this up", not a word that merely appears
// in a greeting ("worth a look" stays).
const NARRATION = /\b(let me (check|pull|look|see|grab|dig|review)|give me a (sec|second|moment)|i'm (checking|pulling|digging|grabbing|reviewing)|(checking|pulling|looking|digging|grabbing|reviewing) (up|into|through))\b/i;

/**
 * Is this Drona's "let me check your numbers" line, written before his first
 * tool call? An opening drops it, since he writes his greeting once he has
 * the numbers. One short line that says he is looking something up; a bare
 * greeting written before the tools is kept.
 */
export function isOpeningNarration(text: string): boolean {
  const said = text.trim();
  return said.length > 0 && said.length <= NARRATION_MAX && !said.includes('\n') && NARRATION.test(said);
}

/** A "Coach noticed" card. Its question is the card's own `coachPrompt`. */
export function insightTopic(insight: { title: string; body: string; coachPrompt: string }): CoachTopic {
  return {
    source: 'insight',
    title: insight.title,
    facts: [insight.title, insight.body],
    ask: insight.coachPrompt,
  };
}

/** A Drona card's "Talk it through". The card wrote its own opening question. */
export function dronaCardTopic(card: {
  title: string;
  body: string;
  evidence?: { label: string; value: string }[] | null;
  payload?: { prompt?: string } | null;
}): CoachTopic {
  return {
    source: 'drona_card',
    title: card.title,
    facts: [
      `Your card said: ${card.title}. ${card.body}`,
      ...(card.evidence ?? []).map((e) => `${e.label}: ${e.value}`),
    ],
    ask: card.payload?.prompt || card.title,
  };
}

/** The dashboard box under today's session: what the user wants changed today. */
export function todayEditTopic(session: { name: string | null; exerciseCount: number }, typed: string): CoachTopic {
  // One line, no double quotes: the words sit inside quotes in the hidden turn.
  // Cut by character, so an emoji at the cut is never left as half a pair.
  const said = Array.from(typed.replace(/\s+/g, ' ').replace(/"/g, "'").trim()).slice(0, 300).join('');
  const name = session.name?.trim() || null;
  return {
    source: 'today_edit',
    title: name ? `Change today: ${name}` : 'Change today',
    facts: [
      name ? `Today's session is ${name}, ${session.exerciseCount} exercises.` : 'No session is planned for today.',
      said ? `They wrote this in the box: "${said}"` : 'They opened the box with nothing written.',
    ],
    ask: said || "I want to change today's workout.",
    ...(said ? { wrote: said } : {}),
  };
}
