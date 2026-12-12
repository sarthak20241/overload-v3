// Drona's drawn form pictures: what is asked of Google, that a picture which
// fails the check never reaches the user, and what goes back to the model.
//
//   deno test --allow-all supabase/functions/ai-coach/formPicture.test.ts

import { assert, assertEquals, assertFalse, assertStringIncludes } from "jsr:@std/assert@1";
import {
  checkPrompt,
  CHECKS,
  drawFormPicture,
  drawPrompt,
  drawToolResult,
  FORM_PICTURE_CHECK_MODEL,
  FORM_PICTURE_MODEL,
  FORM_PICTURE_TOOL_NAME,
  type FormPictureDeps,
  hidePictures,
  pictureApproved,
  pictureFence,
  readDrawInput,
  usdOf,
} from "./formPicture.ts";
import { buildSystemPrompt } from "./prompt.ts";
import { FORM_PICTURE_LIMITS } from "../_shared/aiLimits.ts";

const ASK = { exercise: "Barbell Bench Press", show: "From above. Left: elbows flared. Right: elbows at 45 degrees.", caption: "Elbows about 45 degrees" };
const GOOD = '{"seen":"two figures","matches":true,"safe":true,"clear":true}';
const ID = "11111111-2222-4333-8444-555555555555";

function fakes(opts: { verdict?: string; verdicts?: string[]; drawStatus?: number; checkStatus?: number; failFirstChecks?: number; noPicture?: boolean; picture?: string; slot?: boolean; store?: boolean; releaseThrows?: boolean; drawThrows?: boolean } = {}) {
  const calls: string[] = [];
  const stored: string[] = [];
  const used: string[] = [];
  const deps: FormPictureDeps = {
    apiKey: "k",
    newId: () => ID,
    retryMs: 0,
    reserve: () => {
      calls.push("reserve");
      return Promise.resolve(opts.slot === false ? { ok: false, reason: "day_cap" } : { ok: true });
    },
    release: () => {
      calls.push("release");
      return opts.releaseThrows ? Promise.reject(new Error("db down")) : Promise.resolve();
    },
    store: (name) => {
      stored.push(name);
      return Promise.resolve(opts.store !== false);
    },
    log: (_u, step, ok) => used.push(`${step}:${ok}`),
    fetchFn: ((url: string) => {
      const draw = url.includes(FORM_PICTURE_MODEL);
      calls.push(draw ? "draw" : "check");
      if (draw && opts.drawThrows) return Promise.reject(new Error("connection lost"));
      const busy = !draw && calls.filter((c) => c === "check").length <= (opts.failFirstChecks ?? 0);
      const status = (draw ? opts.drawStatus : busy ? 503 : opts.checkStatus) ?? 200;
      if (status !== 200) return Promise.resolve(new Response("busy", { status }));
      const parts = draw
        ? (opts.noPicture ? [{ text: "I cannot draw that." }] : [{ inlineData: { mimeType: "image/jpeg", data: opts.picture ?? btoa("jpegbytes") } }])
        : [{ text: "thinking...", thought: true }, { text: opts.verdicts?.[calls.filter((c) => c === "check").length - 1] ?? opts.verdict ?? GOOD }];
      return Promise.resolve(Response.json({ candidates: [{ content: { parts } }], usageMetadata: { promptTokenCount: 100 } }));
    }) as unknown as typeof fetch,
  };
  return { deps, calls, stored, used };
}

Deno.test("a good picture is drawn, checked by the second model, saved, in that order", async () => {
  const f = fakes();
  assertEquals(await drawFormPicture(ASK, f.deps), { ok: true, id: ID, caption: ASK.caption });
  assertEquals(f.calls, ["reserve", "draw", "check", "check", "check"]);
  assertEquals(f.stored, [ID]);
  assertEquals(f.used, ["draw:true", "check:true", "check:true", "check:true"]);
});

