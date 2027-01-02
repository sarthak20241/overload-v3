import { assert, assertEquals } from "jsr:@std/assert@1";
import { languageRule, requestLanguage, withLanguage } from "./userLanguage.ts";

Deno.test("English, an older app and an unknown language change nothing", () => {
  for (const body of [null, {}, { language: "en" }, { language: "xx" }, { language: 5 }, { language: "toString" }]) {
    assertEquals(requestLanguage(body), null);
  }
  const system = [{ type: "text", text: "a" }];
  assert(withLanguage(system, null) === system);
});

Deno.test("German comes after the cached blocks, which stay as they are", () => {
  const cached = { type: "text", text: "a", cache_control: { type: "ephemeral" } };
  const out = withLanguage([cached], requestLanguage({ language: "de" })) as { text: string; cache_control?: unknown }[];
  assert(out[0] === cached);
  assertEquals(out.length, 2);
  assertEquals(out[1].cache_control, undefined);
  assertEquals(withLanguage("a", "de"), `a\n\n${languageRule("de")}`);
  // A call with no system prompt gets the rule alone.
  assertEquals(withLanguage(undefined as unknown, "de"), languageRule("de"));
});

Deno.test("each language of the app has its own rule, with its name and its informal address", () => {
  const want = { de: ["German", '"du"'], es: ["Spanish", '"tú"'], fr: ["French", '"tu"'], it: ["Italian", '"tu"'], pt: ["Brazilian Portuguese", '"você"'], nl: ["Dutch", '"je"'] };
  for (const [lang, words] of Object.entries(want)) {
    assertEquals(requestLanguage({ language: lang }), lang);
    for (const word of words) assert(languageRule(lang).includes(word), `${lang} ${word}`);
  }
});

Deno.test("the rule keeps what the app looks up in English", () => {
  const rule = languageRule("de");
  for (const word of ["German", "du", "exercise name", "ids", "enum", "muscle groups"]) assert(rule.includes(word), word);
});
