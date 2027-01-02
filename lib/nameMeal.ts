/**
 * Naming a meal. A named meal is a saved meal, and the food box logs it whole
 * when its name is said or typed ("gym shake").
 *
 * The name is typed on the card itself, and Add saves it with the food
 * (components/diet/MealResultScreen). "Just log it" has no card, so there a row
 * over the food box asks after the food is in (components/diet/NameMealRow).
 *
 * Pure. Covered by lib/nameMeal.test.ts.
 */

import { tr } from './i18n.ts';
type Named = { food_name: string; saved_meal?: string | null };

/** What the name boxes and the saved_meals column take. */
export const NAME_MAX = 60;
/** The row closed this many times with no name given: it stays away. */
export const CLOSES_TO_STOP = 3;

/** A meal that came whole from a saved one has its name already. */
export const canName = (items: readonly Named[]): boolean => items.some((it) => !it.saved_meal?.trim());

/** The row after "Just log it". One typed food is not worth a question: its
 *  own name already finds it next time. */
export const shouldOfferName = (items: readonly Named[], closes: number): boolean =>
  items.length > 1 && canName(items) && closes < CLOSES_TO_STOP;

/** The name Add saves with this card, or null. */
export function nameToSave(card: { name?: string; meal: { items: readonly Named[] } }): string | null {
  const name = (card.name ?? '').trim();
  return name && canName(card.meal.items) ? name : null;
}

/** Which meal it is: "Dal", "Dal and Roti", "Dal, Roti + 2 more". */
export function mealGist(items: readonly { food_name: string }[]): string {
  const names = items.slice(0, 2).map((it) => it.food_name.trim());
  const more = items.length - 2;
  return more > 0 ? tr('{join} + {more} more', { join: names.join(', '), more }) : names.join(tr(' and '));
}

/** The line under the name on the card. */
export const nameHint = (name: string): string => (name.trim()
  ? tr('I save this name when you add it.')
  : tr('Give it a name. Next time, just say it.'));

export const sayNextTime = (name: string): string => tr('Next time, just say "{name}".', { name: name.trim() });
