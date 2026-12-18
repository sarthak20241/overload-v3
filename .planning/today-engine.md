# Today engine: a fresh workout every day, from the long-term plan

> The thinking part is planned in `today-agent.md`; this engine is only its calculator. It does not choose the day or judge injuries.

Owner's decision, 2026-12-12. For people who follow a goal plan. People with no
goal plan get their own workouts back, read from their pattern: that is a
separate piece of work (branch `today-own-pattern`).

## Three layers

| Layer | Made when | What it holds | Who makes it |
|---|---|---|---|
| Phase plan | at sign-up, or with Drona | goal, phases, the routines of each phase | exists today (`coach_programs`, `coach_program_phases`, `routines.program_phase_id`) |
| Week plan | start of each phase week | the order of this week's sessions, from what last week really was | `_shared/weekPlan.ts` |
| Day plan | the person's 00:00, again when a workout or a note changes | today's workout: exercises, sets, weights, and what was changed and why | `_shared/dayPlan.ts` |

A saved routine is the starting point of a day, never the answer. It is never
changed by the engine.

## Week plan

- A week is a PHASE week (7 days counted from the program start), so a new phase
  always starts with a new week.
- A session counts as the plan day it trained, also when it was a blank workout.
- Days that were missed last week go first. The rest keep the plan's order,
  except where two days in a row would train the same muscles.
- A day that was offered and passed over steps back one place, so the same day
  is never offered again and again.
- Nothing is doubled: a missed day is first in line, not extra work.

## Day plan, in this order

1. **Base.** The first day left in the week whose muscles are not still tired.
2. **Limits.** Place, equipment, time and injuries for THIS date. An exercise the
   person cannot do is swapped for the nearest one for the same muscle. With no
   equipment only hand-picked home moves count (`_shared/homeMoves.ts`).
3. **Tired muscles** get half their sets, but only when days got pushed together.
   On schedule, the plan is trusted as it is. A low readiness score takes one set off
   each exercise and stops any weight increase.
4. **Missed muscles.** For each muscle: the week's planned sets, minus what is
   done, minus what the rest of the week can still hold. "Can hold" reads how
   many sessions they really did per week of THIS phase; a new phase is trusted. A real gap (3+ sets) is
   blended in: at most 2 muscles and 6 sets, never a tired muscle.
5. **Time.** The session is held to the person's minutes.
6. **Weights.** All sets at the top of the rep range last time: a small step up.
   Otherwise the same weight. After 3 weeks without the muscle: 10% lighter.

Every change is kept with its reason, so the card can say a true line and Drona
can explain the day in chat.

## Limits come from Drona's notes

Notes are free text ("travelling from June 3, home workouts only"), so code
cannot read them. A small model reads them ONLY when the notes change, and
writes dated limits (`DayLimits`): from, until, equipment, minutes, muscles and
movements to leave out. The engine reads the limits; the model never writes a
workout. A limit the check does not understand is dropped, never guessed.

A day the person set with Drona (`planned_days`) always wins over the engine.

## Steps

1. **Engine + replay** (this branch): pure code, tests, and
   `scripts/today-engine/replay.mts`, which runs it on past days, read only.
2. Notes -> dated limits, with an eval.
3. Run it at 00:00 in shadow: save what it would have offered, show nothing.
4. Show it on the card, with "why" and "Not today?" (the next two choices).

## How we know it is good

Two read-only checks in `scripts/today-engine/`:

- `simulate.mts`: made-up people on every real phase plan (148), who do what Today
  offers but miss some days. 2026-12-12, weeks 2 to 4:

  | trains | pick | plan's sets done | weakest muscle | weeks a muscle got nothing |
  |---|---|---|---|---|
  | every planned day | old | 99% | 97% | 1% |
  | | new | 99% | 97% | 1% |
  | 3 of 4 | old | 74% | 46% | 30% |
  | | new | 82% | 59% | 16% |
  | half | old | 53% | 19% | 60% |
  | | new | 64% | 37% | 30% |

  The price: about 2 to 3 more sets in a session for people who miss days.
- `replay.mts`: real past days. Too few to prove anything; it shows faults.

After launch the number that counts is Today workouts started per day the app
was opened by a person with a plan.
