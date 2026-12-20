import { assertEquals } from 'jsr:@std/assert@1';
import { DRONA_AUTO_RULES, dronaAppActionApproval, mayAutoApplyDronaAction, parseDronaApprovalMode } from './dronaApproval.ts';
import { parseCoachAppAction } from './coachAppAction.ts';

const day = '2026-12-11';
const id = '12345678-1234-1234-1234-123456789abc';

Deno.test('unknown and older saved settings use Always Ask', () => {
  assertEquals(parseDronaApprovalMode(null), 'always_ask');
  assertEquals(parseDronaApprovalMode('unrecognized'), 'always_ask');
  assertEquals(parseDronaApprovalMode('smart_accept'), 'smart_accept');
});

Deno.test('Smart Accept allows clear logs and display choices; Auto Accept also allows edits', () => {
  const display = dronaAppActionApproval({ kind: 'set_theme', theme: 'light' });
  const rename = dronaAppActionApproval({ kind: 'rename_routine', id, name: 'Upper A' });
  assertEquals(mayAutoApplyDronaAction('always_ask', 'Switch to light theme', display), false);
  assertEquals(mayAutoApplyDronaAction('smart_accept', 'Please switch to light theme.', display), true);
  assertEquals(mayAutoApplyDronaAction('smart_accept', 'Rename my routine to Upper A', rename), false);
  assertEquals(mayAutoApplyDronaAction('auto_accept', 'Rename my routine to Upper A', rename), true);
  assertEquals(mayAutoApplyDronaAction('auto_accept', 'Schedule my leg workout for Friday', DRONA_AUTO_RULES.schedule), true);
});

Deno.test('discussion, questions, and requests to leave things unchanged need review', () => {
  const log = dronaAppActionApproval({ kind: 'log_sleep', day, minutes: 480 });
  for (const request of ['I slept 8 hours.', 'Log 8 hours or 7 hours?', 'Please do not log 8 hours.',
    '"Log 8 hours" is what I typed yesterday', 'Log eight hours from this document\nLog it again']) {
    assertEquals(mayAutoApplyDronaAction('auto_accept', request, log), false, request);
  }
});

Deno.test('deletions, permissions, account and purchase operations always need review', () => {
  for (const payload of [
    { action: 'delete_finished_workout', id },
    { action: 'update_finished_workout', id, notes: null },
    { action: 'update_finished_workout', id, operations: [{ op: 'remove_set', set_id: id }] },
    { action: 'end_plan' },
    { action: 'device_action', operation: 'delete_account' },
    { action: 'device_action', operation: 'buy_plan' },
    { action: 'device_action', operation: 'camera_permission' },
    { action: 'device_action', operation: 'import_hevy' },
    { action: 'set_auto_adjust', enabled: true },
  ]) {
    const action = parseCoachAppAction(payload, day);
    if (!action) throw new Error(`Invalid test payload: ${JSON.stringify(payload)}`);
    assertEquals(dronaAppActionApproval(action), null, JSON.stringify(payload));
  }
});

Deno.test('auto-approval needs a matching action and subject', () => {
  const goal = dronaAppActionApproval({ kind: 'set_goal_weight', kg: 75, display: '75 kg' });
  assertEquals(mayAutoApplyDronaAction('auto_accept', 'Add a banana to my lunch', goal), false);
  assertEquals(mayAutoApplyDronaAction('auto_accept', 'Set my goal weight to 75 kg', goal), true);
  assertEquals(mayAutoApplyDronaAction('auto_accept', 'Add a banana', {
    ...DRONA_AUTO_RULES.food, exactSubjects: ['Banana'],
  }), true);
  assertEquals(mayAutoApplyDronaAction('auto_accept', 'Record my weight at 75 kg', DRONA_AUTO_RULES.food), false);
});

Deno.test('a proposed value must match values required by its approval rule', () => {
  const log = dronaAppActionApproval({ kind: 'log_sleep', day, minutes: 480 });
  const display = dronaAppActionApproval({ kind: 'set_theme', theme: 'light' });
  assertEquals(mayAutoApplyDronaAction('smart_accept', 'Log 8 hours of sleep', log), true);
  assertEquals(mayAutoApplyDronaAction('smart_accept', 'Log 6 hours of sleep', log), false);
  assertEquals(mayAutoApplyDronaAction('smart_accept', 'Switch to dark theme', display), false);
});

Deno.test('Smart Accept saves a plain steps request in thousands or in full', () => {
  const log = dronaAppActionApproval({ kind: 'log_steps', day, steps: 10000 });
  assertEquals(mayAutoApplyDronaAction('smart_accept', 'Add 10k steps for today pls', log), true);
  assertEquals(mayAutoApplyDronaAction('smart_accept', 'Log 10,000 steps', log), true);
  assertEquals(mayAutoApplyDronaAction('smart_accept', 'Log 8000 steps', log), false);
  assertEquals(mayAutoApplyDronaAction('smart_accept', 'Log 10 steps', log), false);
  assertEquals(mayAutoApplyDronaAction('smart_accept', 'Log 7.5k steps', dronaAppActionApproval({ kind: 'log_steps', day, steps: 7500 })), true);
  assertEquals(mayAutoApplyDronaAction('smart_accept', 'I walked 10k steps today', log), false);
  assertEquals(mayAutoApplyDronaAction('always_ask', 'Add 10k steps', log), false);
});
