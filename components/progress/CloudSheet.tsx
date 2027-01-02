/**
 * The question: only on this phone, or also in the Overload cloud? The phone is
 * the default, and the sheet says so first. Nothing goes up without a tap on the
 * main button; closing the sheet is not a yes (lib/progressPhotos askForCloud).
 *
 * The second yes is here too: may their own ChatGPT or Claude open the photos?
 * It starts off each time and only a tap turns it on (the privacy page says so).
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ProgressSheet } from '@/components/progress/ProgressSheet';
import { Icon, type IconName } from '@/components/ui/Icon';
import { PressableScale } from '@/components/ui/PressableScale';
import { Toggle } from '@/components/ui/Toggle';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { tr } from '@/lib/i18n';

/** What the cloud gives. */
const GAINS: { icon: IconName; title: string; text: string }[] = [
  { icon: 'shield', title: tr('Never lose them'), text: tr('Delete the app or change phones. Your photos come back.') },
  { icon: 'smartphone', title: tr('See them on all your devices'), text: tr('Sign in, and they are there.') },
];

export function CloudSheet({ visible, busy, onYes, onPhone, onClose }: {
  visible: boolean; busy: boolean; onYes: (withAi: boolean) => void; onPhone: () => void; onClose: () => void;
}) {
  const { C } = useTheme();
  const [ai, setAi] = useState(false);
  useEffect(() => { if (visible) setAi(false); }, [visible]);
  return (
    <ProgressSheet visible={visible} onClose={onClose}>
      <View style={[s.now, { backgroundColor: C.muted, borderColor: C.border }]}>
        <Icon name="lock" size={14} color={C.textSecondary} />
        <Text style={[s.nowText, { color: C.textSecondary }]}>{tr('Now: saved only on this phone')}</Text>
      </View>
      <Text style={[s.title, { color: C.foreground }]} accessibilityRole="header">{tr('Sync to the Overload cloud?')}</Text>
      <Text style={[s.body, { color: C.textSecondary }]}>{tr('Your choice. Here is what you get.')}</Text>
      {GAINS.map((g) => (
        <View key={g.title} style={s.gain}>
          <View style={[s.tile, { backgroundColor: C.muted, borderColor: C.border }]}><Icon name={g.icon} size={20} color={C.foreground} /></View>
          <View style={s.words}>
            <Text style={[s.gainTitle, { color: C.foreground }]}>{g.title}</Text>
            <Text style={[s.gainText, { color: C.textMuted }]}>{g.text}</Text>
          </View>
        </View>
      ))}
      <View style={[s.ask, { backgroundColor: C.muted, borderColor: C.border }]}>
        <Icon name="message-circle" size={20} color={C.foreground} />
        <View style={s.words}>
          <Text style={[s.gainTitle, { color: C.foreground }]}>{tr('Let my AI see them too')}</Text>
          <Text style={[s.gainText, { color: C.textMuted }]}>{tr('Your own ChatGPT, Claude, Grok or Muse can compare them. That company gets the photos it opens.')}</Text>
        </View>
        <Toggle value={ai} onChange={(v) => { if (!busy) setAi(v); }} label={tr('Let my ChatGPT, Claude, Grok or Muse see my progress photos')} />
      </View>
      <PressableScale onPress={() => onYes(ai)} disabled={busy} accessibilityRole="button" style={[s.yes, { backgroundColor: C.accent, opacity: busy ? 0.5 : 1 }]}>
        <Icon name="cloud" size={18} color={C.primaryFg} />
        <Text style={[s.yesText, { color: C.primaryFg }]}>{busy ? tr('Syncing') : tr('Sync my photos')}</Text>
      </PressableScale>
      <Pressable onPress={onPhone} disabled={busy} accessibilityRole="button" style={s.no}>
        <Text style={[s.noText, { color: C.textSecondary }]}>{tr('Keep them only on this phone')}</Text>
      </Pressable>
      <Text style={[s.foot, { color: C.textMuted }]}>{tr('Private to your account. Turn it off any time, and we delete the cloud copies.')}</Text>
    </ProgressSheet>
  );
}

const s = StyleSheet.create({
  now: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, borderRadius: Radius.full, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 6 },
  nowText: { flexShrink: 1, fontSize: FontSize.sm, fontWeight: FontWeight.medium },
  title: { fontSize: FontSize.xxl, fontWeight: FontWeight.semibold, marginTop: Spacing.md },
  body: { fontSize: FontSize.base, lineHeight: 20, marginTop: 4, marginBottom: Spacing.lg },
  gain: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, marginBottom: Spacing.lg },
  tile: { width: 44, height: 44, borderRadius: Radius.md, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  words: { flex: 1 },
  gainTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold },
  gainText: { fontSize: FontSize.base, lineHeight: 19, marginTop: 1 },
  ask: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, borderRadius: Radius.md, borderWidth: 1, padding: Spacing.md, marginBottom: Spacing.sm },
  yes: { flexDirection: 'row', justifyContent: 'center', gap: Spacing.sm, borderRadius: Radius.md, alignItems: 'center', paddingVertical: 15, marginTop: Spacing.sm },
  yesText: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold },
  no: { alignItems: 'center', paddingVertical: Spacing.lg },
  noText: { fontSize: FontSize.base, fontWeight: FontWeight.medium },
  foot: { fontSize: FontSize.sm, lineHeight: 17, textAlign: 'center', marginBottom: Spacing.sm },
});
