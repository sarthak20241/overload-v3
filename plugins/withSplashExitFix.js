/**
 * Android 12 and 13: the app closed by itself when the launch picture went away.
 *
 * expo-splash-screen asks Android for the launch picture, to fade it out itself. On these
 * two versions Android can hand it over broken and then crash in our app, before the first
 * screen ("SurfaceControl.checkNotReleased() on a null object",
 * https://issuetracker.google.com/issues/242118185). No code of ours is in the stack, so
 * the only way out is not to ask: Android then hides the picture with its own animation.
 *
 * Newer expo-splash-screen has a setting for this (`android.exitAnimation:
 * 'system-on-android-12-13'`, expo/expo#55193). Use that and delete this file after the upgrade.
 *
 * It goes after super.onCreate, because expo-splash-screen registers before it.
 */
const { withMainActivity } = require('expo/config-plugins');

const START = '    // @generated withSplashExitFix begin';
const END = '    // @generated withSplashExitFix end';
const SUPER = /^ *super\.onCreate\((?:null|savedInstanceState)\)\n/m;

const CLEAR = `${START}
    if (android.os.Build.VERSION.SDK_INT >= 31 && android.os.Build.VERSION.SDK_INT <= 33) {
      getSplashScreen().clearOnExitAnimationListener()
    }
${END}
`;

function splashExitFix(source) {
  if (source.includes(START)) return source;
  if (!SUPER.test(source)) throw new Error('withSplashExitFix: no super.onCreate in MainActivity.kt');
  return source.replace(SUPER, (line) => line + CLEAR);
}

module.exports = (config) => withMainActivity(config, (c) => {
  c.modResults.contents = splashExitFix(c.modResults.contents);
  return c;
});
module.exports.splashExitFix = splashExitFix;
