// Run with: deno test --allow-all supabase/functions/ai-coach/foodOneApp.test.ts
//
// The food box's one agent reads the rest of the app by topic (load_app_data).
import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { APP_TOPIC_MAX_CHARS, APP_TOPICS, readAppTopic } from "./foodOneApp.ts";

const ctx = {
  profile: { goal: "fat_loss", weight_kg: 78 },
  nutrition: { targets: { kcal: 2100 }, today_so_far: { kcal: 900 } },
  activity: { last_finished_at: "2026-12-19" },
  top_lifts: [{ exercise: "Squat" }],
  program: { goal: "fat_loss" },
};

Deno.test("a topic returns its own sections only", () => {
  const got = readAppTopic(ctx, "nutrition") as { data: Record<string, unknown> };
  assertEquals(Object.keys(got.data), ["nutrition"]);
  const training = readAppTopic(ctx, "training") as { data: Record<string, unknown>; missing: string[] };
  assertEquals(Object.keys(training.data), ["activity", "top_lifts"]);
  assert(training.missing.includes("weekly_volume"));
});

Deno.test("an unknown topic, a failed read and an empty topic each say so", () => {
  assertStringIncludes(JSON.stringify(readAppTopic(ctx, "bank")), "no such topic");
  assertStringIncludes(JSON.stringify(readAppTopic(null, "profile")), "could not be read");
  assertEquals((readAppTopic(ctx, "notes") as { empty: boolean }).empty, true);
});

Deno.test("a very long section is cut at whole entries: what the model gets is still data it can read, and it is told", () => {
  const big = { memory: Array.from({ length: 2000 }, (_, i) => `note ${i} about food`) };
  const got = readAppTopic(big, "notes") as { cut: boolean; data: { memory: string[] }; note: string };
  assertEquals(got.cut, true);
  // Whole notes from the start of the list, none cut in two.
  assert(got.data.memory.length > 50 && got.data.memory.length < 2000);
  assertEquals(got.data.memory[0], "note 0 about food");
  assertEquals(got.data.memory.at(-1), `note ${got.data.memory.length - 1} about food`);
  assert(JSON.stringify(got.data).length <= APP_TOPIC_MAX_CHARS);
  assertStringIncludes(got.note, "Cut for length");
});

Deno.test("a topic of several sections that is too long loses whole sections from the end, and says which", () => {
  const t = APP_TOPICS.find((x) => x.keys.length > 1)!;
  const ctx = Object.fromEntries(t.keys.map((k) => [k, "x".repeat(Math.ceil(APP_TOPIC_MAX_CHARS * 0.7))]));
  const got = readAppTopic(ctx, t.id) as { cut: boolean; data: Record<string, unknown>; left_out: string[] };
  assertEquals(got.cut, true);
  assertEquals(Object.keys(got.data), [t.keys[0]]);
  assertEquals(got.left_out, t.keys.slice(1));
});

Deno.test("every topic has a short description and an id with no spaces", () => {
  for (const t of APP_TOPICS) {
    assert(/^[a-z_]+$/.test(t.id), t.id);
    assert(t.about.length > 10 && t.about.length < 110, t.id);
    assert(t.keys.length > 0);
  }
  assertEquals(new Set(APP_TOPICS.map((t) => t.id)).size, APP_TOPICS.length);
});
