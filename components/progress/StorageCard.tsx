/**
 * Where the photos are: one slim row on the photo screen, like a row in the
 * phone's settings. The details are one tap away. On the phone: the question
 * with what a sync gives (CloudSheet). In the cloud: a sheet with the sync
 * switch, and the second yes that lets the person's own ChatGPT or Claude open
 * the photos.
 */
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ProgressSheet } from '@/components/progress/ProgressSheet';
import { Icon, type IconName } from '@/components/ui/Icon';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { Toggle } from '@/components/ui/Toggle';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { haptics } from '@/lib/haptics';
import { tr } from '@/lib/i18n';

export function StorageCard({ offered, on, busy, failed, ai, onSync, onOff, onAi, onConnect }: {
  /** The cloud can be offered and its state is known. */
  offered: boolean; on: boolean; busy: boolean; failed: number; ai: boolean;
  onSync: () => void; onOff: () => void; onAi: (on: boolean) => void; onConnect: () => void;
}) {
  const { C } = useTheme();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => { if (!on) setOpen(false); }, [on]);

  const title = on ? tr('Photos synced to our cloud') : tr('Photos only on this phone');
  // A line of its own only when there is something to know and no sheet to say it.
  const note = !offered ? tr('If you delete the app, they go too.') : on && failed > 0 ? tr('Some photos are not synced yet.') : null;

  const setting = (icon: IconName, name: string, text: string, control: React.ReactNode) => (
    <View style={s.setting}>
      <Icon name={icon} size={20} color={C.textSecondary} />
      <View style={s.words}>
        <Text style={[s.name, { color: C.foreground }]}>{name}</Text>
        <Text style={[s.text, { color: C.textMuted }]}>{text}</Text>
      </View>
      {control}
    </View>
  );

  return (
    <>
      <Pressable
        onPress={() => { haptics.selection(); if (on) setOpen(true); else onSync(); }}
        disabled={!offered || busy}
        accessibilityRole={offered ? 'button' : undefined}
        accessibilityLabel={offered ? `${title}. ${on ? tr('Change||button') : tr('See what a sync gives')}` : undefined}
        style={({ pressed }) => [s.row, { backgroundColor: C.card, borderColor: C.borderSubtle, opacity: pressed ? 0.7 : 1 }]}
      >
        <Icon name={on ? 'cloud' : 'lock'} size={16} color={C.textSecondary} />
        <View style={s.words}>
          <Text style={[s.title, { color: C.foreground }]}>{title}</Text>
          {note && <Text style={[s.text, { color: C.textMuted }]}>{note}</Text>}
        </View>
        {busy ? <OrbLoader size="small" color={C.textMuted} /> : offered && (
          <>
            {!on && <Text style={[s.action, { color: C.textSecondary }]} maxFontSizeMultiplier={1.2}>{tr('Sync')}</Text>}
            <Icon name="chevron-right" size={16} color={C.textMuted} />
          </>
        )}
      </Pressable>

      <ProgressSheet visible={open} onClose={close}>
        <Text style={[s.head, { color: C.foreground }]} accessibilityRole="header">{tr('Your photos')}</Text>
        {setting('cloud', tr('Sync to the Overload cloud'),
          failed > 0 ? tr('Some photos are not synced yet. We will try again.') : tr('Safe, private, and on all your devices.'),
          busy ? <OrbLoader size="small" color={C.textMuted} /> : <Toggle value={on} onChange={onOff} label={tr('Sync to the Overload cloud')} />)}
        <View style={[s.line, { backgroundColor: C.borderSubtle }]} />
        {setting('message-circle', tr('Let your AI see them'),
          ai ? tr('Ask it: "What changed in my progress photos?"') : tr('Your own ChatGPT, Claude, Grok or Muse can compare your photos.'),
          <Toggle value={ai} onChange={onAi} label={tr('Let your AI see your progress photos')} />)}
        {ai && (
          <Pressable onPress={() => { close(); onConnect(); }} hitSlop={8} accessibilityRole="button" style={s.connect}>
            <Text style={[s.name, { color: C.foreground }]}>{tr('Connect ChatGPT, Claude, Grok or Muse')}</Text>
            <Icon name="chevron-right" size={16} color={C.textMuted} />
          </Pressable>
        )}
      </ProgressSheet>
    </>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, minHeight: 48, borderRadius: Radius.lg, borderWidth: 1, paddingHorizontal: Spacing.lg, paddingVertical: 12 },
  words: { flex: 1 },
  title: { fontSize: FontSize.base, fontWeight: FontWeight.medium },
  action: { fontSize: FontSize.base, fontWeight: FontWeight.medium, marginRight: -6 },
  text: { fontSize: FontSize.md, lineHeight: 18, marginTop: 2 },
  head: { fontSize: FontSize.xxl, fontWeight: FontWeight.semibold, marginBottom: Spacing.lg },
  setting: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  name: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold },
  line: { height: 1, marginVertical: Spacing.lg },
  connect: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: Spacing.lg, marginLeft: 20 + Spacing.md },
});
