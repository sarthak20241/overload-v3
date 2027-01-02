/** After a weigh-in: one line that offers a photo beside it, on the days lib/progressAsk.ts allows. */
import { useCallback } from 'react';
import { router } from 'expo-router';
import { useToast } from '@/components/ui/Toast';
import { useProgressPhotos } from '@/hooks/useProgressPhotos';
import { track } from '@/lib/analytics';
import { localDayISO } from '@/lib/bodyLog';
import { asked, weighInAsk } from '@/lib/progressAsk';
import { bookFor, canAddPhoto, readAsks, writeAsks } from '@/lib/progressPhotoStore';
import { tr } from '@/lib/i18n';

export function useWeighInPhoto(): () => Promise<void> {
  const toast = useToast();
  const { userId } = useProgressPhotos();
  return useCallback(async () => {
    if (!userId || !canAddPhoto()) return;
    try {
      const [photos, asks] = await Promise.all([bookFor(userId).list(), readAsks(userId)]);
      if (!asks) return;
      const facts = { photos, asks, today: localDayISO() };
      if (!weighInAsk(facts)) return;
      await writeAsks(userId, asked('weighIn', facts));
      track('progress_ask_shown', { ask: 'weigh_in' });
      toast.success(tr('Weight logged. Add a photo too?'), {
        durationMs: 7000,
        action: {
          label: tr('Add'),
          onPress: () => {
            track('progress_ask_answered', { ask: 'weigh_in', add: true });
            router.push({ pathname: '/progress-photos', params: { add: 'weigh_in' } });
          },
        },
      });
    } catch { /* The weigh-in is saved. The offer can wait. */ }
  }, [toast, userId]);
}
