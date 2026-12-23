/**
 * Where the photos are, on the photo screen. On the phone: what a sync would
 * give, and one button. In the cloud: the switch, and the second yes that lets
 * the person's own ChatGPT or Claude open them.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CLOUD_GAINS } from '@/components/progress/CloudSheet';
import { Icon } from '@/components/ui/Icon';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { PressableScale } from '@/components/ui/PressableScale';
import { Toggle } from '@/components/ui/Toggle';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

export function StorageCard({ offered, on, busy, failed, ai, onSync, onOff, onAi, onConnect }: {
  /** The cloud can be offered and its state is known. */
  offered: boolean; on: boolean; busy: boolean; failed: number; ai: boolean;
  onSync: () => void; onOff: () => void; onAi: (on: boolean) => void; onConnect: () => void;
}) {
  const { C } = useTheme();
  return (
    <View style={[s.card, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
      <View style={s.row}>
        <Icon name={on ? 'cloud' : 'lock'} size={18} color={C.textSecondary} />
        <View style={s.words}>
          <Text style={[s.title, { color: C.foreground }]}>{on ? 'Synced to the Overload cloud' : 'Saved only on this phone'}</Text>
          <Text style={[s.text, { color: C.textMuted }]}>
            {on
              ? failed > 0 ? 'Some photos are not synced yet. We will try again.' : 'Safe, private, and on all your devices.'
              : offered ? 'Private by default. If you delete the app, they go too. Want more? Sync them:' : 'Not on our servers, and no AI sees them. If you delete the app, they go too.'}
          </Text>
        </View>
        {on && offered && (busy ? <OrbLoader size="small" color={C.textMuted} /> : <Toggle value onChange={onOff} label="Sync to the Overload cloud" />)}
      </View>

      {!on && offered && (
        <>
          <View style={s.gains}>
            {CLOUD_GAINS.map((g) => (
              <View key={g.short} style={s.gain}>
                <View style={[s.tile, { backgroundColor: C.muted }]}><Icon name={g.icon} size={18} color={C.foreground} /></View>
                <Text style={[s.gainText, { color: C.textSecondary }]} maxFontSizeMultiplier={1.2}>{g.short}</Text>
              </View>
            ))}
          </View>
          <PressableScale onPress={onSync} disabled={busy} accessibilityRole="button" style={[s.sync, { borderColor: C.border }]}>
            {busy ? <OrbLoader size="small" color={C.textMuted} /> : <Text style={[s.syncText, { color: C.foreground }]}>Sync to the Overload cloud</Text>}
          </PressableScale>
        </>
      )}

      {on && offered && (
        <View style={[s.ai, { borderTopColor: C.borderSubtle }]}>
          <View style={s.row}>
            <Icon name="message-circle" size={18} color={C.textSecondary} />
            <View style={s.words}>
              <Text style={[s.title, { color: C.foreground }]}>Let your AI see them</Text>
              <Text style={[s.text, { color: C.textMuted }]}>
                {ai ? 'Ask it: "What changed in my progress photos?"' : 'Your own ChatGPT or Claude can compare your photos.'}
              </Text>
            </View>
            <Toggle value={ai} onChange={onAi} label="Let your AI see your progress photos" />
          </View>
          {ai && (
            <Pressable onPress={onConnect} hitSlop={8} accessibilityRole="button" style={s.connect}>
              <Text style={[s.connectText, { color: C.foreground }]}>Connect ChatGPT or Claude</Text>
              <Icon name="chevron-right" size={16} color={C.textMuted} />
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  card: { borderRadius: Radius.lg, borderWidth: 1, padding: Spacing.lg, marginTop: Spacing.xl },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  words: { flex: 1 },
  title: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold },
  text: { fontSize: FontSize.md, lineHeight: 18, marginTop: 2 },
  gains: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.lg },
  gain: { flex: 1, alignItems: 'center', gap: 6 },
  tile: { width: 40, height: 40, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
  gainText: { fontSize: FontSize.sm, textAlign: 'center' },
  sync: { minHeight: 46, borderRadius: Radius.md, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 12, marginTop: Spacing.lg },
  syncText: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  ai: { borderTopWidth: 1, marginTop: Spacing.lg, paddingTop: Spacing.lg },
  connect: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: Spacing.md, marginLeft: 18 + Spacing.md },
  connectText: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
});
