import Link from 'next/link';
import { redirect } from 'next/navigation';
import { isAdmin } from '@/lib/admin-check';
import { getSupabaseServerClient } from '@/lib/supabase';
import { loadPeople } from '@/lib/people';

export const dynamic = 'force-dynamic';

const LIMIT = 200;
const events = ['suggested', 'seen', 'opened', 'started'] as const;
const eventLabel = { suggested: 'Suggested', seen: 'Seen', opened: 'Opened', started: 'Started' };
const sourceLabel: Record<string, string> = {
  plan: 'Training plan', routine: 'Saved routine', history: 'Workout history',
  drona: 'Drona', rest: 'Rest day', none: 'No source',
};
const time = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short',
});
type Event = (typeof events)[number];
type Row = {
  user_id: string;
  day: string;
  fingerprint: string;
  prescription_key: string;
  event: Event;
  snapshot: unknown;
  created_at: string;
};
type Pick = { row: Row; times: Partial<Record<Event, string>>; reasons: Set<string> };
const one = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value[0] : value)?.trim() ?? '';
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
const string = (value: unknown) => typeof value === 'string' ? value : '';
function exerciseLabel(value: unknown) {
  const exercise = record(value);
  const sets = typeof exercise.sets === 'number' ? `${exercise.sets} sets` : null;
  const low = exercise.reps_min;
  const high = exercise.reps_max;
  const reps = typeof low === 'number' ? `${low}${typeof high === 'number' && high !== low ? `–${high}` : ''} reps` : null;
  const duration = typeof exercise.target_duration_seconds === 'number' ? `${exercise.target_duration_seconds} s` : null;
  const distance = typeof exercise.target_distance_m === 'number' ? `${exercise.target_distance_m} m` : null;
  return [string(exercise.name), sets, reps, duration, distance].filter(Boolean).join(' · ');
}

function group(rows: Row[]) {
  const picks = new Map<string, Pick>();
  for (const row of rows) {
    // Server and app can explain the exact same prescription differently.
    // Only combine identical prescriptions; preserve every recorded reason.
    const key = JSON.stringify([row.user_id, row.day, row.prescription_key]);
    const pick = picks.get(key) ?? { row, times: {}, reasons: new Set<string>() };
    pick.times[row.event] = row.created_at;
    const reason = string(record(row.snapshot).reason);
    if (reason) pick.reasons.add(reason);
    // Prefer the on-device representation when it's available; event times
    // remain separate so a generated suggestion isn't mistaken for a view.
    if (row.event === 'seen' || (row.event === 'opened' && !pick.times.seen)) pick.row = row;
    picks.set(key, pick);
  }
  return [...picks.entries()];
}

export default async function TodaySuggestionsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // A layout can render separately from its page. Check before querying.
  if (!(await isAdmin())) redirect('/no-access');
  const params = await searchParams;
  const userId = one(params.user);
  const day = one(params.day);
  const validDay = !day || (/^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day);
  const valid = (!userId || /^user_[a-zA-Z0-9]{1,100}$/.test(userId)) && validDay;

  let rows: Row[] = [];
  let unavailable = false;
  if (valid) {
    try {
      const supabase = await getSupabaseServerClient();
      let query = supabase.from('today_recommendation_history')
        .select('user_id, day, fingerprint, prescription_key, event, snapshot, created_at');
      if (userId) query = query.eq('user_id', userId);
      if (day) query = query.eq('day', day);
      const { data, error } = await query.order('created_at', { ascending: false })
        .order('user_id').order('day').order('fingerprint').order('event').limit(LIMIT + 1);
      unavailable = !!error;
      if (!error) rows = (data ?? []) as Row[];
    } catch {
      unavailable = true;
    }
  }

  const people = await loadPeople(rows.map((r) => r.user_id));

  return (
    <div className="h-screen overflow-y-auto">
      <header className="px-8 py-5 border-b border-border">
        <h1 className="text-xl font-semibold text-fg">Today suggestions</h1>
        <p className="mt-1 text-xs text-muted-fg">
          Last 30 days. Recommendation dates are local to the user; event times are shown in IST.
        </p>
      </header>
      <div className="px-8 py-6 flex flex-col gap-4">
        <form action="/today-suggestions" className="flex flex-wrap items-end gap-3">
          <label className="text-xs text-muted-fg">
            Clerk user ID
            <input type="search" name="user" defaultValue={userId} placeholder="All users" maxLength={105}
              className="mt-1 block rounded-md border border-border bg-card px-3 py-2 text-sm text-fg" />
          </label>
          <label className="text-xs text-muted-fg">
            Suggestion date
            <input type="date" name="day" defaultValue={day}
              className="mt-1 block rounded-md border border-border bg-card px-3 py-2 text-sm text-fg" />
          </label>
          <button className="rounded-md border border-border px-3 py-2 text-sm text-fg" type="submit">Filter</button>
          <Link href="/today-suggestions" className="px-2 py-2 text-sm text-primary hover:underline">Clear</Link>
        </form>
        <p className="text-xs text-muted-fg">
          Seen means the card was recorded on-screen. Opened means the recommendation was opened.
          A missing event doesn’t prove it didn’t happen.
        </p>
        {!valid && <p className="text-sm text-warning">Enter a valid Clerk user ID or date.</p>}
        {valid && unavailable && <p className="text-sm text-warning">Recommendation history is unavailable right now.</p>}
        {valid && !unavailable && rows.length === 0 && <p className="text-sm text-muted-fg">No recommendations recorded for these filters.</p>}
        {rows.length > LIMIT && (
          <p className="text-xs text-warning">Showing the latest {LIMIT} events. Narrow the filters for a more complete view.</p>
        )}
        {group(rows.slice(0, LIMIT)).map(([key, { row, times, reasons }]) => {
          const snapshot = record(row.snapshot);
          const exercises = Array.isArray(snapshot.exercises) ? snapshot.exercises.map(exerciseLabel).filter(Boolean) : [];
          const name = snapshot.kind === 'rest' ? 'Rest day' : string(snapshot.name) || 'No workout suggested';
          const source = sourceLabel[string(snapshot.source)];
          return (
            <article key={key} className="rounded-lg border border-border bg-card p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-sm font-semibold text-fg">{name}</h2>
                <div className="text-xs text-muted-fg">
                  {row.day} · <Link href={`/activity?q=${encodeURIComponent(row.user_id)}`}
                    title={row.user_id} className="text-primary hover:underline">
                    {people[row.user_id]?.name || people[row.user_id]?.email || row.user_id}</Link>
                </div>
              </div>
              {source && <p className="mt-1 text-xs text-muted-fg">{source}</p>}
              {[...reasons].map((reason) => <p key={reason} className="mt-2 text-sm text-fg">{reason}</p>)}
              {exercises.length > 0 && (
                <ol className="mt-2 list-decimal pl-5 text-xs text-muted-fg">
                  {exercises.map((exercise, index) => <li key={index}>{exercise}</li>)}
                </ol>
              )}
              <dl className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                {events.map((event) => (
                  <div key={event}>
                    <dt className="font-semibold text-fg">{eventLabel[event]}</dt>
                    <dd className="text-muted-fg">{times[event] ? time.format(new Date(times[event])) : 'Not recorded'}</dd>
                  </div>
                ))}
              </dl>
            </article>
          );
        })}
      </div>
    </div>
  );
}
