/**
 * The iPhone widgets and the live workout card (Lock Screen + Dynamic Island).
 * The folder is one Xcode target (@bacons/apple-targets); files in _shared/ are
 * also compiled into the app, so a button on the card runs in the app's process.
 * App side: modules/glance (native) and lib/glance.ts.
 *
 * @type {import('@bacons/apple-targets/app.plugin').Config}
 */
module.exports = {
  type: 'widget',
  name: 'OverloadWidgets',
  displayName: 'Overload',
  bundleIdentifier: '.widget',
  deploymentTarget: '17.0',
  entitlements: {
    // The same group as app.json ios.entitlements: the app writes, the widgets read.
    'com.apple.security.application-groups': ['group.com.overload.tracker'],
  },
};
