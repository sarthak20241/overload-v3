// deno test --allow-all lib/connectOnLaunch.test.ts
//
// Open the ChatGPT/Claude setup once on the next app open, when we flag an
// account by hand (user_profiles.open_connect_pending).

import { assertEquals } from "jsr:@std/assert@1";
import { canOpenConnectFrom, takeConnectOpen } from "./connectOnLaunch.ts";

Deno.test("only from a main tab: never over a workout, the paywall, sign-up or the screen itself", () => {
  for (const p of ["/", "/nutrition", "/routines", "/history", "/analytics", "/profile"]) {
    assertEquals(canOpenConnectFrom(p), true, p);
  }
  for (const p of ["/workout/abc", "/upgrade", "/onboarding", "/goal-plan", "/connect-ai", "/food-photo", ""]) {
    assertEquals(canOpenConnectFrom(p), false, p);
  }
});

Deno.test("take: true only when the server says so; any failure is false", async () => {
  const rpc = (r: { data: unknown; error: unknown }) => ({ rpc: async (_n: string) => r });
  assertEquals(await takeConnectOpen(rpc({ data: true, error: null })), true);
  assertEquals(await takeConnectOpen(rpc({ data: false, error: null })), false);
  // An app ahead of the migration: the function is missing.
  assertEquals(await takeConnectOpen(rpc({ data: null, error: { code: "PGRST202" } })), false);
  assertEquals(await takeConnectOpen({ rpc: async () => { throw new Error("offline"); } }), false);
});

Deno.test("take: asks the server by the function's name", async () => {
  const called: string[] = [];
  await takeConnectOpen({ rpc: async (n: string) => { called.push(n); return { data: false, error: null }; } });
  assertEquals(called, ["take_connect_open"]);
});
