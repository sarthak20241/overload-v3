// deno test --allow-all lib/silentVideo.test.ts
import { assertEquals } from 'jsr:@std/assert';
import { startSilentLoop, type SilentPlayer } from './silentVideo.ts';

/** A player that starts the way expo-video 3 does on iPhone: it stops other sound. */
function iphonePlayer() {
  const order: string[] = [];
  let mode: SilentPlayer['audioMixingMode'] = 'doNotMix';
  return {
    order,
    modeAtPlay: '' as string,
    loop: false,
    muted: false,
    get audioMixingMode() { return mode; },
    set audioMixingMode(m: SilentPlayer['audioMixingMode']) { mode = m; order.push('mode'); },
    play() { this.modeAtPlay = mode; order.push('play'); },
  };
}

Deno.test('a silent clip lets the music play: it mixes before it starts', () => {
  const p = iphonePlayer();
  startSilentLoop(p);
  assertEquals(p.modeAtPlay, 'mixWithOthers');
  assertEquals(p.order, ['mode', 'play']);
  assertEquals([p.loop, p.muted], [true, true]);
});

// iPhone uses the strictest setting of all players that run, so one player
// that forgets this stops the music for the whole app.
Deno.test('every video player in the app starts with startSilentLoop', async () => {
  const bad: string[] = [];
  let players = 0;
  async function walk(dir: URL) {
    for await (const e of Deno.readDir(dir)) {
      const url = new URL(e.name + (e.isDirectory ? '/' : ''), dir);
      if (e.isDirectory) { await walk(url); continue; }
      if (!/\.tsx?$/.test(e.name) || /\.test\.tsx?$/.test(e.name)) continue;
      const text = await Deno.readTextFile(url);
      for (const m of text.matchAll(/\b(?:useVideoPlayer|createVideoPlayer)\((.*)/g)) {
        players++;
        if (!m[1].includes('startSilentLoop')) bad.push(e.name);
      }
    }
  }
  for (const d of ['app', 'components', 'hooks', 'lib']) await walk(new URL(`../${d}/`, import.meta.url));
  assertEquals(bad, [], 'pass startSilentLoop on the same line as the call');
  assertEquals(players >= 3, true, 'the search found no players: did the call change its name?');
});
