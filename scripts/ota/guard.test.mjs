// node --test scripts/ota/guard.test.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { REQUIRED_ENV, buildBaseline, changedDeps, envProblems, hasNativeCode, lastPublishedCommit, lastUpdateGroup, mergeEnv, nativePathChanges, parseDotenv, serverChanges } from './guard.mjs';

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

test('last published commit: the first commit in update:view, whatever the wrapper', () => {
  assert.equal(lastPublishedCommit([{ updates: [{ gitCommitHash: 'deadbeef' }] }]), 'deadbeef');
  assert.equal(lastPublishedCommit([]), null);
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

// The real output shapes of eas-cli 28.3.0, 2026-12-12. The list has no commit;
// only update:view has it.
const updateList = (over = {}) => ({
  name: 'production',
  id: '019e5fcb-2661-73a7-bd87-3bb41578fbef',
  currentPage: [{
    branch: 'production',
    message: '"Same form clips share one file (#518)" (2 minutes ago by someone)',
    runtimeVersion: '1.0.7',
    isRollBackToEmbedded: false,
    group: 'e705b254-abae-436a-a012-f7ed10cb7603',
    platforms: 'android, ios',
    ...over,
  }],
});
const emptyList = { name: 'production', id: 'N/A', currentPage: [] };
const updateView = (gitCommitHash) => ['ios', 'android'].map((platform) => ({
  id: `01a26a5c-409f-73f1-af74-${platform}`,
  createdAt: '2026-12-12T13:06:00.479Z',
  group: 'e705b254-abae-436a-a012-f7ed10cb7603',
  branch: 'production',
  message: 'Same form clips share one file (#518)',
  runtimeVersion: '1.0.7',
  platform,
  isRollBackToEmbedded: false,
  ...(gitCommitHash === undefined ? {} : { gitCommitHash }),
}));

test('last published commit: the list gives the group, the view gives the commit', () => {
  assert.equal(lastPublishedCommit(updateList()), null);
  assert.deepEqual(lastUpdateGroup(updateList()), { group: 'e705b254-abae-436a-a012-f7ed10cb7603', rollback: false });
  assert.equal(lastUpdateGroup(emptyList), null);
  assert.throws(() => lastUpdateGroup([]));
  assert.equal(lastPublishedCommit(updateView('b55ae818b856d3806d10ed001cc3fe09cbc40c0e')), 'b55ae818b856d3806d10ed001cc3fe09cbc40c0e');
});

const here = dirname(fileURLToPath(import.meta.url));

/** The `run:` script of one named step in ota-update.yml, as GitHub runs it. */
function stepScript(name) {
  const lines = readFileSync(join(here, '../../.github/workflows/ota-update.yml'), 'utf8').split('\n');
  const at = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  assert.notEqual(at, -1, `no step "${name}"`);
  const run = lines.findIndex((l, i) => i > at && /^ {8}run: \|$/.test(l));
  const body = [];
  for (const l of lines.slice(run + 1)) {
    if (l.trim() && !l.startsWith(' '.repeat(10))) break;
    body.push(l.slice(10));
  }
  return body.join('\n');
}

/**
 * Runs the server-change step in a small repo: `published` (the last update),
 * `held` (a server change, held back), `head` (an app-only push after it).
 * A fake eas prints `list` and `view(commits)`.
 */
function runServerStep({ list = updateList(), view = (c) => updateView(c.published), before = 'held', sha = 'head' }) {
  const root = mkdtempSync(join(tmpdir(), 'ota-step-'));
  const repo = join(root, 'repo');
  const bin = join(root, 'bin');
  mkdirSync(join(repo, 'scripts/ota'), { recursive: true });
  mkdirSync(bin);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' }).trim();
  const commit = (file, text) => {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), text);
    git('add', '-A');
    git('commit', '-qm', file);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q');
  copyFileSync(join(here, 'guard.mjs'), join(repo, 'scripts/ota/guard.mjs'));
  const commits = { published: commit('app.json', '{"expo":{"version":"1.0.7"}}') };
  commits.appOnly = commit('lib/a.ts', '1');
  commits.held = commit('supabase/functions/ai-coach/index.ts', '1');
  commits.head = commit('lib/a.ts', '2');

  writeFileSync(join(root, 'list.json'), typeof list === 'string' ? list : JSON.stringify(list));
  writeFileSync(join(root, 'view.json'), JSON.stringify(view(commits)));
  writeFileSync(join(bin, 'eas'), `#!/bin/sh\necho "$*" >> "${root}/calls"\ncase "$1" in\n  update:list) cat "${root}/list.json";;\n  update:view) cat "${root}/view.json";;\n  *) exit 9;;\nesac\n`);
  chmodSync(join(bin, 'eas'), 0o755);
  writeFileSync(join(root, 'step.sh'), stepScript('No server change since the last published update'));
  // No -e here: the step must stop on an error by itself, whatever shell flags GitHub uses.
  const r = spawnSync('bash', [join(root, 'step.sh')], {
    cwd: repo, encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, BEFORE: commits[before], GITHUB_SHA: commits[sha] },
  });
  return { status: r.status, out: r.stdout + r.stderr, commits, calls: readFileSync(join(root, 'calls'), 'utf8') };
}

test('a held-back server change stays held back on the next app-only push', () => {
  const r = runServerStep({});
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /Server change not yet published with the app/);
  assert.match(r.out, new RegExp(`Comparing with ${r.commits.published}`));
});

test('no server change since the last update: the push may publish', () => {
  const r = runServerStep({ before: 'published', sha: 'appOnly' });
  assert.equal(r.status, 0, r.out);
  // Updates of an older app version share the branch (published by hand).
  assert.match(r.calls, /update:list .*--runtime-version 1\.0\.7/);
});

test('a last update that cannot be read stops the push, never compares with the previous one', () => {
  for (const [why, opts, title] of [
    ['no update of this version yet', { list: emptyList }, /No published update to compare with/],
    ['list is not JSON', { list: 'oops' }, /Unreadable update list/],
    ['list is empty text', { list: '' }, /Unreadable update list/],
    ['list without a group', { list: updateList({ group: undefined }) }, /Unreadable update list/],
    ['last update is a rollback', { list: updateList({ isRollBackToEmbedded: true }) }, /Last update is a rollback/],
    ['update without a commit', { view: () => updateView() }, /No commit on the last update/],
    ['commit not in this clone', { view: () => updateView('0123456789abcdef0123456789abcdef01234567') }, /Published commit not in history/],
  ]) {
    const r = runServerStep({ before: 'published', sha: 'appOnly', ...opts });
    assert.equal(r.status, 1, `${why}: ${r.out}`);
    assert.match(r.out, title, why);
    assert.doesNotMatch(r.out, /Comparing with/, why);
  }
});
