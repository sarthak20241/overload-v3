/**
 * Spotlight tours: the dashboard intro and first-visit hints for new accounts,
 * and "what's new" tours for an OTA (rules, words and the how-to for adding a
 * release tour in lib/spotlight.ts; the drawing in ./SpotlightOverlay.tsx).
 *
 * A screen marks a control with `useSpotlightTarget('food_box')` (a ref for a
 * plain View) and asks for its tour with `useSpotlightTour('food_box', ready)`.
 * Hints do not wait for the dashboard intro: each shows on its own screen, one
 * tour at a time (lib/spotlight.ts canStart).
 * A hint whose lit control opens another screen must call the returned `done()`
 * first (goal-plan's phase card does), or leaving reads as 'left' and the hint
 * shows again.
 * The provider keeps which tours this account has seen, runs one tour at a
 * time, and measures each control on screen before it lights it. A control that
 * is not laid out or sits off screen is skipped, and a hint whose control is not
 * there yet is tried again on the next visit.
 * A tour is seen the moment it shows, for the life of the account: saved on the
 * account (./ServerGuides.tsx) and on the phone (AsyncStorage, per user). No
 * tour starts before the account's list is read.
 *
 * Guides we start from the server (lib/spotlightServer.ts): ./ServerGuides.tsx
 * loads this account's pending requests and hands them here. A built-in guide
 * we asked for shows on its own screen again (canStart `forced`); our own
 * guide runs on the screen it names through useServerGuide(screen, ready).
 * Either ends the request on the server once the user answers it.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Keyboard, type View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
// The safe accessor: ClerkProvider is not mounted when the key is missing,
// and this provider wraps the whole Stack, including that guard screen.
import { useClerkUser } from '@/hooks/useClerkUser';
import { useFocusEffect } from '@/hooks/useFocusEffect';
import { Portal } from '@/components/ui/Portal';
import { track, trackError } from '@/lib/analytics';
import {
  canStart,
  countsAsSeen,
  coveredBy,
  dataLoaded,
  holeFor,
  isBuiltIn,
  mergeSeen,
  nextStep,
  onScreen,
  parseSeen,
  seenKey,
  toOverlay,
  toSend,
  TOURS,
  type AnyTourId,
  type Hole,
  type Rect,
  type SpotlightEnd,
  type SpotlightTargetId,
  type SpotlightTour,
  type SpotlightTourId,
} from '@/lib/spotlight';
import { blockingGuide, pendingFor, requestIdsFor, type GuideScreen, type ServerGuide } from '@/lib/spotlightServer';
import { SpotlightOverlay, type OverlayFrame } from './SpotlightOverlay';

/** Under the sign-up film (100), over every sheet. */
const SPOTLIGHT_LAYER = 90;
/** Wait for the screen's own entrance animations before measuring. */
const SETTLE_MS = 750;
/** Tries with nothing to light before a server guide stops holding back the screen's own. */
const SERVER_MAX_MISSES = 4;
/** Normal guides held back before the server's guides let them go this session. */
const SERVER_MAX_HOLDS = 6;
/** Holds closer together than this are one visit. */
const HOLD_COUNT_GAP_MS = 5_000;
/** After a target's `reveal` (a scroll without animation), before measuring. */
const REVEAL_MS = 120;
/**
 * Dev builds only: EXPO_PUBLIC_SPOTLIGHT_DEMO=1 shows every tour on any
 * account, once per app launch, and stores nothing. For working on the tours.
 */
const DEMO = __DEV__ && process.env.EXPO_PUBLIC_SPOTLIGHT_DEMO === '1';

export type { SpotlightEnd } from '@/lib/spotlight';

interface Active {
  id: AnyTourId;
  index: number;
  hole: Hole;
}

/** shown; blocked (seen, too old, another tour, screen gone); missed (no control on screen). */
type StartResult = 'shown' | 'blocked' | 'missed';

