import { useEffect, useRef } from 'react';
import { useNavigation } from '@/hooks/useFocusEffect';
import { coachSessions } from '@/components/ai/AICoachModal';
import { useClerkUser } from '@/hooks/useClerkUser';

export function useReturnToDrona(sessionParam: string | undefined) {
  const navigation = useNavigation();
  const { user } = useClerkUser();
  const skipReturn = useRef(false);
  const accountAtOpen = useRef(user?.id);
  const currentAccount = useRef(user?.id);
  currentAccount.current = user?.id;

  useEffect(() => {
    if (!sessionParam || !/^\d+$/.test(sessionParam)) return;
    const sessionId = Number(sessionParam);
    return navigation.addListener('beforeRemove', () => {
      if (!skipReturn.current && accountAtOpen.current && accountAtOpen.current === currentAccount.current) {
        requestAnimationFrame(() => coachSessions.show(sessionId));
      }
    });
  }, [navigation, sessionParam]);

  return skipReturn;
}
