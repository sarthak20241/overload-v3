/** Add a progress photo, or change one: pose, day, weight and tape measurements. */
import { useEffect, useMemo, useState } from 'react';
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
import { localDayISO, toKg, type MeasurementDayOut } from '@/lib/bodyLog';
import { boxText, dayTape, PHOTO_SITES, readTape, type TapeEdit, type TapeTyped } from '@/lib/photoMeasures';
import { dayText, FULL_FRAME, POSE_LABEL, POSES, weightNear, type Pose, type ProgressPhoto } from '@/lib/progressPhotos';
import { tapeUnit, typedNumber, weightNum } from '@/lib/unitPrefs';
import { tr } from '@/lib/i18n';

export interface PhotoDraft {
  uri: string; width: number; height: number;
  /** Null: the file does not say when it was taken. */
  day: string | null;
  pose: Pose;
  from?: 'camera' | 'gallery';
  /** The photo being changed. Without it, this is a new one. */
  editing?: ProgressPhoto;
}
export interface PhotoDetails { day: string; pose: Pose; weightKg: number | null; tape: TapeEdit }

const toDate = (day: string) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, 12); };

export function PhotoSheet({ draft, weights, tape, saving, onClose, onSave, onDelete }: {
  draft: PhotoDraft | null;
  weights: { day: string; kg: number }[];
  /** The measurement log, in cm. */
  tape: MeasurementDayOut[];
  saving: boolean;
  onClose: () => void;
  onSave: (d: PhotoDetails) => void;
  onDelete: () => void;
}) {
  const { C } = useTheme();
  const units = useUnits();
  const unit = units.body;
  const cmOrIn = tapeUnit(units.length);
  // Kept while the sheet slides away, so it does not go empty on the way down.
  const [shown, setShown] = useState<PhotoDraft | null>(draft);
  const [pose, setPose] = useState<Pose>('front');
  const [day, setDay] = useState(localDayISO());
  const [pickDay, setPickDay] = useState(false);
  // null = nothing typed: the box follows the weight log.
  const [typed, setTyped] = useState<{ text: string; unit: typeof unit } | null>(null);
  const [tapeOpen, setTapeOpen] = useState(false);
  const [tapeTyped, setTapeTyped] = useState<TapeTyped>({});
  useEffect(() => {
    if (!draft) { setPickDay(false); return; }
    setShown(draft); setPose(draft.pose); setDay(draft.day ?? localDayISO()); setTyped(null);
    setTapeOpen(false); setTapeTyped({});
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
  const from = typed ? null : editing && editing.day === day ? null : near && near.day !== day ? tr('From your weigh-in on {day}', { day: dayText(near.day) }) : null;

  const logged = useMemo(() => dayTape(tape, day), [tape, day]);
  const count = PHOTO_SITES.filter(({ key }) => boxText(tapeTyped, logged, key, cmOrIn).trim() !== '').length;
  const { edit: tapeEdit, bad: tapeBad } = readTape(tapeTyped);
  const stop = saving || bad || tapeBad;

  return (
    <>
      <ProgressSheet visible={!!draft} onClose={onClose}>
        {shown && (
          <>
            <Text style={[s.title, { color: C.foreground }]}>{editing ? tr('Photo details') : tr('New photo')}</Text>
            <View style={s.photo}>
              <PhotoPane photo={{ width: shown.width, height: shown.height, frame: editing?.frame ?? FULL_FRAME, pose, day }} uri={shown.uri} width={tapeOpen ? 56 : editing ? 120 : 165} />
            </View>
            <View style={s.poses}>
              {POSES.map((p) => <Chip key={p} label={POSE_LABEL[p]} on={p === pose} onPress={() => setPose(p)} />)}
            </View>

            <Pressable onPress={() => setPickDay(true)} style={[s.row, { backgroundColor: C.muted, borderColor: C.border }]} accessibilityRole="button" accessibilityLabel={tr('Day: {day}. Change', { day: dayText(day) })}>
              <Icon name="calendar" size={16} color={C.textSecondary} />
              <Text style={[s.rowText, { color: C.foreground }]}>{dayText(day)}</Text>
              <Icon name="chevron-right" size={16} color={C.textMuted} />
            </Pressable>
            {!editing && shown.day === null && day === localDayISO() && (
              <Text style={[s.hint, { color: C.textMuted }]}>{tr('This photo does not say when it was taken. Set the day if it was not today.')}</Text>
            )}

            <View style={[s.row, { backgroundColor: C.muted, borderColor: C.border }]}>
              <Icon name="weight" size={16} color={C.textSecondary} />
              <SheetTextInput
                value={text}
                onChangeText={(t) => setTyped({ text: t, unit })}
                keyboardType="decimal-pad"
                placeholder={tr('Weight (optional)')}
                placeholderTextColor={C.textDim}
                accessibilityLabel={tr('Weight')}
                style={[s.rowText, s.input, { color: C.foreground }]}
              />
              <UnitSwitch kind="body" surface="progress_photo" />
            </View>
            {bad ? <Text style={[s.hint, { color: C.dangerText }]}>{tr('That weight looks off. Check the number.')}</Text>
              : from ? <Text style={[s.hint, { color: C.textMuted }]}>{from}</Text> : null}

            <View style={[s.tape, { backgroundColor: C.muted, borderColor: C.border }]}>
              <View style={s.tapeHead}>
                <Pressable onPress={() => setTapeOpen((v) => !v)} style={s.tapeTap} accessibilityRole="button" accessibilityState={{ expanded: tapeOpen }} accessibilityLabel={tr('Measurements')}>
                  <Icon name="ruler" size={16} color={C.textSecondary} />
                  <Text style={[s.rowText, { color: count ? C.foreground : C.textDim }]} numberOfLines={1}>
                    {tapeOpen || count ? tr('Measurements') : tr('Measurements (optional)')}
                  </Text>
                  {!tapeOpen && count > 0 && <Text style={[s.count, { color: C.textMuted }]}>{count}</Text>}
                  {!tapeOpen && <Icon name="chevron-down" size={16} color={C.textMuted} />}
                </Pressable>
                {tapeOpen && <UnitSwitch kind="length" label={cmOrIn} surface="progress_photo" />}
              </View>
              {tapeOpen && (
                <View style={s.sites}>
                  {PHOTO_SITES.map(({ key, label }) => (
                    <View key={key} style={[s.site, { borderColor: C.border }]}>
                      <Text style={[s.siteName, { color: C.textSecondary }]} maxFontSizeMultiplier={1.2} numberOfLines={1}>{label}</Text>
                      <SheetTextInput
                        value={boxText(tapeTyped, logged, key, cmOrIn)}
                        onChangeText={(t) => setTapeTyped((m) => ({ ...m, [key]: { text: t, unit: cmOrIn } }))}
                        keyboardType="decimal-pad"
                        placeholder={cmOrIn}
                        placeholderTextColor={C.textDim}
                        maxLength={6}
                        maxFontSizeMultiplier={1.2}
                        accessibilityLabel={`${label}, ${cmOrIn}`}
                        style={[s.siteInput, { color: C.foreground }]}
                      />
                    </View>
                  ))}
                </View>
              )}
            </View>
            {tapeBad ? <Text style={[s.hint, { color: C.dangerText }]}>{tr('One measurement looks off. Check the numbers.')}</Text>
              : tapeOpen ? <Text style={[s.hint, { color: C.textMuted }]}>{tr('Fill in any you like. They are saved to your account, with your measurements in Analytics.')}</Text> : null}

            <PressableScale
              onPress={() => onSave({ day, pose, weightKg: kg, tape: tapeEdit })}
              disabled={stop}
              accessibilityRole="button"
              style={[s.save, { backgroundColor: C.accent, opacity: stop ? 0.5 : 1 }]}
            >
              <Text style={[s.saveText, { color: C.primaryFg }]}>{saving ? tr('Saving') : tr('Save photo')}</Text>
            </PressableScale>
            {editing && (
              <Pressable onPress={onDelete} style={s.del} accessibilityRole="button" hitSlop={6}>
                <Text style={[s.delText, { color: C.dangerText }]}>{tr('Delete photo')}</Text>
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
  tape: { borderRadius: Radius.md, borderWidth: 1, marginBottom: Spacing.sm },
  tapeHead: { flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingRight: Spacing.lg },
  tapeTap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.md, minHeight: 48, paddingLeft: Spacing.lg },
  count: { fontSize: FontSize.base },
  sites: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm, paddingHorizontal: Spacing.md, paddingBottom: Spacing.md },
  site: { flexBasis: '46%', flexGrow: 1, flexDirection: 'row', alignItems: 'center', borderRadius: Radius.sm, borderWidth: 1, paddingLeft: Spacing.md },
  siteName: { flexShrink: 1, fontSize: FontSize.md },
  siteInput: { flex: 1, minWidth: 56, minHeight: 44, textAlign: 'right', fontSize: FontSize.lg, paddingVertical: 8, paddingRight: Spacing.md },
  hint: { fontSize: FontSize.sm, lineHeight: 17, marginBottom: Spacing.sm, marginHorizontal: Spacing.xs },
  save: { borderRadius: Radius.md, alignItems: 'center', paddingVertical: 15, marginTop: Spacing.md },
  saveText: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold },
  del: { alignItems: 'center', paddingVertical: Spacing.lg },
  delText: { fontSize: FontSize.base, fontWeight: FontWeight.medium },
});
