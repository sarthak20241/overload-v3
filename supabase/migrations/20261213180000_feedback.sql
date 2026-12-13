-- 20261213180000_feedback.sql
--
-- "Report a Bug" becomes "Feedback": a problem, a feature request ('idea') or anything else, from
-- Profile or from the app asking on some days (components/feedback).
-- bug_reports stays the table: older apps keep writing their old categories.
-- Each one is also something the person said, so it goes to user_inputs.
-- Apply BEFORE the app update: the new app writes 'problem' and 'source'.
--
-- The live table was not the one 0030 describes (it already existed, so
-- "create table if not exists" skipped it). On 2026-12-13 it had 0 rows: it
-- lacked app_version, platform and os_version, its only policy was "anon all"
-- (no signed-in insert, no admin read, anyone could read), so no report was
-- ever saved. The columns, policies and grants are set here.

alter table public.bug_reports
  add column if not exists app_version  text,
  add column if not exists platform     text,
  add column if not exists os_version   text,
  add column if not exists device_model text,
  add column if not exists source text not null default 'profile'
  check (source in ('profile', 'prompt'));

alter table public.bug_reports drop constraint if exists bug_reports_category_check;
alter table public.bug_reports add constraint bug_reports_category_check
  check (category in ('problem', 'idea', 'other', 'ui', 'data', 'crash', 'performance'));

alter table public.bug_reports enable row level security;

drop policy if exists "anon all"                         on public.bug_reports;
drop policy if exists "bug_reports_insert_authenticated" on public.bug_reports;
drop policy if exists "bug_reports_insert_anon"          on public.bug_reports;
drop policy if exists "bug_reports_select_own"           on public.bug_reports;
drop policy if exists "bug_reports_select_admin"         on public.bug_reports;

create policy "bug_reports_insert_authenticated" on public.bug_reports
  for insert to authenticated with check (user_id = auth.jwt()->>'sub');
create policy "bug_reports_insert_anon" on public.bug_reports
  for insert to anon with check (user_id is null);
create policy "bug_reports_select_own" on public.bug_reports
  for select to authenticated using (user_id = auth.jwt()->>'sub');
create policy "bug_reports_select_admin" on public.bug_reports
  for select to authenticated using (is_admin());

-- Append only from the app.
revoke all on public.bug_reports from anon, authenticated;
grant insert on public.bug_reports to anon;
grant select, insert on public.bug_reports to authenticated;

create or replace function private.user_input_from_feedback()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_words text := btrim(concat_ws(E'\n', new.title,
    case when new.description is distinct from new.title then nullif(btrim(new.description), '') end));
begin
  -- The new app's title is the first line of the description: keep it once.
  if new.description is not null and starts_with(btrim(new.description), new.title) then
    v_words := btrim(new.description);
  end if;
  if new.user_id is not null and v_words <> '' then
    insert into user_inputs (user_id, said_at, place, words)
    values (new.user_id, new.created_at, 'feedback', left(v_words, 20000));
  end if;
  return null;
exception when others then
  raise warning 'user_inputs from feedback: %', sqlerrm;
  return null;
end;
$$;
revoke all on function private.user_input_from_feedback() from public, anon, authenticated;

drop trigger if exists trg_user_input_from_feedback on public.bug_reports;
create trigger trg_user_input_from_feedback
  after insert on public.bug_reports
  for each row execute function private.user_input_from_feedback();

notify pgrst, 'reload schema';
