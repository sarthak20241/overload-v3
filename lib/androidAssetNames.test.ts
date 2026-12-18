import { assert, assertEquals } from 'jsr:@std/assert';

// Android drops the file extension from a bundled asset's name, so m-map.jpg
// and m-map.webp become one resource and the release build stops with
// "Duplicate resources". Debug builds and iOS do not show it.

const ROOT = new URL('../', import.meta.url);
const CODE_DIRS = ['app', 'components', 'constants', 'hooks', 'lib', 'modules'];
const ASSET = /(?:require\(|from |import )\s*['"]((?:@\/|\.{1,2}\/)[^'"]+\.(?:png|jpe?g|webp|gif|svg|ktx|mp4|mov|mp3|wav|m4a|ttf|otf|tflite))['"]/g;
const DRAWABLE = new Set(['gif', 'jpeg', 'jpg', 'ktx', 'png', 'webp', 'xml']);

/** The Android resource of an asset: the rules of @react-native/assets-registry/path-support.js. */
function androidResource(path: string): string {
  const dot = path.lastIndexOf('.');
  const folder = DRAWABLE.has(path.slice(dot + 1).toLowerCase()) ? 'drawable' : 'raw';
  const name = path.slice(0, dot).toLowerCase().replace(/\//g, '_').replace(/[^a-z0-9_]/g, '');
  return `${folder}/${name}`;
}

function clashes(paths: Iterable<string>): string[][] {
  const byResource = new Map<string, string[]>();
  for (const path of new Set(paths)) {
    const key = androidResource(path);
    byResource.set(key, [...(byResource.get(key) ?? []), path]);
  }
  return [...byResource.values()].filter((group) => group.length > 1);
}

function requiredAssets(dir: URL, found = new Set<string>()): Set<string> {
  for (const entry of Deno.readDirSync(dir)) {
    if (entry.name === 'node_modules') continue;
    if (entry.isDirectory) {
      requiredAssets(new URL(`${entry.name}/`, dir), found);
    } else if (/\.[jt]sx?$/.test(entry.name) && !entry.name.includes('.test.')) {
      const file = new URL(entry.name, dir);
      for (const [, path] of Deno.readTextFileSync(file).matchAll(ASSET)) {
        const url = path.startsWith('@/') ? new URL(path.slice(2), ROOT) : new URL(path, file);
        found.add(url.href.slice(ROOT.href.length));
      }
    }
  }
  return found;
}

Deno.test('names that differ only in extension, case or a dash clash on Android', () => {
  assertEquals(clashes(['assets/a/m-map.jpg', 'assets/a/m-map.webp']).length, 1);
  assertEquals(clashes(['assets/a/m-map.jpg', 'assets/a/Mmap.jpg']).length, 1);
  assertEquals(clashes(['assets/a/m-map.webp', 'assets/a/m-still.jpg']), []);
  // A video goes to raw/ and its poster to drawable/, so this pair is fine.
  assertEquals(clashes(['assets/tour/eat.mp4', 'assets/tour/eat.jpg']), []);
});

Deno.test('no two bundled assets share an Android resource name', () => {
  const assets = new Set<string>();
  for (const dir of CODE_DIRS) requiredAssets(new URL(`${dir}/`, ROOT), assets);
  assert(assets.size > 100, `the scan found only ${assets.size} assets`);
  assertEquals(clashes(assets), []);
});
