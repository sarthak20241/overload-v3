// deno test --allow-all --unstable-sloppy-imports lib/restTime.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { endRestAt, pairedAfter, totalRestSeconds } from './restTime.ts';

const set = (at: number | null, over = {}) => ({ completed: true, reps: 10, logged_at_seconds: at, ...over });

Deno.test('rest is the time between sets, minus the set itself', () => {
  // 120 s apart, 10 reps = 30 s of work: 90 s of rest, twice.
  assertEquals(totalRestSeconds([{ sets: [set(60), set(180), set(300)] }]), 180);
});

Deno.test('sets count in the order they were logged, across the exercises of a superset', () => {
  assertEquals(totalRestSeconds([{ supersetGroup: 1, sets: [set(60), set(300)] }, { supersetGroup: 1, sets: [set(180), set(420)] }]), 270);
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

Deno.test('the way to another exercise is not rest', () => {
  assertEquals(totalRestSeconds([{ sets: [set(60), set(180)] }, { sets: [set(600), set(720)] }]), 180);
});

Deno.test('a tap on Skip ends the rest there, and a late one never adds time', () => {
  assertEquals(totalRestSeconds([{ sets: [set(60, { rest_ended_at_seconds: 125 }), set(240)] }]), 65);
  assertEquals(totalRestSeconds([{ sets: [set(60, { rest_ended_at_seconds: 175 }), set(180)] }]), 90);
});

Deno.test('Skip marks the newest set, once', () => {
  const before = [{ sets: [set(60), set(300)] }, { sets: [set(180), set(null, { completed: false })] }];
  const after = endRestAt(before, 350);
  assertEquals(after[0].sets[1], set(300, { rest_ended_at_seconds: 350 }));
  assertEquals([after[0].sets[0], after[1]], [before[0].sets[0], before[1]]);
  assertEquals(endRestAt(after, 400), after);
  assertEquals(endRestAt([{ sets: [] }], 5), [{ sets: [] }]);
});

Deno.test('a real Push day: 54 minutes by the old rule, 32 by this one', () => {
  // [exercise, tap in seconds, reps, Skip tap]
  const taps: [number, number, number, number?][] = [
    [0, 421, 10, 602], [0, 656, 7], [0, 997, 4],
    [5, 1103, 8, 1182], [5, 1252, 6, 1360], [5, 1410, 6],
    [3, 1537, 13, 1669], [3, 1709, 8], [3, 1988, 9, 2063], [3, 2113, 6, 2184], [3, 2280, 6],
    [7, 2451, 11.5], [7, 2657, 8], [7, 3023, 7],
    [8, 3165, 9, 3247], [8, 3285, 6],
    [1, 3501, 5, 3587], [1, 3699, 4],
    [9, 4086, 9],
  ];
  const exercises = Array.from({ length: 10 }, (_, i) => ({
    sets: taps.filter(([ex]) => ex === i).map(([, at, reps, skip]) => set(at, { reps, rest_ended_at_seconds: skip })),
  }));
  assertEquals(Math.floor(totalRestSeconds(exercises)! / 60), 32);
});

Deno.test('a superset made or broken later does not change the rest that is done', () => {
  // Each set as it is logged: A and B in turns, back to back or as two plain exercises.
  const log = (supersetGroup: number | null, taps: [number, number][]) => taps.reduce((ex, [i, at]) =>
    ex.map((e, j) => (j === i ? { ...e, sets: [...e.sets, set(at, { paired_after_seconds: pairedAfter(ex, i) })] } : e)),
  [0, 1].map(() => ({ supersetGroup, sets: [] as ReturnType<typeof set>[] })));
  const regroup = (ex: ReturnType<typeof log>, supersetGroup: number | null) => ex.map((e) => ({ ...e, supersetGroup }));

  const paired = log(2, [[0, 60], [1, 180], [0, 300], [1, 420]]);
  for (const now of [2, 1, null]) assertEquals(totalRestSeconds(regroup(paired, now)), 270, `group ${now}`);
  const plain = log(null, [[0, 60], [0, 180], [1, 600], [1, 720]]);
  for (const now of [null, 1]) assertEquals(totalRestSeconds(regroup(plain, now)), 180, `group ${now}`);
});
