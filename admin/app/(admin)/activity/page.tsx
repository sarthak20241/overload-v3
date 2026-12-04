/**
 * Activity — what people do in the app, per person and as a group.
 *
 * PostHog (server-side HogQL, key in POSTHOG_PERSONAL_API_KEY) gives taps,
 * screens and sessions; Supabase admin functions (migration 20261201100000)
 * fill in food names and exercises. Days are India days.
 *
 * URL: ?day=YYYY-MM-DD | ?range=month, plus &user=<PostHog person id> to open
 * one person's story, and &q=<name, email or user_ id> to find a person who
 * may not be in the range, and &plan=pro|newpro to list only people who are
 * Pro right now (or whose Pro started in the last 7 days), even the ones who
 * did nothing in the range. Every section loads on its own, so one slow or failed
 * query never blanks the page.
 */
import { Suspense } from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { isAdmin } from '@/lib/admin-check';
import { Activity as ActivityIcon, AlertCircle, ArrowUpRight, KeyRound, Search, X } from 'lucide-react';
import { posthogConfigured, posthogPersonUrl, posthogReplayUrl } from '@/lib/posthog';
import {
  parseRange, istDate, loadPulse, loadUsers, loadStory, loadFood, loadWorkouts, loadRetention, loadProblems,
  loadSearch, cleanSearch, foundDayQuery, parsePlanFilter, NEW_PRO_DAYS, type PlanFilter, type ProInfo, FOOD_METHODS, screenName, hhmm, fmtQty, type Range, type Metric, type Loaded, type UserRow, type StoryLine,
} from '@/lib/activity';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type SP = Promise<{ [k: string]: string | string[] | undefined }>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

function rangeQuery(r: Range, extra: Record<string, string> = {}) {
  const q = new URLSearchParams();
  if (r.kind === 'month') { q.set('range', 'month'); q.set('month', r.date.slice(0, 7)); }
  if (r.kind === 'day') q.set('day', r.date);
  for (const [k, v] of Object.entries(extra)) q.set(k, v);
  const s = q.toString();
  return s ? `?${s}` : '?';
}

