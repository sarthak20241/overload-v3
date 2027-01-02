/**
 * The language a person uses the app in, for Drona.
 *
 * The app sends `language` with every call (lib/i18n.ts). English sends
 * nothing, so nothing changes for English and for every older app. Any other
 * language adds ONE block after the cached part of the prompt: the prompt, the
 * tools and the data stay English, only what a person reads is written in
 * their language.
 *
 * A new language: one line in LANGUAGES, and its words in the app (lib/i18n).
 */

const LANGUAGES: Record<string, { name: string; tone: string }> = {
  de: { name: "German", tone: 'Informal: "du", never "Sie".' },
  es: { name: "Spanish", tone: 'Informal: "tú", never "usted" or "vos", and words that work in Spain and in Latin America.' },
  fr: { name: "French", tone: 'Informal: "tu", never "vous" for one person.' },
  it: { name: "Italian", tone: 'Informal: "tu", never "Lei".' },
  pt: { name: "Brazilian Portuguese", tone: 'Informal: "você".' },
  nl: { name: "Dutch", tone: 'Informal: "je", never "u".' },
};

/** The language of this request, or null for English (or one we do not have). */
export function requestLanguage(body: unknown): string | null {
  const l = (body as { language?: unknown } | null)?.language;
  return typeof l === "string" && Object.hasOwn(LANGUAGES, l) ? l : null;
}

export function languageRule(language: string): string {
  const { name, tone } = LANGUAGES[language];
  return [
    `LANGUAGE. This person uses the app in ${name}. Write every word they will read in natural ${name}: replies, questions and their options, and in tool arguments each title, label, note, reason, cue, goal, phase name and summary. ${tone}`,
    "If they write to you in another language, answer in theirs.",
    "These stay in English, because the app looks them up: tool names, field names, ids, enum values, muscle groups, equipment, and every exercise name exactly as the catalog has it, also inside a reply. Search the catalog, foods and research with English words.",
    "A workout or routine is named with the English gym words lifters use everywhere: Push, Pull, Legs, Upper, Lower, Full Body.",
    `Keep the name of a food, a routine or a brand as they wrote it. Write numbers the ${name} way in text they read, and as plain numbers (72.5) in tool arguments.`,
  ].join(" ");
}

/** The system prompt (blocks or one text) with the language after it. The
 *  cached blocks before it do not change. English: the same value back. */
export function withLanguage<T>(system: T, language: string | null): T {
  if (!language) return system;
  const text = languageRule(language);
  if (system == null) return text as T;
  if (typeof system === "string") return `${system}\n\n${text}` as T;
  return [...(system as unknown[]), { type: "text", text }] as T;
}
