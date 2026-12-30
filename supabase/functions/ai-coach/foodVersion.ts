// Is a catalog row the same product AND version as the person's words?
//
// Real picks: "1 cup spirite" became Sprite Summer (9 kcal per 100 ml, plain
// Sprite is 40), and "half a terrys chocolate orange" became the Dark one. The
// code does not decide: it names the word that differs, and the model answers
// once (foodOne.ts checkLines). So it must stay quiet on a right pick: a
// question costs a model call.

/** Words that name another version of a product, each with the spellings that
 *  mean the same thing. */
const VERSIONS: [string, RegExp][] = [
  ["zero", /\bzero\b/],
  ["diet", /\bdiet\b/],
  ["light", /\b(?:light|lite)\b/],
  ["low fat", /\b(?:low|reduced) fat\b/],
  ["fat free", /\b(?:fat free|non fat|nonfat|zero fat|0 fat)\b/],
  ["skimmed", /\bskim(?:med)?\b/],
  ["toned", /\btoned\b/],
  ["full cream", /\bfull (?:cream|fat)\b/],
  ["sugar free", /\b(?:sugar free|sugarfree|no sugar|no added sugar)\b/],
  ["unsweetened", /\bunsweetened\b/],
  ["high protein", /\bhigh protein\b/],
  ["dark", /\bdark\b/],
  ["white", /\bwhite\b/],
];
/** Flavours, one or many ("banana", "Bananas, raw"). "chocolate" is left out: it is as often the food itself. */
const FLAVOURS = /\b(vanilla|strawberry|mango|coffee|caramel|butterscotch|banana|hazelnut|coconut|mint|lemon|orange|blueberry|raspberry|peach|kesar|elaichi|pista|rose)(?:e?s)?\b/g;

/** Words on a product's row that name its kind or its plain version. */
const NEUTRAL = new Set((
  "original classic regular plain natural pure fresh raw cooked prepared nfs whole full cream premium real indian cow buffalo milk drink beverage soda " +
  "biscuit biscuits cookie cookies noodles chips crisps snack snacks bar bars bread powder pack packet bottle can tin cup sachet minute " +
  "with and the from per serving piece pieces slice slices ready eat food flavour flavor flavoured flavored"
).split(" "));

const plain = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f'’‘`]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const tokens = (s: string) => plain(s).split(" ").filter((w) => /^[a-z]{3,}$/.test(w));

/** The same word, or one slip apart: a letter missing, extra, wrong or swapped
 *  with its neighbour ("spirite", "fires" for "fries"). A wrong letter counts
 *  only from 5 letters up: cake and coke, pear and peas are two foods. */
export function alike(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < Math.min(a.length, b.length) - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  const [x, y] = [a.slice(i, a.length - j), b.slice(i, b.length - j)];
  return x.length + y.length <= 1 || (x.length === 1 && y.length === 1 && a.length >= 5) || (x.length === 2 && x[0] === y[1] && x[1] === y[0]);
}

const versionsIn = (s: string) => {
  const p = plain(s);
  return new Set([...VERSIONS.filter(([, re]) => re.test(p)).map(([w]) => w), ...[...p.matchAll(FLAVOURS)].map((m) => m[1])]);
};

/** Foods that make a dish another dish, each with its other names. Left out:
 *  rice and dal (a khichdi has them without a word about it), and flavours (a
 *  plain "whey" is the one they always have). */
const INGREDIENTS = [
  "matar mattar mutter pea peas", "aloo alu potato potatoes", "gobi gobhi cauliflower", "palak spinach", "methi fenugreek",
  "bhindi okra", "baingan brinjal eggplant aubergine", "beans bean", "mushroom mushrooms", "paneer", "tofu", "cheese", "soya soy",
  "chana chole chhole chickpea chickpeas", "rajma", "egg eggs anda omelette omelet", "chicken murgh", "mutton lamb", "keema mince",
  "beef", "pork", "ham", "bacon", "fish machli", "salmon", "tuna", "prawn prawns shrimp",
  "peanut peanuts", "almond almonds badam", "cashew cashews kaju",
].map((l) => l.split(" "));

/**
 * The ingredients on the row that their words for this food do not have: "gobi
 * sabji" on "Gobi matar sabji" gives ["matar"]. Empty when no word is shared:
 * the row is then another name for the food ("curd", "Dahi"), or no match at
 * all, and this cannot tell which.
 */
