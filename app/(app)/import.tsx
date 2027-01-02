import { useEffect } from 'react';
import { BackHandler, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { Spacing, Radius, FontSize, FontWeight } from '@/constants/theme';
import { HeroWash } from '@/components/ui/HeroWash';
import { PageSheet } from '@/components/ui/PageSheet';
import { HevyImportFlow } from '@/components/workout/HevyImportFlow';
import { useTheme } from '@/hooks/useTheme';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useIsGuestSession } from '@/lib/guestMode';
import { BackSwipeScroll, EdgeBackStrip } from '@/components/coach/EdgeSwipeBack';
import { tr } from '@/lib/i18n';

export default function ImportScreen() {
  const router = useRouter();
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  const isGuest = useIsGuestSession();
  const { user } = useClerkUser();

  // Hardware back returns to Profile.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { router.back(); return true; });
    return () => sub.remove();
  }, [router]);

  // ─── Guest gate ────────────────────────────────────────────────────────────
  if (isGuest || !user?.id) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: C.background }]} edges={['top']}>
        <Header C={C} onBack={() => router.back()} />
        <View style={styles.guestWrap}>
          <View style={[styles.guestIcon, { backgroundColor: C.glowBg }]}>
            <Icon name="lock" size={22} color={C.mutedFg} />
          </View>
          <Text style={[styles.guestTitle, { color: C.foreground }]}>{tr('Sign in to import')}</Text>
          <Text style={[styles.guestBody, { color: C.mutedFg }]}>
            {tr("Importing writes workouts to your account, so you'll need to be signed in first.")}
          </Text>
          <TouchableOpacity
            onPress={() => router.replace('/(auth)')}
            activeOpacity={0.85}
            style={[styles.primaryBtn, { backgroundColor: C.primary }]}
          >
            <Text style={[styles.primaryBtnText, { color: C.primaryFg }]}>{tr('Sign in')}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: C.background }]} edges={['top']}>
      <HeroWash />
      <Header C={C} onBack={() => router.back()} />
      {/* iOS has no swipe back on a tab route: this strip gives one. */}
      <EdgeBackStrip onBack={() => router.back()} />
      <PageSheet style={{ flex: 1, paddingTop: Spacing.sm, marginTop: 6 }}>
        <BackSwipeScroll onBack={() => router.back()}>
        <ScrollView
          contentContainerStyle={{ padding: Spacing.xl, paddingBottom: insets.bottom + 40 }}
          keyboardShouldPersistTaps="handled"
        >
          <HevyImportFlow userId={user.id} onHistory={() => router.replace('/(app)/history')} />
        </ScrollView>
        </BackSwipeScroll>
      </PageSheet>
    </SafeAreaView>
  );
}

// ─── Bits ────────────────────────────────────────────────────────────────────
function Header({ C, onBack }: { C: any; onBack: () => void }) {
  return (
    <View style={styles.header}>
      <TouchableOpacity
        onPress={onBack}
        style={[styles.backBtn, { backgroundColor: C.muted, borderColor: C.border }]}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      >
        <Icon name="chevron-left" size={18} color={C.foreground} />
      </TouchableOpacity>
      <View style={{ flex: 1 }}>
        <Text style={[styles.title, { color: C.foreground }]}>{tr('Import Data')}</Text>
        <Text style={[styles.subtitle, { color: C.mutedFg }]}>{tr('Bring your history in from another app')}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: Spacing.xl, paddingTop: Spacing.lg, paddingBottom: Spacing.md,
  },
  backBtn: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: FontSize.xl, fontWeight: FontWeight.black, letterSpacing: -0.5 },
  subtitle: { fontSize: FontSize.sm, marginTop: 2 },

  primaryBtn: { alignItems: 'center', justifyContent: 'center', borderRadius: Radius.lg, paddingVertical: 15 },
  primaryBtnText: { fontSize: FontSize.base, fontWeight: FontWeight.bold },
  guestWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: Spacing.xl, gap: 10 },
  guestIcon: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  guestTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.black },
  guestBody: { fontSize: FontSize.sm, textAlign: 'center', lineHeight: 20, marginBottom: 8 },
});
