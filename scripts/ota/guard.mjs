// Checks run before .github/workflows/ota-update.yml publishes an over-the-air
// update. An OTA replaces the JavaScript of every installed app on the same
// runtime version (app.json runtimeVersion policy "appVersion"), so it must
// never carry something only a new store build can deliver, and never ship a
// bundle missing the keys the app reads at build time.
//
//   node scripts/ota/guard.mjs native <baseline-ref>
//     Fails when something since <baseline-ref> needs a new store build: a
//     native file or config, or a dependency change whose package has native
//     code (ios/, android/, a podspec or expo-module.config.json). JS-only
//     dependency changes pass. Run after `npm ci`.
//   node scripts/ota/guard.mjs server <from-ref> <to-ref>
//     Fails when supabase/functions or migrations changed between the two:
//     those go live separately (deploy:yes / Run workflow), so the app must
//     not reach phones first. <from-ref> is the commit of the last published
//     update, so a held-back change stays held back on later pushes. Publish
//     by hand (Run workflow) once the server is live.
//   node scripts/ota/guard.mjs build-base <eas-build-list.json> <app-version>
//     Prints the commit of the oldest finished production store build of this
//     app version on either platform: phones on this version have at least
//     that native code. Fails when a platform has no such build.
//   node scripts/ota/guard.mjs last-group <eas-update-list.json>
//     Prints the group id of the newest published update. The list has no git
//     commit, so the workflow asks `eas update:view <group>` for it. Fails when
//     the list is empty or unreadable, or the newest update is a rollback.
//   node scripts/ota/guard.mjs last-published <eas-update-view.json>
//     Prints the git commit of that update. Fails when there is none, or it is
//     not in this clone. Never prints nothing: there is no safe fallback.
//   node scripts/ota/guard.mjs env <dotenv-file>...
//     Fails when a key the app needs is empty, or a dev-only switch is set.
//
// Pure helpers are exported for scripts/ota/guard.test.mjs.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Paths whose change needs a new store build, not an OTA. */
export const NATIVE_PATHS = [
  /^ios\//, /^android\//, /^plugins\//, /^modules\//, /^targets\//, /^patches\//,
  /^app\.json$/, /^app\.config\.(js|ts)$/, /^eas\.json$/, /^google-services\.json$/, /^GoogleService-Info\.plist$/,
];
/** The workflow's eas build:list --limit; a list this long may be cut off. */
export const BUILD_LIST_LIMIT = 50;
/** Keys every production bundle needs (process.env.EXPO_PUBLIC_* in the app). */
export const REQUIRED_ENV = [
  'EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY', 'EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY',
  'EXPO_PUBLIC_POSTHOG_KEY', 'EXPO_PUBLIC_POSTHOG_HOST',
  'EXPO_PUBLIC_REVENUECAT_IOS_KEY', 'EXPO_PUBLIC_REVENUECAT_ANDROID_KEY',
];
/** Local development switches that must never reach users. */
export const DEV_ONLY_ENV = ['EXPO_PUBLIC_VOICE_DEV', 'EXPO_PUBLIC_VOICE_URL', 'EXPO_PUBLIC_SPOTLIGHT_DEMO'];

export function nativePathChanges(files) {
  return files.filter((f) => NATIVE_PATHS.some((re) => re.test(f)));
}

