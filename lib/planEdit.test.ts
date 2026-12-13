// deno test --allow-all lib/planEdit.test.ts
// The plan reveal's Drona chat: what is sent, how each failure reads, and that
// a change never leaves the person with a broken plan.
import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import {
  PLAN_EDIT_DONE_FALLBACK,
  PLAN_EDIT_FREE_PER_FLOW,
  PLAN_EDIT_MAX_CHARS,
  planEditGate,
  planEditLeftCopy,
  planEditSignUpCopy,
  PlanEditError,
  planEditFailureCopy,
  shortReply,
  withAnswerTarget,
  planChange,
  planEditFailureFor,
  withEditedMacros,
  requestPlanEdit,
} from './planEdit.ts';

const base = { deviceId: 'dev-1', intake: { goal: 'fat_loss', frequency: 4 }, supabaseUrl: 'https://x.supabase.co', anonKey: 'anon' };
const program = { title: 'Lean Cut', rationale: 'r', phases: [] };

function fakeFetch(status: number, body: unknown, seen: { url?: string; init?: RequestInit }[] = []) {
  return ((url: string, init: RequestInit) => {
    seen.push({ url, init });
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  }) as unknown as typeof fetch;
}

Deno.test('sends the onboarding_edit mode with the program and the change, no Authorization', async () => {
  const seen: { url?: string; init?: RequestInit }[] = [];
  const out = await requestPlanEdit({
    ...base,
    program: program as never,
    change: '  no running  ',
    fetchImpl: fakeFetch(200, { program: { name: 'generate_program', input: { title: 'New' } }, reply: 'Swapped the runs for bike rides.' }, seen),
  });
  assertEquals(out, { program: { title: 'New' }, reply: 'Swapped the runs for bike rides.', daysPerWeek: null, macros: null });
  assertEquals(seen[0].url, 'https://x.supabase.co/functions/v1/ai-coach');
  const sent = JSON.parse(String(seen[0].init!.body));
  assertEquals(sent.mode, 'onboarding_edit');
  assertEquals(sent.change, 'no running');
  assertEquals(sent.program.title, 'Lean Cut');
  assertEquals(sent.device_id, 'dev-1');
  assertEquals('Authorization' in (seen[0].init!.headers as Record<string, string>), false);
});

Deno.test('the change is cut to the server cap; an empty change is never sent', async () => {
  const seen: { url?: string; init?: RequestInit }[] = [];
  await requestPlanEdit({ ...base, program: null, change: 'a'.repeat(900), fetchImpl: fakeFetch(200, { program: { name: 'generate_program', input: {} } }, seen) });
  assertEquals(JSON.parse(String(seen[0].init!.body)).change.length, PLAN_EDIT_MAX_CHARS);
  assertEquals(PLAN_EDIT_MAX_CHARS, 300); // supabase/functions/ai-coach/anonOnboarding.ts ANON_EDIT_MAX_CHARS
  const none: unknown[] = [];
  await assertRejects(() => requestPlanEdit({ ...base, program: null, change: '   ', fetchImpl: fakeFetch(200, {}, none as never) }), PlanEditError);
  assertEquals(none.length, 0);
});

Deno.test('no words from Drona: a plain done line', async () => {
  const out = await requestPlanEdit({ ...base, program: null, change: 'x', fetchImpl: fakeFetch(200, { program: { name: 'generate_program', input: {} }, reply: null }) });
  assertEquals(out.reply, PLAN_EDIT_DONE_FALLBACK);
});

