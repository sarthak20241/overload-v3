/**
 * Loaders for the Activity page (/activity). PostHog says what people did;
 * Supabase (admin-only functions, migration 20261201100000) fills in the food
 * names and exercises PostHog does not carry.
 *
 * Days are India days (Asia/Kolkata). Every events query has a time bound.
 */
import 'server-only';
import { hogql, PostHogKeyMissing } from './posthog';
import { getSupabaseServerClient } from './supabase';
import * as Q from './activity-queries';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const OFFSET = Q.TZ_OFFSET_MIN * MIN;

// ─── Dates ────────────────────────────────────────────────────────────────

/** YYYY-MM-DD of an instant, in India time. */
export const istDate = (t: number) => new Date(t + OFFSET).toISOString().slice(0, 10);
/** The instant an India day starts. */
export const istStart = (d: string) => Date.parse(`${d}T00:00:00Z`) - OFFSET;
const iso = (t: number) => new Date(t).toISOString();

export type RangeKind = 'today' | 'day' | 'month';
export interface Range {
  kind: RangeKind;
  /** The picked day (YYYY-MM-DD) or the month's first day. */
  date: string;
  from: number;
  to: number;
  label: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

export function parseRange(sp: { day?: string; range?: string; month?: string }, now = Date.now()): Range {
  const today = istDate(now);
  if (sp.range === 'month') {
    const m = sp.month && MONTH_RE.test(sp.month) && sp.month <= today.slice(0, 7) ? sp.month : today.slice(0, 7);
    const from = istStart(`${m}-01`);
    const [y, mo] = m.split('-').map(Number);
    const next = mo === 12 ? `${y + 1}-01-01` : `${y}-${String(mo + 1).padStart(2, '0')}-01`;
    const to = Math.min(now, istStart(next));
    const label = new Date(`${m}-01T00:00:00Z`).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    return { kind: 'month', date: `${m}-01`, from, to, label: m === today.slice(0, 7) ? `${label} so far` : label };
  }
  if (sp.day && DATE_RE.test(sp.day) && sp.day < today && !Number.isNaN(Date.parse(sp.day))) {
    const from = istStart(sp.day);
    const label = new Date(`${sp.day}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
    return { kind: 'day', date: sp.day, from, to: from + DAY, label: sp.day === istDate(now - DAY) ? `Yesterday, ${label}` : label };
  }
  return { kind: 'today', date: today, from: istStart(today), to: now, label: 'Today so far' };
}

// ─── Shared ───────────────────────────────────────────────────────────────

export interface Loaded<T> { data: T | null; error: string | null; missingKey?: boolean }

async function load<T>(fn: () => Promise<T>): Promise<Loaded<T>> {
  try {
    return { data: await fn(), error: null };
  } catch (e) {
    if (e instanceof PostHogKeyMissing) return { data: null, error: null, missingKey: true };
    return { data: null, error: e instanceof Error ? e.message : String(e) };
  }
}

const num = (v: unknown) => (typeof v === 'number' ? v : Number(v ?? 0) || 0);
const str = (v: unknown) => (v == null ? null : String(v));

// ─── Pulse ────────────────────────────────────────────────────────────────

export interface Metric { label: string; value: number; prev: number; note: string }

export function pulseWindows(now = Date.now()) {
  const T = istStart(istDate(now));
  const M = istStart(`${istDate(now).slice(0, 7)}-01`);
  const pm = new Date(M + OFFSET - DAY).toISOString().slice(0, 7);
  const PM = istStart(`${pm}-01`);
  const w: [number, number][] = [
    [T, now], [T - DAY, now - DAY],
    [T - DAY, T], [T - 2 * DAY, T - DAY],
    [now - 7 * DAY, now], [now - 14 * DAY, now - 7 * DAY],
    [M, now], [PM, Math.min(M, PM + (now - M))],
  ];
  return { w, from: Math.min(PM, now - 14 * DAY, T - 2 * DAY), to: now };
}

export async function loadPulse(range: Range): Promise<Loaded<{ active: Metric[]; range: Metric[] }>> {
  return load(async () => {
    const { w, from, to } = pulseWindows();
    const values: Record<string, string> = { from: iso(from), to: iso(to) };
    w.forEach(([a, b], i) => { values[`a${i}`] = iso(a); values[`b${i}`] = iso(b); });
    const len = range.to - range.from;
    const [act, rng, signups] = await Promise.all([
      hogql(Q.Q_PULSE_ACTIVE, values),
      hogql(Q.Q_PULSE_RANGE, { from: iso(range.from - len), to: iso(range.to), cur: iso(range.from) }),
      signupCounts(range.from - len, range.from, range.to),
    ]);
    const a = act[0] ?? {};
    const r = rng[0] ?? {};
    const prevNote = range.kind === 'month' ? 'vs same days before' : range.kind === 'today' ? 'vs yesterday by now' : 'vs day before';
    return {
      active: [
        { label: 'Active today', value: num(a.w0), prev: num(a.w1), note: 'vs yesterday by now' },
        { label: 'Active yesterday', value: num(a.w2), prev: num(a.w3), note: 'vs day before' },
        { label: 'Active, last 7 days', value: num(a.w4), prev: num(a.w5), note: 'vs 7 days before' },
        { label: 'Active, month so far', value: num(a.w6), prev: num(a.w7), note: 'vs same days last month' },
      ],
      range: [
        signups
          ? { label: 'New sign-ups', value: signups[1], prev: signups[0], note: prevNote }
          : { label: 'New sign-ups', value: num(r.signups), prev: num(r.signups_prev), note: `${prevNote} (PostHog)` },
        { label: 'Payers', value: num(r.payers), prev: num(r.payers_prev), note: `${prevNote}, purchases` },
        { label: 'Food logs', value: num(r.food), prev: num(r.food_prev), note: prevNote },
        { label: 'Workouts finished', value: num(r.workouts), prev: num(r.workouts_prev), note: prevNote },
      ],
    };
  });
}

/** Sign-ups from our own table; null when the admin function is not there yet. */
async function signupCounts(prevFrom: number, from: number, to: number): Promise<[number, number] | null> {
  try {
    const sb = await getSupabaseServerClient();
    const [p, c] = await Promise.all([
      sb.rpc('admin_signup_count', { p_from: iso(prevFrom), p_to: iso(from) }),
      sb.rpc('admin_signup_count', { p_from: iso(from), p_to: iso(to) }),
    ]);
    if (p.error || c.error) return null;
    return [num(p.data), num(c.data)];
  } catch {
    return null;
  }
}

// ─── Who used the app ─────────────────────────────────────────────────────

export type Tag = 'new' | 'active' | 'slipping';
export interface UserRow {
  personId: string;
  distinctId: string;
  clerkId: string | null;
  name: string | null;
  email: string | null;
  plan: string | null;
  os: string | null;
  appVersion: string | null;
  minutes: number;
  sessions: number;
  foodLogs: number;
  started: number;
  finished: number;
  quit: number;
  coach: number;
  lastScreen: string | null;
  lastAt: string;
  tag: Tag;
  /** False for a Pro person with no events in the range (the Pro filter lists them too). */
  seen: boolean;
  /** Set in the Pro views only. */
  pro?: ProInfo;
}

// ─── The plan filter (Pro now / new Pro) ──────────────────────────────────

export type PlanFilter = 'all' | 'pro' | 'newpro';
/** New Pro = Pro that started in the last this many days. */
// tier_started_at is set on a first purchase, and on a renewal only when the
// account was free (Pro came back). A plain renewal keeps it, so "new Pro" is
// not every renewal. See revenuecat-webhook handleSubscriptionStart / handleRenewal.
export const NEW_PRO_DAYS = 7;
/** An account this young gets the 'new' tag in the Pro views. */
export const NEW_ACCOUNT_DAYS = 7;
export const parsePlanFilter = (v: string | undefined | null): PlanFilter => (v === 'pro' || v === 'newpro' ? v : 'all');

export type PaidVia = 'apple' | 'google' | 'web' | 'given';
export interface ProInfo { tier: string; since: string | null; ends: string | null; via: PaidVia }
export interface ProPerson { clerk_user_id: string; name: string | null; email: string | null; tier: string; tier_started_at: string | null; tier_expires_at: string | null; purchase_provider: string | null; created_at: string }

/** apple / google = bought in the store, stripe = bought on the web; no provider = given by us or by a code. */
export const paidVia = (provider: string | null): PaidVia =>
  provider === 'apple' || provider === 'google' ? provider : provider === 'stripe' ? 'web' : 'given';

/** The Pro people a filter keeps: all of them, or those whose Pro started in the last NEW_PRO_DAYS. */
export function pickPro(people: ProPerson[], plan: PlanFilter, now = Date.now()): ProPerson[] {
  if (plan === 'all') return [];
  if (plan === 'pro') return people;
  const from = now - NEW_PRO_DAYS * DAY;
  return people.filter((p) => p.tier_started_at != null && Date.parse(p.tier_started_at) >= from);
}

/** Pro view rows: every Pro person, with their row if they used the app in the
 *  range, else an empty one. People who used the app come first, newest first. */
export function proRows(
  pros: ProPerson[], users: UserRow[], personByClerk: Map<string, string>,
  lastSeen: Map<string, number>, now = Date.now(),
): UserRow[] {
  const byClerk = new Map(users.filter((u) => u.clerkId).map((u) => [u.clerkId as string, u]));
  const byPerson = new Map(users.map((u) => [u.personId, u]));
  const rows = pros.map((p): UserRow => {
    const pro: ProInfo = { tier: p.tier, since: p.tier_started_at, ends: p.tier_expires_at, via: paidVia(p.purchase_provider) };
    const personId = personByClerk.get(p.clerk_user_id) ?? '';
    // By Clerk id, else by PostHog person (a row whose Clerk id PostHog did not carry).
    const used = byClerk.get(p.clerk_user_id) ?? (personId ? byPerson.get(personId) : undefined);
    if (used) return { ...used, clerkId: p.clerk_user_id, pro };
    const last = personId ? lastSeen.get(personId) : undefined;
    return {
      personId, distinctId: p.clerk_user_id, clerkId: p.clerk_user_id,
      name: p.name, email: p.email, plan: p.tier, os: null, appVersion: null,
      minutes: 0, sessions: 0, foodLogs: 0, started: 0, finished: 0, quit: 0, coach: 0,
      lastScreen: null, lastAt: last ? new Date(last).toISOString() : '',
      // Same rule as the main list: an account under 7 days old is new.
      tag: Date.parse(p.created_at) >= now - NEW_ACCOUNT_DAYS * DAY ? 'new' : !last || now - last > 3 * DAY ? 'slipping' : 'active',
      seen: false, pro,
    };
  });
  const t = (u: UserRow) => (u.lastAt ? Date.parse(u.lastAt) || 0 : 0);
  return rows.sort((a, b) => Number(b.seen) - Number(a.seen) || t(b) - t(a));
}

interface Profile { clerk_user_id: string; name: string; email: string; tier: string; connect_plan: string | null; tier_expires_at: string | null; created_at: string }

export interface UsersView { users: UserRow[]; profilesMissing: boolean; proTotal: number | null }

export async function loadUsers(range: Range, plan: PlanFilter = 'all'): Promise<Loaded<UsersView>> {
  return load(async () => {
    const now = Date.now();
    const v = { from: iso(range.from), to: iso(range.to) };
    const [rows, secs, rec] = await Promise.all([
      hogql(Q.Q_USERS, v),
      hogql(Q.Q_USER_SECONDS, v),
      hogql(Q.Q_RECENCY, { from: iso(now - 14 * DAY), to: iso(now) }),
    ]);
    const secBy = new Map(secs.map((r) => [String(r.person_id), num(r.seconds)]));
    const recBy = new Map(rec.map((r) => [String(r.person_id), { last: Date.parse(String(r.last_seen)), days: num(r.active_days) }]));
    const clerkIds = [...new Set(rows.map((r) => str(r.clerk_id)).filter((x): x is string => !!x))];
    const { profiles, missing } = await loadProfiles(clerkIds);

    const users = rows.map((r): UserRow => {
      const personId = String(r.person_id);
      const clerkId = str(r.clerk_id) || null;
      const p = clerkId ? profiles.get(clerkId) : undefined;
      const recent = recBy.get(personId);
      // Account age: our sign-up date, else when PostHog first saw the person.
      const created = p ? Date.parse(p.created_at) : Date.parse(String(r.first_seen ?? ''));
      const known = !Number.isNaN(created);
      let tag: Tag = 'active';
      if (known && created >= range.to - 7 * DAY) tag = 'new';
      else if (!recent || now - recent.last > 3 * DAY) tag = 'slipping';
      else if (known && created < now - 14 * DAY && recent.days <= 2) tag = 'slipping';
      return {
        personId,
        distinctId: String(r.last_distinct_id),
        clerkId,
        name: p?.name || str(r.name),
        email: p?.email || str(r.email),
        plan: p ? planLabel(p, now) : null,
        os: str(r.os),
        appVersion: str(r.app_version),
        minutes: Math.round((secBy.get(personId) ?? 0) / 60),
        sessions: Math.max(num(r.sessions), num(r.opens)),
        foodLogs: num(r.food_logs),
        started: num(r.workouts_started),
        finished: num(r.workouts_finished),
        quit: num(r.workouts_quit),
        coach: num(r.coach_messages),
        lastScreen: str(r.last_screen),
        lastAt: String(r.last_at),
        tag,
        seen: true,
      };
    });
    if (plan === 'all') return { users, profilesMissing: missing, proTotal: null };

    const all = await loadProPeople();
    const pros = pickPro(all, plan, now);
    // People with no row in the range still get a link: their PostHog person, by Clerk id.
    const seenClerk = new Set(users.map((u) => u.clerkId).filter(Boolean));
    const missingIds = pros.map((p) => p.clerk_user_id).filter((id) => !seenClerk.has(id));
    const ids = missingIds.length
      ? await hogql(Q.Q_PERSONS_BY_DISTINCT_ID, { ids: missingIds })
      : [];
    const personByClerk = new Map(ids.map((r) => [String(r.distinct_id), String(r.person_id)]));
    const lastSeen = new Map([...recBy].map(([pid, v]) => [pid, v.last]));
    return { users: proRows(pros, users, personByClerk, lastSeen, now), profilesMissing: missing, proTotal: all.length };
  });
}

async function loadProPeople(): Promise<ProPerson[]> {
  const sb = await getSupabaseServerClient();
  const { data, error } = await sb.rpc('admin_pro_people');
  if (error) throw new Error(`Pro list: ${error.message} (is migration 20261204100000 applied?)`);
  return (data ?? []) as ProPerson[];
}

function planLabel(p: Profile, now: number): string {
  const live = !p.tier_expires_at || Date.parse(p.tier_expires_at) > now;
  if (p.tier && p.tier !== 'free' && live) return p.tier;
  if (p.connect_plan) return `connect`;
  return 'free';
}

async function loadProfiles(ids: string[]): Promise<{ profiles: Map<string, Profile>; missing: boolean }> {
  const profiles = new Map<string, Profile>();
  if (ids.length === 0) return { profiles, missing: false };
  try {
    const sb = await getSupabaseServerClient();
    const { data, error } = await sb.rpc('admin_user_profiles', { p_user_ids: ids.slice(0, 1000) });
    if (error) return { profiles, missing: true };
    for (const p of (data ?? []) as Profile[]) profiles.set(p.clerk_user_id, p);
    return { profiles, missing: false };
  } catch {
    return { profiles, missing: true };
  }
}

// ─── One person's story ───────────────────────────────────────────────────

export interface DbFood { meal_id: string; meal_type: string; at: string; food_name: string; quantity: number; serving_unit: string; kcal: number; protein_g: number; logged_via: string | null; tier: string | null; origin: string | null }
export interface DbWorkout { id: string; name: string; source: string | null; started_at: string; finished_at: string | null; duration_seconds: number | null; total_volume_kg: number | null; exercises: { name: string; sets: number; done: number }[] }

export interface StoryLine { at: string; text: string; tone?: 'good' | 'bad' | 'muted' | 'food' | 'workout'; details?: string[] }
export interface StorySession { id: string | null; start: string; end: string; lines: StoryLine[] }
export interface Story { sessions: StorySession[]; foods: DbFood[]; workouts: DbWorkout[]; dbError: string | null; distinctId: string | null; truncated: boolean }

const SCREEN_NAMES: Record<string, string> = {
  app: 'Home', index: 'Home', nutrition: 'Nutrition', routines: 'Routines', history: 'History',
  analytics: 'Analytics', profile: 'Profile', upgrade: 'Paywall', auth: 'Sign-in', 'food-search': 'Food search',
  'food-detail': 'Food detail', 'food-photo': 'Food camera', 'goal-plan': 'Goal & Plan', workout: 'Workout',
  onboarding: 'Onboarding', coach: 'Drona chat', settings: 'Settings',
};
export const screenName = (s: string | null) => {
  if (!s) return '—';
  // "app/history", "(app)/history", "/history" -> history; "workout/[id]" -> workout; "/" or "app" -> Home.
  const parts = s.replace(/^\/+/, '').split('/').filter(Boolean);
  if (parts[0] === 'app' || parts[0] === '(app)') parts.shift();
  const key = parts[0] || 'app';
  return SCREEN_NAMES[key] ?? key.replace(/[-_]/g, ' ');
};

const SOURCE_NAMES: Record<string, string> = {
  today_card: 'Today pick', routine_card: 'a routine', routine_detail: 'a routine', start_modal: 'a routine (start sheet)',
  start_modal_blank: 'blank workout', program: 'the program', cardio_sheet: 'cardio', unknown: 'somewhere unknown',
};
const TIER_NAMES: Record<string, string> = { fast: 'Quick', quick: 'Quick', super: 'Precise', precise: 'Precise', thorough: 'Thorough' };
const METHOD_NAMES: Record<string, string> = {
  auto: 'AI, auto-logged', ai: 'AI', search: 'search', drona_search: 'search → Drona', quick_add: 'quick add',
  saved: 'saved meal', pattern: 'suggestion', copy_day: 'copied meal',
};

const hhmm = (t: string | number) =>
  new Date(typeof t === 'number' ? t : Date.parse(t)).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: Q.TZ });
const mins = (s: number) => (s >= 90 ? `${Math.round(s / 60)} min` : `${Math.max(0, Math.round(s))} s`);

export async function loadStory(range: Range, personId: string): Promise<Loaded<Story>> {
  return load(async () => {
    const rows = await hogql(Q.Q_STORY, { from: iso(range.from), to: iso(range.to), pid: personId });
    const clerkId = rows.map((r) => String(r.distinct_id)).reverse().find((d) => d.startsWith('user_')) ?? null;
    const distinctId = clerkId ?? (rows.length ? String(rows[rows.length - 1].distinct_id) : null);

    let foods: DbFood[] = [];
    let workouts: DbWorkout[] = [];
    let dbError: string | null = null;
    if (clerkId) {
      try {
        const sb = await getSupabaseServerClient();
        const { data, error } = await sb.rpc('admin_user_activity', { p_user_id: clerkId, p_from: iso(range.from), p_to: iso(range.to) });
        if (error) dbError = error.message;
        else {
          foods = (data?.foods ?? []) as DbFood[];
          workouts = (data?.workouts ?? []) as DbWorkout[];
        }
      } catch (e) {
        dbError = String(e);
      }
    }
    return { sessions: buildStory(rows, foods, workouts), foods, workouts, dbError, distinctId, truncated: rows.length >= 3000 };
  });
}

type Ev = { event: string; at: string; t: number; sid: string | null; p: Record<string, unknown> };

export function buildStory(rows: Record<string, unknown>[], foods: DbFood[], workouts: DbWorkout[]): StorySession[] {
  const evs: Ev[] = rows.map((r) => {
    let p: Record<string, unknown> = {};
    try { p = typeof r.props === 'string' ? JSON.parse(r.props) : ((r.props as Record<string, unknown>) ?? {}); } catch {}
    const at = String(r.timestamp);
    return { event: String(r.event), at, t: Date.parse(at), sid: str(r.session_id), p };
  });

  // Sessions: PostHog's session id, or a 30-minute gap when there is none.
  const sessions: { id: string | null; evs: Ev[] }[] = [];
  for (const e of evs) {
    const cur = sessions[sessions.length - 1];
    const last = cur?.evs[cur.evs.length - 1];
    const same = cur && (e.sid ? e.sid === cur.id : !cur.id && last && e.t - last.t < 30 * MIN);
    if (same) cur.evs.push(e);
    else sessions.push({ id: e.sid, evs: [e] });
  }

  const usedFoods = new Set<number>();
  const usedWorkouts = new Set<string>();
  let openStart: Ev | null = null;

  return sessions.map((s) => {
    const lines: StoryLine[] = [];
    const push = (l: StoryLine) => {
      const prev = lines[lines.length - 1];
      if (prev && prev.text === l.text && !l.details && !prev.details) {
        prev.text = prev.text; // same line again: count it
        (prev as StoryLine & { n?: number }).n = ((prev as StoryLine & { n?: number }).n ?? 1) + 1;
        return;
      }
      lines.push(l);
    };
    let screens: { at: string; names: string[] } | null = null;
    const flushScreens = () => {
      if (screens) lines.push({ at: screens.at, text: screens.names.join(' → '), tone: 'muted' });
      screens = null;
    };

    for (const e of s.evs) {
      const p = e.p;
      if (e.event === '$screen') {
        const n = screenName(str(p.$screen_name));
        if (!screens) screens = { at: e.at, names: [n] };
        else if (screens.names[screens.names.length - 1] !== n) screens.names.push(n);
        continue;
      }
      if (e.event === 'set_logged') {
        const prev = lines[lines.length - 1] as (StoryLine & { sets?: number }) | undefined;
        if (prev?.sets) { prev.sets += 1; prev.text = `logged ${prev.sets} sets`; continue; }
        flushScreens();
        lines.push(Object.assign({ at: e.at, text: 'logged 1 set', tone: 'muted' as const }, { sets: 1 }));
        continue;
      }
      flushScreens();
      const line = describe(e, foods, workouts, usedFoods, usedWorkouts, openStart);
      if (e.event === 'workout_started') openStart = e;
      if (e.event === 'workout_completed' || e.event === 'workout_discarded') openStart = null;
      if (line) push(line);
    }
    flushScreens();
    for (const l of lines as (StoryLine & { n?: number })[]) if (l.n && l.n > 1) l.text = `${l.text} ×${l.n}`;
    return { id: s.id, start: s.evs[0].at, end: s.evs[s.evs.length - 1].at, lines };
  });
}

function describe(e: Ev, foods: DbFood[], workouts: DbWorkout[], usedFoods: Set<number>, usedWorkouts: Set<string>, openStart: Ev | null): StoryLine | null {
  const p = e.p;
  const at = e.at;
  switch (e.event) {
    case 'Application Opened': return { at, text: 'opened the app' };
    case 'Application Backgrounded': return { at, text: 'left the app', tone: 'muted' };
    case 'Application Installed': return { at, text: 'installed the app', tone: 'good' };
    case 'signed_up': return { at, text: 'signed up', tone: 'good' };
    case 'signed_in': return { at, text: 'signed in' };
    case 'signed_out': return { at, text: 'signed out', tone: 'muted' };
    case 'auth_failed': return { at, text: `sign-in failed (${str(p.reason) ?? 'unknown'})`, tone: 'bad' };
    case 'onboarding_started': return { at, text: 'started onboarding' };
    case 'onboarding_completed': return { at, text: 'finished onboarding', tone: 'good' };
    case 'onboarding_step_viewed': case 'onboarding_step_completed': case 'onboarding_back': return null;
    case 'paywall_viewed': return { at, text: 'saw the paywall' };
    case 'purchase_completed': return { at, text: `bought ${str(p.plan) ?? str(p.product_id) ?? 'a plan'}`, tone: 'good' };
    case 'meal_parse_started': {
      const photos = num(p.photos);
      const tier = str(p.tier);
      const how = photos > 0 ? `sent ${photos} food photo${photos > 1 ? 's' : ''}` : 'typed food';
      return { at, text: `${how}${tier ? ` (${TIER_NAMES[tier] ?? tier})` : ''}${p.is_correction ? ', a correction' : ''}`, tone: 'food' };
    }
    case 'meal_photo_sent': return { at, text: `took ${num(p.images) || 1} food photo${num(p.images) > 1 ? 's' : ''}`, tone: 'food' };
    case 'meal_parse_failed': return { at, text: 'food read failed', tone: 'bad' };
    case 'parse_proposal_accepted': return { at, text: `accepted the AI guess (${num(p.item_count)} foods${num(p.edit_count) ? `, ${num(p.edit_count)} edits` : ''})`, tone: 'good' };
    case 'parse_proposal_edited': return { at, text: 'edited the AI guess', tone: 'food' };
    case 'parse_proposal_rejected': return { at, text: 'rejected the AI guess', tone: 'bad' };
    case 'food_searched': {
      // The words come with searches from app builds after Dec 21 2026; older
      // events carry only the counts.
      const q = str(p.query);
      const empty = p.no_results != null ? String(p.no_results) === 'true' : num(p.result_count) === 0;
      return { at, text: `searched ${q ? `"${q}"` : 'food'} (${num(p.result_count)} results)`, tone: empty ? 'bad' : 'muted' };
    }
    case 'food_picked': return { at, text: `picked a food from ${str(p.from) ?? 'search'}${p.action === 'quick_add' ? ', quick add' : ''}`, tone: 'food' };
    case 'food_search_ai_log': return { at, text: 'asked Drona from food search', tone: 'food' };
    case 'food_suggestion_logged': return { at, text: 'added a suggested food', tone: 'food' };
    case 'meal_entry_deleted': return { at, text: 'deleted a food', tone: 'muted' };
    case 'meal_entry_updated': return { at, text: 'changed a food', tone: 'muted' };
    case 'meal_logged': {
      const method = METHOD_NAMES[String(p.method)] ?? String(p.method ?? '');
      // The one saved meal this log made: the closest in time (same meal type
      // first), within 5 minutes, not given to an earlier line.
      const cands = foods
        .map((f, i) => ({ f, i, d: Math.abs(Date.parse(f.at) - e.t) }))
        .filter((x) => x.d < 5 * MIN && !usedFoods.has(x.i))
        .sort((a, b) => Number(b.f.meal_type === p.meal_type) - Number(a.f.meal_type === p.meal_type) || a.d - b.d);
      const mealId = cands[0]?.f.meal_id;
      const near = cands.filter((x) => x.f.meal_id === mealId).sort((a, b) => a.i - b.i);
      near.forEach((x) => usedFoods.add(x.i));
      return {
        at,
        text: `logged ${str(p.meal_type) ?? 'a meal'}: ${num(p.item_count)} food${num(p.item_count) === 1 ? '' : 's'}, ${num(p.kcal)} kcal (${method})`,
        tone: 'good',
        details: near.map(({ f }) => `${f.food_name} · ${fmtQty(f)} · ${f.kcal} kcal`),
      };
    }
    case 'today_suggestion_tapped': return { at, text: 'tapped the Today pick', tone: 'workout' };
    case 'workout_started': return { at, text: `started a workout from ${SOURCE_NAMES[String(p.source)] ?? String(p.source ?? 'somewhere')}`, tone: 'workout' };
    case 'workout_completed': {
      const w = matchWorkout(e, workouts, usedWorkouts);
      const vol = num(p.volume_kg);
      return {
        at,
        text: `finished ${w ? `"${w.name}"` : 'the workout'}: ${mins(num(p.duration_seconds))}, ${num(p.set_count)} sets${vol ? `, ${vol.toLocaleString()} kg` : ''}`,
        tone: 'good',
        details: w?.exercises.map((x) => `${x.name} · ${x.done}/${x.sets} sets`),
      };
    }
    case 'workout_discarded': {
      const secs = num(p.duration_seconds) || (openStart ? (e.t - openStart.t) / 1000 : 0);
      return { at, text: `quit the workout after ${mins(secs)}${p.reason ? ` (${String(p.reason).replace(/_/g, ' ')})` : ''}`, tone: 'bad' };
    }
    case 'cardio_logged': return { at, text: 'logged cardio', tone: 'good' };
    case 'weight_logged': return { at, text: 'logged body weight' };
    case 'coach_opened': return { at, text: 'opened Drona', tone: 'muted' };
    case 'coach_closed': case 'coach_response_received': return null;
    case 'coach_message_sent': return { at, text: 'sent Drona a message' };
    case 'coach_failed': return { at, text: 'Drona failed to answer', tone: 'bad' };
    case '$rageclick': return { at, text: 'rage tap', tone: 'bad' };
    case 'exercise_started': case 'exercise_finished': return null;
    case 'today_suggestion_requested': case 'drona_card_deferred': case 'workout_minimized': case 'workout_reopened': return null;
    case 'Application Updated': return { at, text: 'app updated', tone: 'muted' };
    case 'offline_banner_shown': return { at, text: 'was offline', tone: 'muted' };
    case 'drona_card_shown': return { at, text: 'saw a Drona card', tone: 'muted' };
    case 'drona_card_acted': return { at, text: 'acted on a Drona card' };
    case 'workout_finish_opened': return null;
    default: return { at, text: e.event.replace(/^\$/, '').replace(/_/g, ' '), tone: 'muted' };
  }
}

function matchWorkout(e: Ev, workouts: DbWorkout[], used: Set<string>): DbWorkout | null {
  let best: DbWorkout | null = null;
  let bestD = 15 * MIN;
  for (const w of workouts) {
    if (used.has(w.id)) continue;
    const t = Date.parse(w.finished_at ?? w.started_at);
    const d = Math.abs(t - e.t);
    if (d < bestD) { best = w; bestD = d; }
  }
  if (best) used.add(best.id);
  return best;
}

export const fmtQty = (f: DbFood) => `${Number(f.quantity).toLocaleString(undefined, { maximumFractionDigits: 1 })} ${f.serving_unit}`;
export { hhmm };

// ─── Group views ──────────────────────────────────────────────────────────

export const FOOD_METHODS = [
  { key: 'ai', label: 'AI (typed or photo)', from: ['ai', 'auto'] },
  { key: 'photo', label: 'Photos sent', from: ['photo'] },
  { key: 'search', label: 'Search', from: ['search', 'drona_search'] },
  { key: 'quick_add', label: 'Quick add', from: ['quick_add'] },
  { key: 'suggestion', label: 'Suggestion', from: ['pattern'] },
  { key: 'saved', label: 'Saved meal', from: ['saved'] },
  { key: 'copy', label: 'Copied', from: ['copy_day'] },
] as const;

export interface FoodView {
  days: { day: string; counts: Record<string, number>; total: number }[];
  parses: number; parseFailed: number; accepted: number; edited: number; rejected: number;
  searches: number; searchesEmpty: number; picks: number; searchSessions: number; noPick: number;
}

export async function loadFood(range: Range): Promise<Loaded<FoodView>> {
  return load(async () => {
    const v = { from: iso(range.from), to: iso(range.to) };
    const [days, funnel, ss] = await Promise.all([
      hogql(Q.Q_FOOD_DAYS, v), hogql(Q.Q_FOOD_FUNNEL, v), hogql(Q.Q_SEARCH_SESSIONS, v),
    ]);
    const byDay = new Map<string, Record<string, number>>();
    for (const r of days) {
      const m = FOOD_METHODS.find((x) => (x.from as readonly string[]).includes(String(r.method)))?.key ?? 'other';
      const d = byDay.get(String(r.day)) ?? {};
      d[m] = (d[m] ?? 0) + num(r.n);
      byDay.set(String(r.day), d);
    }
    const f = funnel[0] ?? {};
    const s = ss[0] ?? {};
    return {
      days: [...byDay.entries()].map(([day, counts]) => ({
        day, counts, total: Object.entries(counts).filter(([k]) => k !== 'photo').reduce((t, [, n]) => t + n, 0),
      })),
      parses: num(f.parses), parseFailed: num(f.parse_failed), accepted: num(f.accepted), edited: num(f.edited),
      rejected: num(f.rejected), searches: num(f.searches), searchesEmpty: num(f.searches_empty), picks: num(f.picks),
      searchSessions: num(s.search_sessions), noPick: num(s.no_pick),
    };
  });
}

export const WORKOUT_SOURCES = [
  { key: 'today', label: 'Today pick', from: ['today_card'] },
  { key: 'routine', label: 'Routine', from: ['routine_card', 'routine_detail', 'start_modal'] },
  { key: 'blank', label: 'Blank', from: ['start_modal_blank'] },
  { key: 'program', label: 'Program', from: ['program'] },
  { key: 'cardio', label: 'Cardio', from: ['cardio_sheet'] },
  { key: 'unknown', label: 'Unknown', from: ['unknown', 'null', ''] },
] as const;

export interface WorkoutView {
  bySource: { key: string; label: string; started: number; finished: number; quit: number; open: number }[];
  todayTaps: number;
  avgFinishedMin: number | null;
  quitReasons: Record<string, number>;
}

/** Each start is paired with that person's next finish or quit within 12 h. */
export function pairWorkouts(rows: Record<string, unknown>[], from: number, to: number): WorkoutView {
  const out = WORKOUT_SOURCES.map((s) => ({ key: s.key, label: s.label, started: 0, finished: 0, quit: 0, open: 0 }));
  const by = new Map<string, (typeof out)[number]>(out.map((o) => [o.key, o]));
  const open = new Map<string, { key: string; t: number }>();
  let todayTaps = 0;
  const finishedSecs: number[] = [];
  const quitReasons: Record<string, number> = {};
  const close = (pid: string, kind: 'finished' | 'quit' | 'open') => {
    const s = open.get(pid);
    if (!s) return;
    by.get(s.key)![kind] += 1;
    open.delete(pid);
  };
  for (const r of rows) {
    const pid = String(r.person_id);
    const t = Date.parse(String(r.timestamp));
    const ev = String(r.event);
    const s = open.get(pid);
    if (s && t - s.t > 12 * 60 * MIN) close(pid, 'open');
    if (ev === 'today_suggestion_tapped') { if (t >= from && t < to) todayTaps += 1; continue; }
    if (ev === 'workout_started') {
      if (open.has(pid)) close(pid, 'open');
      if (t < from || t >= to) continue;
      const src = String(r.source ?? '');
      const key = WORKOUT_SOURCES.find((x) => (x.from as readonly string[]).includes(src))?.key ?? 'unknown';
      by.get(key)!.started += 1;
      open.set(pid, { key, t });
    } else if (ev === 'workout_completed') {
      if (open.has(pid)) { close(pid, 'finished'); if (r.duration_seconds != null) finishedSecs.push(num(r.duration_seconds)); }
    } else if (ev === 'workout_discarded') {
      if (open.has(pid)) {
        close(pid, 'quit');
        const why = str(r.reason) || 'other';
        quitReasons[why] = (quitReasons[why] ?? 0) + 1;
      }
    }
  }
  for (const pid of [...open.keys()]) close(pid, 'open');
  return {
    bySource: out.filter((o) => o.started > 0 || o.key === 'today'),
    todayTaps,
    avgFinishedMin: finishedSecs.length ? Math.round(finishedSecs.reduce((a, b) => a + b, 0) / finishedSecs.length / 60) : null,
    quitReasons,
  };
}

export async function loadWorkouts(range: Range): Promise<Loaded<WorkoutView>> {
  return load(async () => {
    const rows = await hogql(Q.Q_WORKOUT_EVENTS, { from: iso(range.from), to: iso(range.to + 12 * 60 * MIN) });
    return pairWorkouts(rows, range.from, range.to);
  });
}

// ─── Retention + problems ─────────────────────────────────────────────────

export interface RetentionView { eligible1: number; back1: number; eligible7: number; back7: number; daysHist: number[]; avgDays: number | null }

export async function loadRetention(): Promise<Loaded<RetentionView>> {
  return load(async () => {
    const now = Date.now();
    const [ret, days] = await Promise.all([
      hogql(Q.Q_RETENTION, { from: iso(now - 38 * DAY), to: iso(now) }),
      hogql(Q.Q_ACTIVE_DAYS, { from: iso(now - 7 * DAY), to: iso(now) }),
    ]);
    const r = ret[0] ?? {};
    const hist = [0, 0, 0, 0, 0, 0, 0];
    let sum = 0;
    for (const d of days) { const n = Math.min(7, Math.max(1, num(d.days))); hist[n - 1] += 1; sum += n; }
    return {
      eligible1: num(r.eligible1), back1: num(r.back1), eligible7: num(r.eligible7), back7: num(r.back7),
      daysHist: hist, avgDays: days.length ? sum / days.length : null,
    };
  });
}

export interface ProblemRow { event: string; reason: string; n: number; people: number }

export async function loadProblems(range: Range): Promise<Loaded<ProblemRow[]>> {
  return load(async () => {
    const rows = await hogql(Q.Q_PROBLEMS, { from: iso(range.from), to: iso(range.to) });
    return rows.map((r) => ({ event: String(r.event), reason: String(r.reason ?? ''), n: num(r.n), people: num(r.people) }));
  });
}

// ─── Find one person ──────────────────────────────────────────────────────

export interface Found { personId: string; name: string | null; email: string | null; createdAt: string | null; lastAt: string | null }

/** A search box value: 2 to 80 characters, trimmed. Else null. */
export function cleanSearch(q: string | undefined | null): string | null {
  const s = (q ?? '').trim();
  return s.length >= 2 && s.length <= 80 ? s : null;
}

/** An ilike pattern that matches `q` anywhere, with % and _ taken literally. */
export const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** People found by name, email or Clerk id; seen in the last 90 days first. */
export async function loadSearch(q: string): Promise<Loaded<Found[]>> {
  return load(async () => {
    const rows = await hogql(Q.Q_PERSON_SEARCH, { pat: likePattern(q), raw: q });
    if (rows.length === 0) return [];
    const now = Date.now();
    // Last seen is extra: if it fails, the people found still show, with no date.
    const seen = await hogql(Q.Q_LAST_SEEN, {
      from: iso(now - 90 * DAY), to: iso(now), ids: rows.map((r) => String(r.person_id)),
    }).catch((e) => { if (e instanceof PostHogKeyMissing) throw e; return [] as Record<string, unknown>[]; });
    const lastBy = new Map(seen.map((r) => [String(r.person_id), String(r.last_at)]));
    const found = rows.map((r): Found => ({
      personId: String(r.person_id),
      name: str(r.name) || null,
      email: str(r.email) || null,
      createdAt: str(r.created_at),
      lastAt: lastBy.get(String(r.person_id)) ?? null,
    }));
    const t = (f: Found) => (f.lastAt ? Date.parse(f.lastAt) || 0 : 0);
    return found.sort((a, b) => t(b) - t(a));
  });
}

/** The range query that opens a found person on the last India day they were seen. */
export function foundDayQuery(f: Found, now = Date.now()): Record<string, string> {
  if (!f.lastAt) return {};
  const day = istDate(Date.parse(f.lastAt));
  return day < istDate(now) ? { day } : {};
}
