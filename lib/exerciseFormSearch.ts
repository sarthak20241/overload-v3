/**
 * "More visual help" for any exercise: a YouTube search and a Google image
 * search for its form. Built from the name alone, so it works for every
 * exercise, including one Drona invents while building a plan and one we have
 * no clip for. Pure: no React Native, tested in lib/exerciseFormSearch.test.ts.
 */

/** "<name> exercise form", or null when there is no name to search. */
export function formQuery(name: string | null | undefined): string | null {
  const n = (name ?? '').replace(/\s+/g, ' ').trim();
  if (!n) return null;
  if (/\bform\b/i.test(n)) return n;
  if (/\bexercise\b/i.test(n)) return `${n} form`;
  return `${n} exercise form`;
}

/** YouTube search results. On a phone with the YouTube app, the app opens. */
export function formVideosUrl(name: string | null | undefined): string | null {
  const q = formQuery(name);
  return q ? `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}` : null;
}

/** Google image results for the same words. */
export function formImagesUrl(name: string | null | undefined): string | null {
  const q = formQuery(name);
  return q ? `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(q)}` : null;
}
