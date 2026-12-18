/**
 * Opens the ChatGPT/Claude setup once, on the next app open, for an account
 * we flagged by hand (lib/connectOnLaunch.ts says how). Checks on mount and on
 * each return to the app, a beat after, and only from a main tab: someone in a
 * workout or on the paywall keeps the flag for a later open. Mounted once in
 * app/(app)/_layout.tsx, signed-in accounts only.
 */
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { useSupabaseClient } from '@/lib/supabase';
import { canOpenConnectFrom, takeConnectOpen } from '@/lib/connectOnLaunch';
import { track } from '@/lib/analytics';

/** Lets the tabs and a launch push tap settle first. */
const SETTLE_MS = 1500;

export function ConnectOnLaunch() {
  const router = useRouter();
  const supabase = useSupabaseClient();
  const pathname = usePathname();
  const pathRef = useRef(pathname);
  pathRef.current = pathname;
  const busy = useRef(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(async () => {
        if (busy.current || !canOpenConnectFrom(pathRef.current)) return;
        busy.current = true;
        try {
          // No second path check here: the server already cleared the flag,
          // so skipping now would lose the open for good.
          if (await takeConnectOpen(supabase)) {
            track('connect_opened_on_launch');
            router.push('/connect-ai' as any);
          }
        } finally {
          busy.current = false;
        }
      }, SETTLE_MS);
    };
    check();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') check(); });
    return () => { if (timer) clearTimeout(timer); sub.remove(); };
  }, [router, supabase]);

  return null;
}
