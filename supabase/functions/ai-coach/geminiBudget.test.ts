// Run with: deno test --allow-all supabase/functions/ai-coach/geminiBudget.test.ts
//
// Gemini's limits (free tier, gemini-3.1-flash-lite, read in AI Studio on
// 2026-11-28): 15 requests a minute, 250K input tokens a minute, 500 requests
// a day, per Google Cloud project, the day ending at midnight Pacific. A call
// past a limit comes back 429. The photo read now asks a shared counter first
// and goes straight to Haiku when Gemini is near a limit, so a user never
// waits for a 429 to find out.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { geminiBackoff, geminiLimits, photoTokenEstimate, secondsToPacificMidnight } from "./geminiBudget.ts";

Deno.test("limits: the free tier with a 20% margin by default", () => {
  assertEquals(geminiLimits({}), { rpm: 12, tpm: 200_000, rpd: 400 });
});

Deno.test("limits: each number and the margin can be set; junk falls back to the default", () => {
  assertEquals(
    geminiLimits({ GEMINI_RPM: "4000", GEMINI_TPM: "4000000", GEMINI_RPD: "100000", GEMINI_LIMIT_SHARE: "0.9" }),
    { rpm: 3600, tpm: 3_600_000, rpd: 90_000 },
  );
  assertEquals(geminiLimits({ GEMINI_RPM: "abc", GEMINI_LIMIT_SHARE: "7" }), { rpm: 12, tpm: 200_000, rpd: 400 });
  // A limit is never 0 by rounding: a tiny tier still gets one call.
  assertEquals(geminiLimits({ GEMINI_RPM: "1", GEMINI_RPD: "1" }).rpm, 1);
});

Deno.test("estimate: tokens grow with the number of photos", () => {
  assert(photoTokenEstimate(1) >= 2000 && photoTokenEstimate(1) <= 5000, String(photoTokenEstimate(1)));
  assert(photoTokenEstimate(2) > photoTokenEstimate(1));
});

const quota429 = (quotaId: string, retryDelay?: string) =>
  JSON.stringify({
    error: {
      code: 429,
      status: "RESOURCE_EXHAUSTED",
      message: "You exceeded your current quota, please check your plan and billing details.",
      details: [
        { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId, quotaValue: "15" }] },
        ...(retryDelay ? [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay }] : []),
      ],
    },
  });

// 2026-11-28 10:00 Pacific (PST, UTC-8) = 18:00 UTC: 14 hours to midnight.
const NOW = new Date("2026-11-28T18:00:00Z");

Deno.test("pacific midnight: seconds left in Google's quota day", () => {
  assertEquals(secondsToPacificMidnight(NOW), 14 * 3600);
  // 23:59:30 Pacific: 30 s left.
  assertEquals(secondsToPacificMidnight(new Date("2026-11-29T07:59:30Z")), 30);
  // Summer (PDT, UTC-7): 2026-07-01 17:00 UTC is 10:00 Pacific.
  assertEquals(secondsToPacificMidnight(new Date("2026-07-01T17:00:00Z")), 14 * 3600);
});

Deno.test("429: a minute limit waits as long as Google says", () => {
  assertEquals(
    geminiBackoff(429, quota429("GenerateRequestsPerMinutePerProjectPerModel-FreeTier", "37s"), NOW),
    { seconds: 37, reason: "rpm" },
  );
  assertEquals(
    geminiBackoff(429, quota429("GenerateContentInputTokensPerModelPerMinute-FreeTier", "12.5s"), NOW),
    { seconds: 13, reason: "tpm" },
  );
});

Deno.test("429: a day limit waits until midnight Pacific", () => {
  assertEquals(
    geminiBackoff(429, quota429("GenerateRequestsPerDayPerProjectPerModel-FreeTier", "40s"), NOW),
    { seconds: 14 * 3600 + 60, reason: "rpd" },
  );
});

Deno.test("429: no details, or text that is not JSON, waits one minute", () => {
  assertEquals(geminiBackoff(429, "busy", NOW), { seconds: 60, reason: "429" });
  assertEquals(geminiBackoff(429, quota429("SomethingNew"), NOW), { seconds: 60, reason: "429" });
});

Deno.test("429: a silly wait is held to 1 s .. 10 min", () => {
  assertEquals(geminiBackoff(429, quota429("X-PerMinute", "0s"), NOW)?.seconds, 1);
  assertEquals(geminiBackoff(429, quota429("X-PerMinute", "99999s"), NOW)?.seconds, 600);
});

Deno.test("not a 429: no wait (busy or broken is not a quota)", () => {
  for (const status of [400, 500, 503, 504]) assertEquals(geminiBackoff(status, quota429("X", "30s"), NOW), null);
});
