/** The tape measurements that go with progress photos, in cm: the same log as Analytics. */
import { useCallback, useEffect, useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import { useUnits } from '@/hooks/useBasicInfo';
import { track } from '@/lib/analytics';
import type { MeasurementDayOut } from '@/lib/bodyLog';
import { measurementLog } from '@/lib/bodyLogSync';
import { dayTape, saveTape, type TapeEdit } from '@/lib/photoMeasures';
import { useSupabaseClient } from '@/lib/supabase';
import { tapeUnit } from '@/lib/unitPrefs';
import { tr } from '@/lib/i18n';

/** `want` false: not read yet (the photo after a workout reads only when it is kept). */
export function usePhotoTape(userId: string | null, want = true) {
  const supabase = useSupabaseClient();
  const toast = useToast();
  const unit = tapeUnit(useUnits().length);
  const [read, setRead] = useState<{ userId: string; days: MeasurementDayOut[] } | null>(null);

  useEffect(() => {
    if (!userId || !want) return;
    let live = true;
    measurementLog(supabase, userId, 'cm').load().then((days) => { if (live) setRead({ userId, days }); }, () => {});
    return () => { live = false; };
  }, [supabase, userId, want]);

  // Another person's numbers are never shown.
  const days = read && read.userId === userId ? read.days : NONE;

  /** Saves on the phone first, so it also works with no internet. */
  const save = useCallback(async (day: string, edit: TapeEdit) => {
    if (!userId || Object.keys(edit).length === 0) return;
    try {
      const next = await saveTape(measurementLog(supabase, userId, 'cm'), dayTape(days, day), day, edit);
      if (!next) return;
      setRead({ userId, days: next });
      track('measurements_logged', { field_count: Object.values(edit).filter((v) => v !== null).length, unit, entry_count_after: next.length, from: 'progress_photo' });
    } catch {
      toast.error(tr("The photo is saved, but the measurements aren't. Add them in Analytics."));
    }
  }, [supabase, userId, days, unit, toast]);

  return { days, save };
}

const NONE: MeasurementDayOut[] = [];
