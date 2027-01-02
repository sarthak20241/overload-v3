// Run with: deno test --allow-all --unstable-sloppy-imports lib/foodQuery.test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { amountFirst, namesPhrase, portionFor, readFoodQuery, type PortionFood } from "./foodQuery.ts";

const read = (t: string) => {
  const q = readFoodQuery(t);
  return [q.words, q.amount?.quantity ?? null, q.amount?.unit ?? null];
};
const s = (label: string, grams: number, is_default = false) => ({ label, grams, is_default });
const food = (name: string, servings: PortionFood["servings"], base_unit: "g" | "ml" = "g"): PortionFood => ({ name, servings, base_unit });
const shown = (f: PortionFood, t: string) => {
  const p = portionFor(f, readFoodQuery(t));
  return `${p.quantity} x ${p.label}${p.typed ? "" : " (usual)"}`;
};

Deno.test("an amount with a unit, before or after the food", () => {
  assertEquals(read("20g gajak"), ["gajak", 20, "g"]);
  assertEquals(read("100 gms chicken breast"), ["chicken breast", 100, "g"]);
  assertEquals(read("1 cup of coffee"), ["coffee", 1, "cup"]);
  assertEquals(read("milk 250ml"), ["milk", 250, "ml"]);
  assertEquals(read("Rice 1 Cup"), ["rice", 1, "cup"]);
  assertEquals(read("1 serving gajar ka halwa"), ["gajar ka halwa", 1, "serving"]);
  assertEquals(read("8 fl oz orange juice"), ["orange juice", 8, "fl oz"]);
  assertEquals(read("1.5l pepsi"), ["pepsi", 1.5, "l"]);
  assertEquals(read("1,5 cup milk"), ["milk", 1.5, "cup"]); // a comma key
  assertEquals(read("milk 0,5 l"), ["milk", 0.5, "l"]);
  assertEquals(read("2 slices bread"), ["bread", 2, "slice"]);
  assertEquals(read("2 lbs steak"), ["steak", 2, "lb"]);
});

Deno.test("a count, as a number, a word or a fraction", () => {
  assertEquals(read("2 roti"), ["roti", 2, null]);
  assertEquals(read("2x eggs"), ["eggs", 2, null]);
  assertEquals(read("eggs x3"), ["eggs", 3, null]);
  assertEquals(read("roti 2"), ["roti", 2, null]);
  assertEquals(read("two bananas"), ["bananas", 2, null]);
  assertEquals(read("a banana"), ["banana", 1, null]);
  assertEquals(read("half banana"), ["banana", 0.5, null]);
  assertEquals(read("1/2 cup oats"), ["oats", 0.5, "cup"]);
  assertEquals(read("1 1/2 cup oats"), ["oats", 1.5, "cup"]);
  assertEquals(read("1½ cup oats"), ["oats", 1.5, "cup"]);
  assertEquals(read("½ katori dal"), ["dal", 0.5, "katori"]);
  assertEquals(read("half a cup oats"), ["oats", 0.5, "cup"]);
  assertEquals(read("150 chicken"), ["chicken", 150, "g"]);
});

Deno.test("no amount where the number is not one", () => {
  for (const t of ["7up", "2% milk", "80% dark chocolate", "b12", "roti", "omega 3-6-9", "20g protein bar", "", "2", "20g", "1/0 cup x",
    "2 eggs, toast", "2 roti and dal", "1 cup rice with milk", "200g + 3", "half and half", "one"]) {
    assertEquals(read(t), [t, null, null], t);
  }
  assertEquals(read("30g protein powder"), ["protein powder", 30, "g"]);
  assertEquals(read("7up 250ml"), ["7up", 250, "ml"]);
});

Deno.test("words that only begin like a unit or a number stay whole", () => {
  assertEquals(read("2 grapes"), ["grapes", 2, null]);
  assertEquals(read("2 lemons"), ["lemons", 2, null]);
  assertEquals(read("3 glazed donuts"), ["glazed donuts", 3, null]);
  assertEquals(read("1 cupcake"), ["cupcake", 1, null]);
  assertEquals(read("almond"), ["almond", null, null]);
  assertEquals(read("donut"), ["donut", null, null]);
  assertEquals(read("dosa"), ["dosa", null, null]);
});

Deno.test("a name that holds the number takes no amount", () => {
  const star = food("Cadbury 5 Star", [s("1 bar", 40, true)]);
  assertEquals(readFoodQuery("5 star").phrase, true);
  assertEquals(namesPhrase(star.name, readFoodQuery("5 star")), true);
  assertEquals(shown(star, "5 star"), "1 x 1 bar (usual)");
  assertEquals(shown(food("Star fruit", [s("1 medium", 91, true)]), "5 star"), "5 x 1 medium");
  assertEquals(readFoodQuery("20g gajak").phrase, false);
});

