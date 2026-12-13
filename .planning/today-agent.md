# Today agent: Drona thinks, code checks

Owner, 2026-12-12: rules are not enough. "Even last week might be clever": a
skipped day can mean Drona offered the same workout twice, or the person said
"no legs a second time this week". The planner must be a reasoning agent that
knows the person, their goal, what was said and what happened.

Built so far: the brief (section 1), `_shared/todayBrief.ts` + `todayBriefRead.ts`,
printed by `scripts/today-engine/brief.mts`. The rest is a plan. The rules engine in `today-engine.md` is only
a calculator here: it counts sets and looks up weights. It does not choose the
day, and it does not judge injuries (owner, 2026-12-12: code cannot do that).

The day in plain words, with every situation we thought of and how we prove it:
`today-daily-plan.md` (2026-12-13). Where the two differ, that one is newer.

## The one idea

Code can count WHAT happened. Only a reader can say WHY. So:
- code collects the facts;
- the agent reads, decides why, and builds the workout;
- a second reader checks it against the person's own words;
- when nothing tells why, the agent does not guess. Drona asks, with one tap.

## 1. The brief: everything that matters for today, on one page

Code collects it, no AI. Seven parts, in the order the agent needs them. Each
line carries its date and where it came from, and a part with nothing says
"not known", so the agent never fills a hole with a guess.

**A. The goal: what is all this for?**
- goal, goal in their own words, target date, focus areas (`user_profiles`, `coach_programs`)
- this phase: its job, its training rule, its recovery rule, week X of Y, what comes
  next (`coach_program_phases`: job_text, training_directive, readiness_directive)
- the phase's own numbers and whether they are on track (`coach_program_phase_metrics`)

**B. The plan: what does the phase say?**
- the phase routines in full: exercises, sets, reps, rest, notes
- the week's pattern (which days train, which rest)
- changes made to the plan lately, and by whom (`plan_changes`)
- days they set by hand (`planned_days`). These always win.

**C. What really happened: the last 4 weeks, day by day**
- what Today offered, what they did, or neither (`daily_suggestions`, `workouts`)
- inside each session: what was skipped, swapped, added or cut short
- their note on the workout, and effort per set when logged
- sessions from a watch or another app, and cardio
- their habits: usual days, usual length, what they always drop

**D. Where the body stands**
- sets per muscle this week and last week, against the plan
- how many days ago each muscle worked, and how hard
- main lifts: last sets, going up, stuck or down; days since each
- strength against the goal (best sets, bodyweight trend)

**E. What they said**
- chat since the last plan, their words first (`coach_traces`)
- notes (`coach_memory`) with kind and last day: injury, time, place, equipment,
  trips, likes, this week's wishes
- sign-up answers: injuries, training preferences, minutes, experience
- what they answered on Drona's cards

**F. Recovery today**
- sleep, readiness and its parts, resting heart rate, steps (`daily_metrics`,
  `drona_recovery_day_facts`)
- food against the target for the last 3 days: a hard day on little food matters
- days trained in a row

**G. Drona's own memory**
- this week's plan and why, the last 7 offers and what became of each
- questions asked and not answered

### What wins when two things disagree

1. Injury and safety. 2. What they said today. 3. A wish for this week. 4. A
lasting note. 5. The phase. 6. Habit. The newer one wins inside a level.

### Not everything fits on the page

A to G is a summary of about 2 pages. For more the agent has tools to look:
`exercise_history`, `session_detail`, `search_chat`, `find_exercise`.

Gap to close first: an offer is overwritten when it is made again and deleted
after 30 days. Keep every offer, with its outcome.

## Week and day: both, and how they fit

| | Week agent | Day agent |
|---|---|---|
| Runs | Once, when their plan week starts | Each day at their 00:00, and when something real changes |
| Decides | What the week must give the goal, and the order of the 7 days | What today is, starting from the week's pick |
| May change | All 7 days | Today in full. The days after it only in order or size, never the week's goal |
| Saves | `drona_week_plans`: the week, why, and "if ... then ..." lines | Today's workout, why, and a new version of the rest of the week when it moved a day |

Most days the day agent only says "yes, go". It moves the rest of the week when a
day fell out: legs today instead of rest means tomorrow is no longer legs. Two
changes of the week's order in one day need a reason from the person, so the
plan does not jump around.

## The day is small: a check first, the agent only when something is new

Owner, 2026-12-13: the full brief is for the week. Used every day it is too much.
The day must change only when something needs it.

**The week plan does the heavy reading once.** It saves the 7 sessions written in
full, the week's goal, and the digested frame: place and kit, minutes, what to stay
away from (injuries), wishes for this week. The day never reads old notes again.

**Step 1, the check (code, no AI).** What is new since the last decision? Nothing
new: today is the week plan's session, with weights from the last logs. No AI call.
The check only wakes the agent. It never decides what the news means.

| Wakes the day agent | Example |
|---|---|
| Their words | a chat about training, the "change today" box, a new or changed note, a workout note, a day they set |
| The week went another way | a session missed, another one done, one extra, or a main exercise of it left out |
| Today collides with yesterday | today's main muscle was trained hard in the last day, also by a run or sport |
| Recovery far below their own normal | not a fixed number; only real data (no form default, no early read alone) |
| A clear drop in the last session | main lift well under the time before |
| Back after a gap | 5 or more days with no training |
| The offer is ignored | same session shown 2 days, not started: change it or ask why |

