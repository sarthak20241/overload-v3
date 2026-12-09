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
//     Fails when the change also touches supabase/functions or migrations:
//     those go live separately (deploy:yes / Run workflow), so the app must
//     not reach phones first. Publish it by hand once the server is live.
//   node scripts/ota/guard.mjs env <dotenv-file>
//     Fails when a key the app needs is empty, or a dev-only switch is set.
//
// Pure helpers are exported for scripts/ota/guard.test.mjs.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Paths whose change needs a new store build, not an OTA. */
export const NATIVE_PATHS = [
  /^ios\//, /^android\//, /^plugins\//, /^modules\//, /^patches\//,
  /^app\.json$/, /^app\.config\.(js|ts)$/, /^eas\.json$/, /^google-services\.json$/, /^GoogleService-Info\.plist$/,
];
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

export function envProblems(env) {
  const missing = REQUIRED_ENV.filter((k) => !(env[k] ?? '').trim());
  const dev = DEV_ONLY_ENV.filter((k) => (env[k] ?? '').trim());
  return [
    ...missing.map((k) => `${k} is empty`),
    ...dev.map((k) => `${k} is set (development only)`),
  ];
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const changedFiles = (from, to) => git('diff', '--name-only', `${from}`, `${to}`).split('\n').filter(Boolean);
const fail = (title, lines) => {
  console.log(`::error title=${title}::${lines.join('; ')}`);
  for (const l of lines) console.log(`  - ${l}`);
  process.exit(1);
};

function main([mode, a, b]) {
  if (mode === 'native') {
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
    const hits = serverChanges(changedFiles(a, b));
    if (hits.length) fail('Server change in the same push', [`${hits.length} server file(s) changed, e.g. ${hits[0]}. Deploy them, then run this workflow by hand.`]);
    console.log('No server change in this push.');
  } else if (mode === 'env') {
    const fromFile = a && existsSync(a) ? parseDotenv(readFileSync(a, 'utf8')) : {};
    const problems = envProblems({ ...fromFile, ...process.env });
    if (problems.length) fail('Production keys missing', problems);
    console.log('All production keys present.');
  } else {
    console.error('usage: guard.mjs native <ref> | server <from> <to> | env <file>');
    process.exit(2);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv.slice(2));
