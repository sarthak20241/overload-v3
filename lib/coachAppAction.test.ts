import { assertEquals } from 'jsr:@std/assert@1';
import { describeCoachAppAction, parseCoachAppAction, planChatRoute, readPlanChatParams } from './coachAppAction.ts';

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

Deno.test('Goal & Plan cards: the plan chat carries the request, delete binds to a real program', () => {
  assertEquals(parse({ action: 'plan_chat', request: '  Make phase 2 six weeks  ' }),
    { kind: 'plan_chat', request: 'Make phase 2 six weeks', newGoal: false });
  assertEquals(parse({ action: 'plan_chat', new_goal: true }), { kind: 'plan_chat', request: '', newGoal: true });
  assertEquals(parse({ action: 'plan_chat' }), null);
  assertEquals(parse({ action: 'plan_chat', request: 'x'.repeat(501) }), null);
  assertEquals(parse({ action: 'plan_chat', request: 'Cut', new_goal: 'yes' }), null);
  assertEquals(parse({ action: 'delete_program' }), { kind: 'delete_program' });
  assertEquals(parse({ action: 'delete_program', id }), { kind: 'delete_program', id });
  assertEquals(parse({ action: 'delete_program', id: 'Cut to 76' }), null);
  const del = parse({ action: 'delete_program' });
  assertEquals(del && describeCoachAppAction(del, 'Cut to 76').destructive, true);
  const chat = parse({ action: 'plan_chat', request: 'Add a fuel day on Saturday' });
  assertEquals(chat && describeCoachAppAction(chat).destructive, undefined);
});

Deno.test('the plan chat card opens the Goal screen with the request typed, and reads it back once', () => {
  const change = planChatRoute({ kind: 'plan_chat', request: 'Make phase 2 six weeks & add cardio', newGoal: false });
  assertEquals(change, '/goal-plan?drona=chat&ask=Make%20phase%202%20six%20weeks%20%26%20add%20cardio');
  assertEquals(planChatRoute({ kind: 'plan_chat', request: '', newGoal: true }), '/goal-plan?drona=chat&fresh=1');
  assertEquals(readPlanChatParams({ drona: 'chat', ask: 'Make phase 2 six weeks & add cardio' }),
    { draft: 'Make phase 2 six weeks & add cardio', fresh: false });
  assertEquals(readPlanChatParams({ drona: 'chat', fresh: '1' }), { draft: undefined, fresh: true });
  assertEquals(readPlanChatParams({ drona: 'chat', ask: 'Lose 5 kg by June', fresh: '1' }), { draft: 'Lose 5 kg by June', fresh: true });
  assertEquals(readPlanChatParams({ drona: 'calories', ask: 'x' }), null);
  assertEquals(readPlanChatParams({ drona: 'chat', ask: 'x'.repeat(501) }), { draft: undefined, fresh: false });
});

Deno.test('Drona steps card: a whole count for today or an earlier day', () => {
  assertEquals(parse({ action: 'log_steps', steps: 10000 }), { kind: 'log_steps', steps: 10000, day: today });
  assertEquals(parse({ action: 'log_steps', steps: 7500, days_ago: 1 }), { kind: 'log_steps', steps: 7500, day: '2026-12-09' });
  assertEquals(parse({ action: 'log_steps', steps: 0 }), null);
  assertEquals(parse({ action: 'log_steps', steps: 7500.5 }), null);
  assertEquals(parse({ action: 'log_steps', steps: 250000 }), null);
  assertEquals(parse({ action: 'log_steps', value: 10000 }), null);
  assertEquals(parse({ action: 'log_steps', steps: 10000, date: '2026-12-11' }), null);
  assertEquals(describeCoachAppAction({ kind: 'log_steps', steps: 10500, day: today }), {
    title: 'Log steps', detail: `10,500 steps · ${today}`, button: 'Save steps',
  });
});

Deno.test('Drona steps card names the count it replaces', () => {
  assertEquals(describeCoachAppAction({ kind: 'log_steps', steps: 8000, day: today }, 'Replaces 10,501 from your phone, kept over later syncs').detail,
    `8,000 steps · ${today} · Replaces 10,501 from your phone, kept over later syncs`);
});
