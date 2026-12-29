// deno test --allow-all lib/firstOpenCrash.test.ts
// Two crashes on a first open, both in Expo's native code (plugins/withSplashExitFix.js, plugins/withReloadCrashFix.js).
import { createRequire } from 'node:module';
import { assert, assertEquals, assertThrows } from 'jsr:@std/assert@1';

const require = createRequire(import.meta.url);
const { splashExitFix } = require('../plugins/withSplashExitFix.js') as { splashExitFix: (source: string) => string };
const { reloadCrashFix } = require('../plugins/withReloadCrashFix.js') as { reloadCrashFix: (source: string) => string };

const MAIN = `class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    SplashScreenManager.registerOnActivity(this)
    super.onCreate(null)
  }
}
`;

// The parts of expo-modules-core 3.0.30's SharedObjectRegistry.swift that the plugin touches.
const REGISTRY = `public final class SharedObjectRegistry {
  internal var pairs = [SharedObjectId: SharedObjectPair]()

  private static let lockQueue = DispatchQueue(label: "expo.modules.core.SharedObjectRegistry")

  internal func get(_ id: SharedObjectId) -> SharedObjectPair? {
    return Self.lockQueue.sync {
      return pairs[id]
    }
  }

  internal func add() {
    Self.lockQueue.async {
      self.pairs[id] = (native: nativeObject, javaScript: jsWeakObject)
    }
  }

  internal func delete(_ id: SharedObjectId) {
    Self.lockQueue.async {
      if let pair = self.pairs[id] {
        pair.native.sharedObjectWillRelease()
        // Reset an ID on the objects.
        pair.native.sharedObjectId = 0

        // Delete the pair from the dictionary.
        self.pairs[id] = nil
        pair.native.sharedObjectDidRelease()
      }
    }
  }

  internal func clear() {
    Self.lockQueue.async {
      self.pairs.removeAll()
    }
  }
}
`;

Deno.test('Android 12 and 13 hide the launch picture themselves, after Expo has asked for it', () => {
  const out = splashExitFix(MAIN);
  assert(out.indexOf('clearOnExitAnimationListener()') > out.indexOf('super.onCreate(null)'));
  assert(/SDK_INT >= 31 && \S+SDK_INT <= 33/.test(out));
});

Deno.test('a second prebuild changes nothing, and a MainActivity we do not know stops the build', () => {
  assertEquals(splashExitFix(splashExitFix(MAIN)), splashExitFix(MAIN));
  assertThrows(() => splashExitFix('class MainActivity'), Error, 'no super.onCreate');
});

Deno.test('iPhone: a shared object is let go at once, never later on a queue', () => {
  const out = reloadCrashFix(REGISTRY);
  assert(!out.includes('lockQueue') && !out.includes('.async'));
  assert(out.includes('private let lock = NSLock()'));
});

Deno.test('iPhone: the object cleans up after the lock is free', () => {
  const out = reloadCrashFix(REGISTRY);
  const del = out.slice(out.indexOf('func delete'), out.indexOf('func clear'));
  const lockFree = del.indexOf('removeValue(forKey: id) })');
  assert(lockFree > 0);
  assert(lockFree < del.indexOf('sharedObjectWillRelease') && lockFree < del.indexOf('sharedObjectDidRelease'));
  assertEquals(del.split('withLock').length, 2);
});

Deno.test('iPhone: a second prebuild changes nothing, and a file we do not know stops the build', () => {
  assertEquals(reloadCrashFix(reloadCrashFix(REGISTRY)), reloadCrashFix(REGISTRY));
  assertThrows(() => reloadCrashFix(REGISTRY.replace('removeAll()', 'removeAll(keepingCapacity: true)')), Error, 'not the one this knows');
});

Deno.test("iPhone: Expo's own fix (SDK 55) is left alone, half a fix stops the build", () => {
  const expo = REGISTRY
    .replace(/private static let lockQueue = .*/, 'private let lock = NSLock()')
    .replace(/Self\.lockQueue\.(sync|async)/g, 'lock.withLock');
  assertEquals(reloadCrashFix(expo), expo);
  const half = reloadCrashFix(REGISTRY).replace('lock.withLock({ self.pairs.removeValue(forKey: id) })', 'self.pairs.removeValue(forKey: id)');
  assertThrows(() => reloadCrashFix(half), Error, 'not the one this knows');
});

// Runs in the OTA workflow's check of every app PR, after `npm ci`, so an Expo upgrade that needs a look fails there
// and not in the store build.
const INSTALLED = new URL('../node_modules/expo-modules-core/ios/Core/SharedObjects/SharedObjectRegistry.swift', import.meta.url);
const installed = (() => {
  try { return Deno.readTextFileSync(INSTALLED); } catch { return null; }
})();
Deno.test({ name: 'iPhone: the installed Expo is one the plugin knows', ignore: installed === null, fn: () => {
  assert(!reloadCrashFix(installed!).includes('lockQueue'));
} });