interface Ctx {
  /** `reveal` brings the control into view first (a row down a scrolling sheet). */
  register: (target: SpotlightTargetId, ref: React.RefObject<View | null>, reveal?: () => void) => () => void;
  /** `stillWanted` is checked after measuring: the screen may have gone. */
  start: (id: AnyTourId, stillWanted?: () => boolean) => Promise<StartResult>;
  end: (id: AnyTourId, how: SpotlightEnd) => void;
  /** The seen list and the account date are in: screens may try their tour. */
  loaded: boolean;
  /**
   * The user did what the whole guide teaches (sent a meal), on any step,
   * while it was paused, or before it ever showed: it is over.
   */
  complete: (id: SpotlightTourId, onlyIfShown?: boolean) => void;
  /** What a tip's own button does on the screen (a step with `action`). */
  setAction: (id: SpotlightTourId, fn: (() => void) | null) => void;
  /** Is a tour lit right now. A call, so asking it redraws nothing. */
  showing: () => boolean;
  /** Counts each pause of a tour ('used_step'), so its screen tries the next step. */
  resumes: Partial<Record<AnyTourId, number>>;
  /** Our own guide (from the server) this screen should try now, if any. */
  serverTourFor: (screen: GuideScreen) => AnyTourId | null;
  /** Goes up when the server's guides arrive, so screens try again. */
  serverTick: number;
  /** From ./ServerGuides.tsx: what this account has seen, and how to add to it. */
  setAccountSeen: (userId: string, ids: string[], mark: MarkSeen) => void;
  /** From ./ServerGuides.tsx: this account's pending requests, and how to end them. */
  setServer: (guides: ServerGuide[], api: ServerApi) => void;
}

/** Adds to the account's seen list (fire and forget). */
export type MarkSeen = (ids: string[]) => void;

/** Calls to the server for a request (fire and forget). */
export interface ServerApi {
  shown: (requestId: string) => void;
  finish: (requestId: string, how: string) => void;
}

/**
 * The tour on screen, outside the context: a screen that must redraw when ONE
 * tour starts and ends (the dashboard holds its popups back for the intro)
 * reads it here, and no other screen redraws.
 */
let tourUp: AnyTourId | null = null;
const tourUpListeners = new Set<() => void>();
function setTourUp(id: AnyTourId | null) {
  if (tourUp === id) return;
  tourUp = id;
  for (const l of [...tourUpListeners]) l();
}
const onTourUp = (l: () => void) => { tourUpListeners.add(l); return () => { tourUpListeners.delete(l); }; };

const SpotlightContext = createContext<Ctx | null>(null);

function measure(ref: React.RefObject<View | null> | undefined): Promise<Rect | null> {
  return new Promise((resolve) => {
    const node = ref?.current;
    if (!node) return resolve(null);
    try {
      node.measureInWindow((x, y, width, height) => resolve({ x, y, width, height }));
    } catch {
      resolve(null);
    }
  });
}

