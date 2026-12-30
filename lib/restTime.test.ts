// deno test --allow-all --unstable-sloppy-imports lib/restTime.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { totalRestSeconds } from './restTime.ts';

const set = (at: number | null, over = {}) => ({ completed: true, reps: 10, logged_at_seconds: at, ...over });

Deno.test('rest is the time between sets, minus the set itself', () => {
  // 120 s apart, 10 reps = 30 s of work: 90 s of rest, twice.
  assertEquals(totalRestSeconds([{ sets: [set(60), set(180), set(300)] }]), 180);
});

Deno.test('sets count in the order they were logged, across exercises (supersets)', () => {
  assertEquals(totalRestSeconds([{ sets: [set(60), set(300)] }, { sets: [set(180), set(420)] }]), 270);
});

Deno.test('a timed set takes off its own time, a set on each side takes off both', () => {
  assertEquals(totalRestSeconds([{ sets: [set(60), set(1960, { reps: 0, duration_seconds: 1800 })] }]), 100);
  assertEquals(totalRestSeconds([{ sets: [set(60), set(240, { reps_right: 10 })] }]), 120);
});

Deno.test('a set that took longer than the gap never makes the rest smaller', () => {
  assertEquals(totalRestSeconds([{ sets: [set(60), set(180), set(181)] }]), 90);
});

Deno.test('open sets are left out', () => {
  assertEquals(totalRestSeconds([{ sets: [set(60), set(180), set(null, { completed: false })] }]), 90);
});

Deno.test('nothing true to show: one set, a set with no time, all ticked off together', () => {
  assertEquals(totalRestSeconds([{ sets: [set(60)] }]), null);
  assertEquals(totalRestSeconds([{ sets: [set(60), set(180), set(null)] }]), null);
  assertEquals(totalRestSeconds([{ sets: [set(3000), set(3002), set(3004)] }]), null);
});
