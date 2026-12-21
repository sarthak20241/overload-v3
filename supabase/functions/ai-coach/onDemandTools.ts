/**
 * Tools and rules Drona's chat loads only when a message needs them.
 *
 * The chat prompt is written into the prompt cache again on every cold message
 * (the first one, or 5+ minutes after the last). Measured 2026-12-12: about
 * 43,000 tokens, and cache writes were 78% of chat cost. About 40% of it was
 * rules and schemas for jobs most messages never do (schedule cards, app
 * actions, saving food, raw SQL): real users used an action in 3 of 69 messages.
 *
 * So a chat in this mode starts with the tools every answer may need, one
 * short list of what else there is (ON_DEMAND_BEHAVIOR), and load_tools. The
 * other tools are in the request with defer_loading, which keeps them out of
 * the prompt and out of the cached prefix. When Drona calls load_tools, the
 * result names them (tool_reference blocks, "custom tool search" in the API
 * docs) and their rules follow as text in the same user turn. The cached
 * prefix does not change. The last loaded block carries a cache marker, so
 * the later steps of that same reply read it from the cache.
 *
 * Pure, no Deno globals: index.ts and scripts/drona-chat-eval both run it.
 */

export const LOAD_TOOLS = "load_tools";
export const ON_DEMAND_TOPICS = ["change_days", "app_actions", "save_food", "database"] as const;
export type OnDemandTopic = typeof ON_DEMAND_TOPICS[number];
/** rules are separate blocks, so one that two topics share is sent once. */
export interface OnDemandPack { tools: string[]; rules: string[] }
export type OnDemandPacks = Partial<Record<OnDemandTopic, OnDemandPack>>;

/** CHAT_ON_DEMAND: off (default), on, or a share of users from 1 to 99. A
 *  user is always on the same side, so their cached prefix does not flip. */
