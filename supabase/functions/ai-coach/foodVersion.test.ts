// Is the catalog row the same product and version? A question costs a model
// call, so most of these cases must stay quiet.
import { assert, assertEquals, assertFalse, assertMatch } from "jsr:@std/assert@1";
import { addedIngredients, alike, closeVersion, otherVersion } from "./foodVersion.ts";

const v = (said: string, name: string, row: string, brand: string | null = null) => otherVersion({ said, name, row, brand });

Deno.test("addedIngredients: an ingredient on the row that they did not say, and quiet on a right pick", () => {
  assertEquals(addedIngredients("homestyle gobi sabji", "Gobi matar sabji"), ["matar"]);
  assertEquals(addedIngredients("palak sabji", "Aloo palak sabji"), ["aloo"]);
  assertEquals(addedIngredients("sandwich", "Egg and cheese sandwich"), ["egg", "cheese"]);
  for (const [said, row] of [
    ["2 lattee", "Latte"], ["curd", "Dahi"], ["milk", "Low fat milk"], ["dal", "Dal tadka"], ["oats", "Masala oats"], ["cauliflower sabji", "Gobi sabji"],
    ["paneer masala", "Paneer Butter Masala"], ["anda curry", "Egg Curry"], ["chole", "Chole (Chana Masala)"], ["omelette", "Egg omelette"], ["salmon curry", "Fish curry, salmon"],
    ["aloo mutter", "Aloo Matar"], ["rajma rice", "Rajma Chawal"], ["whey", "Chocolate whey"], ["chicken 8 oz", "Chicken, breast, boneless"], ["masala dosa", "Masala Dosa"],
    ["brixel farm sabji", "Brixel Farm low fat paneer sabji"],
  ]) assertEquals(addedIngredients(said, row), [], `${said} / ${row}`);
});

Deno.test("closeVersion: their food with one word more, never another dish or a strange word", () => {
  for (const [said, own, kind] of [
    ["homestyle gobi sabji", "Gobi matar sabji", false], ["gobi sabji", "Gobi matar sabji", false], ["desi aloo sabji", "Aloo beans sabji", false],
    ["soup", "Tomato soup", true], ["potato paratha", "Aloo cheese paratha", false],
  ] as const) assert(closeVersion(said, own, kind), `${said} / ${own}`);
  for (const [said, own, kind] of [
    ["zorblax oats", "Kesar pista oats", false], ["curry rice", "Chole rice", true], ["rice", "Lemon rice", false], ["soup", "Hot and sour chicken soup", true],
    ["mixed veg soup", "Tomato soup", true], ["fish rice", "Salmon, grilled", true], ["gobi sabji", "Gobi sabji", false], ["bread", "Wholewheat bread", false],
  ] as const) assertFalse(closeVersion(said, own, kind), `${said} / ${own}`);
});

Deno.test("otherVersion: a version word the row adds or drops, and nothing else", () => {
  // Real picks and the owner's example.
  assertMatch(v("half a terrys chocolate orange", "Terry's Chocolate Orange Dark", "Terry’s Chocolate Orange Dark", "Terry's") ?? "", /dark/);
  assertMatch(v("country delight low fat milk", "Country Delight low fat milk", "Cow Milk", "Country Delight") ?? "", /low fat/);
  assertMatch(v("250 ml coke zero", "Coke Zero", "Coca-Cola Coke", "Coca-Cola") ?? "", /zero/);
  // Right picks: no question, so no second call.
  assertEquals(v("country delight low fat milk", "Country Delight low fat milk", "Low Fat Cow Milk", "Country Delight"), null);
  assertEquals(v("1/2 serving of papaya", "Papaya, raw", "Papaya, raw"), null);
  assertEquals(v("250 ml frooti", "Parle Frooti", "Parle Frooti", "Parle"), null);
  assertEquals(v("1 makki ki roti with 1/2 tbsp butter", "Butter", "Butter, NFS"), null);
  assertEquals(v("4 bags smart sweets cinnamon bears", "Smart Sweets cinnamon bears", "Smart Sweets cinnamon bears", "Smart Sweets"), null);
  assertEquals(v("1/2 sebin of peri peri burger king medium fires", "Burger King medium peri peri fries", "Burger King medium peri peri fries", "Burger King"), null);
  assertEquals(v("2 cheese slices", "Amul cheese slice", "Amul Cheese slices", "Amul"), null);
  assertEquals(v("one glass milk", "Milk", "Full Cream Milk", "Amul"), null);
  assertEquals(v("40g alpino coffee protein oats", "Alpino coffee protein oats", "Alpino High Protein Super Oats Classic Coffee", "Alpino"), null);
  assertEquals(v("whole meal wrap", "Wholemeal wrap", "Tesco Wholemeal tortilla wraps", "Tesco"), null);
  // Another language, or no food named at all: the words cannot be compared.
  assertEquals(v("10 kaju", "Cashews", "Cashews, salted"), null);
  assertEquals(v("yes, look it up", "Dahi", "Curd, whole milk"), null);
});

Deno.test("a right pick stays quiet: one or many, plain white rice, a coffee brand", () => {
  for (const [said, name, row, brand] of [
    ["1 banana", "Banana", "Bananas, raw", null],
    ["2 bananas", "Bananas", "Banana, raw", null],
    ["1 orange", "Orange", "Oranges, raw, all varieties", null],
    ["mango", "Mango", "Mangos, raw", null],
    ["1 bowl white rice", "White rice", "Rice, cooked, NFS", null],
    ["nescafe coffee", "Nescafe coffee", "Classic", "Nescafe"],
    ["orange juice", "Orange juice", "Orange Juice", "Tropicana"],
    ["dark chocolate", "Dark chocolate", "Dark Chocolate 55%", "Amul"],
    ["rose milk", "Rose milk", "Milk, rose flavoured", "Amul"],
  ] as [string, string, string, string | null][]) assertEquals(v(said, name, row, brand), null, `${said} -> ${row}`);
});

Deno.test("another kind is still asked about", () => {
  assertMatch(v("white rice", "White rice", "Brown Rice", "Daawat") ?? "", /white/);
  assertMatch(v("white rice", "White rice", "Basmati Rice", "India Gate") ?? "", /basmati/);
  assertMatch(v("orange juice", "Orange juice", "Chocolate Orange", "Terry's") ?? "", /chocolate/);
  assertMatch(v("mango lassi", "Mango lassi", "Lassi, sweet") ?? "", /mango/);
  assertMatch(v("2 egg white", "Egg white", "Egg, whole, raw") ?? "", /white/);
});

Deno.test("alike: one slip of the finger, not another word", () => {
  for (const [a, b] of [["spirite", "sprite"], ["fires", "fries"], ["slice", "slices"], ["amul", "amul"], ["bean", "beans"], ["mlik", "milk"], ["bannana", "banana"], ["yogart", "yogurt"]]) assert(alike(a, b), `${a} ${b}`);
  for (const [a, b] of [["coke", "coca"], ["dal", "dahi"], ["roti", "rice"], ["egg", "eggs"], ["cake", "coke"], ["pear", "peas"], ["beef", "beet"], ["corn", "cord"]]) assertFalse(alike(a, b), `${a} ${b}`);
});