export function SpotlightProvider({ children }: { children: React.ReactNode }) {
  const { user } = useClerkUser();
  const userId = user?.id ?? null;
  const createdAtMs = user?.createdAt ? new Date(user.createdAt).getTime() : null;
  // Read by start() through a ref, so Clerk settling does not rebuild start
  // (and the context value every screen reads).
  const createdAtRef = useRef(createdAtMs);
  createdAtRef.current = createdAtMs;

  const targets = useRef(new Map<SpotlightTargetId, { ref: React.RefObject<View | null>; reveal?: () => void }>());
  const [seen, setSeen] = useState<Set<SpotlightTourId> | null>(null);
  const seenRef = useRef<Set<SpotlightTourId> | null>(null);
  const [active, setActive] = useState<Active | null>(null);
  const activeRef = useRef<Active | null>(null);
  activeRef.current = active;
  seenRef.current = seen;
  const activeId = active?.id ?? null;
  useEffect(() => { setTourUp(activeId); }, [activeId]);
  useEffect(() => () => setTourUp(null), []);
  // The account's own list: null until the server has answered for this account.
  const account = useRef<{ ids: string[]; mark: MarkSeen } | null>(null);
  const [accountRead, setAccountRead] = useState(false);
  // The overlay's size and where it starts in the window (see toOverlay).
  const [screen, setScreen] = useState<OverlayFrame | null>(null);
  const [remeasuring, setRemeasuring] = useState(false);
  const accountGen = useRef(0);
  /** A paused hint's next step (see 'used_step'). */
  const resumeAt = useRef<Partial<Record<AnyTourId, number>>>({});
  const [resumes, setResumes] = useState<Partial<Record<AnyTourId, number>>>({});
  // Guides we asked for from the server (see the header).
  const server = useRef<{ guides: ServerGuide[]; api: ServerApi | null }>({ guides: [], api: null });
  /** Requests answered this session, so they never run twice before a reload. */
  const serverEnded = useRef(new Set<string>());
  const serverMisses = useRef(new Map<string, number>());
  /** Server guides that stopped holding back the screens' own this session. */
  const serverReleased = useRef(new Set<string>());
  const heldBack = useRef(new Map<string, { n: number; at: number }>());
  const [serverTick, setServerTick] = useState(0);
  const serverOf = useCallback((id: AnyTourId): ServerGuide | null => {
    if (serverEnded.current.has(id)) return null;
    return server.current.guides.find((g) => g.tourId === id) ?? null;
  }, []);
  /** A built-in guide, or our own from the server. */
  const tourOf = useCallback((id: AnyTourId): SpotlightTour | null => {
    if (isBuiltIn(id)) return TOURS[id];
    const g = serverOf(id);
    return g?.kind === 'custom' ? g.tour : null;
  }, [serverOf]);
  const actions = useRef(new Map<SpotlightTourId, () => void>());
  const setAction = useCallback((id: SpotlightTourId, fn: (() => void) | null) => {
    if (fn) actions.current.set(id, fn); else actions.current.delete(id);
  }, []);
  // onLayout reports a fresh object every time: keep the old one when nothing
  // moved, so an unchanged frame never re-measures the lit step.
  const setScreenIfChanged = useCallback((f: OverlayFrame) => {
    setScreen((prev) => (prev && prev.w === f.w && prev.h === f.h && prev.ox === f.ox && prev.oy === f.oy ? prev : f));
  }, []);
  const screenRef = useRef(screen);
  screenRef.current = screen;

  // Load this account's seen list. A sign-out or account switch reloads.
  useEffect(() => {
    // Clear the refs too: start() reads them, and the next render is not here yet.
    seenRef.current = null;
    account.current = null;
    setAccountRead(false);
    // A start() still measuring for the old account must not open its tour.
    accountGen.current += 1;
    resumeAt.current = {};
    server.current = { guides: [], api: null };
    serverEnded.current = new Set();
    serverMisses.current = new Map();
    serverReleased.current = new Set();
    heldBack.current = new Map();
    activeRef.current = null;
    setSeen(null);
    setActive(null);
    if (!userId) return;
    if (DEMO) { setSeen(new Set()); return; }
    let live = true;
    AsyncStorage.getItem(seenKey(userId))
      .then((raw) => { if (live) setSeen(parseSeen(raw)); })
      .catch((e) => {
        // Reads as nothing seen, so tours may repeat: leave a trace.
        trackError(e, { where: 'spotlight_seen_read' });
        if (live) setSeen(new Set());
      });
    return () => { live = false; };
  }, [userId]);

  const register = useCallback((target: SpotlightTargetId, ref: React.RefObject<View | null>, reveal?: () => void) => {
    targets.current.set(target, { ref, reveal });
    return () => {
      if (targets.current.get(target)?.ref === ref) targets.current.delete(target);
    };
  }, []);

  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  const setAccountSeen = useCallback((forUser: string, ids: string[], mark: MarkSeen) => {
    // An answer for an account that has signed out since.
    if (forUser !== userIdRef.current) return;
    account.current = { ids, mark };
    setAccountRead(true);
  }, []);
  // Both lists are in: join them, and send what only this phone knew (guides
  // seen before the account kept a list, or with no internet).
  const phoneRead = seen != null;
  useEffect(() => {
    const a = account.current;
    if (!accountRead || !phoneRead || !a || DEMO) return;
    const phone = seenRef.current ?? new Set<SpotlightTourId>();
    const missing = toSend(a.ids, phone);
    if (missing.length) a.mark(missing);
    const all = new Set([...phone, ...a.ids.filter(isBuiltIn)]);
    if (all.size === phone.size) return;
    seenRef.current = all;
    setSeen(all);
  }, [accountRead, phoneRead]);

  const writeChain = useRef<Promise<unknown>>(Promise.resolve());
  const markSeen = useCallback((id: SpotlightTourId) => {
    const next = new Set(seenRef.current ?? []);
    next.add(id);
    seenRef.current = next;
    setSeen(next);
    if (userId && !DEMO) {
      account.current?.mark([id]);
      const key = seenKey(userId);
      // Merge with what is stored, so a failed read earlier never wipes it,
      // and queue the saves, so two tours ending together never race.
      // A failed read aborts the save (it would write only this session's
      // list over the stored one). `next` holds every id this session, so the
      // next save retries them all.
      writeChain.current = writeChain.current
        .then(() => AsyncStorage.getItem(key))
        .then((raw) => AsyncStorage.setItem(key, JSON.stringify(mergeSeen(raw, next))))
        // Not fatal (the tour shows once more next launch), but leave a trace.
        .catch((e) => trackError(e, { where: 'spotlight_seen_write', tour: id }));
    }
  }, [userId]);

  /** The lit hole for step `from` or the first later step whose control is on screen. */
  const findStep = useCallback(async (id: AnyTourId, from: number, reveal = true): Promise<{ index: number; hole: Hole } | null> => {
    const steps = tourOf(id)?.steps ?? [];
    const sc = screenRef.current;
    if (!sc) return null;
    for (let i = from; i < steps.length; i++) {
      const t = targets.current.get(steps[i].target);
      // A control inside a scroll view measures as "on screen" even when the
      // view clips it, and the hole would light whatever is drawn there. Its
      // owner scrolls it into view first.
      // Not on a re-measure of a lit step: the screen would jump under the tip.
      if (reveal && t?.reveal) {
        t.reveal();
        await new Promise((r) => setTimeout(r, REVEAL_MS));
      }
      const measured = await measure(t?.ref);
      const rect = measured ? toOverlay(measured, { x: sc.ox, y: sc.oy }) : null;
      if (onScreen(rect, sc.w, sc.h)) return { index: i, hole: holeFor(rect!, steps[i].shape) };
    }
    return null;
  }, [tourOf]);

  const start = useCallback(async (id: AnyTourId, stillWanted?: () => boolean) => {
    const gen = accountGen.current;
    const s = seenRef.current;
    if (!s) return 'blocked';
    const tour = tourOf(id);
    if (!tour) return 'blocked';
    const req = serverOf(id);
    // A guide we asked for goes first on its screen; this one tries again
    // when that ends (serverTick).
    if (!req) {
      const waitingOn = new Set([...serverEnded.current, ...serverReleased.current]);
      const holder = blockingGuide(server.current.guides, waitingOn, tour);
      if (holder) {
        // A guide we asked for whose screen never gets ready (the intro on a
        // dashboard that always has a popup) must not hold the screen's own
        // guides for its whole life: after a few holds that guide lets them
        // go this session. It stays pending on the server.
        // Counted once per few seconds: one visit re-tries start() on every
        // keyboard, resume and refresh change, and those are not new visits.
        const h = heldBack.current.get(holder) ?? { n: 0, at: 0 };
        const now = Date.now();
        if (now - h.at >= HOLD_COUNT_GAP_MS) {
          h.n += 1;
          h.at = now;
          heldBack.current.set(holder, h);
          if (h.n >= SERVER_MAX_HOLDS) {
            serverReleased.current.add(holder);
            // The guide just held back tries again now (once per holder).
            setServerTick((t) => t + 1);
          }
        }
        return 'blocked';
      }
    }
    if (!canStart(tour, { seen: s, paused: new Set(Object.keys(resumeAt.current)), active: activeRef.current?.id ?? null, createdAtMs: createdAtRef.current, nowMs: Date.now(), demo: DEMO, forced: !!req })) return 'blocked';
    const first = await findStep(id, resumeAt.current[id] ?? 0);
    if (gen !== accountGen.current) return 'blocked';
    // Another tour may have started, or the screen gone, while we measured.
    if (activeRef.current) return 'blocked';
    if (stillWanted && !stillWanted()) return 'blocked';
    // The keyboard may have opened while we measured; the hook tries again
    // when it closes.
    if (Keyboard.isVisible()) return 'blocked';
    if (!first) {
      // A guide we asked for whose controls are not on screen (a step for a
      // card this account does not have): after a few tries, let the screen's
      // own guides go this session. It stays pending on the server.
      if (req) {
        const n = (serverMisses.current.get(id) ?? 0) + 1;
        serverMisses.current.set(id, n);
        if (n >= SERVER_MAX_MISSES) {
          // Ended for this session only: it no longer holds back the screen's
          // own guides either (blockingGuide skips ended ids).
          serverEnded.current.add(id);
          setServerTick((t) => t + 1);
        }
      }
      return 'missed';
    }
    const a = { id, ...first };
    activeRef.current = a;
    setActive(a);
    delete resumeAt.current[id];
    // Seen from here on, however it ends: once in the life of the account.
    if (isBuiltIn(id) && !seenRef.current?.has(id)) markSeen(id);
    if (req) server.current.api?.shown(req.requestId);
    track('spotlight_shown', { tour: id, step: tour.steps[first.index].target, ...(req ? { server: true } : {}) });
    return 'shown';
  }, [findStep, tourOf, serverOf, markSeen]);

  /** The user answered a guide we asked for: end the request, here and on the server. */
  const endServer = useCallback((req: ServerGuide, how: string) => {
    serverEnded.current.add(req.tourId);
    // Every row for this guide: it showed once for all of them.
    for (const id of requestIdsFor(server.current.guides, req.tourId)) server.current.api?.finish(id, how);
    setServerTick((t) => t + 1);
  }, []);

  const end = useCallback((id: AnyTourId, how0: SpotlightEnd) => {
    const a = activeRef.current;
    if (!a || a.id !== id) return;
    const count = tourOf(id)?.steps.length ?? 0;
    // The user did a non-last step of a hint (typed in the food box): pause,
    // and resume at the next step on the next try (the keyboard closing).
    const n = nextStep(a.index, count);
    const how: SpotlightEnd = how0 === 'used' && n !== 'done' ? 'used_step' : how0;
    if (how === 'used_step' && n !== 'done') {
      resumeAt.current[id] = n;
      // The screen tries again for the next step (it may need no keyboard
      // or `ready` change to get there: "Try it" only fills the box).
      setResumes((r) => ({ ...r, [id]: (r[id] ?? 0) + 1 }));
    }
    activeRef.current = null;
    setActive(null);
    setRemeasuring(false);
    // Our own guides from the server end only once answered, so one a popup
    // cut short comes back. (The app's guides were marked seen when they showed.)
    if (countsAsSeen(how)) {
      const req = serverOf(id);
      if (req) endServer(req, how);
    }
    if (isBuiltIn(id)) for (const t of coveredBy(TOURS[id], how)) if (!seenRef.current?.has(t)) markSeen(t);
    track('spotlight_done', { tour: id, how, step: a.index + 1, of: count });
  }, [markSeen, tourOf, serverOf, endServer]);

  const next = useCallback(async () => {
    const a = activeRef.current;
    if (!a) return;
    const n = nextStep(a.index, tourOf(a.id)?.steps.length ?? 0);
    const found = n === 'done' ? null : await findStep(a.id, n);
    if (activeRef.current !== a) return;
    if (!found) return end(a.id, 'finished');
    const b = { id: a.id, ...found };
    activeRef.current = b;
    setActive(b);
  }, [end, findStep, tourOf]);

  const complete = useCallback((id: SpotlightTourId, onlyIfShown?: boolean) => {
    if (activeRef.current?.id === id) return end(id, 'finished');
    // Paused after an earlier step: without this it would come back for its
    // next step ("Now send it") after the user has already sent.
    const paused = resumeAt.current[id] != null;
    // `onlyIfShown`: the action does not prove the user knows what the guide
    // teaches (Start on a session preview says nothing about swapping).
    if (!paused && onlyIfShown) return;
    // A guide we sent by hand is meant to be seen: an everyday action (a food
    // log) never uses it up before it showed. Once it showed and paused, the
    // user did the thing, so it ends.
    const req = serverOf(id);
    if (req && !paused) return;
    delete resumeAt.current[id];
    if (req) endServer(req, 'done_already');
    // Never shown: seen all the same. Someone who already does the thing
    // (logs food every day) does not need the guide that teaches it.
    if (!seenRef.current?.has(id)) markSeen(id);
    if (paused) track('spotlight_done', { tour: id, how: 'finished', step: TOURS[id].steps.length, of: TOURS[id].steps.length });
  }, [end, markSeen, serverOf, endServer]);

  // A tip's own button ("Try it"): the screen does it, and that counts as
  // using the step, so the guide pauses and comes back on the next one.
  const runAction = useCallback(() => {
    const a = activeRef.current;
    if (!a) return;
    actions.current.get(a.id as SpotlightTourId)?.();
    end(a.id, 'used');
  }, [end]);

  // Stable, so the overlay's back-button and keyboard listeners subscribe once.
  const endActive = useCallback((how: SpotlightEnd) => {
    if (activeRef.current) end(activeRef.current.id, how);
  }, [end]);

  const loaded = dataLoaded({ seenLoaded: seen != null && (DEMO || accountRead), createdAtMs, demo: DEMO });
  // The overlay's frame changed (Android keyboard resize, split view): the lit
  // hole is in old coordinates. Measure the step again, or step aside.
  useEffect(() => {
    const a = activeRef.current;
    if (!a || !screen) return;
    let live = true;
    // The old hole's touch panels must not catch taps meant for the moved control.
    setRemeasuring(true);
    findStep(a.id, a.index, false).then((found) => {
      if (live) setRemeasuring(false);
      if (!live || activeRef.current !== a) return;
      if (!found || found.index !== a.index) return end(a.id, 'interrupted');
      const b = { ...a, hole: found.hole };
      activeRef.current = b;
      setActive(b);
    });
    // Never left on: a cancelled measure clears it too.
    return () => { live = false; setRemeasuring(false); };
    // Only a frame change re-measures; the step itself drives start/next.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen]);

  const setServer = useCallback((guides: ServerGuide[], api: ServerApi) => {
    // A guide on screen right now stays known even if this read no longer
    // lists it (it expired a moment ago): the overlay must not lose its tour.
    const shownNow = activeRef.current ? server.current.guides.find((g) => g.tourId === activeRef.current?.id) : undefined;
    if (shownNow && !guides.some((g) => g.tourId === shownNow.tourId)) guides = [...guides, shownNow];
    server.current = { guides, api };
    setServerTick((t) => t + 1);
  }, []);
  // serverTick is read so the function changes when the guides do.
  // Reads refs, so it is rebuilt on purpose when the guides change
  // (serverTick): screens then see the new pending guide.
  const serverTourFor = useCallback(
    (screen: GuideScreen) => pendingFor(server.current.guides, screen, serverEnded.current),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [serverTick],
  );

  const showing = useCallback(() => !!activeRef.current, []);

  const value = useMemo<Ctx>(
    () => ({ showing, register, start, end, loaded, setAction, resumes, complete, serverTourFor, serverTick, setServer, setAccountSeen }),
    [showing, register, start, end, loaded, setAction, resumes, complete, serverTourFor, serverTick, setServer, setAccountSeen],
  );

  return (
    <SpotlightContext.Provider value={value}>
      {children}
      <Portal layer={SPOTLIGHT_LAYER}>
        <SpotlightOverlay
          tour={active ? tourOf(active.id) : null}
          index={active?.index ?? 0}
          hole={active?.hole ?? null}
          onScreenSize={setScreenIfChanged}
          remeasuring={remeasuring}
          onNext={next}
          onAction={runAction}
          onEnd={endActive}
        />
      </Portal>
    </SpotlightContext.Provider>
  );
}

/** For another popup: ask before it opens over a tour. */
export function useSpotlightShowing(): () => boolean {
  const ctx = useContext(SpotlightContext);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  return useCallback(() => ctxRef.current?.showing() ?? false, []);
}

/** Whether this one tour is on screen. Redraws the caller when that changes. */
export function useTourUp(id: AnyTourId): boolean {
  const read = () => tourUp === id;
  return useSyncExternalStore(onTourUp, read, read);
}

/** Whether the software keyboard is up (starts are held while it is). */
function useKeyboardUp(): boolean {
  const [up, setUp] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const a = Keyboard.addListener('keyboardDidShow', () => setUp(true));
    const b = Keyboard.addListener('keyboardDidHide', () => setUp(false));
    return () => { a.remove(); b.remove(); };
  }, []);
  return up;
}

