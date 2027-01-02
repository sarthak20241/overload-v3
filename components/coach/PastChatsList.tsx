/**
 * ChatDrawer — Drona's past chats, as a drawer that slides in from the left
 * over the chat.
 *
 * A plain list of chat names (no cards), the edges fade out, and a bar floats
 * at the foot: "New" starts a chat, the magnifier opens search. Search reads
 * the names and the messages (lib/coachConversations.searchConversations) and
 * shows the words around a match. Tap a row to open it; hold a row to delete
 * it (asked first). The chat on screen carries a dot.
 *
 * The slide is a transform on the native driver, not a Reanimated
 * entering/exiting animation: those pin the native frame, and the coach sheet
 * resizes for the keyboard (see hooks/useSheetSlide).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated, View, Text, Pressable, FlatList, StyleSheet, TextInput, Keyboard, useWindowDimensions,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Icon } from '@/components/ui/Icon';
import { Spacing, Radius, FontSize, FontWeight } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { ThemedAlert } from '@/components/ui/ThemedAlert';
import { haptics } from '@/lib/haptics';
import { SHEET_IN, SHEET_OUT } from '@/lib/sheetSpring';
import type { CoachConversationHit, CoachConversationSummary } from '@/lib/coachConversations';
import { locale, tr } from '@/lib/i18n';

/** "Today", "Yesterday", a weekday inside the week, else a short date. */
export function whenLabel(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const n = new Date(now);
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(n) - startOf(d)) / 86_400_000);
  if (days <= 0) return tr('Today');
  if (days === 1) return tr('Yesterday');
  if (days < 7) return d.toLocaleDateString(locale(), { weekday: 'long' });
  const sameYear = d.getFullYear() === n.getFullYear();
  return d.toLocaleDateString(locale(), sameYear
    ? { day: 'numeric', month: 'short' }
    : { day: 'numeric', month: 'short', year: 'numeric' });
}

const FADE = 28;
const BAR_HEIGHT = 48;

