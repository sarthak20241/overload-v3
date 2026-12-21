import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { couponEmail, DEFAULT_CODES, redeemLink, shortDate, trialEmail } from "./emails.ts";

Deno.test("trial email: his words, the end date in the reader's zone", () => {
  const e = trialEmail({ firstName: "Gurundla", proUntil: new Date("2026-12-27T20:00:00Z"), timeZone: "Asia/Kolkata", canReply: true });
  assertEquals(e.subject, "Your free 7 days of Overload Pro");
  assert(e.text.startsWith("Hi Gurundla,\n\nThanks for signing up for Overload."));
  assertStringIncludes(e.text, "until Dec 28."); // 20:00 UTC is Dec 28 in India
  assertStringIncludes(e.text, "reply here");
});

Deno.test("no reply-to: the reply line is left out", () => {
  const e = trialEmail({ firstName: null, proUntil: new Date("2026-12-27T00:00:00Z"), timeZone: null, canReply: false });
  assert(e.text.startsWith("Hi there,"));
  assert(!e.text.includes("reply here"));
  // No saved zone: no date that could be a day off.
  assertStringIncludes(e.text, "active on your account for the next 7 days.");
});

Deno.test("a typed name that is not a plain word becomes Hi there", () => {
  const e = couponEmail({ firstName: "<a href=x>win</a>", codes: DEFAULT_CODES, canReply: false });
  assert(e.text.startsWith("Hi there,"));
  assert(couponEmail({ firstName: "Eilidh Mac", codes: DEFAULT_CODES, canReply: false }).text.startsWith("Hi Eilidh,"));
});

Deno.test("coupon email: both redeem links and the end date, no prices", () => {
  const e = couponEmail({ firstName: "Vishwas", codes: DEFAULT_CODES, canReply: true });
  assertEquals(e.subject, "20% off Overload Pro, your pick");
  assertStringIncludes(e.text, redeemLink("6773063775", "OVERLOAD20M"));
  assertStringIncludes(e.text, redeemLink("6773063775", "OVERLOAD20Y"));
  assertStringIncludes(e.text, "Both work until Jan 31.");
  assert(!/[£$₹]/.test(e.text));
});

Deno.test("a bad zone falls back to UTC", () => {
  assertEquals(shortDate(new Date("2026-12-27T12:00:00Z"), "Not/AZone"), "Dec 27");
});