/** Mark a control as a spotlight target. Pass the screen's own ref if it has one. */
export function useSpotlightTarget(target: SpotlightTargetId, own?: React.RefObject<View | null>, reveal?: () => void) {
  const ctx = useContext(SpotlightContext);
  const register = ctx?.register;
  const mine = useRef<View>(null);
  const ref = own ?? mine;
  // The newest reveal, without re-registering on every render.
  const revealRef = useRef(reveal);
  revealRef.current = reveal;
  const hasReveal = !!reveal;
  useEffect(
    () => register?.(target, ref, hasReveal ? () => revealRef.current?.() : undefined),
    [register, target, ref, hasReveal],
  );
  return ref;
}

/**
 * Ask for a tour while this screen is in front and `ready` (its controls are
 * drawn and nothing else owns the screen). Returns `done`, for the screen to
 * call when the user uses the lit control. Leaving the screen ends it.
 */
export function useSpotlightTour(id: AnyTourId | null, ready: boolean, opts?: { onAction?: () => void }) {
  const ctx = useContext(SpotlightContext);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  // The newest handler, without re-registering on every render.
  const actionRef = useRef(opts?.onAction);
  actionRef.current = opts?.onAction;
  const hasAction = !!opts?.onAction;
  useEffect(() => {
    const c = ctxRef.current;
    if (!c || !hasAction || !id || !isBuiltIn(id)) return;
    const tid = id;
    c.setAction(tid, () => actionRef.current?.());
    return () => c.setAction(tid, null);
  }, [id, hasAction]);
  // Focus lives in a ref, not in state: a tour's screen must not redraw on
  // every visit and every leave just to ask for a tour it has already shown.
  const focusedRef = useRef(false);
  const readyRef = useRef(ready);
  readyRef.current = ready;
  // ctx is read through the ref, so a new context value (Clerk settling)
  // never restarts the settle timer; only `loaded` turning true does.
  const loaded = ctx?.loaded ?? false;
  // This tour paused after a step the user did: try for its next step.
  const resumed = id ? ctx?.resumes[id] ?? 0 : 0;
  // A guide we asked for from the server arrived: try again.
  const serverTick = ctx?.serverTick ?? 0;
  const keyboardUp = useKeyboardUp();
  // What the next try reads (a focus calls it outside a render).
  const stateRef = useRef({ id, loaded, keyboardUp });
  stateRef.current = { id, loaded, keyboardUp };
  const timers = useRef<{ t?: ReturnType<typeof setTimeout>; retry?: ReturnType<typeof setTimeout> }>({});
  const clearTimers = useCallback(() => {
    if (timers.current.t) clearTimeout(timers.current.t);
    if (timers.current.retry) clearTimeout(timers.current.retry);
    timers.current = {};
  }, []);

  const attempt = useCallback(() => {
    clearTimers();
    const c = ctxRef.current;
    const { id: tourId, loaded: isLoaded, keyboardUp: kbUp } = stateRef.current;
    if (!c || !focusedRef.current || !tourId) return;
    // Something else took the screen (a popup, a sheet): step aside for now.
    if (!readyRef.current) { c.end(tourId, 'interrupted'); return; }
    // Never start over an open keyboard (it would cover what the user types);
    // try again once it closes. A tour already up ends itself as 'used'.
    if (kbUp) return;
    // Tried again when `loaded` turns true, so a slow cold start still gets
    // its try. NOT when a tour ends (seen is not a dep), on purpose: a
    // follow-up (set_types) waits for the next visit or `ready` flip, so the
    // user gets one lesson at a time.
    if (!isLoaded) return;
    // Read after the async measure in start(): the screen may have gone by then.
    const wanted = () => focusedRef.current && readyRef.current;
    // One retry: the control may not be laid out yet (a slow list, the
    // overlay's size not in).
    const tryStart = () => ctxRef.current?.start(tourId, wanted) ?? Promise.resolve<StartResult>('blocked');
    timers.current.t = setTimeout(() => {
      tryStart().then((first) => {
        if (first === 'missed' && wanted()) {
          timers.current.retry = setTimeout(() => {
            tryStart().then((again) => {
              // Twice no control on screen: worth seeing how often in PostHog.
              if (again === 'missed') track('spotlight_missed', { tour: tourId });
            });
          }, SETTLE_MS * 2);
        }
      });
    }, SETTLE_MS);
  }, [clearTimers]);

  // Only the screen's own focus may end its tour, never a context change.
  useFocusEffect(useCallback(() => {
    focusedRef.current = true;
    attempt();
    return () => {
      focusedRef.current = false;
      clearTimers();
      // useServerGuide swaps its id (null, then server:<id>, then null): this
      // cleanup then ends the old id, which is a no-op because end() ignores
      // any id that is not the active tour.
      if (id) ctxRef.current?.end(id, 'left');
    };
  }, [id, attempt, clearTimers]));

  // The same try when what it depends on changes while the screen is in front.
  useEffect(() => {
    attempt();
    return clearTimers;
  }, [ready, loaded, keyboardUp, id, resumed, serverTick, attempt, clearTimers]);

  return useCallback(() => { if (id) ctxRef.current?.end(id, 'used'); }, [id]);
}

