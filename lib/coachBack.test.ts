import { assertEquals } from 'jsr:@std/assert@1';
import { coachBackAction } from './coachBack.ts';

const base = { busy: false, workoutChat: false };

Deno.test('a sheet opened on a screen by a page button: Back goes back to that page', () => {
  // Goal screen "Adjust with Drona AI" opens on program; the Today card on
  // workout; the dashboard chips on chat / workout / plan. None of these users
  // saw the menu, so Back must not show it to them.
  for (const screen of ['program', 'plan', 'workout', 'chat'] as const) {
    assertEquals(coachBackAction({ ...base, openedOn: screen, screen }), 'close', screen);
  }
});

Deno.test('a sheet opened on the menu: Back from a screen returns to the menu', () => {
  for (const screen of ['program', 'plan', 'workout', 'chat'] as const) {
    assertEquals(coachBackAction({ ...base, openedOn: 'menu', screen }), 'menu', screen);
  }
});

Deno.test('Back on the menu closes the sheet', () => {
  assertEquals(coachBackAction({ ...base, openedOn: 'menu', screen: 'menu' }), 'close');
});

Deno.test('while Drona works, Back closes and the store keeps the sheet', () => {
  assertEquals(coachBackAction({ ...base, busy: true, openedOn: 'menu', screen: 'plan' }), 'close');
});

Deno.test('chat inside a workout has no menu to go back to', () => {
  assertEquals(coachBackAction({ ...base, workoutChat: true, openedOn: 'menu', screen: 'chat' }), 'close');
});

Deno.test('a sheet that moved off its opening screen goes back to the menu, not out', () => {
  // No in-sheet jump exists today (only the menu calls setScreen), but if one
  // is added (chat -> plan), Back must not drop the user out of the sheet.
  assertEquals(coachBackAction({ ...base, openedOn: 'chat', screen: 'plan' }), 'menu');
});