export default async function ActivityPage({ searchParams }: { searchParams: SP }) {
  // Own check, not only the layout's: the page and layout render apart.
  if (!(await isAdmin())) redirect('/no-access');
  const sp = await searchParams;
  const range = parseRange({ day: one(sp.day), range: one(sp.range), month: one(sp.month) });
  const userParam = one(sp.user);
  const personId = userParam && UUID_RE.test(userParam) ? userParam : null;
  const q = cleanSearch(one(sp.q));
  const plan = parsePlanFilter(one(sp.plan));
  // Links on the page keep the search and the plan filter, so they stay while a story is open.
  const keep: Record<string, string> = { ...(q ? { q } : {}), ...(plan !== 'all' ? { plan } : {}) };
  const configured = posthogConfigured();
  const today = istDate(Date.now());

  return (
    <div className="h-screen overflow-y-auto">
      <div className="px-8 py-5 border-b border-border flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-fg flex items-center gap-2">
            <ActivityIcon size={18} />
            Activity
          </h1>
          <p className="text-xs text-muted-fg mt-0.5">
            What people did in the app. {range.label}. Times are India time.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SearchBox q={q} plan={plan} />
          <RangePicker range={range} today={today} keep={plan !== 'all' ? { plan } : {}} />
        </div>
      </div>

      {!configured ? (
        <MissingKey />
      ) : (
        <div className="px-8 py-6 flex flex-col gap-8">
          <Suspense fallback={<Skeleton h="h-44" />}><Pulse range={range} /></Suspense>
          {q && (
            <Suspense fallback={<Skeleton h="h-32" />}><SearchResults q={q} selected={personId} /></Suspense>
          )}
          {personId && (
            <Suspense fallback={<Skeleton h="h-72" />}><StoryPanel range={range} personId={personId} keep={keep} /></Suspense>
          )}
          <Suspense key={plan} fallback={<Skeleton h="h-96" />}><UsersTable range={range} selected={personId} keep={keep} plan={plan} /></Suspense>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <Suspense fallback={<Skeleton h="h-72" />}><FoodSection range={range} /></Suspense>
            <Suspense fallback={<Skeleton h="h-72" />}><WorkoutSection range={range} /></Suspense>
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <Suspense fallback={<Skeleton h="h-48" />}><RetentionSection /></Suspense>
            <Suspense fallback={<Skeleton h="h-48" />}><ProblemsSection range={range} /></Suspense>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Bits ─────────────────────────────────────────────────────────────────

function Skeleton({ h }: { h: string }) {
  return <div className={`${h} rounded-lg border border-border bg-card animate-pulse`} />;
}

function SectionTitle({ children, sub }: { children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="mb-3">
      <h2 className="text-sm font-semibold text-fg uppercase tracking-wide">{children}</h2>
      {sub && <p className="text-xs text-text-muted mt-0.5">{sub}</p>}
    </div>
  );
}

function Failed({ what, r }: { what: string; r: Loaded<unknown> }) {
  if (r.missingKey) return null;
  return (
    <div className="p-3 rounded-md border border-danger/30 bg-danger/10 flex items-start gap-2">
      <AlertCircle size={14} className="text-danger mt-0.5 shrink-0" />
      <span className="text-sm text-danger break-all">Could not load {what}: {r.error}</span>
    </div>
  );
}

function Change({ value, prev }: { value: number; prev: number }) {
  if (prev === 0 && value === 0) return <span className="text-text-dim">no change</span>;
  if (prev === 0) return <span className="text-success">new</span>;
  const pct = Math.round(((value - prev) / prev) * 100);
  const cls = pct > 0 ? 'text-success' : pct < 0 ? 'text-danger' : 'text-text-muted';
  return <span className={cls}>{pct > 0 ? '+' : ''}{pct}%</span>;
}

const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—');

function MissingKey() {
  return (
    <div className="px-8 py-10">
      <div className="max-w-xl rounded-lg border border-border bg-card p-8">
        <KeyRound size={28} className="text-text-muted mb-3" />
        <p className="text-fg font-medium">PostHog key is not set</p>
        <p className="text-sm text-muted-fg mt-2">
          This page reads PostHog on the server. Add a PostHog personal API key with the
          <code className="mx-1 text-fg">query:read</code> scope as
          <code className="mx-1 text-fg">POSTHOG_PERSONAL_API_KEY</code>
          (Vercel → Project → Settings → Environment Variables, or <code>admin/.env.local</code> when local).
        </p>
        <p className="text-xs text-text-muted mt-3">The key stays on the server. The browser never sees it.</p>
      </div>
    </div>
  );
}

// ─── Range picker (a plain GET form: no client code) ─────────────────────

function RangePicker({ range, today, keep }: { range: Range; today: string; keep: Record<string, string> }) {
  const extra = new URLSearchParams(keep).toString();
  const pill = (active: boolean) =>
    `px-3 py-1.5 rounded-md text-xs border ${active ? 'border-primary text-primary bg-primary-subtle' : 'border-border text-muted-fg hover:text-fg hover:bg-card-hover'}`;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Link href={`/activity${extra ? `?${extra}` : ''}`} className={pill(range.kind === 'today')}>Today</Link>
      <form action="/activity" method="get" className="flex items-center gap-1.5">
        {Object.entries(keep).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <input
          type="date"
          name="day"
          max={today}
          defaultValue={range.kind === 'day' ? range.date : ''}
          className={`${pill(range.kind === 'day')} bg-transparent [color-scheme:dark]`}
          aria-label="Pick a past day"
        />
        <button type="submit" className="px-2.5 py-1.5 rounded-md text-xs border border-border text-muted-fg hover:text-fg hover:bg-card-hover">
          Go
        </button>
      </form>
      <Link href={`/activity?range=month${extra ? `&${extra}` : ''}`} className={pill(range.kind === 'month')}>This month</Link>
    </div>
  );
}

// ─── Find a person (a plain GET form: no client code) ────────────────────

function SearchBox({ q, plan }: { q: string | null; plan: PlanFilter }) {
  return (
    <form action="/activity" method="get" className="flex items-center gap-1.5" role="search">
      {plan !== 'all' && <input type="hidden" name="plan" value={plan} />}
      <div className="relative">
        <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none" />
        <input
          type="search"
          name="q"
          defaultValue={q ?? ''}
          minLength={2}
          maxLength={80}
          placeholder="Find a person: name, email, user_…"
          aria-label="Find a person by name, email or user id"
          className="w-64 pl-7 pr-2.5 py-1.5 rounded-md text-xs border border-border bg-transparent text-fg placeholder:text-text-dim focus:outline-none focus:border-primary"
        />
      </div>
      <button type="submit" className="px-2.5 py-1.5 rounded-md text-xs border border-border text-muted-fg hover:text-fg hover:bg-card-hover">
        Find
      </button>
    </form>
  );
}

async function SearchResults({ q, selected }: { q: string; selected: string | null }) {
  const r = await loadSearch(q);
  const th = 'px-3 py-2 text-text-muted font-semibold text-[11px] uppercase tracking-wide';
  return (
    <section>
      <SectionTitle sub={<>Click a person to open the last India day they had the app open. <Link href="/activity" className="text-primary hover:underline">Clear</Link></>}>
        People matching “{q}”
      </SectionTitle>
      {!r.data ? <Failed what="the search" r={r} /> : r.data.length === 0 ? (
        <div className="rounded-lg border border-border bg-card p-6 text-center text-sm text-muted-fg">Nobody found. Try part of the email or name.</div>
      ) : (
        <div className="rounded-lg border border-border bg-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-bg-elevated border-b border-border">
              <tr className="text-left">
                <th className={th}>Person</th>
                <th className={th}>First seen</th>
                <th className={th}>Last opened the app</th>
              </tr>
            </thead>
            <tbody>
              {r.data.map((f) => {
                const href = `/activity${rangeQuery(parseRange({}), { ...foundDayQuery(f), user: f.personId, q })}#story`;
                return (
                  <tr key={f.personId} className={`relative border-b border-border last:border-b-0 hover:bg-card-hover cursor-pointer ${f.personId === selected ? 'bg-primary-subtle' : ''}`}>
                    <td className="px-3 py-2 max-w-[320px]">
                      <Link href={href} className={ROW_LINK}>
                        <div className="text-fg truncate">{f.name || 'No name'}</div>
                        <div className="text-[11px] text-text-muted truncate">{f.email || f.personId}</div>
                      </Link>
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-fg whitespace-nowrap">{f.createdAt ? istDate(Date.parse(f.createdAt)) : '—'}</td>
                    <td className="px-3 py-2 text-xs text-muted-fg whitespace-nowrap">
                      {f.lastAt ? <>{istDate(Date.parse(f.lastAt))} <span className="text-text-dim">{hhmm(f.lastAt)}</span></> : <span className="text-text-dim">not in the last 90 days</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** A link that covers its whole table row (the row needs `relative`). Any
 *  other link or button added to such a row needs `relative z-10`, or the
 *  overlay covers it. */
const ROW_LINK = "block after:absolute after:inset-0 after:content-['']";

// ─── 1. Pulse ─────────────────────────────────────────────────────────────

async function Pulse({ range }: { range: Range }) {
  const r = await loadPulse(range);
  if (!r.data) return <Failed what="the pulse" r={r} />;
  const Tile = ({ m }: { m: Metric }) => (
    <div className="rounded-lg border border-border bg-card px-4 py-3">
      <div className="text-[11px] text-text-muted uppercase tracking-wide">{m.label}</div>
      <div className="text-2xl font-semibold text-fg tabular-nums mt-1">{m.value.toLocaleString()}</div>
      <div className="text-[11px] mt-0.5 flex gap-1.5">
        <Change value={m.value} prev={m.prev} />
        <span className="text-text-dim">{m.note} ({m.prev.toLocaleString()})</span>
      </div>
    </div>
  );
  return (
    <section>
      <SectionTitle sub={`Top row: people with the app open. Bottom row: ${range.label.toLowerCase()}.`}>Pulse</SectionTitle>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {r.data.active.map((m) => <Tile key={m.label} m={m} />)}
        {r.data.range.map((m) => <Tile key={m.label} m={m} />)}
      </div>
    </section>
  );
}

// ─── 3. Who used the app ──────────────────────────────────────────────────

const TAG_CLS: Record<UserRow['tag'], string> = {
  new: 'text-info border-info/40 bg-info/10',
  active: 'text-success border-success/40 bg-success/10',
  slipping: 'text-warning border-warning/40 bg-warning/10',
};

const VIA: Record<ProInfo['via'], string> = { apple: 'App Store', google: 'Google Play', web: 'Web', given: 'Given by us' };
const dayMonth = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }) : '—';

function PlanFilterPills({ range, plan, keep }: { range: Range; plan: PlanFilter; keep: Record<string, string> }) {
  const { plan: _drop, ...rest } = keep;
  const href = (p: PlanFilter) => `/activity${rangeQuery(range, p === 'all' ? rest : { ...rest, plan: p })}`;
  const pill = (active: boolean) =>
    `px-2.5 py-1 rounded-md text-xs border ${active ? 'border-primary text-primary bg-primary-subtle' : 'border-border text-muted-fg hover:text-fg hover:bg-card-hover'}`;
  return (
    <div className="flex flex-wrap items-center gap-1.5 mb-3" role="group" aria-label="Show people by plan">
      <Link href={href('all')} className={pill(plan === 'all')}>Everyone who used the app</Link>
      <Link href={href('pro')} className={pill(plan === 'pro')}>Pro now</Link>
      <Link href={href('newpro')} className={pill(plan === 'newpro')}>New Pro, last {NEW_PRO_DAYS} days</Link>
    </div>
  );
}

async function UsersTable({ range, selected, keep, plan }: { range: Range; selected: string | null; keep: Record<string, string>; plan: PlanFilter }) {
  const r = await loadUsers(range, plan);
  if (!r.data) return <section><PlanFilterPills range={range} plan={plan} keep={keep} /><Failed what="the people list" r={r} /></section>;
  const { users, profilesMissing, proTotal } = r.data;
  const isPro = plan !== 'all';
  const usedCount = users.filter((u) => u.seen).length;
  const viaCount = (v: ProInfo['via']) => users.filter((u) => u.pro?.via === v).length;
  const th = 'px-3 py-2.5 text-text-muted font-semibold text-[11px] uppercase tracking-wide';
  return (
    <section>
      <PlanFilterPills range={range} plan={plan} keep={keep} />
      <SectionTitle
        sub={
          <>
            {isPro
              ? `${users.length} ${plan === 'newpro' ? `people whose Pro started in the last ${NEW_PRO_DAYS} days` : 'people on Pro now'}${plan === 'newpro' && proTotal != null ? ` (of ${proTotal >= 1000 ? '1000+' : proTotal} on Pro)` : ''}${proTotal != null && proTotal >= 1000 ? ' Only the newest 1000 Pro people are read.' : ''}: ${viaCount('apple')} App Store, ${viaCount('google')} Google Play, ${viaCount('web') ? `${viaCount('web')} web, ` : ''}${viaCount('given')} given by us. ${usedCount} used the app in this range; the rest show 0. Admin accounts are left out. `
              : `${users.length} people. `}
            {`Click a row for their story. Minutes are each session's first to last event. `}
            Tags: new = account under 7 days; slipping = not seen for 3 days, or an account over 14 days old with 2 or fewer active days in 14. Account age is our sign-up date, else PostHog's first sight.
            {profilesMissing && <span className="text-warning"> Plan and sign-up date need the admin migration.</span>}
          </>
        }
      >
        {isPro ? (plan === 'newpro' ? 'New Pro' : 'Pro now') : 'Who used the app'}
      </SectionTitle>
      {users.length === 0 ? (
        <div className="rounded-lg border border-border bg-card p-10 text-center text-sm text-muted-fg">{isPro ? 'Nobody here.' : 'Nobody yet.'}</div>
      ) : (
        <div className="rounded-lg border border-border bg-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-bg-elevated border-b border-border">
              <tr className="text-left">
                <th className={th}>Person</th>
                <th className={th}>{isPro ? 'Pro' : 'Plan'}</th>
                <th className={th}>Phone</th>
                <th className={`${th} text-right`}>Min</th>
                <th className={`${th} text-right`}>Sessions</th>
                <th className={`${th} text-right`}>Food logs</th>
                <th className={`${th} text-right`} title="started / finished / quit">Workouts</th>
                <th className={`${th} text-right`}>Coach</th>
                <th className={th}>Last screen</th>
                <th className={th}>Tag</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const href = `/activity${rangeQuery(range, { ...keep, user: u.personId })}#story`;
                const isSel = !!u.personId && u.personId === selected;
                const who = (
                  <>
                    <div className="text-fg truncate">{u.name || (u.clerkId ? 'No name' : 'Not signed in')}</div>
                    <div className="text-[11px] text-text-muted truncate">{u.email || u.distinctId.slice(0, 18)}</div>
                  </>
                );
                return (
                  <tr key={u.personId || u.distinctId} className={`relative border-b border-border last:border-b-0 ${u.personId ? 'hover:bg-card-hover cursor-pointer' : ''} ${isSel ? 'bg-primary-subtle' : ''} ${u.seen ? '' : 'opacity-60'}`}>
                    <td className="px-3 py-2 max-w-[260px]">
                      {/* A Pro person PostHog never saw has nothing to open. */}
                      {u.personId ? <Link href={href} className={ROW_LINK}>{who}</Link> : who}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-fg whitespace-nowrap">
                      {u.pro ? (
                        <>
                          <div className="text-fg">{u.pro.tier} · {VIA[u.pro.via]}</div>
                          <div className="text-[11px] text-text-muted">since {dayMonth(u.pro.since)}{u.pro.ends ? ` · ends ${dayMonth(u.pro.ends)}` : ''}</div>
                        </>
                      ) : (u.plan ?? '—')}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-fg whitespace-nowrap">{u.os ?? '—'} {u.appVersion ?? ''}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-fg">{u.minutes}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-muted-fg">{u.sessions}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-fg">{u.foodLogs || <span className="text-text-dim">0</span>}</td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                      {u.started + u.finished + u.quit === 0 ? (
                        <span className="text-text-dim">—</span>
                      ) : (
                        <>
                          <span className="text-muted-fg">{u.started}</span>
                          <span className="text-text-dim"> / </span>
                          <span className="text-success">{u.finished}</span>
                          <span className="text-text-dim"> / </span>
                          <span className={u.quit ? 'text-danger' : 'text-text-dim'}>{u.quit}</span>
                        </>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-muted-fg">{u.coach || <span className="text-text-dim">0</span>}</td>
                    <td className="px-3 py-2 text-xs text-muted-fg whitespace-nowrap">
                      {u.seen ? (
                        <>{screenName(u.lastScreen)} <span className="text-text-dim">{hhmm(u.lastAt)}</span></>
                      ) : (
                        <span className="text-text-dim">{u.lastAt ? `last seen ${dayMonth(u.lastAt)}` : 'not seen in 14 days'}</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <span className={`text-[11px] px-1.5 py-0.5 rounded border ${TAG_CLS[u.tag]}`}>{u.tag}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// ─── 4. One person's story ────────────────────────────────────────────────

const TONE: Record<NonNullable<StoryLine['tone']>, string> = {
  good: 'text-success', bad: 'text-danger', muted: 'text-text-muted', food: 'text-fg', workout: 'text-fg',
};

async function StoryPanel({ range, personId, keep }: { range: Range; personId: string; keep: Record<string, string> }) {
  const r = await loadStory(range, personId);
  const close = `/activity${rangeQuery(range, keep)}`;
  return (
    <section id="story" className="rounded-lg border border-border-strong bg-card">
      <div className="px-5 py-3 border-b border-border flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-fg">Their {range.kind === 'month' ? 'month' : 'day'}, step by step</div>
          <div className="text-[11px] text-text-muted">
            {range.label}. Food names and exercises come from our database.
            {range.kind === 'month' && ' Pick one day for a shorter story.'}
          </div>
        </div>
        <div className="flex items-center gap-3 text-xs">
          {r.data?.distinctId && (
            <a href={posthogPersonUrl(r.data.distinctId)} target="_blank" rel="noreferrer" className="text-primary hover:underline flex items-center gap-0.5">
              PostHog person <ArrowUpRight size={11} />
            </a>
          )}
          <Link href={close} className="text-muted-fg hover:text-fg flex items-center gap-0.5"><X size={12} /> Close</Link>
        </div>
      </div>
      {!r.data ? (
        <div className="p-4"><Failed what="the story" r={r} /></div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px]">
          <div className="p-5 flex flex-col gap-5 min-w-0">
            {r.data.sessions.length === 0 && <p className="text-sm text-muted-fg">No events in this range.</p>}
            {r.data.truncated && <p className="text-xs text-warning">Only the first 3,000 events are shown.</p>}
            {r.data.sessions.map((s, i) => {
              const len = Math.round((Date.parse(s.end) - Date.parse(s.start)) / 60000);
              return (
                <div key={`${s.id}-${i}`}>
                  <div className="flex items-center gap-3 text-[11px] uppercase tracking-wide text-text-muted mb-1.5">
                    <span>Session {i + 1} · {hhmm(s.start)}–{hhmm(s.end)} · {len} min</span>
                    {s.id && (
                      <a href={posthogReplayUrl(s.id)} target="_blank" rel="noreferrer" className="normal-case tracking-normal text-primary hover:underline">
                        replay, if recorded
                      </a>
                    )}
                  </div>
                  <ol className="border-l border-border pl-4 flex flex-col gap-1">
                    {s.lines.map((l, j) => (
                      <li key={j} className="text-sm">
                        <span className="text-text-dim tabular-nums mr-2">{hhmm(l.at)}</span>
                        <span className={l.tone ? TONE[l.tone] : 'text-fg'}>{l.text}</span>
                        {l.details && l.details.length > 0 && (
                          <ul className="ml-12 mt-0.5 text-xs text-muted-fg">
                            {l.details.map((d, k) => <li key={k}>· {d}</li>)}
                          </ul>
                        )}
                      </li>
                    ))}
                  </ol>
                </div>
              );
            })}
          </div>
          <aside className="border-t lg:border-t-0 lg:border-l border-border p-5 flex flex-col gap-5 text-sm">
            {r.data.dbError && (
              <p className="text-xs text-warning">Database read failed (is the admin migration applied?): {r.data.dbError}</p>
            )}
            {!r.data.distinctId?.startsWith('user_') && (
              <p className="text-xs text-text-muted">Not signed in in this range, so no database rows.</p>
            )}
            <div>
              <div className="text-[11px] uppercase tracking-wide text-text-muted mb-1.5">Food saved</div>
              {r.data.foods.length === 0 ? <p className="text-xs text-text-dim">None.</p> : (
                <FoodList foods={r.data.foods} />
              )}
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wide text-text-muted mb-1.5">Workouts saved</div>
              {r.data.workouts.length === 0 ? <p className="text-xs text-text-dim">None.</p> : (
                <div className="flex flex-col gap-3">
                  {r.data.workouts.map((w) => (
                    <div key={w.id}>
                      <div className="text-fg">{w.name}</div>
                      <div className="text-[11px] text-text-muted">
                        {hhmm(w.started_at)} · {w.finished_at ? `${Math.round((w.duration_seconds ?? 0) / 60)} min` : 'not finished'}
                        {w.total_volume_kg ? ` · ${Number(w.total_volume_kg).toLocaleString()} kg` : ''}
                        {w.source && w.source !== 'app' ? ` · ${w.source}` : ''}
                      </div>
                      <ul className="text-xs text-muted-fg mt-0.5">
                        {w.exercises.map((x) => <li key={x.name}>· {x.name} · {x.done}/{x.sets} sets</li>)}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </section>
  );
}

function FoodList({ foods }: { foods: { meal_id: string; meal_type: string; at: string; food_name: string; quantity: number; serving_unit: string; kcal: number; logged_via: string | null; tier: string | null }[] }) {
  const meals = new Map<string, typeof foods>();
  for (const f of foods) meals.set(f.meal_id, [...(meals.get(f.meal_id) ?? []), f]);
  return (
    <div className="flex flex-col gap-3">
      {[...meals.values()].map((items) => (
        <div key={items[0].meal_id}>
          <div className="text-fg capitalize">
            {items[0].meal_type} <span className="text-[11px] text-text-muted normal-case">{hhmm(items[0].at)} · {items.reduce((t, f) => t + Number(f.kcal), 0)} kcal</span>
          </div>
          <ul className="text-xs text-muted-fg">
            {items.map((f, i) => (
              <li key={i}>· {f.food_name} · {fmtQty(f as never)} · {f.kcal} kcal{f.logged_via ? <span className="text-text-dim"> · {f.logged_via}{f.tier ? `/${f.tier}` : ''}</span> : null}</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

// ─── 5. Food, as a group ──────────────────────────────────────────────────

async function FoodSection({ range }: { range: Range }) {
  const r = await loadFood(range);
  return (
    <section>
      <SectionTitle sub="Food logs by how they were made. A photo log also counts under AI.">Food</SectionTitle>
      {!r.data ? <Failed what="food" r={r} /> : (
        <div className="rounded-lg border border-border bg-card p-4 flex flex-col gap-4">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-text-muted text-left">
                  <th className="py-1 pr-3 font-medium">Day</th>
                  {FOOD_METHODS.map((m) => <th key={m.key} className="py-1 px-2 font-medium text-right">{m.label}</th>)}
                  <th className="py-1 pl-2 font-medium text-right">Logs</th>
                </tr>
              </thead>
              <tbody>
                {r.data.days.length === 0 && (
                  <tr><td colSpan={FOOD_METHODS.length + 2} className="py-3 text-text-dim">No food logs.</td></tr>
                )}
                {r.data.days.map((d) => (
                  <tr key={d.day} className="border-t border-border">
                    <td className="py-1.5 pr-3 text-muted-fg whitespace-nowrap">{d.day.slice(5)}</td>
                    {FOOD_METHODS.map((m) => (
                      <td key={m.key} className="py-1.5 px-2 text-right tabular-nums text-fg">{d.counts[m.key] || <span className="text-text-dim">·</span>}</td>
                    ))}
                    <td className="py-1.5 pl-2 text-right tabular-nums text-fg font-semibold">{d.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <Stat label="AI reads started" value={r.data.parses} sub={`${r.data.parseFailed} failed`} />
            <Stat label="AI guess accepted" value={r.data.accepted} sub={pct(r.data.accepted, r.data.accepted + r.data.edited + r.data.rejected)} />
            <Stat label="Edited" value={r.data.edited} sub={pct(r.data.edited, r.data.accepted + r.data.edited + r.data.rejected)} />
            <Stat label="Rejected" value={r.data.rejected} sub={pct(r.data.rejected, r.data.accepted + r.data.edited + r.data.rejected)} bad />
            <Stat label="Food searches" value={r.data.searches} sub={`${r.data.searchesEmpty} with no results`} />
            <Stat label="Picked from search" value={r.data.picks} />
            <Stat label="Sessions with a search" value={r.data.searchSessions} />
            <Stat label="…and nothing picked" value={r.data.noPick} sub={pct(r.data.noPick, r.data.searchSessions)} bad />
          </div>
          <p className="text-[11px] text-text-dim">Edited counts each edit on a guess, so one guess can be edited and then accepted.</p>
        </div>
      )}
    </section>
  );
}

function Stat({ label, value, sub, bad }: { label: string; value: number | string; sub?: string; bad?: boolean }) {
  return (
    <div className="rounded-md border border-border px-3 py-2">
      <div className="text-text-muted">{label}</div>
      <div className={`text-lg font-semibold tabular-nums ${bad && Number(value) > 0 ? 'text-warning' : 'text-fg'}`}>{value}</div>
      {sub && <div className="text-text-dim">{sub}</div>}
    </div>
  );
}

// ─── 6. Workouts, as a group ──────────────────────────────────────────────

async function WorkoutSection({ range }: { range: Range }) {
  const r = await loadWorkouts(range);
  return (
    <section>
      <SectionTitle sub="Each start is matched to that person's next finish or quit within 12 hours. No match = left open.">Workouts</SectionTitle>
      {!r.data ? <Failed what="workouts" r={r} /> : (
        <div className="rounded-lg border border-border bg-card p-4 flex flex-col gap-4">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-text-muted text-left">
                <th className="py-1 font-medium">Started from</th>
                <th className="py-1 font-medium text-right">Starts</th>
                <th className="py-1 font-medium text-right">Finished</th>
                <th className="py-1 font-medium text-right">Quit</th>
                <th className="py-1 font-medium text-right">Left open</th>
                <th className="py-1 font-medium text-right">Finish rate</th>
              </tr>
            </thead>
            <tbody>
              {r.data.bySource.map((s) => (
                <tr key={s.key} className="border-t border-border">
                  <td className="py-1.5 text-fg">{s.label}</td>
                  <td className="py-1.5 text-right tabular-nums text-fg">{s.started}</td>
                  <td className="py-1.5 text-right tabular-nums text-success">{s.finished}</td>
                  <td className="py-1.5 text-right tabular-nums text-danger">{s.quit || <span className="text-text-dim">0</span>}</td>
                  <td className="py-1.5 text-right tabular-nums text-warning">{s.open || <span className="text-text-dim">0</span>}</td>
                  <td className="py-1.5 text-right tabular-nums text-muted-fg">{pct(s.finished, s.started)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {(() => {
            const today = r.data.bySource.find((s) => s.key === 'today');
            return (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <Stat label="Today pick taps" value={r.data.todayTaps} />
                <Stat label="…started from it" value={today?.started ?? 0} sub={pct(today?.started ?? 0, r.data.todayTaps)} />
                <Stat label="…finished" value={today?.finished ?? 0} sub={pct(today?.finished ?? 0, today?.started ?? 0)} />
                <Stat label="Avg finished workout" value={r.data.avgFinishedMin != null ? `${r.data.avgFinishedMin} min` : '—'} />
              </div>
            );
          })()}
          {Object.keys(r.data.quitReasons).length > 0 && (
            <p className="text-[11px] text-text-muted">
              Quit reasons: {Object.entries(r.data.quitReasons).map(([k, n]) => `${k.replace(/_/g, ' ')} ${n}`).join(', ')}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

// ─── 7. Retention + problems ──────────────────────────────────────────────

async function RetentionSection() {
  const r = await loadRetention();
  return (
    <section>
      <SectionTitle sub="Sign-ups from the last 5 weeks. Day 1 = opened the app the next India day; day 7 = a week later.">Coming back</SectionTitle>
      {!r.data ? <Failed what="retention" r={r} /> : (
        <div className="rounded-lg border border-border bg-card p-4 flex flex-col gap-4">
          <div className="grid grid-cols-3 gap-3 text-xs">
            <Stat label="Back on day 1" value={pct(r.data.back1, r.data.eligible1)} sub={`${r.data.back1} of ${r.data.eligible1}`} />
            <Stat label="Back on day 7" value={pct(r.data.back7, r.data.eligible7)} sub={`${r.data.back7} of ${r.data.eligible7}`} />
            <Stat label="Active days, last 7" value={r.data.avgDays != null ? r.data.avgDays.toFixed(1) : '—'} sub="average per active person" />
          </div>
          <div>
            <div className="text-[11px] text-text-muted mb-1.5">People by active days in the last 7 days</div>
            <div className="flex items-end gap-1.5 h-20">
              {r.data.daysHist.map((n, i) => {
                const max = Math.max(1, ...r.data!.daysHist);
                return (
                  <div key={i} className="flex-1 flex flex-col items-center gap-1">
                    <span className="text-[10px] text-muted-fg tabular-nums">{n}</span>
                    <div className="w-full rounded-sm bg-primary/70" style={{ height: `${Math.max(2, (n / max) * 52)}px` }} />
                    <span className="text-[10px] text-text-dim">{i + 1}d</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

const PROBLEM_NAMES: Record<string, string> = {
  meal_parse_failed: 'Food read failed', auth_failed: 'Sign-in failed', $rageclick: 'Rage taps',
  coach_failed: 'Drona failed', workout_edit_failed: 'Workout edit failed', routine_save_failed: 'Routine save failed',
};

async function ProblemsSection({ range }: { range: Range }) {
  const r = await loadProblems(range);
  return (
    <section>
      <SectionTitle sub={`${range.label}. Count, then how many people.`}>Problems</SectionTitle>
      {!r.data ? <Failed what="problems" r={r} /> : (
        <div className="rounded-lg border border-border bg-card p-4">
          {r.data.length === 0 ? <p className="text-sm text-success">No problems logged.</p> : (
            <table className="w-full text-xs">
              <tbody>
                {r.data.map((p, i) => (
                  <tr key={i} className="border-t border-border first:border-t-0">
                    <td className="py-1.5 text-fg">{PROBLEM_NAMES[p.event] ?? p.event}</td>
                    <td className="py-1.5 text-muted-fg">{p.reason.replace(/_/g, ' ') || '—'}</td>
                    <td className="py-1.5 text-right tabular-nums text-danger">{p.n}</td>
                    <td className="py-1.5 text-right tabular-nums text-text-muted">{p.people} {p.people === 1 ? 'person' : 'people'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
}
