// deno test --allow-all lib/micEndSwift.test.ts
// The widget's mic (targets/widget/_shared/MicEnd.swift) closes by the same rule as
// the app's (lib/micEnd.ts). The numbers are compared everywhere; on a Mac the Swift
// is also built and both hear the same sounds. CI is Linux, so after a change to
// either file run this on a Mac.
import { assertEquals } from 'jsr:@std/assert@1';
import { MIC_END, micEndStart, micEndStep } from './micEnd.ts';

const file = new URL('../targets/widget/_shared/MicEnd.swift', import.meta.url).pathname;
const swift = Deno.readTextFileSync(file);

Deno.test('the same numbers in both', () => {
  const found = [...swift.matchAll(/^ {2}static let (\w+) = (-?[\d.]+)$/gm)];
  assertEquals(found.length > 0, true);
  for (const [, name, value] of found) assertEquals(Number(value), MIC_END[name as keyof typeof MIC_END], name);
  const none = (s: string) => s.match(/(?:noReadingDb|NO_READING_DB) = (-?\d+)/)?.[1];
  assertEquals(none(swift), none(Deno.readTextFileSync(new URL('./micEnd.ts', import.meta.url))));
});

// The same every run.
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const part = (n: number, level: number, by: number) => Array.from({ length: n }, () => level - rnd() * by);

/** A room, someone who talks with pauses, a knock, a meter that skips. */
function sound(): number[] {
  const room = -65 + rnd() * 50;
  const talker = Math.min(-5, room + 5 + rnd() * 35);
  const out = part(Math.floor(rnd() * 15), room, 6);
  for (let i = 0; i < Math.floor(rnd() * 5); i++) out.push(...part(5 + Math.floor(rnd() * 40), talker, 18), ...part(Math.floor(rnd() * 30), room, 6));
  out.push(...part(120, room, 6));
  return out.map((v) => (rnd() < 0.01 ? -3 : rnd() < 0.02 ? -160 : v));
}

Deno.test({
  name: 'both close at the same moment', ignore: Deno.build.os !== 'darwin',
  fn: async () => {
    const sounds = Array.from({ length: 400 }, sound);
    const dir = await Deno.makeTempDir();
    try {
      await Deno.writeTextFile(`${dir}/main.swift`, `import Foundation
while let line = readLine() {
  var ear = MicEnd(); var said = "listening"; var at = 0
  for v in line.split(separator: " ") {
    at += 1
    let r = ear.step(db: Double(v)!, ms: 100)
    if r != .listening { said = r.rawValue; break }
  }
  print(said, at, Int(ear.voicedMs))
}`);
      const built = await new Deno.Command('swiftc', { args: [file, `${dir}/main.swift`, '-o', `${dir}/run`] }).output();
      assertEquals(new TextDecoder().decode(built.stderr), '');
      const run = new Deno.Command(`${dir}/run`, { stdin: 'piped', stdout: 'piped' }).spawn();
      const w = run.stdin.getWriter();
      await w.write(new TextEncoder().encode(sounds.map((s) => s.join(' ')).join('\n') + '\n'));
      await w.close();
      const theirs = new TextDecoder().decode((await run.output()).stdout).trim().split('\n');
      const ours = sounds.map((s) => {
        let state = micEndStart();
        let at = 0;
        for (const db of s) {
          at++;
          const r = micEndStep(state, { db, stepMs: 100, newWords: false, live: false });
          state = r.state;
          if (r.verdict !== 'listening') return `${r.verdict} ${at} ${state.voicedMs}`;
        }
        return `listening ${at} ${state.voicedMs}`;
      });
      assertEquals(theirs, ours);
      for (const v of ['done', 'no_speech', 'listening']) assertEquals(ours.some((o) => o.startsWith(v)), true, v);
    } finally {
      await Deno.remove(dir, { recursive: true });
    }
  },
});
