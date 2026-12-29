/**
 * Claude Sonnet 5.6: the model id and the request settings every Sonnet call
 * shares (ai-coach chat and generate modes, the fan-out plan, the food agent).
 *
 * What every caller has to handle:
 *
 *   1. Forced tool_choice ({type:"any"} or {type:"tool"}) is a 400. A call that
 *      must end in one tool sends tool_choice auto plus `requireTool`, an
 *      appended system message naming the tool, and checks that the call came
 *      back. The note is append-only, so the prompt cache and the history the
 *      model sees stay intact.
 *   2. Thinking cannot be turned off: "disabled" and Sonnet 5.5's
 *      "between_tools" are both a 400. Effort is the only control, so these
 *      calls run at `low`, the closest to the no-thinking calls they were on
 *      5.5. Thinking spends max_tokens even though its text is not returned, so
 *      each cap is the size of the answer plus `thinkingRoom(model)`.
 *   3. Thinking blocks (usually with empty text) come back in `content`. In a
 *      tool loop they go back unchanged, and nothing before them (system,
 *      tools, earlier messages) may be edited: that is a 400 on every account.
 */
export const SONNET_MODEL = "claude-sonnet-5-6";

/** Effort is set explicitly: the API default is `medium`. */
export const SONNET_SETTINGS = {
  thinking: { type: "adaptive" },
  output_config: { effort: "low" },
} as const;

/** The settings for `model`, or nothing when it is not our Sonnet (an eval's
 *  fill model, a scripted test model). */
export function sonnetSettings(model: string): Partial<typeof SONNET_SETTINGS> {
  return model === SONNET_MODEL ? SONNET_SETTINGS : {};
}

/** Tokens on top of the answer's own cap, for thinking. A cap, not a target:
 *  only what is written is billed. */
export const THINKING_ROOM = 4000;

/** THINKING_ROOM for our Sonnet, 0 for a model whose cap is already its own. */
export function thinkingRoom(model: string): number {
  return model === SONNET_MODEL ? THINKING_ROOM : 0;
}

/**
 * For a reply the user watches: the short notes Sonnet writes between tool
 * calls ("Let me check your bench history.") come back as `thinking` blocks,
 * empty unless `display` is "updates" (beta). Reasoning itself stays hidden.
 */
export const UPDATES_BETA = "thinking-display-updates-2026-08-18";
export const UPDATES_THINKING = { type: "adaptive", display: "updates" } as const;
/** What a note says when the reply was cut off before it: never shown. */
export const INTERRUPTED_NOTE = "This part of the response was interrupted before it finished.";

/**
 * The replacement for a forced tool_choice. Append after the last user turn:
 * a mid-conversation system message must follow a user message, and it stays
 * in the history on later requests rather than being removed (removing it
 * would edit the history the model already answered).
 */
export function requireTool(tool: string): { role: "system"; content: string } {
  return {
    role: "system",
    content: `Call the ${tool} tool now. This turn must open with that call; do not answer in plain text instead.`,
  };
}

/**
 * The second ask, for when the model answered in text despite `requireTool`.
 * Sent as a user turn after the model's own reply, because a system message
 * cannot follow an assistant turn.
 */
export function retryTool(tool: string): { role: "user"; content: string } {
  return { role: "user", content: `Call the ${tool} tool now with what we have.` };
}
