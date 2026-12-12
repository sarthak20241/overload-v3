// node --test scripts/ota/guard.test.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { REQUIRED_ENV, buildBaseline, changedDeps, envProblems, hasNativeCode, lastPublishedCommit, mergeEnv, nativePathChanges, parseDotenv, serverChanges } from './guard.mjs';

test('native paths need a store build; app code does not', () => {
  assert.deepEqual(nativePathChanges(['app/(app)/index.tsx', 'app.json', 'plugins/x.js', 'lib/a.ts', 'modules/m/index.ts', 'targets/widget/Parts.swift']), ['app.json', 'plugins/x.js', 'modules/m/index.ts', 'targets/widget/Parts.swift']);
});

test('server changes are functions and migrations only', () => {
  assert.deepEqual(serverChanges(['supabase/functions/ai-coach/index.ts', 'supabase/migrations/1.sql', 'supabase/config.toml', 'lib/x.ts']), ['supabase/functions/ai-coach/index.ts', 'supabase/migrations/1.sql']);
});

test('changed dependencies: added, removed and bumped', () => {
  assert.deepEqual(changedDeps({ dependencies: { a: '1', b: '1' } }, { dependencies: { a: '2', c: '1' }, devDependencies: { b: '1' } }), ['a', 'c']);
});

test('a package with ios/, android/, a podspec or an expo module config is native', () => {
  const root = mkdtempSync(join(tmpdir(), 'ota-'));
  for (const [name, file] of [['js', 'index.js'], ['pod', 'x.podspec'], ['mod', 'expo-module.config.json']]) {
    mkdirSync(join(root, name));
    writeFileSync(join(root, name, file), '');
  }
  mkdirSync(join(root, 'and', 'android'), { recursive: true });
  assert.equal(hasNativeCode(join(root, 'js')), false);
  assert.equal(hasNativeCode(join(root, 'pod')), true);
  assert.equal(hasNativeCode(join(root, 'mod')), true);
  assert.equal(hasNativeCode(join(root, 'and')), true);
  assert.equal(hasNativeCode(join(root, 'missing')), false);
});

test('env: every required key present, no dev switch', () => {
  const ok = Object.fromEntries(REQUIRED_ENV.map((k) => [k, 'x']));
  assert.deepEqual(envProblems(ok), []);
  assert.deepEqual(envProblems({ ...ok, EXPO_PUBLIC_SUPABASE_URL: ' ' }), ['EXPO_PUBLIC_SUPABASE_URL is empty']);
  assert.deepEqual(envProblems({ ...ok, EXPO_PUBLIC_VOICE_DEV: '1' }), ['EXPO_PUBLIC_VOICE_DEV is set (development only)']);
});

test('dotenv: quotes, export and comments', () => {
  assert.deepEqual(parseDotenv('# c\nA=1\nexport B="two"\nC=\'3\'\nnot a line'), { A: '1', B: 'two', C: '3' });
});

test('last published commit: the newest update in the list, whatever the wrapper', () => {
  const list = { currentPage: [{ group: 'g1', gitCommitHash: 'abc1234def', platform: 'ios' }, { gitCommitHash: '0000000aaaa' }] };
  assert.equal(lastPublishedCommit(list), 'abc1234def');
  assert.equal(lastPublishedCommit([{ updates: [{ gitCommitHash: 'deadbeef' }] }]), 'deadbeef');
  assert.equal(lastPublishedCommit({ currentPage: [] }), null);
  assert.equal(lastPublishedCommit({ gitCommitHash: 'not a sha' }), null);
});

test('env merge: an empty process value never hides one from a file', () => {
  assert.deepEqual(mergeEnv([{ A: 'file', B: 'one' }, { B: 'two' }], { A: '', C: 'proc' }), { A: 'file', B: 'two', C: 'proc' });
});

test('build baseline: the oldest finished production build of this version, across both platforms', () => {
  const b = (platform, appVersion, createdAt, gitCommitHash, status = 'FINISHED') => ({ platform, appVersion, createdAt, gitCommitHash, status });
  const builds = [
    b('IOS', '1.0.6', '2026-11-30T10:00:00Z', 'ios2'),
    b('IOS', '1.0.6', '2026-11-29T12:00:00Z', 'ios1'),
    b('ANDROID', '1.0.6', '2026-11-29T13:00:00Z', 'and1'),
    b('ANDROID', '1.0.5', '2026-11-01T00:00:00Z', 'old'),
    b('ANDROID', '1.0.6', '2026-11-28T00:00:00Z', 'errored', 'ERRORED'),
  ];
  assert.equal(buildBaseline(builds, '1.0.6'), 'ios1');
  assert.equal(buildBaseline(builds.filter((x) => x.platform === 'IOS'), '1.0.6'), null);
  assert.equal(buildBaseline({}, '1.0.6'), null);
  assert.equal(buildBaseline([...builds, b('IOS', '1.0.6', undefined, 'nodate')], '1.0.6'), 'ios1');
  assert.equal(buildBaseline(builds.filter((x) => x.platform === 'ANDROID'), '1.0.6'), null);
});