Deno.test('each failure has its own kind and words', async () => {
  for (const [status, kind] of [[429, 'limit'], [403, 'off'], [502, 'failed'], [400, 'failed']] as const) {
    assertEquals(planEditFailureFor(status), kind);
    const e = await assertRejects(() => requestPlanEdit({ ...base, program: null, change: 'x', fetchImpl: fakeFetch(status, { error: 'e' }) }), PlanEditError);
    assertEquals(e.kind, kind);
  }
  // 200 without a program is a failure too: the plan on screen stays.
  const e = await assertRejects(() => requestPlanEdit({ ...base, program: null, change: 'x', fetchImpl: fakeFetch(200, { program: null }) }), PlanEditError);
  assertEquals(e.kind, 'failed');
  // A network error.
  const net = await assertRejects(() => requestPlanEdit({ ...base, program: null, change: 'x', fetchImpl: (() => Promise.reject(new Error('offline'))) as never }), PlanEditError);
  assertEquals(net.kind, 'failed');
  // The words: the limit and the switch point to the Goal screen, a failure says the plan is unchanged.
  assertEquals(planEditFailureCopy('limit').includes('Goal screen'), true);
  assertEquals(planEditFailureCopy('off').includes('Goal screen'), true);
  assertEquals(planEditFailureCopy('failed').includes('Your plan is the same'), true);
});

Deno.test('10 changes per onboarding run, then Drona asks to sign up', () => {
  assertEquals(PLAN_EDIT_FREE_PER_FLOW, 10);
  assertEquals(planEditGate({ editsDone: 0, serverLimit: false }), 'open');
  assertEquals(planEditGate({ editsDone: 9, serverLimit: false }), 'open');
  assertEquals(planEditGate({ editsDone: 10, serverLimit: false }), 'sign_up');
  // The server's own cap (429) asks the same way, even before 10.
  assertEquals(planEditGate({ editsDone: 1, serverLimit: true }), 'sign_up');
});

Deno.test('changes left: said only near the end (3 left or fewer), never below 0', () => {
  for (const done of [0, 1, 5, 6]) assertEquals(planEditLeftCopy(done), null);
  assertEquals(planEditLeftCopy(7), '3 more changes before you sign up');
  assertEquals(planEditLeftCopy(8), '2 more changes before you sign up');
  assertEquals(planEditLeftCopy(9), '1 more change before you sign up');
  assertEquals(planEditLeftCopy(10), null);
  assertEquals(planEditLeftCopy(14), null);
});

Deno.test('earlier changes ride with the request, so Drona keeps them', async () => {
  const seen: { url?: string; init?: RequestInit }[] = [];
  await requestPlanEdit({
    ...base,
    program: program as never,
    change: 'more cardio',
    history: ['no running', 'shorter phases'],
    fetchImpl: fakeFetch(200, { program: { name: 'generate_program', input: { title: 'New' } }, reply: 'ok' }, seen),
  });
  assertEquals(JSON.parse(String(seen[0].init!.body)).history, ['no running', 'shorter phases']);
});

Deno.test('the sign-up ask: a new visitor signs up, a signed-in person saves', () => {
  const fresh = planEditSignUpCopy(true);
  const signedIn = planEditSignUpCopy(false);
  assertEquals(fresh.button, 'Save my plan and sign up');
  assertEquals(signedIn.button, 'Start my plan');
  for (const c of [fresh, signedIn]) {
    assertEquals(c.text.includes('Goal screen'), true);
    assertEquals(/—/.test(c.text), false);
  }
  // A 429 is the same ask now, not a dead end.
  assertEquals(planEditFailureCopy('limit').includes('sign'), true);
});

// Only this phone's own limits mean "out of changes". A busy address, too many
// failed tries or the day's total is not the visitor's doing: they get a
// "try later" line, not the sign-up ask.
Deno.test('a 429 is the sign-up ask only for this phone\'s own limit', async () => {
  for (const [reason, kind] of [
    ['device_day', 'limit'], ['device_life', 'limit'], [undefined, 'limit'],
    ['device_failed_day', 'busy'], ['ip_hour', 'busy'], ['ip_day', 'busy'], ['global_day', 'busy'],
  ] as const) {
    assertEquals(planEditFailureFor(429, reason), kind);
    const e = await assertRejects(() => requestPlanEdit({ ...base, program: null, change: 'x', fetchImpl: fakeFetch(429, { error: 'rate_limited', reason }) }), PlanEditError);
    assertEquals(e.kind, kind);
  }
  assertEquals(planEditFailureCopy('busy').includes('sign up'), false);
});

