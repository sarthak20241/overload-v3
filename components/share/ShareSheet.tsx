import { useRef, useState, ReactElement, useCallback } from 'react';
import { useBodyPause } from '@/hooks/useBodyPause';
import {
  View, Text, TouchableOpacity, Pressable, StyleSheet,
  useWindowDimensions, Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { Portal } from '@/components/ui/Portal';
import { useSheetSlide } from '@/hooks/useSheetSlide';
import { SheetView } from '@/components/ui/SheetView';
import { useTheme } from '@/hooks/useTheme';
import { captureAndShare } from '@/lib/share/captureAndShare';
import { track } from '@/lib/analytics';
import { Spacing, FontSize, FontWeight } from '@/constants/theme';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { SheetHandle } from '@/components/ui/SheetHandle';
import { tr } from '@/lib/i18n';

interface Props {
  visible: boolean;
  onClose: () => void;
  card: ReactElement;
  /** Choices above the button, for example what the picture shows. */
  options?: ReactElement;
  /** Which surface opened the sheet; the callers are one event otherwise. */
  source: 'workout_recap' | 'history' | 'body_heatmap' | 'progress_photos';
}

export function ShareSheet({ visible, onClose, card, source, options }: Props) {
  const { C } = useTheme();
  useBodyPause(visible);
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const { mounted, slide } = useSheetSlide(visible);
  const captureRef = useRef<View>(null);
  const [sharing, setSharing] = useState(false);

  // With a row of choices the picture also gives way to it, so the share button stays on the screen.
  const previewScale = Math.min((windowWidth - 80) / 1080, 0.3, options ? (windowHeight * 0.85 - insets.bottom - 215) / 1920 : 0.3);
  const previewW = 1080 * previewScale;
  const previewH = 1920 * previewScale;

  const handleShare = useCallback(async () => {
    if (sharing) return;
    setSharing(true);
    track('share_started', { source });
    try {
      const ok = await captureAndShare(captureRef);
      track(ok ? 'share_completed' : 'share_failed', { source, reason: ok ? null : 'unavailable' });
      if (!ok) Alert.alert(tr('Sharing unavailable'), tr('This device does not support sharing.'));
    } catch {
      track('share_failed', { source, reason: 'error' });
      Alert.alert(tr('Share failed'), tr('Something went wrong while sharing.'));
    } finally {
      setSharing(false);
    }
  }, [sharing, source]);

  if (!mounted) return null;

  return (
    <Portal>
      <View collapsable={false} style={styles.backdrop} pointerEvents={visible ? 'auto' : 'none'}>
        {visible && (
          <Pressable
            style={[StyleSheet.absoluteFill, { backgroundColor: C.overlay }]}
            onPress={onClose}
          />
        )}
        <SheetView
          slide={slide}
          style={[
            styles.sheet,
            {
              backgroundColor: C.elevated,
              paddingBottom: insets.bottom + Spacing.lg,
              maxHeight: windowHeight * 0.85,
            },
          ]}
        >
          <SheetHandle style={[styles.handle, { backgroundColor: C.handle }]} onClose={onClose} />
          <View style={styles.sheetHeader}>
            <Text style={[styles.sheetTitle, { color: C.foreground }]}>{tr('Share')}</Text>
            <TouchableOpacity
              onPress={onClose}
              style={[styles.closeBtn, { backgroundColor: C.closeBtn }]}
              accessibilityRole="button"
              accessibilityLabel={tr('Close share sheet')}
            >
              <Icon name="x" size={15} color={C.foreground} />
            </TouchableOpacity>
          </View>

          <View style={styles.previewWrap}>
            <View
              style={[
                styles.previewFrame,
                {
                  width: previewW,
                  height: previewH,
                  borderColor: C.borderSubtle,
                },
              ]}
            >
              {/*
                Anchor the scale to the top-left. `transform: scale` pivots on the
                element's centre by default, and this child is 1080x1920 inside a
                frame a third that size — pivoting on its centre threw the card
                outside the frame, where `overflow: hidden` clipped it to nothing.
              */}
              <View
                style={{
                  transform: [{ scale: previewScale }],
                  transformOrigin: 'top left',
                  width: 1080,
                  height: 1920,
                }}
              >
                {card}
              </View>
            </View>
          </View>

          {options}

          <TouchableOpacity
            style={[styles.shareBtn, { backgroundColor: C.accent }, sharing && styles.shareBtnDisabled]}
            onPress={handleShare}
            activeOpacity={0.8}
            disabled={sharing}
          >
            {sharing ? (
              <OrbLoader color={C.accentFg} size="small" />
            ) : (
              <>
                <Icon name="share" size={16} color={C.accentFg} />
                <Text style={[styles.shareBtnText, { color: C.accentFg }]}>{tr('Share to Stories')}</Text>
              </>
            )}
          </TouchableOpacity>
        </SheetView>
      </View>

      {/* Off-screen full-size card for capture */}
      <View
        style={styles.offscreen}
        pointerEvents="none"
      >
        <View ref={captureRef} collapsable={false}>
          {card}
        </View>
      </View>
    </Portal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: Spacing.xl,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginTop: Spacing.sm,
    marginBottom: Spacing.md,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: Spacing.lg,
  },
  sheetTitle: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.semibold,
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  previewWrap: {
    alignItems: 'center',
    marginBottom: Spacing.xl,
  },
  previewFrame: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  shareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 14,
    paddingVertical: 16,
  },
  shareBtnDisabled: {
    opacity: 0.6,
  },
  shareBtnText: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.semibold,
  },
  offscreen: {
    position: 'absolute',
    left: -5000,
    top: 0,
  },
});
