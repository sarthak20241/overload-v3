// deno test --allow-all lib/lateOpen.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { createLateOpen } from './lateOpen.ts';

function setup() {
  const log: string[] = [];
  let task: (() => void) | null = null;
  const late = createLateOpen(() => log.push('undo'), (fn) => { task = fn; return 1; }, () => { task = null; });
  return {
    log,
    open: (begun: boolean) => late.open(begun, () => log.push('open')),
    close: () => late.close(() => log.push('close')),
    tick: () => { const t = task; task = null; t?.(); },
  };
}

Deno.test('a drawer that is not built opens in the tap', () => {
  const d = setup();
  d.open(false);
  assertEquals(d.log, ['open']);
});

Deno.test('a built drawer is told one task later, then closes as usual', () => {
  const d = setup();
  d.open(true);
  assertEquals(d.log, []);
  d.tick();
  d.close();
  assertEquals(d.log, ['open', 'close']);
});

Deno.test('a close before that task is not lost: no open comes after it', () => {
  const d = setup();
  d.open(true);
  d.close();
  d.tick();
  assertEquals(d.log, ['undo']);
  d.open(true);
  d.tick();
  assertEquals(d.log, ['undo', 'open']);
});

Deno.test('a second tap before that task opens once, and the close after it counts', () => {
  const d = setup();
  d.open(true);
  // The slide runs already, so the second tap does not start one.
  d.open(false);
  d.tick();
  d.close();
  assertEquals(d.log, ['open', 'close']);
});