// The goal weight is the visitor's own answer: an edited program carries it,
// even when Drona's first build or the edit wrote another number or none.
Deno.test('an edited program keeps the visitor\'s goal weight', () => {
  const prog = { title: 'P', phases: [], target_weight_kg: 70 } as unknown as Parameters<typeof withAnswerTarget>[0];
  assertEquals(withAnswerTarget(prog, 74).target_weight_kg, 74);
  const none = { title: 'P', phases: [] } as unknown as Parameters<typeof withAnswerTarget>[0];
  assertEquals(withAnswerTarget(none, 74).target_weight_kg, 74);
  // No goal weight answered (a strength goal): the program's own value stays.
  assertEquals(withAnswerTarget(prog, null).target_weight_kg, 70);
});

// Drona's reply under the box is one short line: the first sentence only.
Deno.test('the reply under the box is its first sentence', () => {
  assertEquals(
    shortReply('I shifted the emphasis to upper body in every phase. The days, fuel numbers and phase lengths stay as they were.'),
    'I shifted the emphasis to upper body in every phase.',
  );
  assertEquals(shortReply('Done! Less running now.'), 'Done!');
  assertEquals(shortReply('No running, more rows'), 'No running, more rows');
  assertEquals(shortReply('Phase 2 is 4.5 weeks now. Rest stays.'), 'Phase 2 is 4.5 weeks now.');
  assertEquals(shortReply('   '), PLAN_EDIT_DONE_FALLBACK);
});

// ── The answers a change moves ──────────────────────────────────────────────
Deno.test('the app says what it can move, and reads new days and macros; bad ones are dropped', async () => {
  const seen: { url?: string; init?: RequestInit }[] = [];
  const body = { program: { name: 'generate_program', input: {} }, reply: 'ok' };
  const out = await requestPlanEdit({ ...base, program: null, change: 'x', fetchImpl: fakeFetch(200, { ...body, days_per_week: 5, macros: { protein: 190, fat: 60 } }, seen) });
  assertEquals(JSON.parse(String(seen[0].init!.body)).can, ['days', 'macros']);
  assertEquals([out.daysPerWeek, out.macros], [5, { protein: 190, fat: 60 }]);
  const bad = await requestPlanEdit({ ...base, program: null, change: 'x', fetchImpl: fakeFetch(200, { ...body, days_per_week: 9, macros: { protein: 'lots', fat: 60 } }) });
  assertEquals([bad.daysPerWeek, bad.macros], [null, null]);
});

Deno.test('edited macros keep the calories; carbs take the rest', () => {
  const t = { kcal: 2100, protein: 150, carb: 240, fat: 60 };
  assertEquals(withEditedMacros(t, { protein: 190, fat: 60 }), { kcal: 2100, protein: 190, carb: 200, fat: 60 });
  assertEquals(withEditedMacros(t, null), t);
  assertEquals(withEditedMacros(null, { protein: 190, fat: 60 }), null);
  assertEquals(withEditedMacros({ ...t, kcal: 1200 }, { protein: 300, fat: 60 }), { ...t, kcal: 1200 });
});

// ── Where the change shows ──────────────────────────────────────────────────
const ph = (name: string, extra: object = {}) => ({ name, duration_weeks: 4, training_directive: 'Run', diet: { calories: 2000 }, ...extra });
const three = { phases: [ph('A'), ph('B'), ph('C')] };

Deno.test('the phase on screen stays when it changed, else the first changed one shows', () => {
  const all = { phases: three.phases.map((p) => ({ ...p, training_directive: 'Bike' })) };
  assertEquals(planChange(three, all, 1), { phase: 1, parts: ['training'] });
  const last = { phases: [three.phases[0], three.phases[1], ph('C', { diet: { calories: 2300 } })] };
  assertEquals(planChange(three, last, 0), { phase: 2, parts: ['eat'] });
});

Deno.test('a new length or a new phase marks the road; nothing moved marks nothing', () => {
  const longer = { phases: [three.phases[0], ph('B', { duration_weeks: 6 }), three.phases[2]] };
  assertEquals(planChange(three, longer, 0), { phase: 1, parts: ['path'] });
  assertEquals(planChange(three, { phases: [ph('A1'), ph('A2'), ...three.phases.slice(1)] }, 2), { phase: 0, parts: ['path'] });
  assertEquals(planChange(three, structuredClone(three), 1), null);
});
