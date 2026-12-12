// Run with: deno test --allow-all lib/signupNext.test.ts
//
// Phase 1's workouts are built after the paywall, never before it, and the
// build is not optional for someone who paid.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { afterSignup, opensOwedBuild, PHASE1_BUILD_PARAMS } from "./signupNext.ts";
import { isSignupBuildVisit } from "./signupBuild.ts";

Deno.test("sign-up goes to the paywall; only a payer, or a build with no store, goes straight to phase 1", () => {
  assertEquals(afterSignup({ hasPlan: false, canBuy: true }), "paywall");
  assertEquals(afterSignup({ hasPlan: true, canBuy: true }), "build");
  assertEquals(afterSignup({ hasPlan: false, canBuy: false }), "build");
});

const paid = { owed: true, sentThisLaunch: false, gateApplies: true, hasPlan: true } as const;

Deno.test("past the paywall with a plan, the build opens", () => {
  assertEquals(opensOwedBuild(paid), true);
});

Deno.test("a new account let in without paying gets no build", () => {
  assertEquals(opensOwedBuild({ ...paid, hasPlan: false }), false);
});

Deno.test("an account from before the hard paywall keeps its free build", () => {
  assertEquals(opensOwedBuild({ ...paid, gateApplies: false, hasPlan: false }), true);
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
