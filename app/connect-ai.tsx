// Use Overload in ChatGPT, Claude, Grok or Muse, in the paywall's glass
// (components/paywall/PaywallParts.tsx): a chat card shows what it does, three
// short step cards show how, and one button does the next step. ChatGPT and
// Claude: open our page in their directory. Grok: copy our link, then open its
// connectors. Muse: copy a prompt, then open Muse. Things to try and the fine
// print sit behind one row, closed.
//
// The connector itself is supabase/functions/mcp. It serves Pro, trial and
// Connect accounts (hasConnectorAccess in supabase/functions/mcp/access.ts),
// so an account with none of those sees the way to a plan instead.
import { useEffect, useRef, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { HeroWash } from '@/components/ui/HeroWash';
import { Icon } from '@/components/ui/Icon';
import { FontFamily, IconSize, Shadow } from '@/constants/theme';
import { useCoachAccess } from '@/hooks/useCoachAccess';
import { useClerkUser } from '@/hooks/useClerkUser';
import { setConnectNudge } from '@/lib/connectNudge';
import { PressableScale } from '@/components/ui/PressableScale';
import { useToast } from '@/components/ui/Toast';
import { Bubble, GlassCaption, GlassCard, useGlass } from '@/components/paywall/PaywallParts';
import { track } from '@/lib/analytics';
import { copyToClipboard } from '@/lib/clipboard';
import {
  AI_APPS,
  COPY_TEXT,
  MUSE_CLIENT_ID,
  openUrl,
  SETUP_KIND,
  SHORT_STEPS,
  stepMarks,
  TRY_ASKING,
  type AiApp,
} from '@/lib/aiConnect';
import { tr } from '@/lib/i18n';

const APP_LABEL: Record<AiApp, string> = Object.fromEntries(AI_APPS.map((a) => [a.id, a.label])) as Record<AiApp, string>;

export default function ConnectAiScreen() {
  const g = useGlass();
  const { C } = g;
  const router = useRouter();
  const toast = useToast();
  const { access, loading } = useCoachAccess();
  const { user } = useClerkUser();
  const [app, setApp] = useState<AiApp>('chatgpt');
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [details, setDetails] = useState(false);
  const [opened, setOpened] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  const kind = SETUP_KIND[app];
  const copyText = COPY_TEXT[kind];
  const copyWord = kind === 'link' ? tr('link') : tr('prompt');
  // Copy failed: scroll to the selectable text in the row below the steps. Its
  // y comes from that block's onLayout; if the row is closed, the scroll
  // waits until it has opened and laid out.
  const linkY = useRef<number | null>(null);
  const scrollToLink = useRef(false);

  // Same rule as the server (mcp/access.ts hasConnectorAccess): a paid plan,
  // a live trial, or an active Overload Connect plan.
  const known = !loading && access.state !== 'unknown';
  const hasPlan = access.state === 'paid' || access.state === 'trialing' || access.connect === true;
  const needsPlan = known && !hasPlan;

  useEffect(() => {
    track('ai_connect_opened');
  }, []);

  // From the paywall's success screen (a new Connect buyer) there is nothing
  // to go back to: close to the dashboard. From Profile, go back to Profile.
  const { from } = useLocalSearchParams<{ from?: string }>();
  const leave = () => {
    if (from === 'paywall') router.replace('/(app)');
    else if (router.canGoBack()) router.back();
    else router.replace('/(app)/profile' as any);
  };

  const pick = (id: AiApp) => {
    if (id === app) return;
    setApp(id);
    setOpened(false);
    setCopied(false);
    setCopyFailed(false);
    track('ai_connect_app_switched', { app: id });
  };

  // Grok's link or Muse's prompt: the others have nothing to copy.
  const copy = async () => {
    if (!copyText) return;
    const ok = await copyToClipboard(copyText);
    track('ai_connect_link_copied', { ok, app, what: copyWord });
    if (ok) {
      setCopied(true);
      toast.success(kind === 'link' ? tr('Link copied') : tr('Prompt copied'));
    } else {
      // The text is selectable in the row below, so open that.
      setCopyFailed(true);
      if (details && linkY.current != null) {
        scrollRef.current?.scrollTo({ y: Math.max(0, linkY.current - 16), animated: true });
      } else {
        scrollToLink.current = true;
        setDetails(true);
      }
      toast.error(tr('Could not copy. Press and hold the {copyWord} below to copy it.', { copyWord }));
    }
  };

  // Muse asks for this after the prompt is sent, so it is not a step: the
  // step marks stay as they are.
  const copyClientId = async () => {
    const ok = await copyToClipboard(MUSE_CLIENT_ID);
    track('ai_connect_link_copied', { ok, app, what: 'client_id' });
    if (ok) toast.success(tr('Client ID copied'));
    else toast.error(tr('Could not copy. Press and hold the Client ID to copy it.'));
  };

  // Where each app opens, and why: lib/aiConnect.ts openUrl (tested).
  const openApp = () => {
    track('ai_connect_app_opened', { app });
    // Only once it really opened. That does not prove they connected, but this
    // app gets no sign of that, so the dashboard's "Connect your AI" reminder
    // goes away here. Profile still opens this screen.
    Linking.openURL(openUrl(app))
      .then(() => {
        setOpened(true);
        if (user?.id) void setConnectNudge(user.id, 'done');
      })
      .catch(() => toast.error(tr('Could not open {x}.', { x: APP_LABEL[app] })));
  };

  // Step looks: lib/aiConnect.ts stepMarks (tested). Grok and Muse need
  // first; the button is "Open" once it is copied (or copying failed).
  const marks = stepMarks({ kind, copied, copyFailed, opened, needsPlan });
  const canOpen = !copyText || copied || copyFailed;
  const cta = !canOpen ? (kind === 'link' ? tr('Copy your link') : tr('Copy setup prompt')) : kind === 'plugin' ? tr('Open Overload in {x}', { x: APP_LABEL[app] }) : tr('Open {x}', { x: APP_LABEL[app] });

  return (
    <SafeAreaView style={[s.root, { backgroundColor: C.background }]} edges={['top', 'bottom']}>
      <HeroWash fade />
      <View style={s.topBar}>
        <TouchableOpacity
          onPress={leave}
          accessibilityRole="button"
          accessibilityLabel={tr('Close')}
          style={s.closeHit}
        >
          <View style={[s.closeBtn, { backgroundColor: g.quietFill }]}>
            <Icon name="x" size={IconSize.md} color={C.textSecondary} />
          </View>
        </TouchableOpacity>
      </View>

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={s.body}
        showsVerticalScrollIndicator={false}
      >
        <Text style={[s.title, { color: C.foreground }]} accessibilityRole="header">{tr('Overload, inside your AI')}</Text>
        <Text style={[s.sub, { color: C.textSecondary }]}>{tr('Log and ask from the chat you already use.')}</Text>

        {/* Which app */}
        <View
          accessibilityRole="tablist"
          style={[s.switch, { backgroundColor: g.quietFill, borderColor: g.quietEdge, borderTopColor: g.quietTop }]}
        >
          {AI_APPS.map(({ id }) => {
            const on = id === app;
            return (
              <TouchableOpacity
                key={id}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                // The pill is 36 tall; the slop stays inside the switch's
                // 3 px padding (Android drops touches outside the parent).
                hitSlop={{ top: 3, bottom: 3 }}
                onPress={() => pick(id)}
                style={[s.switchItem, on && { backgroundColor: g.selectedPill }]}
              >
                <Text
                  // Four names share one row: at 360 px "ChatGPT" just fits.
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.15}
                  style={[
                    s.switchText,
                    { color: on ? C.foreground : C.textSecondary },
                    on && { fontFamily: FontFamily.onboardingHeading },
                  ]}
                >
                  {APP_LABEL[id]}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* What it does: the hero */}
        <View style={s.heroGap}>
          <GlassCard>
            <GlassCaption text={tr('In your {x}', { x: APP_LABEL[app] })} />
            <Bubble mine text={tr('I ate 2 eggs and toast')} />
            <Bubble text={tr('Saved to Overload. 310 calories.')} />
            <Bubble mine text={tr('How was my protein this week?')} />
            <Bubble text={tr('Low on 4 of 7 days.')} />
          </GlassCard>
        </View>

        {/* How: three short steps */}
        <View style={s.steps}>
          {SHORT_STEPS[app].map((step, i) => {
            const done = marks[i] === 'done';
            const next = marks[i] === 'next';
            return (
              <TouchableOpacity
                key={step.title}
                // Step 1 does its own job on a tap: copies the text (again,
                // once the button says Open), or opens our plugin page.
                disabled={i !== 0 || needsPlan}
                onPress={copyText ? copy : openApp}
                activeOpacity={0.7}
                accessible
                accessibilityRole={i === 0 && !needsPlan ? 'button' : undefined}
                accessibilityLabel={(done ? tr('Step {i}, done. {title}. {detail}', { i: i + 1, title: tr(step.title), detail: tr(step.detail) }) : tr('Step {i}. {title}. {detail}', { i: i + 1, title: tr(step.title), detail: tr(step.detail) }))}
                accessibilityHint={i !== 0 || needsPlan ? undefined : copyText ? tr('Copies the {copyWord}', { copyWord }) : tr('Opens {x}', { x: APP_LABEL[app] })}
                style={[s.step, { backgroundColor: g.quietFill, borderColor: g.quietEdge, borderTopColor: g.quietTop }]}
              >
                <View style={[s.stepDot, { backgroundColor: next || done ? g.lime : g.selectedPill }]}>
                  {done ? (
                    <Icon name="check" size={IconSize.xs} color={g.onLime} />
                  ) : (
                    <Text style={[s.stepNum, { color: next ? g.onLime : C.foreground }]}>{i + 1}</Text>
                  )}
                </View>
                <View style={s.stepTextWrap}>
                  <Text style={[s.stepTitle, { color: C.foreground }]}>{tr(step.title)}</Text>
                  <Text style={[s.stepDetail, { color: C.textSecondary }]}>{tr(step.detail)}</Text>
                </View>
                {i === 0 && !!copyText && copied && !needsPlan && (
                  <Icon name="copy" size={IconSize.sm} color={C.textSecondary} />
                )}
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Muse nearly always asks for this, so it is never behind the row below */}
        {kind === 'prompt' && (
          <View style={[s.step, s.idCard, { backgroundColor: g.quietFill, borderColor: g.quietEdge, borderTopColor: g.quietTop }]}>
            <View style={s.stepTextWrap}>
              <Text style={[s.stepDetail, { color: C.textSecondary }]}>{tr('Client ID, when Muse asks for it')}</Text>
              <Text selectable style={[s.link, { color: C.foreground }]}>{MUSE_CLIENT_ID}</Text>
              <Text style={[s.stepDetail, { color: C.textSecondary }]}>{tr('Leave the client secret empty.')}</Text>
            </View>
            <TouchableOpacity onPress={copyClientId} style={s.copyHit} accessibilityRole="button" accessibilityLabel={tr('Copy Client ID')}>
              <Icon name="copy" size={IconSize.md} color={C.textSecondary} />
            </TouchableOpacity>
          </View>
        )}

        {/* The long version, closed by default */}
        <TouchableOpacity
          onPress={() => { if (details) linkY.current = null; setDetails((d) => !d); track('ai_connect_details_toggled', { open: !details, app }); }}
          accessibilityRole="button"
          accessibilityState={{ expanded: details }}
          style={[s.moreRow, { borderColor: g.quietEdge }]}
        >
          <Text style={[s.moreText, { color: C.foreground }]}>
            {copyText ? tr('The {copyWord} and what it can change', { copyWord }) : tr('What to ask and what it can change')}
          </Text>
          <Icon name={details ? 'chevron-up' : 'chevron-down'} size={IconSize.md} color={C.textSecondary} />
        </TouchableOpacity>

        {details && (
          <View
            style={s.details}
            onLayout={(e) => {
              // For Grok and Muse, the text to copy by hand is at the top of this block.
              // This y is only right while this View is a direct child of the
              // ScrollView content; keep it there.
              linkY.current = e.nativeEvent.layout.y;
              if (scrollToLink.current) {
                scrollToLink.current = false;
                scrollRef.current?.scrollTo({ y: Math.max(0, linkY.current - 16), animated: true });
              }
            }}
          >
            {!!copyText && (
              <>
                <Text style={[s.detailHead, { color: C.textSecondary }]}>{tr('The {copyWord}', { copyWord })}</Text>
                <Text selectable style={[s.detailText, { color: C.foreground }]}>{copyText}</Text>
              </>
            )}

            <Text style={[s.detailHead, { color: C.textSecondary }]}>{tr('Try asking')}</Text>
            {TRY_ASKING.map((q) => (
              <Text key={q} style={[s.detailText, { color: C.foreground }]}>“{tr(q)}”</Text>
            ))}

            <Text style={[s.detailHead, { color: C.textSecondary }]}>{tr('What it can change')}</Text>
            <Text style={[s.detailText, { color: C.foreground }]}>
              {tr('It logs and edits food and workouts, and saves routines and plans it writes. It can delete only food and workouts it logged, never your own routines. It asks before it changes, ends or deletes your plan. Workouts it logs earn no XP. Disconnect any time in your assistant’s settings. A work or school account may block new connections.')}
            </Text>
          </View>
        )}
      </ScrollView>

      <View style={s.footer}>
        {needsPlan ? (
          <>
            <PressableScale
              onPress={() => { track('upgrade_prompt_tapped', { from: 'ai_connect' }); router.push('/upgrade?context=connect' as any); }}
              style={[s.cta, Shadow.playBtn, { backgroundColor: g.lime }]}
              accessibilityRole="button"
              accessibilityLabel={tr('See plans to connect')}
            >
              <Text style={[s.ctaText, { color: g.onLime }]}>{tr('See plans to connect')}</Text>
            </PressableScale>
            <Text style={[s.footNote, { color: C.textSecondary }]}>{tr('Part of Overload Connect and Overload Pro.')}</Text>
          </>
        ) : (
          <PressableScale
            onPress={canOpen ? openApp : () => void copy()}
            style={[s.cta, Shadow.playBtn, { backgroundColor: g.lime }]}
            accessibilityRole="button"
            accessibilityLabel={cta}
          >
            <Text style={[s.ctaText, { color: g.onLime }]}>{cta}</Text>
          </PressableScale>
        )}
      </View>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  topBar: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 12 },
  closeHit: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  closeBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: 20, paddingTop: 0, paddingBottom: 16 },
  title: { fontFamily: FontFamily.onboardingHeading, fontSize: 22, lineHeight: 28 },
  sub: { fontFamily: FontFamily.onboardingBody, fontSize: 13, lineHeight: 18, marginTop: 4 },
  switch: { flexDirection: 'row', borderRadius: 11, borderWidth: 1, padding: 3, marginTop: 14 },
  switchItem: { flex: 1, minHeight: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  switchText: { fontSize: 13, fontFamily: FontFamily.onboardingBody },
  heroGap: { marginTop: 12 },
  steps: { marginTop: 12, gap: 6 },
  step: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  stepDot: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  stepNum: { fontSize: 12, fontFamily: FontFamily.onboardingHeading },
  stepTextWrap: { flex: 1 },
  stepTitle: { fontSize: 14, fontFamily: FontFamily.onboardingHeading },
  stepDetail: { fontSize: 12, lineHeight: 16, marginTop: 1, fontFamily: FontFamily.onboardingBody },
  moreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    marginTop: 12,
    borderTopWidth: 1,
    borderBottomWidth: 1,
  },
  moreText: { fontSize: 13, fontFamily: FontFamily.onboardingBody },
  details: { paddingTop: 4 },
  detailHead: { fontSize: 12, fontFamily: FontFamily.onboardingHeading, marginTop: 16, marginBottom: 6 },
  detailText: { fontSize: 13, lineHeight: 19, fontFamily: FontFamily.onboardingBody, marginBottom: 4 },
  link: { fontSize: 14, fontFamily: FontFamily.onboardingHeading, marginVertical: 2 },
  idCard: { marginTop: 6 },
  copyHit: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  footer: { paddingHorizontal: 20, paddingBottom: 10, paddingTop: 8 },
  cta: { alignItems: 'center', justifyContent: 'center', minHeight: 48, paddingVertical: 12, borderRadius: 999 },
  ctaText: { fontSize: 15, fontFamily: FontFamily.onboardingHeading },
  footNote: { fontSize: 12, textAlign: 'center', marginTop: 8, fontFamily: FontFamily.onboardingBody },
});