export function serverChanges(files) {
  return files.filter((f) => /^supabase\/(functions|migrations)\//.test(f));
}

/** Package names whose spec differs between two package.json objects. */
export function changedDeps(before, after) {
  const all = (p) => ({ ...(p?.dependencies ?? {}), ...(p?.devDependencies ?? {}) });
  const a = all(before);
  const b = all(after);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((n) => a[n] !== b[n]).sort();
}

/** True when an installed package ships native code. */
export function hasNativeCode(dir) {
  if (!existsSync(dir)) return false;
  if (['ios', 'android', 'expo-module.config.json'].some((n) => existsSync(join(dir, n)))) return true;
  return readdirSync(dir).some((n) => n.endsWith('.podspec'));
}

export function parseDotenv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

/** The newest update group in `eas update:list --json` output, or null when the list is empty. Throws on any other shape. */
export function lastUpdateGroup(json) {
  const page = json?.currentPage;
  if (!Array.isArray(page)) throw new Error('eas update:list printed no currentPage');
  if (page.length === 0) return null;
  const { group, isRollBackToEmbedded } = page[0] ?? {};
  if (typeof group !== 'string' || !group) throw new Error('the newest update has no group id');
  return { group, rollback: isRollBackToEmbedded === true };
}

/** The first gitCommitHash in `eas update:view --json` output (one update per platform, same commit), or null. */
export function lastPublishedCommit(json) {
  let found = null;
  const walk = (v) => {
    if (found || v == null) return;
    if (Array.isArray(v)) return v.forEach(walk);
    if (typeof v === 'object') {
      if (typeof v.gitCommitHash === 'string' && /^[0-9a-f]{7,40}$/.test(v.gitCommitHash)) {
        found = v.gitCommitHash;
        return;
      }
      Object.values(v).forEach(walk);
    }
  };
  walk(json);
  return found;
}

/**
 * The commit every phone on `version` has: of each platform's finished builds
 * of that version, the oldest; then the older of the two platforms. Builds
 * from the eas build:list --json output. Null when a platform has none.
 */
export function buildBaseline(builds, version, platforms = ['ios', 'android']) {
  const list = Array.isArray(builds) ? builds : [];
  const picks = [];
  for (const p of platforms) {
    const mine = list
      .filter((b) => String(b?.platform ?? '').toLowerCase() === p && b?.appVersion === version
        && String(b?.status ?? '').toLowerCase() === 'finished' && typeof b?.gitCommitHash === 'string'
        && !Number.isNaN(Date.parse(b?.createdAt)))
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    if (mine.length === 0) return null;
    picks.push(mine[0]);
  }
  picks.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  return picks[0].gitCommitHash;
}

/** Files first, later ones winning; then the process env, but never an empty value over a set one. */
export function mergeEnv(files, processEnv) {
  const out = Object.assign({}, ...files);
  for (const [k, v] of Object.entries(processEnv)) if ((v ?? '').trim()) out[k] = v;
  return out;
}

export function envProblems(env) {
  const missing = REQUIRED_ENV.filter((k) => !(env[k] ?? '').trim());
  const dev = DEV_ONLY_ENV.filter((k) => (env[k] ?? '').trim());
  return [
    ...missing.map((k) => `${k} is empty`),
    ...dev.map((k) => `${k} is set (development only)`),
  ];
}

/** What to do when the last published commit cannot be told. */
const BY_HAND = 'Check that the server functions and migrations are live, then run this workflow by hand.';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const changedFiles = (from, to) => git('diff', '--name-only', `${from}`, `${to}`).split('\n').filter(Boolean);
// Errors go to stderr: several modes print a commit on stdout, which the
// workflow captures, and an error there would be swallowed with it.
const fail = (title, lines) => {
  console.error(`::error title=${title}::${lines.join('; ')}`);
  for (const l of lines) console.error(`  - ${l}`);
  process.exit(1);
};

function main([mode, a, b]) {
  if (mode === 'native') {
    if (!a) fail('No app version baseline', ['could not find the commit where app.json\'s version last changed']);
    const files = changedFiles(a, 'HEAD');
    const problems = nativePathChanges(files).map((f) => `${f} changed`);
    if (files.includes('package.json')) {
      const before = JSON.parse(git('show', `${a}:package.json`));
      const after = JSON.parse(readFileSync('package.json', 'utf8'));
      for (const name of changedDeps(before, after)) {
        if (hasNativeCode(join('node_modules', name))) problems.push(`${name} has native code and changed`);
      }
    }
    if (problems.length) fail('Needs a new store build, not an OTA', problems);
    console.log(`No native change since ${a}.`);
  } else if (mode === 'server') {
    if (!a) fail('No commit to compare with', ['no last published update']);
    const hits = serverChanges(changedFiles(a, b));
    if (hits.length) fail('Server change not yet published with the app', [`${hits.length} server file(s) changed since ${a.slice(0, 8)}, e.g. ${hits[0]}. Deploy them, then run this workflow by hand.`]);
    console.log(`No server change since ${a.slice(0, 8)}.`);
  } else if (mode === 'build-base') {
    let builds;
    try { builds = JSON.parse(readFileSync(a, 'utf8')); } catch { fail('Unreadable build list', ['eas build:list did not print JSON']); }
    // The list is capped; a full page may have cut off the oldest build.
    if (Array.isArray(builds) && builds.length >= BUILD_LIST_LIMIT) fail('Build list may be cut off', [`${builds.length} builds listed; narrow the query`]);
    const sha = buildBaseline(builds, b);
    if (!sha) {
      const seen = (Array.isArray(builds) ? builds : []).slice(0, 10)
        .map((x) => `${x?.platform}/${x?.appVersion}/${x?.status}/${String(x?.gitCommitHash ?? '').slice(0, 8)}/${x?.createdAt}`);
      fail('No store build of this version', [`no finished production build of ${b} on both iOS and Android`, `listed ${Array.isArray(builds) ? builds.length : typeof builds}: ${seen.join(', ') || 'none'}`]);
    }
    try { git('cat-file', '-e', `${sha}^{commit}`); } catch { fail('Build commit not in history', [`${sha.slice(0, 8)} is not in this clone`]); }
    console.log(sha);
  } else if (mode === 'last-group') {
    let last;
    try { last = lastUpdateGroup(JSON.parse(readFileSync(a, 'utf8'))); } catch (e) { fail('Unreadable update list', [`${e.message}. ${BY_HAND}`]); }
    if (!last) fail('No published update to compare with', [`nothing published yet for this app version. ${BY_HAND}`]);
    // Phones are back on the store build, so the rollback's own commit says nothing about them.
    if (last.rollback) fail('Last update is a rollback', [`phones run the store build's own bundle. ${BY_HAND}`]);
    console.log(last.group);
  } else if (mode === 'last-published') {
    let json;
    try { json = JSON.parse(readFileSync(a, 'utf8')); } catch { fail('Unreadable last update', [`eas update:view did not print JSON. ${BY_HAND}`]); }
    const sha = lastPublishedCommit(json);
    if (!sha) fail('No commit on the last update', [`eas update:view gave no gitCommitHash. ${BY_HAND}`]);
    try { git('cat-file', '-e', `${sha}^{commit}`); } catch { fail('Published commit not in history', [`${sha.slice(0, 8)} is not in this clone (published from a laptop?). ${BY_HAND}`]); }
    console.log(sha);
  } else if (mode === 'env') {
    const files = [a, b].filter((f) => f && existsSync(f)).map((f) => parseDotenv(readFileSync(f, 'utf8')));
    const problems = envProblems(mergeEnv(files, process.env));
    if (problems.length) fail('Production keys missing', problems);
    console.log('All production keys present.');
  } else {
    console.error('usage: guard.mjs native <ref> | server <from> <to> | build-base <list> <version> | last-group <list> | last-published <view> | env <file>...');
    process.exit(2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