Deno.test("a count picks one of the food, never 2 x 100 g", () => {
  const roti = food("Roti / Chapati", [s("1 roti", 40, true), s("100 g", 100)]);
  assertEquals(shown(roti, "2 roti"), "2 x 1 roti");
  const egg = food("Egg, whole, raw", [s("1 cup", 245, true), s("1 egg", 50), s("100 g", 100)]);
  assertEquals(shown(egg, "3 eggs"), "3 x 1 egg");
  const apple = food("Apple, raw", [s("1 small", 165, true), s("1 medium", 200), s("1 slice", 25)]);
  assertEquals(shown(apple, "1 apple"), "1 x 1 medium");
  assertEquals(shown(food("Paneer", [s("100 g", 100, true)]), "2 paneer"), "1 x 100 g (usual)");
  assertEquals(shown(food("Chicken", [s("3 oz", 85, true), s("100 g", 100)]), "2 chicken"), "1 x 3 oz (usual)");
  assertEquals(shown(food("Oreo", [s("1 serving (30 g)", 30, true), s("100 g", 100)]), "2 oreo"), "2 x 1 serving (30 g)");
  assertEquals(shown(food("Plain", []), "2 plain"), "1 x 100 g (usual)");
});

Deno.test("a unit picks the food's own portion, and no made-up weight", () => {
  const coffee = food("Coffee, brewed", [s("1 fl oz", 30, true), s("1 cup (8 fl oz)", 240), s("1 large", 600), s("100 g", 100)]);
  assertEquals(shown(coffee, "1 cup coffee"), "1 x 1 cup (8 fl oz)");
  assertEquals(shown(coffee, "coffee"), "1 x 1 cup (8 fl oz) (usual)");
  assertEquals(shown(food("Coffee, canned", [s("1 fl oz", 31, true), s("1 bottle/can (6.5 fl oz)", 202)]), "coffee"), "1 x 1 bottle/can (6.5 fl oz) (usual)");
  const dal = food("Toor Dal (cooked)", [s("1 katori", 150, true), s("100 g", 100)]);
  assertEquals(shown(dal, "2 bowls dal"), "2 x 1 katori");
  assertEquals(shown(dal, "200g dal"), "200 x g");
  const bread = food("Bread, white", [s("1 small or thin/very thin slice", 24, true), s("1 slice, crust not eaten", 13), s("1 medium or regular slice", 28), s("1 cup", 40), s("100 g", 100)]);
  assertEquals(shown(bread, "2 slices bread"), "2 x 1 medium or regular slice");
  const packet = food("Cornflakes", [s("1 serving (30 g)", 30, true), s("100 g", 100)]);
  assertEquals(shown(packet, "1 cup cornflakes"), "1 x 1 serving (30 g) (usual)");
  assertEquals(shown(packet, "2 servings cornflakes"), "2 x 1 serving (30 g)");
  assertEquals(shown(food("Cola", [s("100 ml", 100, true)], "ml"), "1 cup cola"), "1 x cup");
  assertEquals(shown(food("Ghee", [s("100 g", 100, true)]), "1 tbsp ghee"), "1 x tbsp");
  // "1/2 cup" is not one cup.
  assertEquals(shown(food("Ice cream", [s("1/2 cup (66 g)", 66, true)]), "1 cup ice cream"), "1 x 1/2 cup (66 g) (usual)");
});

Deno.test("nuts start at a small handful, and a typed count still counts nuts", () => {
  const almonds = food("Almonds, raw", [s("1 nut", 1.2, true), s("1 oz", 28.35), s("1 cup", 143), s("100 g", 100)]);
  assertEquals(shown(almonds, "almonds"), "1 x 1 oz (usual)");
  assertEquals(shown(almonds, "10 almonds"), "10 x 1 nut");
  assertEquals(shown(food("Basil", [s("1 leaf", 0.5, true), s("1 cup", 24)]), "basil"), "1 x 1 leaf (usual)");
});

Deno.test("a food she logged before keeps her own label", () => {
  const mine = food("Roti", [s("roti", 40, true)]);
  assertEquals(shown(mine, "3 roti"), "3 x roti");
});

Deno.test("odd text is never a crash and never a unit from the prototype", () => {
  for (const t of ["2 constructor", "1 toString x", "((((", "2 \\", "9".repeat(300), "2 " + "a ".repeat(500), "१ रोटी", "½", "1/0 cup milk"]) {
    const q = readFoodQuery(t);
    portionFor(food("x", []), q);
  }
});

Deno.test("foods that can show the typed amount lead the first few, and nothing else moves", () => {
  const cup = (n: string) => food(n, [s("1 cup", 245, true)]);
  const bare = (n: string) => food(n, [s("100 g", 100, true)]);
  const order = (l: (PortionFood & { close?: boolean })[], text: string) => amountFirst(l, readFoodQuery(text)).map((f) => f.name).join(" ");
  const l = [bare("A"), cup("B"), bare("C"), cup("D"), bare("E"), cup("F")];
  assertEquals(order(l, "1 cup yogurt"), "B D A C E F"); // F is sixth: it stays
  assertEquals(order(l, "100 g yogurt"), "A B C D E F"); // every food has grams
  assertEquals(order(l, "yogurt"), "A B C D E F");
  assertEquals(order(l, "5 star"), "A B C D E F"); // the number may be the name
  assertEquals(order([bare("A"), { ...cup("B"), close: true }], "1 cup yogurt"), "A B"); // a near miss never leads
});
