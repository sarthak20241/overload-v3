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

// FoodBox.edit and GlanceModule mergeWidgets share one lock, and a lock works in one process
// only. iOS runs a LiveActivityIntent in the app; a plain AppIntent can run in the widget.
Deno.test('every widget button runs in the app, where the lock is', () => {
  const swift = [...Deno.readDirSync(new URL('../targets/widget/_shared', import.meta.url))]
    .filter((f) => f.name.endsWith('.swift')).map((f) => read(`targets/widget/_shared/${f.name}`)).join('\n');
  const intents = [...swift.matchAll(/struct (\w+Intent): ([^{]+)\{/g)];
  assertEquals(intents.length >= 6, true);
  for (const [, name, kinds] of intents) assertEquals(/\bLiveActivityIntent\b/.test(kinds), true, name);
});

Deno.test('the app and the widget buttons lock the same object before they change the widgets', () => {
  for (const [p, write] of [['targets/widget/_shared/FoodIntents.swift', 'static func edit('], ['modules/glance/ios/GlanceModule.swift', 'Function("mergeWidgets")']]) {
    const s = read(p);
    const body = s.slice(s.indexOf(write), s.indexOf('reloadAllTimelines()', s.indexOf(write)));
    assertEquals([s.includes(write), body.includes('objc_sync_enter(WidgetCenter.shared)'), body.includes('objc_sync_exit(WidgetCenter.shared)')], [true, true, true], p);
  }
});

const kotlin = (name: string) => read(`modules/glance/android/src/main/java/com/overload/glance/${name}.kt`);

Deno.test('Android: the same colours in each theme', () => {
  const swift = read('targets/widget/Theme.swift').replaceAll('.white', 'Color(hex: 0xffffff)').replaceAll('.black', 'Color(hex: 0x000000)').replaceAll('Color(hex:', 'hex(');
  const ours = (s: string, start: string) => [...s.slice(s.indexOf(start)).split(/\n {2,4}\)\n/)[0].matchAll(/0x[0-9a-f]{6}/g)].map((m) => m[0]);
  for (const theme of ['dark', 'light', 'volt']) {
    const here = ours(kotlin('Palette'), `val ${theme} = Palette(`);
    assertEquals(here.length, 15, theme);
    assertEquals(here, ours(swift, `let ${theme} = Palette(`), theme);
  }
});

Deno.test('Android: a tap opens the same screens, and the list of widgets has the same names', () => {
  const links = (s: string) => [...s.matchAll(/"(overload:\/\/\/[^"]+)"/g)].map((m) => m[1]).sort();
  assertEquals(links(kotlin('LiveCard')), links(read('targets/widget/Parts.swift')));
  const xml = read('modules/glance/android/src/main/res/values/glance.xml').replaceAll("\\'", "'");
  for (const [file, name] of [['FuelWidget', 'fuel'], ['TrainingWidget', 'training'], ['TodayWidget', 'today']]) {
    const swift = read(`targets/widget/${file}.swift`);
    for (const [call, key] of [['configurationDisplayName', name], ['description', `${name}_about`]]) {
      assertEquals(xml.match(new RegExp(`"glance_${key}">(.+)<`))?.[1], swift.match(new RegExp(`\\.${call}\\("(.+)"\\)`))?.[1], key);
    }
  }
});

Deno.test('Android: the card reads only what the app sends, and the module answers every call of the app', () => {
  const ts = read('lib/workoutGlance.ts');
  const sent = ts.slice(ts.indexOf('export interface CardState'), ts.indexOf('export interface AfterLog'));
  const card = kotlin('LiveCard');
  for (const [, field] of card.matchAll(/\b(?:s|state)\.(?:text|number|optInt|optDouble|optBoolean)\("(\w+)"/g)) {
    assertEquals(new RegExp(`^ {2}${field}:`, 'm').test(sent), true, field);
  }
  const app = read('lib/glance.ts');
  const calls = [...app.slice(app.indexOf('interface GlanceNative'), app.indexOf('let native')).matchAll(/^ {2}(\w+)\??\(/gm)].map((m) => m[1]).filter((c) => c !== 'addListener');
  const module = kotlin('GlanceModule');
  for (const call of calls) assertEquals(module.includes(`unction("${call}")`), true, call);
});
