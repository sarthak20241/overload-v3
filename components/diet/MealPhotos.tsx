/**
 * The photos on top of a photo meal's card (MealResultScreen). One fills the
 * width; more are swiped, with dots. A photo added later opens in front.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { tr } from '@/lib/i18n';

export function MealPhotos({ uris, height, onBroken, onTouch }: {
  uris: readonly string[];
  height: number;
  /** The file is gone (the phone cleared it). */
  onBroken: (uri: string) => void;
  /** A finger came down on the photos. */
  onTouch: () => void;
}) {
  const { width } = useWindowDimensions();
  const ref = useRef<ScrollView>(null);
  const [page, setPage] = useState(uris.length - 1);
  useEffect(() => { setPage(uris.length - 1); }, [uris.length]);
  return (
    <View style={{ height }} onTouchStart={onTouch}>
      <ScrollView
        ref={ref}
        horizontal
        pagingEnabled
        scrollEnabled={uris.length > 1}
        showsHorizontalScrollIndicator={false}
        onContentSizeChange={() => ref.current?.scrollToEnd({ animated: false })}
        onMomentumScrollEnd={(e) => setPage(Math.round(e.nativeEvent.contentOffset.x / width))}
      >
        {uris.map((uri, i) => (
          <Image
            key={uri}
            source={{ uri }}
            style={{ width, height }}
            resizeMode="cover"
            onError={() => onBroken(uri)}
            accessible
            accessibilityLabel={uris.length > 1 ? tr('Your meal photo {i} of {n}', { i: i + 1, n: uris.length }) : tr('Your meal photo')}
          />
        ))}
      </ScrollView>
      {/* The clock and the close button stay readable on a white plate. */}
      <LinearGradient colors={[tr('rgba(0,0,0,0.5)'), 'transparent']} style={s.shade} pointerEvents="none" />
      {uris.length > 1 && (
        <View style={s.dots} pointerEvents="none">
          {uris.map((uri, i) => <View key={uri} style={[s.dot, i === page && s.dotOn]} />)}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  shade: { position: 'absolute', top: 0, left: 0, right: 0, height: 120 },
  dots: {
    position: 'absolute', bottom: 38, alignSelf: 'center', flexDirection: 'row', gap: 6,
    paddingHorizontal: 8, paddingVertical: 6, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.45)',
  },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.45)' },
  dotOn: { backgroundColor: '#ffffff' },
});
