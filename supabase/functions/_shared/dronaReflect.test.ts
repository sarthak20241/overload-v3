// deno test --allow-all supabase/functions/_shared/dronaReflect.test.ts
//
// Drona's nightly think: what the model is shown, and the safety lines code
// holds on what it answers. The notes below are the owner's real ones from
// 2026-12-08 to 12-10 (the push/pull mix-up), trimmed.

import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { MAX_ACTIONS, readReflectCalls, reflect, reflectMessage, reflectSystem } from './dronaReflect.ts';
import type { MemoryRow } from './dronaMemory.ts';

const NOTES: MemoryRow[] = [
  { category: 'equipment', key: 'home equipment', value: 'Has 2x5kg dumbbells, 2x1kg dumbbells, a flat bench and a mat.', kind: 'lasting', expires_on: null, updated_at: '2026-12-08T01:13:11Z', status: 'active' },
  { category: 'schedule', key: 'split rotation', value: 'Push Dec 7 (Bevel), Pull Dec 9, then Legs Dec 10.', kind: 'lasting', expires_on: null, updated_at: '2026-12-09T00:10:30Z', status: 'active' },
  { category: 'injury', key: 'left knee', value: 'Left knee hurts on deep squats.', kind: 'lasting', expires_on: null, updated_at: '2026-11-01T00:00:00Z', status: 'active' },
  { category: 'constraint', key: 'session length', value: 'Sessions under 30 minutes.', kind: 'lasting', expires_on: null, updated_at: '2026-12-01T00:00:00Z', status: 'active' },
];

const use = (name: string, input: Record<string, unknown>) => ({ type: 'tool_use', id: name, name, input });

Deno.test('the message shows each note with its kind and dates, the chat, and the logged workouts', () => {
  const msg = reflectMessage({
    today: '2026-12-11',
    memory: [{ ...NOTES[1], kind: 'event', expires_on: '2026-12-10' }],
    forgotten: [{ category: 'diet', key: 'keto', value: 'Eats keto.', status: 'dismissed' }],
    turns: [{ at: '2026-12-08T01:19:29Z', user: 'So yesterday i did push workouts using bevel app.', drona: 'x'.repeat(2000) }],
    workouts: [{ day: '2026-12-09', name: 'Pull' }, { day: '2026-12-06', name: 'Run', source: 'healthkit' }],
  });
  assertStringIncludes(msg, 'schedule / split rotation: Push Dec 7 (Bevel), Pull Dec 9, then Legs Dec 10. (event, until 2026-12-10, noted 2026-12-09)');
  assertStringIncludes(msg, '<asked_to_forget>\n- diet / keto: Eats keto.');
  assertStringIncludes(msg, 'Person: So yesterday i did push workouts using bevel app.');
  assertStringIncludes(msg, '- 2026-12-09 Pull\n- 2026-12-06 Run (from healthkit)');
  // A long reply is cut, so one chat cannot fill the call.
  assert(!msg.includes('x'.repeat(600)));
  assertStringIncludes(reflectSystem('2026-12-11'), 'Today is 2026-12-11');
});

Deno.test('I have a gym now: a save that replaces the 5 kg note is kept, with its replacement', () => {
  const actions = readReflectCalls([
    { type: 'text', text: 'Updating.' },
    use('save_note', {
      category: 'equipment', key: 'Gym  Access', value: 'Trains in a full gym now.', kind: 'lasting',
      replaces_key: 'home equipment', replaces_category: 'equipment',
    }),
    // Ending it again is a repeat: the save already ends it.
    use('end_note', { category: 'equipment', key: 'home equipment', why: 'gym now' }),
    use('end_note', { category: 'schedule', key: 'split rotation', why: 'Pull and Legs are logged' }),
  ], NOTES);
  assertEquals(actions, [
    { type: 'save', category: 'equipment', key: 'gym access', value: 'Trains in a full gym now.', kind: 'lasting', replaces_key: 'home equipment', replaces_category: 'equipment' },
    { type: 'end', category: 'schedule', key: 'split rotation', why: 'Pull and Legs are logged' },
  ]);
});

Deno.test('safety lines: no ending a note that is not there, no ending an injury alone, no bad kinds', () => {
  const actions = readReflectCalls([
    use('end_note', { category: 'equipment', key: 'barbell', why: 'gone' }), // not a note
    use('end_note', { category: 'injury', key: 'left knee', why: 'not mentioned lately' }), // safety: never alone
    use('end_note', { category: 'constraint', key: 'session length', why: 'old' }), // a constraint too
    use('save_note', { category: 'goal_context', key: 'x', value: 'y', kind: 'forever' }), // bad kind
    use('save_note', { category: 'mood', key: 'x', value: 'y', kind: 'event' }), // bad category
    use('save_note', { category: 'other', key: 'x', value: '', kind: 'event' }), // empty
    // An equipment note cannot replace an injury note.
    use('save_note', { category: 'equipment', key: 'knee sleeve', value: 'Has a knee sleeve.', kind: 'lasting', replaces_key: 'left knee' }),
    // Rewriting the injury note in place at night is dropped.
    use('save_note', { category: 'injury', key: 'left knee', value: 'Knee is fine, squat deep.', kind: 'lasting' }),
    // The injury is over in their words: a new injury note replaces it.
    use('save_note', { category: 'injury', key: 'left knee healed', value: 'Left knee is fine again since Dec 10.', kind: 'lasting', replaces_key: 'left knee', replaces_category: 'injury' }),
  ], NOTES);
  assertEquals(actions.map((a) => a.type === 'save' ? `${a.key} replaces ${a.replaces_key ?? '-'}` : `end ${a.key}`), [
    'knee sleeve replaces -',
    'left knee healed replaces left knee',
  ]);
});

