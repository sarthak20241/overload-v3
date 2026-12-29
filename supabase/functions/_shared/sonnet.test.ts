// Run with: deno test --allow-all supabase/functions/_shared/sonnet.test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { requireTool, SONNET_MODEL, sonnetSettings, THINKING_ROOM, thinkingRoom } from "./sonnet.ts";

Deno.test("Sonnet 5.6: thinking is never turned off (a 400), effort is low, and only our Sonnet gets it", () => {
  assertEquals(SONNET_MODEL, "claude-sonnet-5-6");
  assertEquals(sonnetSettings(SONNET_MODEL), { thinking: { type: "adaptive" }, output_config: { effort: "low" } });
  assertEquals(thinkingRoom(SONNET_MODEL), THINKING_ROOM);
  for (const m of ["claude-haiku-4-5", "claude-haiku-5-5", "claude-sonnet-5-5", "sonnet"]) {
    assertEquals(sonnetSettings(m), {});
    assertEquals(thinkingRoom(m), 0);
  }
});

Deno.test("requireTool is a system message naming the tool", () => {
  const m = requireTool("generate_program");
  assertEquals(m.role, "system");
  assertEquals(m.content.includes("generate_program"), true);
});
