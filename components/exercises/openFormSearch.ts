/**
 * Opens a search for an exercise's form outside the app: YouTube videos or
 * Google pictures (lib/exerciseFormSearch.ts). One place for the big exercise
 * view and the cards in Drona's chat, so both log the same event.
 */
import { Alert, Linking } from 'react-native';
import { haptics } from '@/lib/haptics';
import { track } from '@/lib/analytics';
import { formImagesUrl, formVideosUrl } from '@/lib/exerciseFormSearch';
import { tr } from '@/lib/i18n';

interface Opened {
  from: string;
  hasClip: boolean;
}

function open(kind: 'videos' | 'images', url: string | null, name: string, { from, hasClip }: Opened) {
  if (!url) return;
  haptics.selection();
  track('exercise_form_search_opened', { exercise: name, kind, from, has_clip: hasClip });
  Linking.openURL(url).catch(() => {
    Alert.alert(tr('Could not open that'), tr('Your phone has no app for this link. Try again with a browser installed.'));
  });
}

export const openFormVideos = (name: string, o: Opened) => open('videos', formVideosUrl(name), name, o);
export const openFormImages = (name: string, o: Opened) => open('images', formImagesUrl(name), name, o);
