// deno test --allow-all supabase/functions/_shared/foodDayPush.test.ts
import { assert, assertEquals } from "jsr:@std/assert@1";
import { decideFoodDay, foodDayTarget, foodDayWords } from "./foodDayPush.ts";
import { pushRoute } from "../../../lib/pushAsk.ts";
import { tappedPush } from "../../../lib/pushPrefs.ts";

Deno.test("only when today is empty, on the first three quiet evenings", () => {
  const on = (last: string) => decideFoodDay({ today: "2026-12-18", last });
  assertEquals(on("2026-12-18"), "logged_today");
  for (const d of ["17", "16", "15"]) assertEquals(on(`2026-12-${d}`), "send", d);
  assertEquals(on("2026-12-14"), "quiet_too_long");
});

Deno.test("words: new each evening, short, no dashes; a tap opens Nutrition and finds its row", () => {
  const days = ["2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21"];
  const words = days.map(foodDayWords);
  assertEquals(new Set(words.map((w) => w.title)).size, 4);
  for (const w of words) assert(w.title.length <= 50 && w.body.length <= 140 && !/[—–]/.test(w.title + w.body));
  const data = { ...foodDayTarget(), key: days[0] };
  assertEquals(pushRoute(data), "/nutrition");
  assertEquals(tappedPush(data), { kind: "food_day", key: days[0] });
});
