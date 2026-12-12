// Run with: deno test --allow-all lib/signupNext.test.ts
//
// Phase 1's workouts are built after the paywall, never before it, and the
// build is not optional for someone who paid.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { afterSignup, opensOwedBuild, PHASE1_BUILD_PARAMS } from "./signupNext.ts";
import { isSignupBuildVisit } from "./signupBuild.ts";

Deno.test("sign-up goes to the paywall; only a payer, or a build with no store, goes straight to phase 1", () => {
  assertEquals(afterSignup({ hasPro: false, hasConnect: false, canBuy: true }), "paywall");
  assertEquals(afterSignup({ hasPro: true, hasConnect: false, canBuy: true }), "build");
  assertEquals(afterSignup({ hasPro: false, hasConnect: false, canBuy: false }), "build");
});

// The server refuses Drona to a Connect account, so a build there was a film
// that said "I'm building your first week" and then an error.
Deno.test("Connect buys no Drona: no paywall again, and no build", () => {
  assertEquals(afterSignup({ hasPro: false, hasConnect: true, canBuy: true }), "app");
  assertEquals(afterSignup({ hasPro: true, hasConnect: true, canBuy: true }), "build");
});

const paid = { owed: true, sentThisLaunch: false, gateApplies: true, hasPro: true } as const;

Deno.test("past the paywall with Pro or a trial, the build opens", () => {
  assertEquals(opensOwedBuild(paid), true);
});

Deno.test("a new account let in without Pro (Connect, or the store was down) gets no build", () => {
  assertEquals(opensOwedBuild({ ...paid, hasPro: false }), false);
});

Deno.test("an account from before the hard paywall keeps its free build", () => {
  assertEquals(opensOwedBuild({ ...paid, gateApplies: false, hasPro: false }), true);
});

Deno.test("nothing owed, not read yet, or already opened this launch: the app opens", () => {
  assertEquals(opensOwedBuild({ ...paid, owed: false }), false);
  assertEquals(opensOwedBuild({ ...paid, owed: null }), false);
  assertEquals(opensOwedBuild({ ...paid, sentThisLaunch: true }), false);
});

Deno.test("the build visit is the one with no way into the coach menu", () => {
  assertEquals(isSignupBuildVisit(PHASE1_BUILD_PARAMS), true);
});

// Both sign-up doors (onboarding first, or sign in first) must ask afterSignup
// and leave the note. In November one door dropped the paywall; this pins both.
Deno.test("both sign-up doors leave the note and ask where to go; no door builds before the paywall", async () => {
  const read = (p: string) => Deno.readTextFile(new URL(p, import.meta.url));
  for (const file of ["../app/onboarding.tsx", "../app/(app)/_layout.tsx"]) {
    const src = await read(file);
    assert(src.includes("markPhaseOwed("), `${file} leaves the note`);
    assert(src.includes("afterSignup("), `${file} asks afterSignup`);
  }
  // Nothing in onboarding may ask for workouts: that was a build for a
  // visitor who had not even made an account.
  for (const file of ["../app/onboarding.tsx", "./onboardingDrona.ts"]) {
    assert(!(await read(file)).includes("onboarding_phase1"), `${file} builds no workouts`);
  }
  assert((await read("../app/goal-plan.tsx")).includes("clearPhaseOwed("));
  assert((await read("../components/ai/AICoachModal.tsx")).includes("clearPhaseOwed("));
});

// A program that did not load sent the person from Back straight to the Goal
// screen again, for ever: the mark was set only once the program was there.
Deno.test("the Goal screen marks the visit on arrival, not when the program has loaded", async () => {
  const src = await Deno.readTextFile(new URL("../app/goal-plan.tsx", import.meta.url));
  assert(src.includes("if (signupVisit) markOwedBuildSent(clerkId);\n  }, [signupVisit, clerkId]);"));
});
