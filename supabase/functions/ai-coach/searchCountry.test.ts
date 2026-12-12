// Run with: deno test --allow-all supabase/functions/ai-coach/searchCountry.test.ts

import { assertEquals } from "jsr:@std/assert@1";
import { COUNTRY_NAMES, countryCode, countryForTimezone } from "./searchCountry.ts";

Deno.test("India, and its old zone name", () => {
  assertEquals(countryForTimezone("Asia/Kolkata", null), "india");
  assertEquals(countryForTimezone("Asia/Calcutta", null), "india");
});

Deno.test("US and Canada are told apart even though both are America/*", () => {
  assertEquals(countryForTimezone("America/New_York", "india"), "united states");
  assertEquals(countryForTimezone("America/Indiana/Indianapolis", "india"), "united states");
  assertEquals(countryForTimezone("America/Toronto", "india"), "canada");
});

Deno.test("no stored zone takes the fallback; an unknown zone gets no boost", () => {
  assertEquals(countryForTimezone(null, "india"), "india");
  assertEquals(countryForTimezone("", "india"), "india");
  assertEquals(countryForTimezone("Antarctica/Troll", "india"), null);
});

Deno.test("Australia and the UK", () => {
  assertEquals(countryForTimezone("Australia/Sydney", null), "australia");
  assertEquals(countryForTimezone("Europe/London", null), "united kingdom");
});

Deno.test("a zone named like an Object property is not a country", () => {
  assertEquals(countryForTimezone("constructor", "india"), null);
  assertEquals(countryForTimezone("toString", "india"), null);
});

Deno.test("every country a time zone can give has its two-letter code for the search", () => {
  assertEquals(COUNTRY_NAMES.filter((n) => !/^[A-Z]{2}$/.test(countryCode(n) ?? "")), []);
  assertEquals(new Set(COUNTRY_NAMES.map(countryCode)).size, COUNTRY_NAMES.length);
  assertEquals([countryCode("india"), countryCode("united kingdom"), countryCode(" United States ")], ["IN", "GB", "US"]);
  // No code is safe; a wrong one makes Exa refuse the search.
  assertEquals([countryCode(null), countryCode("atlantis"), countryCode("constructor")], [null, null, null]);
});
