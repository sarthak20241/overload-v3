// deno test --allow-all lib/freshLinks.test.ts
// Android: a widget's tap opens its own screen, once (plugins/withFreshLinks.js edits MainActivity.kt).
import { createRequire } from 'node:module';
import { assert, assertEquals, assertThrows } from 'jsr:@std/assert@1';

const { freshLinks } = createRequire(import.meta.url)('../plugins/withFreshLinks.js') as { freshLinks: (source: string) => string };

const MAIN = `class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    setTheme(R.style.AppTheme);
    super.onCreate(null)
  }
}
`;

Deno.test('a window that Android makes again forgets its old link, before React Native reads it', () => {
  const out = freshLinks(MAIN);
  const forget = out.indexOf('setData(null)');
  assert(forget > out.indexOf('override fun onCreate'));
  assert(forget < out.indexOf('super.onCreate'));
  assert(out.includes('savedInstanceState != null'));
});

Deno.test('a new link is kept on the window, before React Native gets it', () => {
  const out = freshLinks(MAIN);
  const keep = out.indexOf('setIntent(intent)');
  assert(keep > 0 && keep < out.indexOf('super.onNewIntent(intent)'));
});

Deno.test('a second prebuild changes nothing, and a MainActivity we do not know stops the build', () => {
  assertEquals(freshLinks(freshLinks(MAIN)), freshLinks(MAIN));
  assertThrows(() => freshLinks('class MainActivity'), Error, 'no onCreate');
  assertThrows(() => freshLinks(MAIN.replace('setTheme', 'fun onNewIntent(intent: Intent) {}\n    setTheme')), Error, 'its own onNewIntent');
});
