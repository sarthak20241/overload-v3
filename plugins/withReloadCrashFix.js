/**
 * iPhone: the app could close by itself when it reloads into an update (Updates.reloadAsync,
 * which a first open does: components/FirstOpenUpdateGate.tsx).
 *
 * expo-modules-core keeps a list of its shared objects (a video player, for example), each
 * with a link to its JavaScript half. When the old JavaScript goes away, the list let go of
 * those links on a queue of its own, a moment later. The JavaScript engine could be gone by
 * then: SIGSEGV at address 0 in ~WeakObject. Now a lock guards the list, and a link is let go
 * on the thread that asks for it, while the engine is still there.
 *
 * It is expo/expo#43937 (SDK 55), which Expo did not bring to SDK 54. One thing differs: the
 * object's own clean-up runs after the lock is free, so it can never wait for itself. By then
 * the object has left the list. Only expo-audio has such a clean-up, and it does not read the list.
 *
 * The file is in node_modules, so this changes it at `expo prebuild`, before the pods are
 * built. After a new `npm install`, run prebuild again: `pod install` alone builds the old file.
 * On SDK 55's own fix (NSLock, no lockQueue) it does nothing. On any other version it stops
 * the build, on purpose: a quiet skip would bring the crash back. Delete this file after the
 * upgrade to SDK 55.
 */
const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');

const FILE = 'ios/Core/SharedObjects/SharedObjectRegistry.swift';

const QUEUE = '  private static let lockQueue = DispatchQueue(label: "expo.modules.core.SharedObjectRegistry")\n';
const LOCK = '  private let lock = NSLock() // plugins/withReloadCrashFix.js\n';

const DELETE = `    Self.lockQueue.async {
      if let pair = self.pairs[id] {
        pair.native.sharedObjectWillRelease()
        // Reset an ID on the objects.
        pair.native.sharedObjectId = 0

        // Delete the pair from the dictionary.
        self.pairs[id] = nil
        pair.native.sharedObjectDidRelease()
      }
    }
`;
const DELETE_NOW = `    guard let pair = lock.withLock({ self.pairs.removeValue(forKey: id) }) else {
      return
    }
    pair.native.sharedObjectWillRelease()
    // Reset an ID on the objects.
    pair.native.sharedObjectId = 0
    pair.native.sharedObjectDidRelease()
`;

const CLEAR = `    Self.lockQueue.async {
      self.pairs.removeAll()
    }
`;
const CLEAR_NOW = `    // Let go of the pairs after the lock is free, still on this thread.
    let released = lock.withLock {
      let all = self.pairs
      self.pairs = [:]
      return all
    }
    withExtendedLifetime(released) {}
`;

// The same two in SDK 55, where Expo has its own fix.
const EXPO_DELETE = DELETE.replace('Self.lockQueue.async', 'lock.withLock');
const EXPO_CLEAR = CLEAR.replace('Self.lockQueue.async', 'lock.withLock');

function reloadCrashFix(source, version = 'unknown') {
  const has = (...parts) => parts.every((part) => source.includes(part));
  const fixed = has(LOCK, DELETE_NOW, CLEAR_NOW) || has('private let lock = NSLock()\n', EXPO_DELETE, EXPO_CLEAR);
  if (fixed && !source.includes('lockQueue')) return source;
  for (const part of [QUEUE, DELETE, CLEAR]) {
    if (source.split(part).length !== 2) {
      throw new Error(
        `withReloadCrashFix: ${FILE} of expo-modules-core ${version} is not the one this knows (3.0.30). `
        + 'If this version has expo/expo#43937, delete the plugin; else update its text blocks.',
      );
    }
  }
  const out = source
    .replace(QUEUE, () => LOCK)
    .replace(DELETE, () => DELETE_NOW)
    .replace(CLEAR, () => CLEAR_NOW)
    .replace(/Self\.lockQueue\.(?:sync|async) \{/g, () => 'lock.withLock {');
  if (out.includes('lockQueue')) throw new Error('withReloadCrashFix: a use of lockQueue is left');
  return out;
}

module.exports = (config) => withDangerousMod(config, ['ios', (c) => {
  const manifest = require.resolve('expo-modules-core/package.json', { paths: [c.modRequest.projectRoot] });
  const root = path.dirname(manifest);
  const file = path.join(root, FILE);
  const before = fs.readFileSync(file, 'utf8');
  const after = reloadCrashFix(before, require(manifest).version);
  if (after !== before) fs.writeFileSync(file, after);
  return c;
}]);
module.exports.reloadCrashFix = reloadCrashFix;
