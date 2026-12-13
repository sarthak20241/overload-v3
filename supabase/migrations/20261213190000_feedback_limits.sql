-- 20261213190000_feedback_limits.sql
--
-- Anyone with the public key can insert a row, so cap the size in the database
-- too. The app sends at most 100 letters of title and 1000 of description.

alter table public.bug_reports drop constraint if exists bug_reports_size_check;
alter table public.bug_reports add constraint bug_reports_size_check
  check (char_length(title) <= 200 and coalesce(char_length(description), 0) <= 2000);