export function ChatDrawer({
  visible,
  conversations,
  activeId,
  search,
  onOpen,
  onDelete,
  onNew,
  onClose,
}: {
  visible: boolean;
  conversations: CoachConversationSummary[];
  activeId: string | null;
  /** Chats that hold every typed word, best first. */
  search: (query: string) => CoachConversationHit[];
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
  onNew: () => void;
  onClose: () => void;
}) {
  const { C } = useTheme();
  const { width } = useWindowDimensions();
  const [pendingDelete, setPendingDelete] = useState<CoachConversationSummary | null>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');

  // Starts off screen, so the first frame after mount is never the open drawer.
  const x = useRef(new Animated.Value(-width)).current;
  const [mounted, setMounted] = useState(visible);
  // The close callback lands late: a drawer opened again must stay mounted.
  const visibleRef = useRef(visible);
  const unmountIfClosed = useCallback(() => {
    if (visibleRef.current) return;
    setMounted(false);
    setSearching(false);
    setQuery('');
  }, []);
  useEffect(() => {
    visibleRef.current = visible;
    if (visible) {
      // The list first, then the slide, so the drawer does not jump in.
      if (!mounted) { setMounted(true); return; }
      const raf = requestAnimationFrame(() => {
        Animated.spring(x, { toValue: 0, ...SHEET_IN, useNativeDriver: true }).start();
      });
      return () => cancelAnimationFrame(raf);
    }
    Animated.spring(x, { toValue: -width, ...SHEET_OUT, useNativeDriver: true })
      .start(({ finished }) => { if (finished) unmountIfClosed(); });
  }, [visible, mounted, width, x, unmountIfClosed]);

  const typed = query.trim();
  // `conversations` is a dependency on purpose: a delete changes the results.
  const rows: CoachConversationHit[] = useMemo(
    () => (searching && typed ? search(typed) : conversations),
    [searching, typed, search, conversations],
  );

  if (!mounted) return null;

  const clear = `${C.background}00`;
  const closeSearch = () => {
    Keyboard.dismiss();
    setSearching(false);
    setQuery('');
  };

  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, { backgroundColor: C.background, transform: [{ translateX: x }] }]}
      pointerEvents={visible ? 'auto' : 'none'}
    >
      {searching ? (
        <View style={s.top}>
          <View style={[s.searchBox, { backgroundColor: C.muted }]}>
            <Icon name="search" size={16} color={C.textMuted} />
            {/* No `value`: a text box in this sheet that is fed its own text
                back drops letters on Android. It unmounts to clear. */}
            <TextInput
              autoFocus
              defaultValue=""
              onChangeText={setQuery}
              placeholder={tr('Search your chats')}
              placeholderTextColor={C.textMuted}
              style={[s.searchInput, { color: C.foreground }]}
              returnKeyType="search"
              autoCorrect={false}
              autoCapitalize="none"
              accessibilityLabel={tr('Search your chats')}
            />
          </View>
          <Pressable
            onPress={closeSearch}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={tr('Close search')}
            style={[s.roundBtn, { backgroundColor: C.muted }]}
          >
            <Icon name="x" size={16} color={C.foreground} />
          </Pressable>
        </View>
      ) : (
        <View style={s.top}>
          <Text style={[s.heading, { color: C.foreground }]}>{tr('Chats')}</Text>
          <Pressable
            onPress={onClose}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={tr('Back to chat')}
            style={[s.roundBtn, { backgroundColor: C.muted, marginLeft: 'auto' }]}
          >
            <Icon name="x" size={16} color={C.foreground} />
          </Pressable>
        </View>
      )}

      <View style={s.listWrap}>
        <FlatList
          data={rows}
          keyExtractor={(c) => c.id}
          contentContainerStyle={[s.list, searching && s.listSearching]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <View style={s.empty}>
              <Icon name={searching ? 'search' : 'message-circle'} size={24} color={C.textMuted} />
              <Text style={[s.emptyTitle, { color: C.foreground }]}>
                {searching ? tr('No chat has those words') : tr('Nothing here yet')}
              </Text>
              <Text style={[s.emptySub, { color: C.textSecondary }]}>
                {searching
                  ? tr('Try one word from the chat you want.')
                  : tr('Every chat with Drona AI lands here once you send a message.')}
              </Text>
            </View>
          }
          ListFooterComponent={
            rows.length > 0 && !searching
              ? <Text style={[s.hint, { color: C.textMuted }]}>{tr('Hold a chat to delete it.')}</Text>
              : null
          }
          renderItem={({ item }) => {
            const current = item.id === activeId;
            return (
              <Pressable
                onPress={() => { haptics.tick(); Keyboard.dismiss(); onOpen(item.id); }}
                onLongPress={() => { haptics.warning(); setPendingDelete(item); }}
                delayLongPress={350}
                accessibilityRole="button"
                accessibilityLabel={`${item.title}. ${whenLabel(item.updatedAt)}${current ? tr('. Open now') : ''}`}
                accessibilityHint={tr('Hold to delete')}
                style={({ pressed }) => [s.row, { opacity: pressed ? 0.55 : 1 }]}
              >
                <View style={s.rowLine}>
                  <Text numberOfLines={1} style={[s.rowTitle, { color: C.foreground }]}>{item.title}</Text>
                  {current && <View style={[s.dot, { backgroundColor: C.accentText }]} />}
                </View>
                {!!item.snippet && (
                  <Text numberOfLines={1} style={[s.rowSnippet, { color: C.textMuted }]}>{item.snippet}</Text>
                )}
              </Pressable>
            );
          }}
        />
        <LinearGradient pointerEvents="none" colors={[C.background, clear]} style={[s.fade, { top: 0 }]} />
        <LinearGradient pointerEvents="none" colors={[clear, C.background]} style={[s.fade, { bottom: 0 }, !searching && s.fadeFoot]} />
      </View>

      {/* Search mode has no bar: the keyboard lifts the sheet, and a bar there
          would sit on the results. */}
      {!searching && (
        <View style={s.bar} pointerEvents="box-none">
          <Pressable
            onPress={() => { haptics.tick(); onNew(); }}
            accessibilityRole="button"
            accessibilityLabel={tr('Start a new chat')}
            style={({ pressed }) => [s.newBtn, { backgroundColor: C.accent, opacity: pressed ? 0.85 : 1 }]}
          >
            <Icon name="edit" size={16} color={C.accentFg} />
            <Text style={[s.newText, { color: C.accentFg }]}>{tr('New')}</Text>
          </Pressable>
          {conversations.length > 0 && (
            <Pressable
              onPress={() => { haptics.tick(); setSearching(true); }}
              accessibilityRole="button"
              accessibilityLabel={tr('Search your chats')}
              style={({ pressed }) => [
                s.barBtn,
                { backgroundColor: C.muted, borderColor: C.borderSubtle, opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <Icon name="search" size={18} color={C.foreground} />
            </Pressable>
          )}
        </View>
      )}

      <ThemedAlert
        visible={!!pendingDelete}
        icon="trash-2"
        iconColor={C.dangerText}
        title={tr('Delete this chat?')}
        message={tr('Drona AI keeps what it learned about you. Only these messages go.')}
        buttons={[
          { text: tr('Keep it'), onPress: () => setPendingDelete(null) },
          {
            text: tr('Delete'),
            style: 'destructive',
            onPress: () => {
              const target = pendingDelete;
              setPendingDelete(null);
              if (target) onDelete(target.id);
            },
          },
        ]}
        onClose={() => setPendingDelete(null)}
      />
    </Animated.View>
  );
}

const s = StyleSheet.create({
  top: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    paddingHorizontal: Spacing.xl, paddingVertical: Spacing.lg, minHeight: 64,
  },
  heading: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  roundBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  searchBox: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    height: 40, borderRadius: Radius.full, paddingHorizontal: Spacing.md,
  },
  searchInput: { flex: 1, fontSize: FontSize.base, paddingVertical: 0 },
  listWrap: { flex: 1 },
  list: {
    paddingHorizontal: Spacing.xl, paddingTop: Spacing.sm,
    paddingBottom: BAR_HEIGHT + Spacing.xl * 2, flexGrow: 1,
  },
  row: { paddingVertical: 13 },
  rowLine: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  rowTitle: { flexShrink: 1, fontSize: FontSize.lg, lineHeight: 22 },
  rowSnippet: { fontSize: FontSize.sm, lineHeight: 18, marginTop: 2 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  hint: { fontSize: FontSize.xs, marginTop: Spacing.lg },
  fade: { position: 'absolute', left: 0, right: 0, height: FADE },
  fadeFoot: { height: BAR_HEIGHT + Spacing.xl * 2 },
  listSearching: { paddingBottom: Spacing.xl },
  bar: {
    position: 'absolute', left: Spacing.xl, right: Spacing.xl, bottom: Spacing.xl,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
  newBtn: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    height: BAR_HEIGHT, borderRadius: Radius.full, paddingHorizontal: Spacing.xl,
  },
  newText: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  barBtn: {
    width: BAR_HEIGHT, height: BAR_HEIGHT, borderRadius: BAR_HEIGHT / 2, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: Spacing.xl, paddingVertical: 40 },
  emptyTitle: { fontSize: FontSize.base, fontWeight: FontWeight.semibold, marginTop: 6 },
  emptySub: { fontSize: FontSize.sm, textAlign: 'center', lineHeight: 18 },
});
