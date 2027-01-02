/**
 * The one feedback form: a problem, a feature request, or anything else, into
 * bug_reports (read on the admin site, /feedback). Opened from Profile, and by
 * FeedbackAsk on some days.
 */
import { useBodyPause } from '@/hooks/useBodyPause';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, BackHandler, Keyboard, Platform, Pressable, StyleSheet, Text, TouchableOpacity, View, findNodeHandle } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { Icon } from '@/components/ui/Icon';
import { Portal } from '@/components/ui/Portal';
import { SheetTextInput } from '@/components/ui/SheetTextInput';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { useToast } from '@/components/ui/Toast';
import { FistBump } from '@/components/ui/FistBump';
import { haptics } from '@/lib/haptics';
import { useSheetSlide } from '@/hooks/useSheetSlide';
import { SheetView } from '@/components/ui/SheetView';
import { keyboardCover } from '@/hooks/keyboardCover';
import { useTheme } from '@/hooks/useTheme';
import { useClerkUser } from '@/hooks/useClerkUser';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { isSupabaseConfigured, useSupabaseClient } from '@/lib/supabase';
import { feedbackTitle } from '@/lib/feedbackAsk';
import { writeFeedbackAt } from '@/lib/feedbackStore';
import { track } from '@/lib/analytics';
import { tr } from '@/lib/i18n';

const KINDS = [
  { v: 'problem', label: tr('Problem'), hint: tr('What did not work?') },
  { v: 'idea', label: tr('Feature request'), hint: tr('What do you want us to build?') },
  { v: 'other', label: tr('Other'), hint: tr('Tell us anything.') },
] as const;
type Kind = (typeof KINDS)[number]['v'];

/** How long the thank you stays before the sheet closes by itself. */
const THANKS_MS = 3500;

