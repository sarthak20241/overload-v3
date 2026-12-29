/**
 * Starts a video that has no sound, and leaves the person's music alone.
 *
 * On iPhone, expo-video 3 starts each player with audioMixingMode 'doNotMix'
 * (its docs say 'auto'). In that mode even a muted clip takes the phone's sound
 * for itself, so Spotify stops when an exercise clip comes on screen. iPhone
 * uses the strictest mode of all players that run, so every player must start
 * here (silentVideo.test.ts checks this).
 *
 * The mode is set first: the sound is taken at play().
 */
export interface SilentPlayer {
  audioMixingMode: 'mixWithOthers' | 'duckOthers' | 'auto' | 'doNotMix';
  loop: boolean;
  muted: boolean;
  play(): void;
}

export function startSilentLoop(player: SilentPlayer): void {
  player.audioMixingMode = 'mixWithOthers';
  player.loop = true;
  player.muted = true;
  player.play();
}