Does not wake it alone: one so-so night, steps, one low food day, a small change of
body weight, app commands. When the agent is awake anyway, it sees them.

**Step 2, the day page (about a tenth of the brief).** The week's goal; the frame;
today's session; the other days, one line each; what is new, in their own words; the
last result of today's lifts; sets still owed this week per main muscle. Anything
more it looks up with a tool.

**Step 3, the smallest change that does the job.** Keep; lighter or fewer sets; swap
an exercise; swap two days; a new workout. "Keep" is a normal answer after waking.

**When the week plan itself is wrong, run the week agent again (full brief).** A trip,
new kit or minutes, a new injury or illness, two or more sessions missed, a new phase
or goal.

The same news a second morning does not wake it again.

## 2. Why was it skipped?

For each planned day that did not happen the agent names one reason, and the
evidence for it (a message, a note, an offer). No evidence = `unknown`.

| Reason | What the week does with it |
|---|---|
| They said they do not want it (this week) | It stays off until the date they meant. Not "missed". |
| Drona offered the wrong or the same thing | Not their miss. Drona changes its offer. |
| No time, away | The important part comes back first, shorter. |
| Sore or hurt | The muscle rests; work around it. |
| They did something else instead | Count what that session trained. |
| Unknown | One question with one-tap answers; until then the plan's order. |

"No legs twice this week" is a wish for one week. It is never made a lasting
dislike unless they say so.

## 3. Week agent (start of each phase week)

Reads the brief. Answers: what matters most this week for the goal, which
sessions in which order, what is left out on purpose, and why. Each session is
written out in full, so the week also works as the backup for a day. It also writes
"if ... then ..." lines for the days ("if Tuesday is missed, drop arms, not
legs"). Saved in `drona_week_plans`, so the day agent and chat read the same
thinking.

## 4. Day agent: how it gets to today's workout

Runs at their 00:00, and again when something real changes (a chat, a finished
workout, sleep, a new note). It answers these questions in order, in writing,
so we can read where it went wrong.

1. **Can they train today?** Hurt, ill, away, a rest day, a day they set. -> train or rest
2. **What is the frame?** Place, equipment, minutes, what to stay away from.
3. **What was going on?** Why the last days went as they did (section 2).
4. **What does the goal need most now?** One thing, two at most: "back is 8 sets
   behind and the week has two days left".
5. **Which start?** One of:
   - *keep*: the next phase routine as it is. The normal answer.
   - *adjust*: that routine with a few changes.
   - *switch*: another routine of the phase.
   - *build*: a new one-day workout, when no routine fits (a hotel room, a sore
     shoulder). The phase routine stays the pattern for what it must train.
   - *rest*.
6. **Build it.** Exercises come from the phase, then from what they do already,
   then from `find_exercise`. Weights come from `exercise_history`, never from
   its head. As few changes as do the job, each with a reason.
7. **Say it.** One line for the card, two other choices for "Not today?", and at
   most one question when something important is not known.

Example (made up). Brief: Pull was offered Tuesday and Wednesday, not done. On
Tuesday they wrote "elbow is sore from curls". Week 3 of 6, back is the focus.
- Why skipped: elbow, not laziness (their message, Tuesday).
- Goal needs: back, 9 sets behind.
- Start: adjust Pull. Curls out, rows with straps in, pulldown stays.
- Card: "Pull without curls, so your elbow can rest. Back still gets its work."

## 5. Who checks it

**A second reader (a separate AI call).** It gets only their own words, the notes
and the workout, not the agent's reasons. It answers: does anything here go
against what this person said or what hurts? Is each reason true? It understands
"my knee hurts when I go deep"; code never will. A "no" goes back to the agent
once, with the reason.

**Code, only for what can be counted.** The exercise exists, the sets and reps are
sane, the minutes add up, the weight is near the last one. Nothing about injuries.

**If it still fails, or the AI is down:** that day's session from the week plan,
which the agent already fitted to the person. Never a new guess.

An injury is never "handled" in silence: the card says what was left out and why,
so the person can correct it. Pain that is sharp, new or getting worse: Drona does
not train around it, it says to see a professional.

## 6. It learns from what they do

Each offer gets an outcome: started, changed (what), did something else, ignored.
That goes in the next brief. A chat in the middle of the day ("only 20 minutes",
"not legs") runs the day agent again at once.

## Cost (guess, from the nightly think at 0.8 cents a run)

About 3 to 4 cents a week plan and 2 to 3 cents a day with the second reader:
about 1 dollar a month for someone who gets a new plan every day. Only for people with a plan who used the app in
the last 7 days.

## How we know it is good

1. About 30 written stories with a known right answer, graded on the decision.
   "No legs twice this week"; "Drona offered Lower B five days running"; "trip
   from June 3"; "knee hurts"; "skipped, and nobody knows why".
2. Real past weeks, where the agent sees only what was known that morning.
   Engine against agent, judged blind.
3. Hidden run: saved every day, shown to nobody.
4. A small group, then everyone with a plan. The number: Today workouts started
   per day the app was opened.

## Steps

1. Keep every offer and its outcome; build the brief; read it for real people.
2. The stories, then the week agent.
3. The day agent with tools, the second reader and the backup.
4. Hidden run.
5. Show it: the card, the reason, "Not today?", the one-tap question.