Deno.test(`at most ${MAX_ACTIONS} changes in one night`, () => {
  const many = Array.from({ length: 20 }, (_, i) => use('save_note', { category: 'other', key: `note ${i}`, value: 'v', kind: 'event' }));
  assertEquals(readReflectCalls(many, NOTES).length, MAX_ACTIONS);
});

Deno.test('reflect: saves land before ends, results counted, usage logged; no chat means no call', async () => {
  const order: string[] = [];
  let calls = 0;
  let body: Record<string, unknown> = {};
  const fetchFn = ((_url: string, init: RequestInit) => {
    calls += 1;
    body = JSON.parse(String(init.body));
    return Promise.resolve(new Response(JSON.stringify({
      content: [
        use('end_note', { category: 'schedule', key: 'split rotation', why: 'logged' }),
        use('save_note', { category: 'preference', key: 'next session', value: 'Wants Legs suggested after a Pull day.', kind: 'for_now' }),
      ],
      usage: { input_tokens: 900, output_tokens: 80 },
    }), { status: 200 }));
  }) as typeof fetch;
  const usage: number[] = [];
  const deps = {
    anthropicKey: 'k', fetchFn, model: 'test-model',
    saveNote: (a: { key: string }) => { order.push(`save ${a.key}`); return Promise.resolve(true); },
    endNote: (a: { key: string }) => { order.push(`end ${a.key}`); return Promise.resolve(true); },
    logUsage: (u: { input_tokens: number }) => usage.push(u.input_tokens),
  };
  const r = await reflect({ today: '2026-12-11', memory: NOTES, turns: [{ at: '2026-12-10T10:00:00Z', user: 'Suggest legs after pull' }], workouts: [] }, deps);
  assertEquals([r.outcome, r.saved, r.ended], ['changed', 1, 1]);
  assertEquals(order, ['save next session', 'end split rotation']);
  assertEquals(usage, [900]);
  assertEquals(body.model, 'test-model');

  const none = await reflect({ today: '2026-12-11', memory: NOTES, turns: [], workouts: [] }, deps);
  assertEquals([none.outcome, calls], ['nothing', 1]);
});

Deno.test('reflect: an API failure or a failed write is "failed" (tried again tomorrow), never thrown', async () => {
  const turns = [{ at: '2026-12-10T10:00:00Z', user: 'hi there' }];
  const down = await reflect({ today: '2026-12-11', memory: NOTES, turns, workouts: [] }, {
    anthropicKey: 'k', fetchFn: (() => Promise.resolve(new Response('busy', { status: 529 }))) as typeof fetch,
    saveNote: () => Promise.resolve(true), endNote: () => Promise.resolve(true),
  });
  assertEquals([down.outcome, down.error], ['failed', 'reflect HTTP 529']);

  const writeFails = await reflect({ today: '2026-12-11', memory: NOTES, turns, workouts: [] }, {
    anthropicKey: 'k',
    fetchFn: (() => Promise.resolve(new Response(JSON.stringify({
      content: [use('save_note', { category: 'other', key: 'a', value: 'b', kind: 'event' })],
    }), { status: 200 }))) as typeof fetch,
    saveNote: () => Promise.reject(new Error('db down')), endNote: () => Promise.resolve(true),
  });
  assertEquals(writeFails.outcome, 'failed');

  const nothing = await reflect({ today: '2026-12-11', memory: NOTES, turns, workouts: [] }, {
    anthropicKey: 'k',
    fetchFn: (() => Promise.resolve(new Response(JSON.stringify({ content: [{ type: 'text', text: 'nothing' }] }), { status: 200 }))) as typeof fetch,
    saveNote: () => Promise.resolve(true), endNote: () => Promise.resolve(true),
  });
  assertEquals(nothing.outcome, 'nothing');
});

Deno.test('reflect: one write lands and one throws: counted, so the caller holds its read mark', async () => {
  const r = await reflect({ today: '2026-12-11', memory: NOTES, turns: [{ at: '2026-12-10T10:00:00Z', user: 'gym now' }], workouts: [] }, {
    anthropicKey: 'k',
    fetchFn: (() => Promise.resolve(new Response(JSON.stringify({
      content: [
        use('save_note', { category: 'equipment', key: 'gym access', value: 'Full gym.', kind: 'lasting' }),
        use('end_note', { category: 'schedule', key: 'split rotation', why: 'logged' }),
      ],
    }), { status: 200 }))) as typeof fetch,
    saveNote: () => Promise.resolve(true),
    endNote: () => Promise.reject(new Error('db down')),
  });
  assertEquals([r.outcome, r.saved, r.ended, r.errors], ['changed', 1, 0, 1]);
  assertEquals(r.error, '1 of 2 changes not written');
});
