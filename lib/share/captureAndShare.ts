import { RefObject } from 'react';
import { View, InteractionManager, PixelRatio, Platform } from 'react-native';
import { tr } from '../i18n.ts';

let viewShot: typeof import('react-native-view-shot') | null = null;
let sharing: typeof import('expo-sharing') | null = null;

try {
  viewShot = require('react-native-view-shot');
} catch {}
try {
  sharing = require('expo-sharing');
} catch {}

export const isShareAvailable = () => !!viewShot && !!sharing;

export async function captureAndShare(ref: RefObject<View | null>): Promise<boolean> {
  if (!viewShot || !sharing) return false;
  if (!ref.current) return false;

  const available = await sharing.isAvailableAsync();
  if (!available) return false;

  await new Promise<void>((r) => InteractionManager.runAfterInteractions(() => r()));

  // iOS counts in points (1080 gave a file of 3240 x 5760), Android in pixels.
  const unit = Platform.OS === 'ios' ? PixelRatio.get() : 1;
  const uri = await viewShot.captureRef(ref, {
    format: 'png',
    width: 1080 / unit,
    height: 1920 / unit,
    quality: 1,
  });

  await sharing.shareAsync(uri, {
    mimeType: 'image/png',
    dialogTitle: tr('Share'),
  });

  return true;
}
