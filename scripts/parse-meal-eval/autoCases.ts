// Auto (.planning/auto-food-mode-plan.md): the same messages run in Quick,
// Precise and Auto, to compare the numbers, the seconds and the cost.
//   CASE_SET=auto EVAL_LIVE_SOURCES=1 with AUTO_MODE=on, FAST_MODE=on or EVAL_PRECISE=1
import type { EvalCase } from "./cases";

export const AUTO_CASES: EvalCase[] = [
  { id: "plain-day", text: "2 roti, 1 katori dal and a banana", expect: { items: [
    { nameIncludes: "roti", nameIncludesAny: ["chapati"], kcalBetween: [140, 280] },
    { nameIncludes: "dal", kcalBetween: [90, 240] },
    { nameIncludes: "banana", kcalBetween: [80, 130] },
  ] } },
  { id: "plain-eggs", text: "3 boiled eggs and black coffee", expect: { items: [
    { nameIncludes: "egg", kcalBetween: [190, 260] }, { nameIncludes: "coffee", kcalBetween: [0, 15] },
  ] } },
  // The label: 461 kcal per 100 g, a 70 g bar (flowcery, zepto, 2026-12-19).
  { id: "branded-bar", text: "1 yoga bar 20g protein bar", expect: { items: [{ nameIncludes: "bar", kcalBetween: [290, 350] }] } },
  { id: "branded-two", text: "200 ml amul gold milk and 1 scoop optimum nutrition gold standard whey", expect: { items: [
    { nameIncludes: "milk", nameIncludesAny: ["amul"], kcalBetween: [160, 190] },
    { nameIncludes: "whey", nameIncludesAny: ["gold standard"], kcalBetween: [105, 135] },
  ] } },
  { id: "chain", text: "a mcaloo tikki burger from mcdonalds", expect: { items: [{ nameIncludes: "aloo", kcalBetween: [300, 400] }] } },
  { id: "mixed-maggi", text: "1 packet maggi with 2 eggs", expect: { items: [
    { nameIncludes: "maggi", kcalBetween: [270, 360] }, { nameIncludes: "egg", kcalBetween: [125, 200] },
  ] } },
  { id: "mixed-oats", text: "40g oats in 200 ml amul taaza milk with a banana", expect: { items: [
    { nameIncludes: "oat", kcalBetween: [140, 170] },
    { nameIncludes: "milk", nameIncludesAny: ["amul"], kcalBetween: [100, 135] },
    { nameIncludes: "banana", kcalBetween: [80, 130] },
  ] } },
  // A smaller brand, which our catalog may not hold.
  { id: "rare-brand", text: "1 the whole truth double cocoa protein bar and 2 roti", expect: { items: [
    { nameIncludes: "bar", nameIncludesAny: ["whole truth"], kcalBetween: [200, 300] },
    { nameIncludes: "roti", nameIncludesAny: ["chapati"], kcalBetween: [140, 280] },
  ] } },
];
