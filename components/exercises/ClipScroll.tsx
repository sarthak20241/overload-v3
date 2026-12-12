/**
 * A ScrollView whose form clips play only while their row is on screen.
 *
 *   <ClipScrollView ...>
 *     <ClipRow>{(live) => <ExerciseClipThumb live={live} ... />}</ClipRow>
 *   </ClipScrollView>
 *
 * A ClipRow can sit at any depth (a row in a day card, a row in a swap tier):
 * it measures itself against the list's content. Scrolling redraws only the
 * rows that cross an edge, never the whole list. The rule is lib/clipWindow.ts.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, View, type ScrollViewProps, type StyleProp, type ViewStyle } from 'react-native';
import { rowInWindow, type RowBox, type ScrollWindow } from '@/lib/clipWindow';

interface ClipList {
  content: React.RefObject<View | null>;
  window: () => ScrollWindow;
  /** Called on a scroll (`moved` false) and when the content changes size (`moved` true). */
  subscribe: (l: (moved: boolean) => void) => () => void;
}

const ClipListContext = createContext<ClipList | null>(null);

export function ClipScrollView({ children, onScroll, onLayout, onContentSizeChange, ...rest }: ScrollViewProps) {
  const content = useRef<View>(null);
  const win = useRef<ScrollWindow>({ top: 0, height: 0 });
  const listeners = useRef(new Set<(moved: boolean) => void>());
  const tell = useCallback((moved: boolean) => listeners.current.forEach((l) => l(moved)), []);
  const list = useMemo<ClipList>(() => ({
    content,
    window: () => win.current,
    subscribe: (l) => {
      listeners.current.add(l);
      return () => { listeners.current.delete(l); };
    },
  }), []);
  return (
    <ClipListContext.Provider value={list}>
      <ScrollView
        {...rest}
        innerViewRef={content as React.RefObject<View>}
        scrollEventThrottle={64}
        onScroll={(e) => {
          win.current = { ...win.current, top: e.nativeEvent.contentOffset.y };
          tell(false);
          onScroll?.(e);
        }}
        onLayout={(e) => {
          win.current = { ...win.current, height: e.nativeEvent.layout.height };
          tell(false);
          onLayout?.(e);
        }}
        onContentSizeChange={(w, h) => {
          // Something grew or shrank: rows below it moved without a layout of
          // their own, so each one measures again.
          tell(true);
          onContentSizeChange?.(w, h);
        }}
      >
        {children}
      </ScrollView>
    </ClipListContext.Provider>
  );
}

/** One row. `children` gets whether its clip should play now. Outside a
 *  ClipScrollView nothing says when a row is near, so its clip just plays. */
export function ClipRow({ children, style }: { children: (live: boolean) => React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const list = useContext(ClipListContext);
  const ref = useRef<View>(null);
  const box = useRef<RowBox | null>(null);
  const [live, setLive] = useState(false);

  const check = useCallback(() => {
    if (list) setLive(rowInWindow(box.current, list.window()));
  }, [list]);
  const measure = useCallback(() => {
    const content = list?.content.current;
    if (!content || !ref.current) return;
    ref.current.measureLayout(
      content,
      (_x, top, _w, height) => { box.current = { top, height }; check(); },
      // Not measured (the row is going away): it keeps its still.
      () => {},
    );
  }, [list, check]);

  useEffect(() => list?.subscribe((moved) => (moved ? measure() : check())), [list, measure, check]);

  return <View ref={ref} onLayout={measure} style={style}>{children(list ? live : true)}</View>;
}
