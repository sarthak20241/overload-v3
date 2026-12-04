/**
 * HogQL for the Activity page. Plain strings: inputs go in as `values`
 * placeholders ({from}, {to}, {pid}...), never spliced in. Every query on
 * `events` carries a time bound.
 *
 * Kept apart from the loaders so each query can be pasted into PostHog's SQL
 * editor and run as is (with the values filled in).
 */

/** Days are cut in India time: the owner reads the page there. */
export const TZ = 'Asia/Kolkata';
export const TZ_OFFSET_MIN = 330; // IST has no daylight saving

const T = (name: string) => `toDateTime({${name}})`;
// {filters} is PostHog's own filter: hogql() sends filterTestAccounts, so the
// project's "Internal / Test users" (the owner's own account) never count.
const BOUND = `timestamp >= ${T('from')} and timestamp < ${T('to')} and {filters}`;
/** Events that mean "the person had the app open". */
const ACTIVE = `event in ('$screen', 'Application Opened', 'Application Became Active')`;
const NOISE = `event not in ('$set', '$identify', '$feature_flag_called', '$experiment_exposure', '$groupidentify')`;

/** Active people in eight windows (a0..a7 / b0..b7), within {from}..{to}. */
export const Q_PULSE_ACTIVE = `
select
  ${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `uniqIf(person_id, timestamp >= ${T(`a${i}`)} and timestamp < ${T(`b${i}`)}) as w${i}`).join(',\n  ')}
from events
where ${BOUND} and ${ACTIVE}`;

/** Range totals for the chosen range (cur*) and the one before it (prev*). */
export const Q_PULSE_RANGE = `
select
  uniqIf(person_id, event = 'signed_up' and timestamp >= ${T('cur')}) as signups,
  uniqIf(person_id, event = 'signed_up' and timestamp < ${T('cur')}) as signups_prev,
  uniqIf(person_id, event = 'purchase_completed' and timestamp >= ${T('cur')}) as payers,
  uniqIf(person_id, event = 'purchase_completed' and timestamp < ${T('cur')}) as payers_prev,
  countIf(event = 'meal_logged' and timestamp >= ${T('cur')}) as food,
  countIf(event = 'meal_logged' and timestamp < ${T('cur')}) as food_prev,
  countIf(event = 'workout_completed' and timestamp >= ${T('cur')}) as workouts,
  countIf(event = 'workout_completed' and timestamp < ${T('cur')}) as workouts_prev
from events
where ${BOUND} and event in ('signed_up', 'purchase_completed', 'meal_logged', 'workout_completed')`;

/** One row per person seen in the range. */
export const Q_USERS = `
select
  person_id,
  argMax(distinct_id, timestamp) as last_distinct_id,
  argMaxIf(distinct_id, timestamp, distinct_id like 'user_%') as clerk_id,
  any(person.properties.email) as email,
  any(person.properties.name) as name,
  argMax(properties.$os, timestamp) as os,
  argMax(properties.$app_version, timestamp) as app_version,
  uniq(properties.$session_id) as sessions,
  countIf(event = 'Application Opened') as opens,
  countIf(event = 'meal_logged') as food_logs,
  countIf(event = 'workout_started') as workouts_started,
  countIf(event = 'workout_completed') as workouts_finished,
  countIf(event = 'workout_discarded') as workouts_quit,
  countIf(event = 'coach_message_sent') as coach_messages,
  argMaxIf(properties.$screen_name, timestamp, event = '$screen') as last_screen,
  max(timestamp) as last_at,
  any(person.created_at) as first_seen
from events
where ${BOUND} and ${NOISE}
group by person_id
order by last_at desc
limit 500`;

/** Seconds in the app per person: each session's first to last event. */
export const Q_USER_SECONDS = `
select pid as person_id, sum(secs) as seconds
from (
  select person_id as pid, properties.$session_id as sid,
         dateDiff('second', min(timestamp), max(timestamp)) as secs
  from events
  where ${BOUND} and ${NOISE} and properties.$session_id is not null
  group by pid, sid
)
group by pid
limit 10000`;

/** Last seen and active days, last 14 days, for the new / active / slipping tag. */
export const Q_RECENCY = `
select person_id, max(timestamp) as last_seen,
       uniq(toDate(toTimeZone(timestamp, '${TZ}'))) as active_days
from events
where ${BOUND} and ${ACTIVE}
group by person_id
limit 10000`;

/** One person's events in the range, oldest first. */
export const Q_STORY = `
select event, timestamp, properties.$session_id as session_id, properties as props, distinct_id
from events
where ${BOUND} and person_id = {pid} and ${NOISE}
  and event not in ('Application Became Active', 'rest_started', 'rest_skipped', 'spotlight_shown')
order by timestamp asc
limit 3000`;

/** Food logs per day by method, plus photos sent. */
export const Q_FOOD_DAYS = `
select toString(toDate(toTimeZone(timestamp, '${TZ}'))) as day,
       if(event = 'meal_photo_sent', 'photo', toString(properties.method)) as method,
       count() as n
from events
where ${BOUND} and event in ('meal_logged', 'meal_photo_sent')
group by day, method
order by day
limit 10000`;

