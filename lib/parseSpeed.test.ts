// deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/coachConversations.test-import-map.json lib/parseSpeed.test.ts
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  doubleCheckRoute, effectiveParseSpeed, getParseSpeed, messageSpeed, parseSpeedChoices, parseSpeedWire, peekParseSpeed,
  setParseSpeed,
} from './parseSpeed.ts';

Deno.test('Double-check on a Precise card says Precise and that it takes agent answers', () => {
  // Both are what the server needs to send the check to the food agent
  // (laterMessageGoesToAgent: precise + supportsCreate), which has find_label.
  assertEquals(doubleCheckRoute('precise', 'quick'), { tier: 'precise', canCreate: true });
  // No tier on the card (an older card): the current pick decides.
  assertEquals(doubleCheckRoute(undefined, 'precise'), { tier: 'precise', canCreate: true });
});

Deno.test('Double-check on a Quick card adds nothing, so it runs as before', () => {
  assertEquals(doubleCheckRoute('quick', 'precise'), {});
  assertEquals(doubleCheckRoute(undefined, 'quick'), {});
});

const KEY = 'overload.parseSpeed';

Deno.test('Precise without Pro runs as Quick, the one tier left', () => {
  assertEquals(effectiveParseSpeed('precise', false, true), 'quick');
  assertEquals(effectiveParseSpeed('precise', true, false), 'precise');
  assertEquals(effectiveParseSpeed('quick', false, false), 'quick');
});

Deno.test('Auto needs its own switch, not Pro; a stored Auto with the switch off runs as Quick', () => {
  assertEquals(effectiveParseSpeed('auto', false, true), 'auto');
  assertEquals(effectiveParseSpeed('auto', true, false), 'quick');
  assertEquals(parseSpeedChoices(false), ['quick', 'precise']);
  assertEquals(parseSpeedChoices(true), ['auto', 'quick', 'precise']);
});

Deno.test('what a message says: its tier, except a Precise correction', () => {
  assertEquals(messageSpeed('quick', false), { speed: 'fast' });
  assertEquals(messageSpeed('auto', false), { speed: 'auto' });
  assertEquals(messageSpeed('precise', false), { speed: 'super' });
  assertEquals(messageSpeed('quick', true), { speed: 'fast' });
  assertEquals(messageSpeed('auto', true), { speed: 'auto' });
  assertEquals(messageSpeed('precise', true), {});
});

Deno.test('an Auto pick is stored and read back, and its card checks a line as Quick does', async () => {
  await setParseSpeed('auto');
  assertEquals(await AsyncStorage.getItem(KEY), 'auto');
  assertEquals(await getParseSpeed(), 'auto');
  assertEquals(doubleCheckRoute('auto', 'precise'), {});
  await setParseSpeed('quick');
});

Deno.test('every tier sends a speed: Quick is fast, Auto is auto, Precise is super', () => {
  assertEquals(parseSpeedWire('quick'), 'fast');
  assertEquals(parseSpeedWire('auto'), 'auto');
  assertEquals(parseSpeedWire('precise'), 'super');
});

Deno.test('nothing stored, or the retired Thorough, reads as Auto', async () => {
  await AsyncStorage.setItem(KEY, 'thorough');
  assertEquals(await getParseSpeed(), 'auto');
  await AsyncStorage.removeItem(KEY);
  assertEquals(await getParseSpeed(), 'auto');
  assertEquals(peekParseSpeed(), 'auto');
  // Where Auto is not on, the default still runs as Quick.
  assertEquals(effectiveParseSpeed('auto', false, false), 'quick');
});

Deno.test('a pick is in memory at once and stored, Quick too, so the default never undoes it', async () => {
  const p = setParseSpeed('precise');
  // Read before the write settles: the other screen sees it on focus.
  assertEquals(peekParseSpeed(), 'precise');
  await p;
  assertEquals(await AsyncStorage.getItem(KEY), 'precise');
  await setParseSpeed('quick');
  assertEquals(await AsyncStorage.getItem(KEY), 'quick');
  assertEquals(await getParseSpeed(), 'quick');
});

Deno.test('a pick made while a read is running is not undone by the read', async () => {
  await AsyncStorage.removeItem(KEY);
  const read = getParseSpeed();
  // The user taps Precise before the stored value (none: Auto) comes back.
  const write = setParseSpeed('precise');
  assertEquals(await read, 'precise');
  assertEquals(peekParseSpeed(), 'precise');
  await write;
});
