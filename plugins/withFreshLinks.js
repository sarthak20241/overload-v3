/**
 * Android: the link of a tap (a widget, the live workout card) opens its screen, once.
 *
 * Android often stops our process and keeps our window in its list. The next tap then
 * makes the window again, with the link it was FIRST opened with, and gives the new link
 * before JavaScript listens. React Native drops that one ("context is not ready"). So
 * without this, with the app closed:
 *  - "Log food" on the widget opened the dashboard;
 *  - a window once opened by the widget's Start would start that workout again.
 *
 * MainActivity is made by `expo prebuild`, so the change lives here.
 */
const { withMainActivity } = require('expo/config-plugins');

const START = '  // @generated withFreshLinks begin';
const END = '  // @generated withFreshLinks end';
const ON_CREATE = /override fun onCreate\(savedInstanceState: Bundle\?\) \{\n/;

const FORGET = `    // Made again by Android: the link it was first opened with is done (plugins/withFreshLinks.js).
    if (savedInstanceState != null || intent.flags and android.content.Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) {
      intent = android.content.Intent(intent).setAction(android.content.Intent.ACTION_MAIN).setData(null)
    }
`;
const KEEP = `${START}
  override fun onNewIntent(intent: android.content.Intent) {
    setIntent(intent)
    super.onNewIntent(intent)
  }
${END}

`;

function freshLinks(source) {
  if (source.includes(START)) return source;
  if (!ON_CREATE.test(source)) throw new Error('withFreshLinks: no onCreate in MainActivity.kt');
  if (source.includes('fun onNewIntent(')) throw new Error('withFreshLinks: MainActivity.kt has its own onNewIntent now');
  return source
    .replace(ON_CREATE, (line) => line + FORGET)
    .replace(/  override fun onCreate\(/, (line) => KEEP + line);
}

module.exports = (config) => withMainActivity(config, (c) => {
  c.modResults.contents = freshLinks(c.modResults.contents);
  return c;
});
module.exports.freshLinks = freshLinks;
