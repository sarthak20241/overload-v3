import { assertEquals } from 'jsr:@std/assert';
import { BODY_RELEASE_MS, createPauseCount } from './bodyPause.ts';

function rig() {
  const log: boolean[] = [];
  let pending: { fn: () => void; ms: number } | null = null;
  const count = createPauseCount(
    (p) => log.push(p),
    (fn, ms) => { pending = { fn, ms }; return pending; },
    (h) => { if (h && h === pending) pending = null; },
  );
  return { log, count, run: () => { const p = pending; pending = null; p?.fn(); }, waiting: () => pending };
}

Deno.test('a drawer stops the body at once, and lets go only after its close slide', () => {
  const r = rig();
  const down = r.count.up();
  assertEquals(r.log, [true]);
  down();
  assertEquals(r.log, [true]); // still held: the drawer slides down now
  assertEquals(r.waiting()?.ms, BODY_RELEASE_MS);
  r.run();
  assertEquals(r.log, [true, false]);
});

Deno.test('two drawers: the body waits for the last one', () => {
  const r = rig();
  const a = r.count.up();
  const b = r.count.up();
  a();
  assertEquals(r.waiting(), null);
  b();
  r.run();
  assertEquals(r.log, [true, false]);
});

Deno.test('a drawer that opens during the wait keeps the body still', () => {
  const r = rig();
  r.count.up()();
  const again = r.count.up();
  assertEquals(r.waiting(), null);
  assertEquals(r.log, [true]);
  again();
  r.run();
  assertEquals(r.log, [true, false]);
});

Deno.test('a second "down" from the same drawer counts once', () => {
  const r = rig();
  const a = r.count.up();
  const b = r.count.up();
  a(); a();
  assertEquals(r.waiting(), null); // b is still up
  b();
  r.run();
  assertEquals(r.log, [true, false]);
});