export function onDemandFor(setting: string | undefined, userId: string): boolean {
  const v = (setting ?? "off").trim().toLowerCase();
  if (v === "on" || v === "100") return true;
  const share = /^\d{1,2}$/.test(v) ? Number(v) : 0;
  let h = 0;
  for (const c of userId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 100 < share;
}

export interface ToolUse { id?: string; name?: string; input?: Record<string, unknown> }
type Block = Record<string, unknown>;

/** One reply's loading: what is in, and the blocks each load adds. */
export class OnDemandLoader {
  readonly loaded = new Set<OnDemandTopic>();
  private readonly sent = new Set<string>();
  constructor(private readonly packs: OnDemandPacks | null | undefined) {}

  private topicOf(tool: string): OnDemandTopic | null {
    return ON_DEMAND_TOPICS.find((t) => this.packs?.[t]?.tools.includes(tool)) ?? null;
  }

  /** True for load_tools, and for a tool called before its topic was loaded:
   *  it was written without its fields or rules, so it must not run or draw a
   *  card. Both are answered with the topic. */
  handles(tool: string | undefined): boolean {
    if (!this.packs || !tool) return false;
    if (tool === LOAD_TOOLS) return true;
    const topic = this.topicOf(tool);
    return topic !== null && !this.loaded.has(topic);
  }

  /**
   * The tool_result blocks for the calls handles() is true for, and the rules
   * to append after ALL tool results of the turn (the API refuses text beside
   * tool_reference blocks in one result). `topics` is for the trace.
   */
  load(uses: ToolUse[]): { results: Block[]; rules: Block[]; topics: OnDemandTopic[] } {
    const results: Block[] = [];
    const rules: Block[] = [];
    const topics: OnDemandTopic[] = [];
    for (const use of uses) {
      const asked = use.name === LOAD_TOOLS
        ? (Array.isArray(use.input?.topics) ? use.input.topics.map(String) : [])
        : [this.topicOf(use.name ?? "") ?? ""];
      const fresh = [...new Set(asked)].filter((t): t is OnDemandTopic =>
        !!this.packs?.[t as OnDemandTopic] && !this.loaded.has(t as OnDemandTopic));
      if (fresh.length === 0) {
        const known = asked.some((t) => this.loaded.has(t as OnDemandTopic));
        results.push({ type: "tool_result", tool_use_id: use.id ?? "",
          content: known ? "Already loaded in this reply. Use those tools now." : `Unknown topic. Topics: ${Object.keys(this.packs ?? {}).join(", ")}.` });
        continue;
      }
      const tools: string[] = [];
      for (const t of fresh) {
        this.loaded.add(t);
        topics.push(t);
        tools.push(...this.packs![t]!.tools);
        for (const r of this.packs![t]!.rules) {
          if (this.sent.has(r)) continue;
          this.sent.add(r);
          rules.push({ type: "text", text: r });
        }
      }
      results.push({ type: "tool_result", tool_use_id: use.id ?? "", content: tools.map((tool_name) => ({ type: "tool_reference", tool_name })) });
    }
    if (rules.length > 0) {
      rules.unshift({ type: "text", text: "[From the app, not the user: the rules for the tools just loaded. Your next words go straight to the user: no word about tools or rules, and speak to them as \"you\".]" });
      // Two of the API's four markers are in the system blocks, so at most two
      // loads in a reply may carry one.
      if (this.markers < 2) { rules[rules.length - 1].cache_control = { type: "ephemeral" }; this.markers += 1; }
    }
    return { results, rules, topics };
  }
  private markers = 0;
}

/**
 * Is the line before this tool call about our own plumbing? A load always is.
 * So is reading the details of someone whose week Drona plans: "the context says
 * to read daily_plan" came before many such answers, and no less once it was
 * told not to say so (week-how, drona-chat-eval). Which section it opens is not
 * known yet when the call starts, so the line before routines or volume goes too.
 */
export const hidesOpening = (isLoad: boolean, tool: string, hasDailyPlan: boolean): boolean =>
  isLoad || (hasDailyPlan && tool === "coach_get_user_details");

/**
 * Sonnet writes a line before load_tools whatever the prompt says ("I'll load
 * the schedule tools"), and the stream would show it. So the first line of each
 * model call waits until it is too long to be one (about half a second of
 * text), or the next block says what it was: dropped before a load, said
 * before anything else.
 */
const HOLD_MAX = 200;

/**
 * A line written just before a tool call that is about the app's insides or
 * claims a change that has not happened. Seen Dec 20-21: "I need the routine's
 * ID and its exact slots before I can build the edit." reached a user as the
 * first line of the reply; she took it as a question and answered it, and
 * "I've added the treadmill block" came before any card existed. A line before
 * a tool call can never truthfully say a change is made: the card comes after.
 */
const PLUMBING = /\b(ids?|uuids?|(?:exact|current|its|their|the routine['’]?s?) slots|schema|tools|tool call|exercise_id|routine_id|payload|load(?:ing)? (?:the )?(?:tools|rules)|build (?:the|this|an?) (?:edit|card)|edit card)\b/i;
const CLAIMS_DONE = /\b(?:i['’]ve|i have|i just)\s+(?:now\s+)?(?:added|changed|updated|made|put|swapped|removed|saved|logged|fixed|moved|set|applied|cut)\b|\b(?:it['’]s|that['’]s|they['’]re)\s+(?:now\s+)?(?:in|done|saved|added|updated|logged)\b/i;
export function isWorkingNote(text: string): boolean {
  const t = text.trim();
  return t.length > 0 && (PLUMBING.test(t) || CLAIMS_DONE.test(t));
}
export class OpeningLine {
  private held: string | null;
  /** Characters written before a load and never shown. A load note is short,
   *  so a long one in the trace means a real answer may have been lost. */
  dropped = 0;
  constructor(hold: boolean, private readonly say: (text: string) => void) { this.held = hold ? "" : null; }
  push(text: string) {
    if (this.held === null) return this.say(text);
    this.held += text;
    if (this.held.length > HOLD_MAX) this.release();
  }
  /** A tool call starts. A line about our own plumbing, or one that claims a
   *  change before the tool that would make it has even run, is never shown. */
  tool(isLoad: boolean) {
    if (!isLoad && !isWorkingNote(this.held ?? "")) return this.release();
    this.dropped += this.held?.trim().length ?? 0;
    this.held = null;
  }
  /** The model call is over, or the text is a real reply. */
  release() {
    const text = this.held;
    this.held = null;
    if (text) this.say(text);
  }
}

export const LOAD_TOOLS_TOOL = (topics: OnDemandTopic[]) => ({
  name: LOAD_TOOLS,
  description: "Bring in more of your tools, with the rules for using them. See <more_tools> for what each topic holds and when to load it. They are ready to call in your next step, in this same reply.",
  input_schema: {
    type: "object" as const,
    properties: { topics: { type: "array", items: { type: "string", enum: topics }, description: "Every topic this message needs, in one call." } },
    required: ["topics"],
  },
});

const TOPIC_LINES: Record<OnDemandTopic, string> = {
  change_days: `change_days: change what they train on a day (another routine, a rest day, a shorter or lighter version, a one-off workout, a planned week), and log a session they did outside the app. Load it when they ask for that, and also when they only STATE something that makes a coming session a poor fit: less time than it takes, a muscle it trains is sore or hurt, little sleep or no energy, equipment they do not have, a day or a stretch of days they cannot train.`,
  app_actions: `app_actions: do something in the app for them with a card: log a weigh-in, body fat, tape, sleep or a day's steps; a one-day food target; the weekly workout goal; create, edit, rename, start or delete a saved routine; fix, rename or delete a finished workout or a diary line; exercise notes and custom exercises; goal weight, height, units, theme; the Goal & Plan; account, subscription, permissions, cameras; bring in history from another app; connect health data; open a screen. Load it when they ask for one of these, and also when they only STATE something that makes what the app holds wrong for good: a weight clearly off their last weigh-in, a logged set that was different, another number of training days, sessions that must be shorter from now on, equipment they gained or lost, a lasting injury, a new goal.`,
  save_food: `save_food: save or log a food or a meal (one they ate, describe, or logged before), and look up what they saved. Load it before you answer any message that asks for that.`,
  database: `database: the tables and a read-only SQL tool, for numbers no other tool gives: totals and filters across sessions, steps and sleep over many days, how often they eat one food.`,
};

/** The short list that stands in for the held-back rules. */
export function onDemandBehavior(topics: OnDemandTopic[]): string {
  const actions = topics.includes("app_actions");
  return `<more_tools>
You have more tools than the ones you can see. Call load_tools with a topic to get them:
${topics.map((t) => `- ${TOPIC_LINES[t]}`).join("\n")}

How to use this:
- Load first, then answer. When a message fits a topic, call load_tools before anything else, with every topic it needs in one call. Everything you write goes to the user, and they know nothing of tools, topics or loading: never mention them.
- Never say you cannot do one of these things, send the user to a screen for it, or ask "want me to?" without loading the topic first. A change is always a card from one of these tools, and their tap is the yes. So when they say yes to a change you offered, or ask where the card is, load the topic and show the card in this reply.
${actions ? `- The app guide only describes a feature. When your answer is that something in the app must be turned on, connected, brought in or set up, load app_actions too and show the card that opens it. Written steps alone, or an offer to open it, is half an answer.
` : ""}- What was loaded for an earlier message is gone. Load it again when you need it again.
- Most messages need none: a greeting, a question about training or food, how a lift or a week is going, a number the tools you can see already give. What you turn down does not change either: a question outside training, food, recovery and this app gets the one-line no from your answer policy, without the answer in it.
- Pain is not soreness: answer it as you answer pain first. A card may go with that answer, never in place of it. Pain or an injury that keeps coming back or lasts is a fact for your memory: save it with remember_fact in that same reply, without being asked.
</more_tools>`;
}
