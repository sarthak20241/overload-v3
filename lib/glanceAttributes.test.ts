// deno test --allow-all --unstable-sloppy-imports --import-map=lib/test-import-map.json lib/glanceAttributes.test.ts
// The live workout card's struct lives twice (the widget's file and the app's
// native module) and once more as a TypeScript type. One that differs shows as
// a card that never appears, with no error anywhere.
import { assertEquals } from 'jsr:@std/assert@1';

const read = (p: string) => Deno.readTextFileSync(new URL(`../${p}`, import.meta.url));
const struct = (s: string) => s.slice(s.indexOf('@available'), s.indexOf('// END WorkoutActivityAttributes')).trim();

Deno.test('both Swift copies of the card are the same', () => {
  assertEquals(
    struct(read('modules/glance/ios/WorkoutActivityAttributes.swift')),
    struct(read('targets/widget/_shared/WorkoutActivity.swift').split('// BEGIN WorkoutActivityAttributes')[1]),
  );
});

Deno.test('the app sends every field the card reads', () => {
  const swift = struct(read('modules/glance/ios/WorkoutActivityAttributes.swift'));
  const fields = (s: string, re: RegExp) => [...s.matchAll(re)].map((m) => m[1]).sort();
  const ts = read('lib/workoutGlance.ts');
  const type = ts.slice(ts.indexOf('export interface CardState'), ts.indexOf('export interface AfterLog'));
  const content = swift.slice(swift.indexOf('struct ContentState'), swift.indexOf('var sessionId'));
  assertEquals(fields(type, /^ {2}(\w+):/gm), fields(content, /var (\w+):/g));
});

Deno.test('the shared store has one name everywhere', () => {
  const group = 'group.com.overload.tracker';
  for (const p of ['app.json', 'targets/widget/expo-target.config.js', 'targets/widget/_shared/WorkoutActivity.swift', 'modules/glance/ios/GlanceModule.swift']) {
    assertEquals(read(p).includes(group), true, p);
  }
  const key = (s: string) => [...s.matchAll(/"((?:overload\.)?glance\.\w+)"/g)].map((m) => m[1]).filter((k) => k !== 'glance.cardSession').sort();
  assertEquals(key(read('modules/glance/ios/GlanceModule.swift')), key(read('targets/widget/_shared/WorkoutActivity.swift')));
});
