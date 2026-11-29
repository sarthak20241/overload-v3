/**
 * The food box input row (app/(app)/nutrition.tsx), kept to three controls:
 * the camera on the left, the logging mode, and ONE round button on the right.
 *
 * The round button is the mic while the box is empty and the send arrow once
 * there is text, so the two never sit side by side. Manual search has no icon
 * here: every meal section has its own "Add to ..." row that opens it.
 *
 * No imports, so Deno can test it directly: deno test lib/foodBoxRow.test.ts
 */

/** What the round button on the right is now. */
export function roundSlot(s: {
  /** The box holds text (trimmed). */
  hasText: boolean;
  /** This build and plan have the mic (MicButton would render). */
  micAvailable: boolean;
  /** The mic is starting, recording or writing a clip out. */
  micBusy: boolean;
}): 'mic' | 'send' {
  if (!s.micAvailable) return 'send';
  // A clip in progress keeps the mic: swapping it out would end the clip.
  if (s.micBusy) return 'mic';
  return s.hasText ? 'send' : 'mic';
}

/**
 * What the mic tells the screen when its phase changes: true or false when
 * "busy" flips, null when there is nothing to tell. A mic that is no longer
 * on screen tells nothing: its late 'starting' (the permission check came
 * back after the user typed and the mic was swapped for send) would leave the
 * box holding a mic with no send. Its unmount cleanup clears a real clip.
 */
export function busyNotice(from: string, to: string, mounted: boolean): boolean | null {
  if (!mounted) return null;
  const was = from !== 'idle';
  const now = to !== 'idle';
  return was === now ? null : now;
}