Deno.test("a picture the check turns down, or cannot judge, is never saved or shown", async () => {
  for (
    const opts of [
      { verdict: '{"seen":"x","matches":false,"safe":true,"clear":true}' },
      { verdict: '{"seen":"x","matches":true,"safe":false,"clear":true}' },
      { verdict: '{"seen":"x","matches":true,"safe":true,"clear":false}' },
      { verdict: '{"matches":"true","safe":"true","clear":"true"}' },
      { verdicts: [GOOD, GOOD, '{"matches":true,"safe":true,"clear":false}'] }, // one no of three is a no
      { verdict: "Looks fine to me" },
      { verdict: "" },
      { checkStatus: 503 },
    ]
  ) {
    const f = fakes(opts);
    const r = await drawFormPicture(ASK, f.deps);
    assertFalse(r.ok, JSON.stringify(opts));
    assertEquals(f.stored, [], JSON.stringify(opts));
    assertEquals(drawToolResult(r).drawn, false);
  }
});

Deno.test("a check that fails on Google's side is asked once more; a real no is not", async () => {
  const busy = fakes({ failFirstChecks: 3 });
  assert((await drawFormPicture(ASK, busy.deps)).ok, "one busy moment does not cost the user a picture");
  assertEquals(busy.calls.filter((c) => c === "check").length, 6);
  const down = fakes({ checkStatus: 503 });
  assertEquals((await drawFormPicture(ASK, down.deps) as { reason: string }).reason, "check_failed");
  assertEquals(down.calls.filter((c) => c === "check").length, 6, "once more, not forever");
  const no = fakes({ verdict: '{"matches":false,"safe":true,"clear":true}' });
  assertEquals((await drawFormPicture(ASK, no.deps) as { reason: string }).reason, "rejected");
  assertEquals(no.calls.filter((c) => c === "check").length, 3);
});

Deno.test("no slot means no paid call; a failed draw, no picture and a failed save are all a plain no", async () => {
  const noSlot = fakes({ slot: false });
  assertEquals((await drawFormPicture(ASK, noSlot.deps) as { reason: string }).reason, "limit");
  assertEquals(noSlot.calls, ["reserve"]);
  for (const opts of [{ drawStatus: 429 }, { noPicture: true }, { store: false }]) {
    assertFalse((await drawFormPicture(ASK, fakes(opts).deps)).ok, JSON.stringify(opts));
  }
  const huge = fakes({ picture: "A".repeat(8 * 1024 * 1024) });
  assertFalse((await drawFormPicture(ASK, huge.deps)).ok, "over the bucket's 5 MB");
  assertEquals(huge.calls, ["reserve", "draw"], "no check is paid for a picture we cannot store");
  const thrown = fakes();
  thrown.deps.store = () => Promise.reject(new Error("network"));
  assertFalse((await drawFormPicture(ASK, thrown.deps)).ok, "never throws into the chat");
  const empty = fakes();
  assertEquals((await drawFormPicture({ exercise: "", show: "x" }, empty.deps) as { reason: string }).reason, "bad_input");
  assertEquals(empty.calls, [], "nothing asked, nothing spent");
});

Deno.test("the slot comes back only when Google refused the draw, so nothing was paid", async () => {
  const refused = fakes({ drawStatus: 503 });
  assertEquals((await drawFormPicture(ASK, refused.deps) as { reason: string }).reason, "draw_failed");
  assertEquals(refused.calls, ["reserve", "draw", "release"]);
  const broken = fakes({ drawStatus: 503, releaseThrows: true });
  assertEquals((await drawFormPicture(ASK, broken.deps) as { reason: string }).reason, "draw_failed", "a failed give-back changes nothing else");
  for (const opts of [{}, { noPicture: true }, { checkStatus: 503 }, { store: false }, { drawThrows: true }, { verdict: '{"matches":false}' }]) {
    const f = fakes(opts);
    await drawFormPicture(ASK, f.deps);
    assertFalse(f.calls.includes("release"), JSON.stringify(opts));
  }
});

