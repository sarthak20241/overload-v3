// deno test --allow-all lib/clipWindow.test.ts
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { CLIP_SETTLE_MS, rowInWindow } from './clipWindow.ts';
import { SHEET_IN } from './sheetSpring.ts';

const win = { top: 400, height: 600 };
const row = (top: number) => ({ top, height: 60 });

Deno.test('rows on screen play, rows far above or below do not', () => {
  assertEquals(rowInWindow(row(500), win), true);
  assertEquals(rowInWindow(row(100), win), false);
  assertEquals(rowInWindow(row(1200), win), false);
});

Deno.test('a row just past an edge already plays', () => {
  assertEquals(rowInWindow(row(310), win), true); // ends at 370, 30 above the top
  assertEquals(rowInWindow(row(290), win), false); // ends at 350, 50 above
  assertEquals(rowInWindow(row(1030), win), true);
  assertEquals(rowInWindow(row(1050), win), false);
});

Deno.test('nothing plays before the row or the list is measured', () => {
  assertEquals(rowInWindow(null, win), false);
  assertEquals(rowInWindow(row(0), { top: 0, height: 0 }), false);
});

Deno.test('a week of 30 rows plays about a screen of them, never all', () => {
  const live = Array.from({ length: 30 }, (_, i) => rowInWindow(row(i * 60), win)).filter(Boolean).length;
  assertEquals(live, 12);
});

Deno.test('a clip waits until a drawer has finished its slide', () => {
  // Every drawer comes up on this one spring (hooks/useNativeSheet). It has no bounce, so what is left of the way
  // after t seconds is (1 + wt) * e^-wt.
  const wt = Math.sqrt(SHEET_IN.stiffness / SHEET_IN.mass) * (CLIP_SETTLE_MS / 1000);
  assertEquals(SHEET_IN.damping, 2 * Math.sqrt(SHEET_IN.stiffness * SHEET_IN.mass));
  const left = 900 * (1 + wt) * Math.exp(-wt);
  assert(left < 1, `${left} px of a full-height drawer still to go`);
});
