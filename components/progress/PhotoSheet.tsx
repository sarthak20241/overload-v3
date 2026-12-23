/** Add a progress photo, or change one: pose, day and weight. */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { DayPickerSheet } from '@/components/diet/DayPickerSheet';
import { Chip } from '@/components/progress/Chip';
import { PhotoPane } from '@/components/progress/PhotoPane';
import { ProgressSheet } from '@/components/progress/ProgressSheet';
import { Icon } from '@/components/ui/Icon';
import { PressableScale } from '@/components/ui/PressableScale';
import { SheetTextInput } from '@/components/ui/SheetTextInput';
import { UnitSwitch } from '@/components/ui/UnitSwitch';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useUnits } from '@/hooks/useBasicInfo';
import { useTheme } from '@/hooks/useTheme';
import { localDayISO, toKg } from '@/lib/bodyLog';
import { dayText, FULL_FRAME, POSE_LABEL, POSES, weightNear, type Pose, type ProgressPhoto } from '@/lib/progressPhotos';
import { typedNumber, weightNum } from '@/lib/unitPrefs';

export interface PhotoDraft {
  uri: string; width: number; height: number;
  /** Null: the file does not say when it was taken. */
  day: string | null;
  pose: Pose;
  from?: 'camera' | 'gallery';
  /** The photo being changed. Without it, this is a new one. */
  editing?: ProgressPhoto;
}
export interface PhotoDetails { day: string; pose: Pose; weightKg: number | null }

const toDate = (day: string) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, 12); };

export function PhotoSheet({ draft, weights, saving, onClose, onSave, onDelete }: {
  draft: PhotoDraft | null;
  weights: { day: string; kg: number }[];
  saving: boolean;
  onClose: () => void;
  onSave: (d: PhotoDetails) => void;
  onDelete: () => void;
}) {
  const { C } = useTheme();
  const unit = useUnits().body;
  // Kept while the sheet slides away, so it does not go empty on the way down.
  const [shown, setShown] = useState<PhotoDraft | null>(draft);
  const [pose, setPose] = useState<Pose>('front');
  const [day, setDay] = useState(localDayISO());
  const [pickDay, setPickDay] = useState(false);
  // null = nothing typed: the box follows the weight log.
  const [typed, setTyped] = useState<{ text: string; unit: typeof unit } | null>(null);
  useEffect(() => {
    if (!draft) { setPickDay(false); return; }
    setShown(draft); setPose(draft.pose); setDay(draft.day ?? localDayISO()); setTyped(null);
  }, [draft]);

  const editing = shown?.editing;
  const near = weightNear(weights, day);
  // A saved photo keeps its own weight until its day changes.
  const auto = editing && editing.day === day ? editing.weightKg : near?.kg ?? null;
  const typedKg = typed ? toKg(typedNumber(typed.text), typed.unit) : null;
  const text = typed
    ? typed.unit === unit ? typed.text : typedKg !== null ? weightNum(typedKg, unit) : ''
    : auto !== null ? weightNum(auto, unit) : '';
  const bad = !!typed && typed.text.trim() !== '' && typedKg === null;
  const kg = typed ? typedKg : auto;
  const from = typed ? null : editing && editing.day === day ? null : near && near.day !== day ? `From your weigh-in on ${dayText(near.day)}` : null;

  return (
    <>
      <ProgressSheet visible={!!draft} onClose={onClose}>
        {shown && (
          <>
            <Text style={[s.title, { color: C.foreground }]}>{editing ? 'Photo details' : 'New photo'}</Text>
            <View style={s.photo}>
              <PhotoPane photo={{ width: shown.width, height: shown.height, frame: editing?.frame ?? FULL_FRAME, pose, day }} uri={shown.uri} width={editing ? 120 : 165} />
            </View>
            <View style={s.poses}>
              {POSES.map((p) => <Chip key={p} label={POSE_LABEL[p]} on={p === pose} onPress={() => setPose(p)} />)}
            </View>

            <Pressable onPress={() => setPickDay(true)} style={[s.row, { backgroundColor: C.muted, borderColor: C.border }]} accessibilityRole="button" accessibilityLabel={`Day: ${dayText(day)}. Change`}>
              <Icon name="calendar" size={16} color={C.textSecondary} />
              <Text style={[s.rowText, { color: C.foreground }]}>{dayText(day)}</Text>
              <Icon name="chevron-right" size={16} color={C.textMuted} />
            </Pressable>
            {!editing && shown.day === null && day === localDayISO() && (
              <Text style={[s.hint, { color: C.textMuted }]}>This photo does not say when it was taken. Set the day if it was not today.</Text>
            )}

            <View style={[s.row, { backgroundColor: C.muted, borderColor: C.border }]}>
              <Icon name="weight" size={16} color={C.textSecondary} />
              <SheetTextInput
                value={text}
                onChangeText={(t) => setTyped({ text: t, unit })}
                keyboardType="decimal-pad"
                placeholder="Weight (optional)"
                placeholderTextColor={C.textDim}
                accessibilityLabel="Weight"
                style={[s.rowText, s.input, { color: C.foreground }]}
              />
              <UnitSwitch kind="body" surface="progress_photo" />
            </View>
            {bad ? <Text style={[s.hint, { color: C.dangerText }]}>That weight looks off. Check the number.</Text>
              : from ? <Text style={[s.hint, { color: C.textMuted }]}>{from}</Text> : null}

            <PressableScale
              onPress={() => onSave({ day, pose, weightKg: kg })}
              disabled={saving || bad}
              accessibilityRole="button"
              style={[s.save, { backgroundColor: C.accent, opacity: saving || bad ? 0.5 : 1 }]}
            >
              <Text style={[s.saveText, { color: C.primaryFg }]}>{saving ? 'Saving' : 'Save photo'}</Text>
            </PressableScale>
            {editing && (
              <Pressable onPress={onDelete} style={s.del} accessibilityRole="button" hitSlop={6}>
                <Text style={[s.delText, { color: C.dangerText }]}>Delete photo</Text>
              </Pressable>
            )}
          </>
        )}
      </ProgressSheet>
      {/* After the sheet, so it opens on top of it. */}
      <DayPickerSheet
        open={pickDay && !!draft}
        date={toDate(day)}
        latest={new Date()}
        onClose={() => setPickDay(false)}
        onPick={(d) => setDay(localDayISO(d))}
      />
    </>
  );
}

const s = StyleSheet.create({
  title: { fontSize: FontSize.xl, fontWeight: FontWeight.semibold },
  photo: { alignSelf: 'center', borderRadius: Radius.lg, overflow: 'hidden', marginVertical: Spacing.lg },
  poses: { flexDirection: 'row', justifyContent: 'center', gap: Spacing.sm, marginBottom: Spacing.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, borderRadius: Radius.md, borderWidth: 1, paddingHorizontal: Spacing.lg, minHeight: 50, marginBottom: Spacing.sm },
  rowText: { flex: 1, fontSize: FontSize.lg },
  input: { paddingVertical: 12 },
  hint: { fontSize: FontSize.sm, lineHeight: 17, marginBottom: Spacing.sm, marginHorizontal: Spacing.xs },
  save: { borderRadius: Radius.md, alignItems: 'center', paddingVertical: 15, marginTop: Spacing.md },
  saveText: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold },
  del: { alignItems: 'center', paddingVertical: Spacing.lg },
  delText: { fontSize: FontSize.base, fontWeight: FontWeight.medium },
});
