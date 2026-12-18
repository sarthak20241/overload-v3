// Talk mode: a spoken Drona chat turn runs on Haiku 5.5 with a short-reply
// instruction, and nothing else changes.
//
//   deno test --allow-all supabase/functions/ai-coach/voiceTurn.test.ts

import { assert, assertEquals, assertFalse } from "jsr:@std/assert@1";
import { SONNET_MODEL, SONNET_SETTINGS } from "../_shared/sonnet.ts";
import { isVoiceTurn, modelSettings, VOICE_MAX_TOKENS, VOICE_MODEL, VOICE_REPLY_BLOCK, withVoiceBlock } from "./voiceTurn.ts";

Deno.test("voice turn: only a streamed plain chat turn the app marks as spoken", () => {
  assert(isVoiceTurn({ voice: true, stream: true }, "chat", null));
  assertFalse(isVoiceTurn({ stream: true }, "chat", null), "no flag");
  assertFalse(isVoiceTurn({ voice: "yes", stream: true }, "chat", null), "only a real true");
  assertFalse(isVoiceTurn({ voice: true }, "chat", null), "not streamed");
  // A forced build, or any other mode (live workout edits, refine, discuss),
  // keeps Sonnet and its long budgets.
  assertFalse(isVoiceTurn({ voice: true, stream: true }, "chat", "generate_plan"));
  for (const mode of ["live_workout", "refine_plan", "discuss_program", "generate_workout"]) {
    assertFalse(isVoiceTurn({ voice: true, stream: true }, mode, null), mode);
  }
  assertFalse(isVoiceTurn(null, "chat", null));
});

Deno.test("voice turn: Haiku 5.5 with a short budget and no Sonnet-only settings", () => {
  assertEquals(VOICE_MODEL, "claude-haiku-5-5");
  assert(VOICE_MAX_TOKENS <= 800, "2 or 3 sentences, with room for a tool call");
  // Sonnet's between_tools thinking is a 400 on Haiku; Haiku runs adaptive
  // thinking at low effort, for speed.
  assertEquals(modelSettings(VOICE_MODEL), { output_config: { effort: "low" } });
  assertEquals(modelSettings(SONNET_MODEL), SONNET_SETTINGS);
  assertEquals(modelSettings("some-eval-model"), {});
});

Deno.test("voice reply block: short spoken answers, longer only when needed, no screen formatting", () => {
  const t = VOICE_REPLY_BLOCK;
  assert(/2 or 3 (short )?sentences/i.test(t), "the default length");
  assert(/asks? for (more )?detail/i.test(t), "longer when asked");
  assert(/pain|injur/i.test(t), "longer when a short answer would be unsafe");
  assert(/no (lists|tables|markdown)/i.test(t) || /never (use )?(lists|tables|markdown)/i.test(t), "no screen formatting");
  assertFalse(t.includes("—"), "no em dashes");
});

Deno.test("voice reply block: appended after the cached blocks, never in front of them", () => {
  const cached = [{ type: "text", text: "static", cache_control: { type: "ephemeral" } }, { type: "text", text: "user" }];
  const out = withVoiceBlock(cached) as { text: string }[];
  assertEquals(out.length, 3);
  assertEquals(out.slice(0, 2), cached, "the cache prefix is unchanged");
  assertEquals(out[2].text, VOICE_REPLY_BLOCK);
});
