-- coach_traces: keep the whole message and the whole reply.
--
-- Why. 0009 kept only a 200-character preview of the person's last message and
-- of Drona's answer. Reviewing real chats, the previews cut the message in the
-- middle: 257 of 1,824 user messages and 436 of 1,824 replies were cut, and no
-- other table held the full text (the coach_conversation_messages table from
-- 0042 was never applied to the live database).
--
-- What. Two text columns beside the previews. The ai-coach function fills both
-- through supabase/functions/ai-coach/traceText.ts: the preview stays 200
-- letters for the admin lists, the full text is capped at 20,000 as a guard.
-- Rows written before this migration keep a null here.
--
-- Same rules as the rest of the row: RLS on, no client policy (service role
-- writes, admins read), the daily prune_coach_traces(90) job deletes old rows,
-- and the account delete already removes a person's coach_traces rows.
--
-- Deploy order. The function retries a rejected insert without these columns,
-- so it is safe to ship the function before this file is applied.

alter table coach_traces add column if not exists user_message  text;
alter table coach_traces add column if not exists response_text text;

comment on column coach_traces.user_message  is 'The person''s whole last message (cap 20,000 letters). Null before 2026-12-02.';
comment on column coach_traces.response_text is 'Drona''s whole answer (cap 20,000 letters). Null before 2026-12-02.';
