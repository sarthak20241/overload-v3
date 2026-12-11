# Drona's notes: a life span, instant changes, a nightly think

Status: built 2026-12-11 (branch claude/drona-memory-persistence-e34512).

## The problem

- People tell Drona what matters, then leave the chat. A note was saved (the
  after-reply catch, `_shared/dronaMemory.ts`), but nothing read the notes again.
- Notes never ended. "Pull is Dec 9, then Legs Dec 10" stays in front of Drona
  for weeks.
- Two notes could disagree. "Has 2x5kg dumbbells" stays next to "trains in a gym
  now" when the second one has another key.
- A note asking for a later step stays wrong after the person answered. Example:
  "ask whether to make the hip thrust swap permanent", when they already said
  "update it in the routine too".

## How production systems do it

Three layers, the same in ChatGPT memory, Letta and Mem0:

1. **Catch at write time.** Save single facts after each message. This was
   already built (#268).
2. **Think over them later, away from the chat.** A background pass reads the
   recent conversation, the notes and the real data. It merges notes, corrects
   them, ends the stale ones, and saves what the person said but nobody saved.
3. **Life span.** Each note has a type that sets how long it counts, and a
   newer note replaces an older one.

## What is built

**Database** (`supabase/migrations/20261211120000_drona_memory_life.sql`)

- `coach_memory.kind`:
  - `lasting`: no end.
  - `for_now`: ends after 60 days.
  - `event`: ends after 14 days.
- `coach_memory.expires_on`: a set last day wins, up to 1 year ahead. Saving a
  note again with the same kind and no day keeps its end; a new kind starts its
  own time.
- `status = 'expired'`: an ended note. It can come back for 90 days, then it is deleted. A `dismissed` note (the
  person said "forget it") never comes back from a background pass.
- `replaces_key` on both save functions: the new note ends the note it makes wrong.
- `drona_memory_expire_due()`: ends the notes past their last day, and deletes
  ended notes after 90 days.
- `coach_memory_reflections` and `get_drona_reflect_due()`: who chatted since
  their last think, up to 3 days back. A failed think is tried again, at most 3 times.
- A cron at 21:30 UTC runs drona-cards with mode `memory_reflect`. It runs after
  the 21:00 sweep.

**Instant changes in chat** (`ai-coach/prompt.ts`, `memory.ts`)

- `remember_fact` gets `kind`, `ends_on`, `replaces_key` and `replaces_category`.
- Prompt rules:
  - Save in the same turn, because the person may leave.
  - "Remember this" is saved at once and said back in a few words.
  - A fact that makes an old one wrong ends the old one in the same call.
  - A session done in another app is logged with `log_outside_workout`.
- When an active memory note disagrees with the onboarding equipment notes, the
  memory note wins, with the same hard limit.
- Notes past their last day are left out of user_context at once, before the
  nightly pass runs.
- The after-reply writer can also set `replaces_key` and `kind`.

**Nightly think** (`_shared/dronaReflect.ts`, drona-cards `memory_reflect`)

- One Sonnet 5.5 call for each person. It reads:
  - the notes, with their kind and dates
  - the chat since the last think: up to 40 turns, the person's words and short replies
  - the workouts logged in the last 14 days
- It answers with at most 8 `save_note` / `end_note` calls.
- Safety rules in code:
  - Only a note that exists can be ended.
  - An injury, diet or constraint note never ends alone (held in SQL for every writer). Only a new note in the same
    category can replace it.
  - At most 8 changes.
  - Saves are written before ends.
- Kill switch: `MEMORY_REFLECT=off`. To use another model: `MEMORY_REFLECT_MODEL`.

## Dry run on real chats (2026-12-11, API, no writes)

The owner's chats from Dec 8 to Dec 10, with the 4 notes as they were:

- It corrected the hip thrust note: the swap is permanent, as asked on Dec 10.
- It updated the rotation: Pull and Legs are logged, so Upper is next.
- With one more message ("joined a gym, no more 5 kg dumbbells") it saved
  `equipment / gym access` with `replaces_key = home equipment`.
- Cost: about 3k tokens in and 0.9k tokens out per person.

## Not done

- The nightly think does not change the TODAY card. In chat, `change_schedule`
  and `log_outside_workout` (#465) do that when the person taps. A follow-up
  could let the nightly think suggest the next session through daily-suggestion
  mode "plan".
- No eval of the live chat coach for the new prompt rules.