/**
 * Runs a guide we wrote on the server for this screen (lib/spotlightServer.ts),
 * when one is waiting, under the same rules as the screen's own guides: while
 * the screen is in front and `ready`, one guide at a time.
 */
export function useServerGuide(screen: GuideScreen, ready: boolean) {
  const ctx = useContext(SpotlightContext);
  useSpotlightTour(ctx?.serverTourFor(screen) ?? null, ready);
}

/** For ./ServerGuides.tsx: hand this account's seen list to the provider. */
export function useSetAccountSeen() {
  return useContext(SpotlightContext)?.setAccountSeen ?? null;
}

/** For ./ServerGuides.tsx: hand this account's pending requests to the provider. */
export function useSetServerGuides() {
  return useContext(SpotlightContext)?.setServer ?? null;
}

/**
 * The user did what a guide teaches: call the returned function and the
 * guide is over, whether it is lit, paused, or was never shown (someone who
 * already taps Start does not need "Start any workout"). `onlyIfShown` for
 * an action that does not prove it. Works from any component, so a lit
 * control outside the asking screen (the tab bar's Start button) uses it too.
 * useSpotlightTour's own `done` is for one step of a guide with more steps.
 */
export function useSpotlightComplete(id: SpotlightTourId, opts?: { onlyIfShown?: boolean }) {
  const ctx = useContext(SpotlightContext);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const onlyIfShown = !!opts?.onlyIfShown;
  return useCallback(() => ctxRef.current?.complete(id, onlyIfShown), [id, onlyIfShown]);
}
