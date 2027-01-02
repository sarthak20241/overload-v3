/**
 * Gives the food outbox (lib/foodOutbox) its client and its account, and tries
 * again the moment the app is back on screen. Renders nothing. Lives at the
 * root, so food logged with no internet is sent from whatever screen is up.
 */
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useToast } from '@/components/ui/Toast';
import { useClerkUser } from '@/hooks/useClerkUser';
import { foodOutbox, hostFoodOutbox } from '@/lib/dietData';
import { useSupabaseClient } from '@/lib/supabase';
import { tr } from '@/lib/i18n';

export function FoodOutboxHost() {
  const supabase = useSupabaseClient();
  const { user } = useClerkUser();
  const toast = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;

  useEffect(() => {
    hostFoodOutbox(supabase, user?.id ?? null, (names, what) => {
      if (what === 'change') {
        toastRef.current.error(tr('Your change to {x} could not be saved. Please try it again.', { x: names[0] }));
        return;
      }
      // The database will never take it, so it left the diary. Say so.
      toastRef.current.error(names.length === 1
        ? tr('{x} could not be saved. Please log it again.', { x: names[0] })
        : tr('{n} foods could not be saved. Please log them again.', { n: names.length }));
    });
  }, [supabase, user?.id]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') foodOutbox.retryNow(); });
    return () => sub.remove();
  }, []);

  return null;
}
