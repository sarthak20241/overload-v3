import { assertEquals } from 'jsr:@std/assert@1';
import { describeCoachAppAction, parseCoachAppAction } from './coachAppAction.ts';

const today = '2026-12-10';
const parse = (input: Record<string, unknown>) => parseCoachAppAction(input, today);
const id = '12345678-1234-1234-1234-123456789abc';

Deno.test('Drona weight displays the supplied units and stores kilograms on the local day', () => {
  assertEquals(parse({ action: 'log_weight', value: 176.4, unit: 'lbs' }), {
    kind: 'log_weight', value: 80.01, display: '176.4 lbs', day: today,
  });
  assertEquals(parse({ action: 'log_weight', value: 75 }), null);
  assertEquals(parse({ action: 'log_weight', value: 5, unit: 'kg' }), null);
  assertEquals(parse({ action: 'log_weight', value: 75, unit: 'kg', date: '2026-12-11' }), null);
});

Deno.test('Drona validates the actual day and each input before it can be applied', () => {
  assertEquals(parse({ action: 'log_sleep', date: '2026-02-30', minutes: 420 }), null);
  assertEquals(parse({ action: 'log_sleep', minutes: 420, quality: 6 }), null);
  assertEquals(parse({ action: 'log_sleep', minutes: 435, days_ago: 1 }), {
    kind: 'log_sleep', minutes: 435, day: '2026-12-09',
  });
  assertEquals(parse({ action: 'log_sleep', minutes: 420, date: today, days_ago: 1 }), null);
  assertEquals(parse({ action: 'log_sleep', minutes: 420 }), { kind: 'log_sleep', minutes: 420, day: today });
  assertEquals(parse({ action: 'log_measurement', site: 'waist', value: 30, unit: 'in' }), {
    kind: 'log_measurement', site: 'waist', cm: 76.2, display: '30 in', day: today,
  });
  assertEquals(parse({ action: 'set_day_targets', calories: 2200, protein_g: 140 }), null);
});

Deno.test('Drona accepts only app routes and binds item actions to a valid ID', () => {
  assertEquals(parse({ action: 'open_screen', screen: 'https://example.com' }), null);
  assertEquals(parse({ action: 'open_screen', screen: 'constructor' }), null);
  assertEquals(parse({ action: 'delete_routine', id: 'Upper A' }), null);
  const action = parse({ action: 'delete_routine', id });
  assertEquals(action, { kind: 'delete_routine', id });
  assertEquals(action && describeCoachAppAction(action, 'Upper A').destructive, true);
});

Deno.test('device cards accept only known operations and specific purchase and camera choices', () => {
  const device = (input: Record<string, unknown>) => parse({ action: 'device_action', ...input });
  assertEquals(device({ operation: 'constructor' }), null);
  assertEquals(device({ operation: 'buy_plan', plan: 'external' }), null);
  assertEquals(device({ operation: 'buy_plan', plan: 'pro', period: 'lifetime' }), null);
  assertEquals(device({ operation: 'buy_plan', period: 'lifetime' }),
    { kind: 'device_action', device: { operation: 'buy_plan', plan: 'connect', period: 'lifetime' } });
  assertEquals(device({ operation: 'meal_camera', meal: 'any' }), null);
  assertEquals(device({ operation: 'form_camera', id: 'bench press', exercise_name: 'Bench Press' }), null);
  assertEquals(device({ operation: 'form_camera', id, exercise_name: 'Bench Press' }), {
    kind: 'device_action', device: { operation: 'form_camera', exerciseId: id, exerciseName: 'Bench Press' },
  });
  assertEquals(device({ operation: 'update_account_name', first_name: '  Avery ' }), {
    kind: 'device_action', device: { operation: 'update_account_name', firstName: 'Avery' },
  });
  assertEquals(device({ operation: 'update_account_name', first_name: '' }), null);
});
