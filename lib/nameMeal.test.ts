// Run: deno test --allow-all lib/nameMeal.test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { canName, CLOSES_TO_STOP, mealGist, nameHint, nameToSave, sayNextTime, shouldOfferName } from "./nameMeal.ts";

const foods = (...names: string[]) => names.map((food_name) => ({ food_name }));
const shake = [{ food_name: "Whey", saved_meal: "Gym shake" }, { food_name: "Milk", saved_meal: "Gym shake" }];

Deno.test("the name on the card is saved only when they typed one", () => {
  const items = foods("Whey", "Milk");
  assertEquals(nameToSave({ meal: { items } }), null);
  assertEquals(nameToSave({ name: "   ", meal: { items } }), null);
  assertEquals(nameToSave({ name: " Gym shake ", meal: { items } }), "Gym shake");
});

Deno.test("a meal that came from a saved one has its name; with something new beside it, it is a new meal", () => {
  assertEquals(canName(shake), false);
  assertEquals(nameToSave({ name: "Other", meal: { items: shake } }), null);
  assertEquals(canName([...shake, { food_name: "Toast" }]), true);
});

Deno.test("Just log it: the row asks for two foods or more, and stays away after three closes", () => {
  assertEquals(shouldOfferName(foods("Dal", "Roti"), 0), true);
  assertEquals(shouldOfferName(foods("Banana"), 0), false);
  assertEquals(shouldOfferName(shake, 0), false);
  assertEquals(shouldOfferName(foods("Dal", "Roti"), CLOSES_TO_STOP - 1), true);
  assertEquals(shouldOfferName(foods("Dal", "Roti"), CLOSES_TO_STOP), false);
});

Deno.test("words: which meal it is, and what happens with the name", () => {
  assertEquals(mealGist(foods("Dal")), "Dal");
  assertEquals(mealGist(foods("Chicken biryani", "Raita")), "Chicken biryani and Raita");
  assertEquals(mealGist(foods("Dal", "Roti", "Rice", "Curd")), "Dal, Roti + 2 more");
  assertEquals(nameHint(" "), "Give it a name. Next time, just say it.");
  assertEquals(nameHint("Gym shake"), "I save this name when you add it.");
  assertEquals(sayNextTime(" Gym shake "), 'Next time, just say "Gym shake".');
});