export function FeedbackSheet({ visible, source, onClose }: {
  visible: boolean;
  /** 'prompt' = we asked; 'profile' = they came here themselves. */
  source: 'profile' | 'prompt';
  onClose: () => void;
}) {
  const { C } = useTheme();
  useBodyPause(visible);
  const insets = useSafeAreaInsets();
  const supabase = useSupabaseClient();
  const { user } = useClerkUser();
  const toast = useToast();
  const [kind, setKind] = useState<Kind>('problem');
  const [words, setWords] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [kbHeight, setKbHeight] = useState(0);
  // Transform-driven slide: entering/exiting would pin the frame and swallow
  // the keyboard lift below (hooks/useSheetSlide).
  const { mounted, slide } = useSheetSlide(visible);

  // A screen reader stays on the screen behind unless it is moved to the title
  // (as components/coach/DronaCardPopup does).
  const titleRef = useRef<Text>(null);
  useEffect(() => {
    if (!visible) return;
    const t = setTimeout(() => {
      const node = titleRef.current ? findNodeHandle(titleRef.current) : null;
      if (node) AccessibilityInfo.setAccessibilityFocus(node);
    }, 320); // after the slide, so the focus lands on a settled view
    return () => clearTimeout(t);
  }, [visible]);

  // A new opening starts at the form again.
  useEffect(() => { if (visible) setSent(false); }, [visible]);
  useEffect(() => {
    if (!visible || !sent) return;
    // The tap comes as the fists meet.
    const bump = setTimeout(haptics.success, 1550);
    const done = setTimeout(onClose, THANKS_MS);
    return () => { clearTimeout(bump); clearTimeout(done); };
  }, [visible, sent, onClose]);

  // The portal window is not resized for the keyboard, so lift the sheet here.
  useEffect(() => {
    if (!visible) { setKbHeight(0); return; }
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (e) => setKbHeight(keyboardCover(e)));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKbHeight(0));
    return () => { show.remove(); hide.remove(); };
  }, [visible]);

  // <Portal> has no onRequestClose: the Android back button closes it.
  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [visible, onClose]);

  const send = async () => {
    const text = words.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      if (isSupabaseConfigured) {
        const { error } = await supabase.from('bug_reports').insert({
          user_id: user?.id ?? null,
          title: feedbackTitle(text),
          description: text,
          category: kind,
          source,
          app_version: Constants.expoConfig?.version ?? null,
          platform: Platform.OS,
          os_version: String(Platform.Version),
        });
        if (error) throw new Error(error.message);
      }
      track('feedback_sent', { kind, source });
      if (user?.id) void writeFeedbackAt(user.id);
      setWords('');
      setKind('problem');
      Keyboard.dismiss();
      setSent(true);
    } catch {
      // The words stay in the box, to send again.
      toast.error(tr('Could not send. Please try again later.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <Portal>
      {mounted && (
        <View
          style={styles.backdrop}
          collapsable={false}
          pointerEvents={visible ? 'auto' : 'none'}
          accessibilityViewIsModal={visible}
          importantForAccessibility="yes"
        >
          {visible && (
            <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)} style={[StyleSheet.absoluteFill, { backgroundColor: C.overlay }]}>
              <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
            </Animated.View>
          )}
          <SheetView slide={slide} style={[styles.sheet, {
            backgroundColor: C.elevated,
            borderTopColor: C.borderSubtle,
            marginBottom: kbHeight,
            paddingBottom: insets.bottom + 24,
          }]}>
            <View style={styles.handle}>
              <View style={[styles.handleBar, { backgroundColor: C.handle }]} />
            </View>

            {sent ? (
              <Animated.View entering={FadeIn.duration(250)} style={styles.thanks} accessibilityLiveRegion="polite">
                <FistBump holeColor={C.elevated} />
                <Text style={[styles.title, { color: C.foreground }]}>{tr('Thank you!')}</Text>
                <Text style={[styles.thanksText, { color: C.textMuted }]}>{tr('We read every one.')}</Text>
              </Animated.View>
            ) : (
            <>
            <View style={styles.header}>
              <View style={{ flex: 1 }}>
                <Text ref={titleRef} style={[styles.title, { color: C.foreground }]}>
                  {source === 'prompt' ? tr('How is Overload for you?') : tr('Feedback')}
                </Text>
                <Text style={[styles.subtitle, { color: C.textMuted }]}>
                  {tr('Tell us what is broken or what you want next.')}
                </Text>
              </View>
              <TouchableOpacity onPress={onClose} style={[styles.close, { backgroundColor: C.glowBg }]} accessibilityRole="button" accessibilityLabel={tr('Close')}>
                <Icon name="x" size={16} color={C.mutedFg} />
              </TouchableOpacity>
            </View>

            <View style={styles.kinds}>
              {KINDS.map((k) => {
                const active = kind === k.v;
                return (
                  <TouchableOpacity
                    key={k.v}
                    onPress={() => setKind(k.v)}
                    disabled={sending}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    style={[styles.kind, { backgroundColor: active ? C.primary : 'transparent', borderColor: active ? C.primary : C.borderLight }]}
                  >
                    <Text maxFontSizeMultiplier={1.3} style={[styles.kindText, { color: active ? C.primaryFg : C.textSecondary }]}>{k.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <SheetTextInput
              // What is being sent stays as it is, so nothing typed meanwhile is lost.
              editable={!sending}
              value={words}
              onChangeText={setWords}
              placeholder={KINDS.find((k) => k.v === kind)!.hint}
              placeholderTextColor={C.textDim}
              maxLength={1000}
              multiline
              numberOfLines={4}
              style={[styles.input, { backgroundColor: C.glowBg, borderColor: C.borderSubtle, color: C.foreground }]}
            />

            <TouchableOpacity
              onPress={send}
              disabled={!words.trim() || sending}
              accessibilityRole="button"
              style={[styles.send, { backgroundColor: C.accent, opacity: !words.trim() || sending ? 0.4 : 1 }]}
            >
              {sending ? (
                <OrbLoader color={C.primaryFg} />
              ) : (
                <>
                  <Icon name="send" size={14} color={C.primaryFg} />
                  <Text maxFontSizeMultiplier={1.3} style={[styles.sendText, { color: C.primaryFg }]}>{tr('Send')}</Text>
                </>
              )}
            </TouchableOpacity>
            </>
            )}
          </SheetView>
        </View>
      )}
    </Portal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, paddingHorizontal: Spacing.xl },
  handle: { alignItems: 'center', paddingTop: 10, paddingBottom: 6 },
  handleBar: { width: 40, height: 4, borderRadius: 2 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 16, marginTop: 4 },
  thanks: { alignItems: 'center', paddingTop: 8, paddingBottom: 16, gap: 4 },
  thanksText: { fontSize: FontSize.sm, textAlign: 'center' },
  title: { fontSize: FontSize.lg, fontWeight: FontWeight.bold },
  subtitle: { fontSize: FontSize.sm, marginTop: 2 },
  close: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  kinds: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  kind: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: Radius.full, borderWidth: 1 },
  kindText: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: FontSize.base, marginBottom: 12, minHeight: 100, textAlignVertical: 'top' },
  send: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 14, borderRadius: 12 },
  sendText: { fontSize: FontSize.base, fontWeight: FontWeight.bold },
});