/** AI guesses and food search, for the range. */
export const Q_FOOD_FUNNEL = `
select
  countIf(event = 'meal_parse_started') as parses,
  countIf(event = 'meal_parse_failed') as parse_failed,
  countIf(event = 'parse_proposal_accepted') as accepted,
  countIf(event = 'parse_proposal_edited') as edited,
  countIf(event = 'parse_proposal_rejected') as rejected,
  countIf(event = 'food_searched') as searches,
  countIf(event = 'food_searched' and toInt(properties.result_count) = 0) as searches_empty,
  countIf(event = 'food_picked') as picks
from events
where ${BOUND}
  and event in ('meal_parse_started', 'meal_parse_failed', 'parse_proposal_accepted',
                'parse_proposal_edited', 'parse_proposal_rejected', 'food_searched', 'food_picked')`;

/** Sessions with a food search, and those with no food picked after. */
export const Q_SEARCH_SESSIONS = `
select count() as search_sessions, countIf(p = 0) as no_pick
from (
  select properties.$session_id as sid,
         countIf(event = 'food_searched') as s, countIf(event = 'food_picked') as p
  from events
  where ${BOUND} and event in ('food_searched', 'food_picked')
  group by sid
)
where s > 0`;

/** Workout starts and ends for pairing ({to} runs 12 h past the range end). */
export const Q_WORKOUT_EVENTS = `
select person_id, event, timestamp, toString(properties.source) as source,
       toInt(properties.duration_seconds) as duration_seconds, toInt(properties.set_count) as set_count,
       toString(properties.reason) as reason
from events
where ${BOUND} and event in ('workout_started', 'workout_completed', 'workout_discarded', 'today_suggestion_tapped')
order by timestamp asc
limit 20000`;

/** Day-1 and day-7 return for people who signed up in the window. */
export const Q_RETENTION = `
select
  countIf(t <= now() - interval 2 day) as eligible1,
  countIf(t <= now() - interval 2 day and d1 > 0) as back1,
  countIf(t <= now() - interval 8 day) as eligible7,
  countIf(t <= now() - interval 8 day and d7 > 0) as back7
from (
  select su.person_id as pid, any(su.t) as t,
    countIf(dateDiff('day', toDate(toTimeZone(su.t, '${TZ}')), toDate(toTimeZone(e.timestamp, '${TZ}'))) = 1) as d1,
    countIf(dateDiff('day', toDate(toTimeZone(su.t, '${TZ}')), toDate(toTimeZone(e.timestamp, '${TZ}'))) = 7) as d7
  from (
    select person_id, min(timestamp) as t from events
    where ${BOUND} and event = 'signed_up'
    group by person_id
  ) as su
  left join (
    select person_id, timestamp from events
    where ${BOUND} and ${ACTIVE}
  ) as e on e.person_id = su.person_id
  group by su.person_id
)`;

/** Active days in the last 7 days, per person. */
export const Q_ACTIVE_DAYS = `
select person_id, uniq(toDate(toTimeZone(timestamp, '${TZ}'))) as days
from events
where ${BOUND} and ${ACTIVE}
group by person_id
limit 10000`;

/** Problems in the range: count and people, by event and reason. */
export const Q_PROBLEMS = `
select event,
       multiIf(event = 'meal_parse_failed', concat('tier ', coalesce(toString(properties.tier), '?'), if(toString(properties.photo) = 'true', ', photo', '')), coalesce(toString(properties.reason), '')) as reason,
       count() as n, uniq(person_id) as people
from events
where ${BOUND} and event in ('meal_parse_failed', 'auth_failed', '$rageclick', 'coach_failed', 'workout_edit_failed', 'routine_save_failed')
group by event, reason
order by n desc
limit 40`;

/** People whose email or name matches {pat} (an ilike pattern), or who have
 *  the distinct id {raw} (a Clerk id like user_...). Not time bound: persons,
 *  not events. No {filters}, so test accounts can be found too. */
export const Q_PERSON_SEARCH = `
select p.id as person_id, toString(p.properties.email) as email, toString(p.properties.name) as name, p.created_at as created_at
from persons as p
where p.properties.email ilike {pat} or p.properties.name ilike {pat}
   or p.id in (select person_id from person_distinct_ids where distinct_id = {raw})
order by p.created_at desc
limit 25`;

/** When each of {ids} last had the app open, within {from}..{to}. */
export const Q_LAST_SEEN = `
select person_id, max(timestamp) as last_at
from events
where timestamp >= toDateTime({from}) and timestamp < toDateTime({to})
  and person_id in {ids} and ${ACTIVE}
group by person_id
limit 10000`;

/** PostHog person for each Clerk id in {ids} (people with no events in the range). */
export const Q_PERSONS_BY_DISTINCT_ID = `
select distinct_id, any(person_id) as person_id
from person_distinct_ids
where distinct_id in {ids}
group by distinct_id
limit 10000`;