export function addedIngredients(said: string, row: string): string[] {
  const theirs = tokens(said);
  const on = tokens(row);
  const has = (group: string[], words: string[]) => words.find((w) => group.some((g) => g === w || alike(g, w)));
  const shared = on.some((w) => theirs.some((s) => alike(s, w))) || INGREDIENTS.some((g) => has(g, on) && has(g, theirs));
  if (!shared) return [];
  // Two words in common that are no ingredient name this very row ("brixel farm
  // sabji" is their "Brixel Farm low fat paneer sabji").
  if (on.filter((w) => !INGREDIENTS.some((g) => g.includes(w)) && theirs.some((s) => alike(s, w))).length >= 2) return [];
  // A salmon is a fish.
  const isFish = theirs.some((s) => /^(?:salmon|tuna)$/.test(s));
  const added = on.filter((w) => {
    // As written: "butter" is one letter from "mutter".
    const g = INGREDIENTS.find((l) => l.includes(w));
    return !!g && !has(g, theirs) && !(isFish && g[0] === "fish");
  });
  return [...new Set(added)];
}

/** Words that do not make a dish another dish. */
const STYLE = new Set("home homemade homestyle made style indian north south desi simple plain regular normal fresh dry some with and the".split(" "));

/**
 * Is their saved food a close version of the food they typed: every word they
 * typed is in its name, and it has one word more ("gobi sabji", "Gobi matar
 * sabji")? Worth a tap on the card, never a match. A strange word ("zorblax
 * oats") or another dish is not close. One typed word is enough only for a
 * kind of food ("soup", their "Tomato soup"): "rice" is not "Lemon rice".
 */
export function closeVersion(said: string, own: string, kind: boolean): boolean {
  const content = (s: string) => [...new Set(tokens(s))].filter((w) => !STYLE.has(w));
  const theirs = content(said);
  const name = content(own);
  const same = (a: string, b: string) => alike(a, b) || INGREDIENTS.some((g) => g.includes(a) && g.includes(b));
  if (!theirs.length || (theirs.length < 2 && !kind)) return false;
  return theirs.every((w) => name.some((n) => same(w, n))) && name.filter((n) => !theirs.some((w) => same(w, n))).length === 1;
}

/**
 * How the row differs from what they said, in a few words, or null when it does
 * not, or the words cannot be compared ("kaju" against "Cashews").
 *   said: their message. name: the line's name as the model wrote it.
 */
export function otherVersion(x: { said: string; name: string; row: string; brand?: string | null }): string | null {
  const said = tokens(x.said);
  const rowWords = tokens(x.row);
  if (![...rowWords, ...tokens(x.brand ?? "")].some((w) => said.some((s) => alike(s, w)))) return null;
  const quote = (l: string[]) => l.map((w) => `"${w}"`).join(", ");

  // They named a version, and the row does not have it. The name must carry it
  // too: in "low fat milk and curd", the curd is not low fat.
  const inSaid = versionsIn(x.said);
  const inName = versionsIn(x.name);
  const inRow = versionsIn(`${x.brand ?? ""} ${x.row}`);
  // "Nescafe coffee": the flavour word is the food itself, so a brand's row need
  // not say it. White rice and white sugar are the plain kind.
  const own = tokens(x.brand ?? "");
  const nameLeft = tokens(x.name).filter((w) => !own.some((b) => alike(b, w)));
  const isFood = (w: string) => nameLeft.length === 1 && [...versionsIn(nameLeft[0])].includes(w) && w !== "dark" && w !== "white";
  const plainWhite = /\b(?:rice|sugar)\b/.test(plain(x.name)) && !/\b(?:brown|red|black|wild)\b/.test(plain(x.row));
  const lost = [...inSaid].filter((w) => inName.has(w) && !inRow.has(w) && !isFood(w) && !(w === "white" && plainWhite));
  if (lost.length) return `the row does not say ${quote(lost)}`;

  // The row is a version they did not name. Only a brand's row: a plain food's
  // row always says more than people type ("Papaya, raw").
  if (!x.brand?.trim()) return null;
  const brandHas = versionsIn(x.brand);
  // "Milk" is as often the full cream one, and "protein oats" are the high
  // protein ones: neither is news.
  const usual = (w: string) => w === "full cream" || (w === "high protein" && said.includes("protein"));
  const added = [...versionsIn(x.row)].filter((w) => !inSaid.has(w) && !brandHas.has(w) && !usual(w));
  if (added.length) return `their words do not say ${quote(added)}`;
  const brand = tokens(x.brand);
  const core = rowWords.filter((w) => !NEUTRAL.has(w) && !brand.some((b) => alike(b, w)));
  const joined = said.join(""); // "whole meal" is "wholemeal"
  const extra = core.filter((w) => !joined.includes(w) && !said.some((s) => alike(s, w)));
  return extra.length && extra.length * 2 >= core.length ? `their words do not say ${quote(extra)}` : null;
}