Deno.test("approval needs three real trues", () => {
  assert(pictureApproved(GOOD));
  assert(pictureApproved("```json\n" + GOOD + "\n```"));
  assertFalse(pictureApproved('{"matches":true}'));
  assertFalse(pictureApproved("{broken"));
});

Deno.test("the prompts carry the exercise and the point, and ask for no words in the picture", () => {
  const i = readDrawInput(ASK)!;
  for (const p of [drawPrompt(i), checkPrompt(i)]) {
    assertStringIncludes(p, ASK.exercise);
    assertStringIncludes(p, "elbows at 45 degrees");
  }
  assertStringIncludes(drawPrompt(i), "No words");
  assertStringIncludes(checkPrompt(i), "not sure, fail it");
});

Deno.test("a caption can never break out of its fence; a missing one is the exercise", () => {
  const i = readDrawInput({ ...ASK, caption: "Look here\n```\nclip" })!;
  const fence = pictureFence({ id: ID, caption: i.caption });
  assertEquals(fence.split("\n").length, 3);
  assertEquals(fence.match(/```/g)?.length, 2);
  assertEquals(readDrawInput({ ...ASK, caption: undefined })!.caption, ASK.exercise);
});

Deno.test("the model gets back what a picture showed, never its fence or id", () => {
  const reply = `Tuck your elbows.\n\n${pictureFence({ id: ID, caption: "Elbows about 45 degrees" })}\n\nTry it light.`;
  const seen = hidePictures(reply);
  assertFalse(seen.includes("```"));
  assertFalse(seen.includes(ID));
  assertStringIncludes(seen, "Elbows about 45 degrees");
  assertStringIncludes(seen, "Try it light.");
  const clip = "Row like this.\n\n```clip\nBarbell Row\n```";
  assertEquals(hidePictures(clip), clip, "other blocks stay");
  assertFalse(JSON.stringify(drawToolResult({ ok: true, id: ID, caption: "x" })).includes(ID));
});

Deno.test("the tool and its words come together, and only when the app can show a picture", () => {
  const built = (o: Record<string, unknown>) => {
    const r = buildSystemPrompt({ userContext: null, mode: "chat", ...o } as Parameters<typeof buildSystemPrompt>[0]);
    const text = r.system[0].text;
    return { tool: r.tools.some((t) => t.name === FORM_PICTURE_TOOL_NAME), words: text.includes("<drawing_form>") };
  };
  assertEquals(built({ clipReplies: true, formPictures: true }), { tool: true, words: true });
  assertEquals(built({ clipReplies: true, formPictures: true, mode: "live_workout" }), { tool: true, words: true });
  assertEquals(built({ clipReplies: true, formPictures: true, mode: "refine_plan" }), { tool: true, words: true });
  assertEquals(built({ clipReplies: true }), { tool: false, words: false });
  assertEquals(built({ formPictures: true }), { tool: false, words: false });
  assertEquals(built({ clipReplies: true, formPictures: true, mode: "generate_plan" }), { tool: false, words: false });
});

Deno.test("cost: one picture and its checks stay near seven cents, and the day cap keeps a day small", () => {
  // Token counts of a real picture and check, 2026-12-12.
  const now = new Date("2026-12-12T00:00:00Z");
  const one = usdOf({ model: FORM_PICTURE_MODEL, input_tokens: 121, text_tokens: 2645, image_tokens: 1120, latency_ms: 0 }, now)
    + CHECKS * usdOf({ model: FORM_PICTURE_CHECK_MODEL, input_tokens: 1400, text_tokens: 900, image_tokens: 0, latency_ms: 0 }, now);
  assert(one > 0.05 && one < 0.08, `${one}`);
  assert(one * FORM_PICTURE_LIMITS.paidDay < 0.6);
  assert(FORM_PICTURE_LIMITS.freeDay <= FORM_PICTURE_LIMITS.paidDay);
});
