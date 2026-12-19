/**
 * Server push, app side: opens the screen a tapped Drona push names (PushTaps,
 * at the root, counts the tap and saves this phone's push token). Mounted once
 * in app/(app)/_layout.tsx, signed-in accounts only.
 * The ask itself happens after a food log (lib/pushRegistration.ts).
 */
import { useEffect } from 'react';
import { useRouter } from 'expo-router';
import { addNotificationTapListener, showPushesWhileOpen, takeLaunchTapData } from '@/lib/notifications';
import { pushRoute, showWhileOpen } from '@/lib/pushAsk';
import { openWidgetGuide } from '@/lib/widgetGuideHost';

export function PushSync(_: { userId: string }) {
  const router = useRouter();

  // A server push that lands while the app is open shows as a banner too.
  useEffect(() => showPushesWhileOpen(showWhileOpen), []);

  useEffect(() => {
    const open = (data: Record<string, unknown>) => {
      const route = pushRoute(data);
      if (!route) return; // a kept-sheet notice: CoachSheetHost routes those
      router.push(route);
      // Home must be in front first; a slow start gets more tries.
      const showGuide = (tries: number) => setTimeout(() => {
        if (!openWidgetGuide('reminder') && tries > 1) showGuide(tries - 1);
      }, 700);
      if (data.type === 'widget_guide') showGuide(5);
    };
    // A launch tap waits a beat: the tab navigator may still be mounting.
    let launch: ReturnType<typeof setTimeout> | undefined;
    void takeLaunchTapData((d) => pushRoute(d) !== null).then((data) => {
      if (data) launch = setTimeout(() => open(data), 400);
    });
    const unsubscribe = addNotificationTapListener(open);
    return () => { if (launch) clearTimeout(launch); unsubscribe(); };
  }, [router]);

  return null;
}
