# Today's workout: how it stays right every day

Plan, 2026-12-13. Built, and on only for the people in the table `drona_today_people`.
This repo is public: numbers about real people stay out of this file.
For people who follow a goal plan. The technical version is `today-agent.md`.

## The short answer

We cannot list every possible day. So we do not write a rule for every case.
We do the same five small steps every morning, and one law controls them:

> **The size of the change must match how sure we are.**

| How sure are we? | Example | What Drona does |
|---|---|---|
| **Sure.** They said it, or it is a fact. | "My knee hurts." "I am in a hotel." | Changes the workout. Says why. |
| **Likely.** Two signs agree. | Bad sleep AND a weak last session | Makes a small change. Says why. One tap brings the old workout back. |
| **Maybe.** One weak sign. | One bad night | Keeps the workout. Shows a button: "Go lighter". |
| **We do not know.** | Legs skipped, no word | Follows the plan. Asks one question, at most. |

So a wrong guess can only make a small mistake. That is what makes it safe to run every day.

## One morning, in five steps

1. **Start from the week plan.** Once a week Drona reads everything and writes the full
   week. So today always has a good workout already, even if all else fails.
2. **Is something new?** Code looks, no AI. Nothing new: show the workout. Done.
3. **If yes, Drona reads one short page.** Goal of the week, today's workout, the rest
   of the week, what is new, injuries and notes.
4. **Drona picks the smallest change that solves it.** From small to big: keep, go lighter,
   swap an exercise, swap two days, write a new workout, rest.
5. **A second AI checks it.** It sees only the person's own words and the workout. It asks:
   "Does this go against anything they said or anything that hurts?" If it fails twice, we
   use a safe version (see "When something breaks").

## Nothing is forgotten: the tick list

This is the part that makes injuries and notes reliable. Drona may not just say
"I read the notes". For **each** open injury, note and new message it must write one line:

- "Knee hurts going down stairs" -> **used**: squats out, leg curls stay.
- "Likes supersets" -> **not important today**: short session, two exercises.

The second AI reads the same list. A missing line means the answer is sent back.

## How long is a message true?

"Only 20 minutes" was about one day. It must not shorten the next day. So Drona gives
every message its days, before it uses the message:

| They said | True for |
|---|---|
| "Only 20 minutes" | That day |
| "Not legs today", said at 00:20 | The day they mean. Drona looks at the time and at what they did. |
| "In a hotel from the 10th to the 12th" | Those days |
| "No legs this week" | Until Sunday |
| "I hate lunges", "I train at home" | Until they say something else |
| "My knee hurts" | Until THEY say it is fine. Never ends alone. |
| A message about a day that is over | History. It explains that day. It does not limit today. |

Drona reads the words and picks the days. Code keeps the dates, so a one-day message is
gone the next morning by itself. The second AI checks that the days are right.
If "only 20 minutes" comes back again and again, it may be their life: Drona asks once.

## Their words and Drona's conclusions never mix

- **Their words** are in the notes and in the saved messages.
- **Drona's conclusions** ("trains about 3 days a week") are kept in another place, inside
  the week plan. Each one has a reason, "likely" or "maybe", and a last day (2 to 4 weeks).
- Their words always win.

## Who does what

Code puts the facts in shape: dates, counts, weights from the log, what is new.
Code also checks what can be counted: is every message answered, does it fit the time,
does the exercise exist. **Drona does the thinking.** Code never judges an injury.

## Brainstorm: what can happen, and the right answer

### Body

| What happened | What today does |
|---|---|
| New pain, sharp, or getting worse | That area does not train. Drona says to see a doctor or physio. It does not "train around" it alone. |
| Chest pain, dizzy, fainted | No workout. Drona says to get medical help now. |
| Known injury ("shoulder, no overhead") | Those moves are out. The same muscle gets a move that is fine for them. |
| Just sore muscles | Sore is not hurt. Train other muscles, or the same ones lighter. |
| Ill, fever | Rest. The week moves. No guilt text. |
| Old injury from sign-up, no date | Stay careful, and ask once: "Is your knee OK now?" |
| "My knee is fine again" | Comes back in steps: light first, then half, then normal. |
| Pregnant, after surgery, new medicine | Ask what their doctor allows. No guess. |

An injury never ends by itself. Only the person can end it. Each new week plan gets it again, in their own words.

### Their words

| What happened | What today does |
|---|---|
| "No legs today" | No legs today. Legs come back later this week. |
| "No legs this week" | Legs are off until Sunday. This is not a dislike for ever. |
| "Only 20 minutes" | Main lifts stay, small ones go. Today only. |
| "I hate lunges" | Swap them, from now on. |
| "Chest is too small" (a wish) | Not a job for today. The week plan adds it. |
| They set the day by hand | Their choice wins. Always. |
| Two messages disagree | The newer one wins, except on pain: pain stays until they say it is gone. |

### The week went another way

| What happened | What today does |
|---|---|
| Missed yesterday, said nothing | Offer it again today (see "Legs" below). |
| Did the same muscles with other exercises | That was the session. The plan goes on. No AI. |
| Did another session of the plan | Count it. The missed one moves to the next free day. |
| Did something outside the plan | Count the muscles it trained. Do not repeat them tomorrow. |
| Left halfway | The main lift that was left out goes first next time. |
| Already trained today | Show "done", and what is next. Do not push a second one. |
| Away 5 to 13 days | Same workout, one set less for each exercise. "Good to see you." |
| Away 2 weeks or more | Lighter weights too, and the week is planned again. |
| Two days left, three sessions to do | Keep what the goal needs most. Never put three into two. |

### Recovery

| What happened | What today does |
|---|---|
| One bad night | Keep. Show "Go lighter". |
| Recovery far below THEIR normal, and one more sign | One set less on big lifts, no weight increase. |
| Three bad days in a row | The easiest session of the week, or rest. Ask how they are. |
| "I am exhausted" | Change it now. Their words beat any watch. |
| Watch says great, they say bad | The person is right. |
| No watch | Say nothing about recovery. Never invent it. |
| Long run or football yesterday | That was leg work. Move heavy legs one day. A walk is not. |
| Very little food for days | No weight increase. Not a reason to cancel. |

### Time, place, kit

| What happened | What today does |
|---|---|
| Trip or hotel | New workout with what is there. The goal stays the same. |
| Gym closed, home day | Home version of the same session. |
| Match or race on Sunday | No heavy legs on Friday or Saturday. |
| New time zone | The day starts at their local midnight. |

### The numbers in the log

| What happened | What today does |
|---|---|
| Top of the rep range in all sets | A small step up in weight. |
| Main lift clearly down once | Same weight again. Once is no story. |
| Main lift down or stuck three times | Fewer sets or another rep range. Tell them why. |
| Same exercise skipped three times | Swap it, or ask. |
| A typing mistake (800 kg) | Ignore it for planning, and ask. |

### Drona is the problem

| What happened | What today does |
|---|---|
| Same card shown two days, not started | Never a third time. Change it, or ask why. |
| They asked for "something else" | Remember what they picked. The next offer learns from it. |
| The plan is not what they really do | Not a daily fix. See "When the plan is wrong". |
| New phase, rest week, plan finished | The week plan handles it. |

## Legs missed yesterday, no word

Your example, in full. My answer: yes, legs again today. But only one more time.

| Morning | The card |
|---|---|
| **1. Day after** | **Legs**, complete. "Legs moved to today. The rest moves one day." Button: "Something else". |
| **2. Still not done** | The **next session, with the main leg lift first** (3 sets). And one question: "What is up with legs?" [No time] [Sore or hurt] [Not in the mood] |
| **3. Still no answer** | The plan goes on without a question. Legs are first in line next week. |
| **Two weeks with no legs** | The week plan is made again: legs in small pieces, inside other days. |

Drona checks four things before it offers legs again:
1. Did we really show legs yesterday? If not, it is not their miss.
2. Did they run or play a match? Then the legs are already tired.
3. Is something fixed tomorrow, for example a match?
4. Did legs get enough this week already? Then let it go.

## When the plan is wrong, do not repair it every day

If someone does other things than the plan for 2 weeks, the plan is wrong, not the person.
Changing each day would hide that. So Drona asks once:
"You train more like push, pull, legs. Shall I build the plan around that?"


## When many things happen at once

Drona goes down this list. A higher line always wins:

1. Pain and illness.
2. What they said today.
3. What is possible: time, place, kit.
4. What the goal still needs this week.
5. Recovery.
6. Habit.

Example: knee hurts + legs missed + bad sleep. Pain first: no squats. Legs are still
needed: leg curls and hip work. Bad sleep: one set less. One workout, one sentence.

## Things that must never happen

- The workout never changes after they saw it, unless they say something or finish a workout.
  A late sleep number only adds the "Go lighter" button.
- Never more than one question a day. Never the same question twice in a week.
- Never extra work as a punishment. A missed day moves, it is not doubled.
- Never a weight from the AI's head. Weights come from their log.
- Never a hidden change. The card always says what changed and why.
- The saved routine never changes. Only today does.

## When something breaks

| What breaks | What they see |
|---|---|
| The AI is down or slow, and there is no new pain | Today's workout from the week plan |
| The AI is down, and they wrote about pain | No workout is pushed. "Tell me how it feels first." |
| The second AI says no twice | The week plan's workout without the part in doubt, and one question |
| No week plan either | Today's card as it works now (exists) |

## One week (made-up person, Maya. Goal: stronger legs. Plan: 4 days)

| Day | What is new | Card |
|---|---|---|
| Mon | Nothing | Lower A, as planned. No AI used. |
| Tue | Nothing | Upper A. She does not do it, and says nothing. |
| Wed | Upper A missed | "Upper A moved to today." She does it. |
| Thu | Slept 5 hours, one sign only | Lower B stays. Button: "Go lighter". She taps it: one set less. |
| Fri | Writes "elbow hurts when I curl" | Upper B without curls. Rows stay. "Curls are out, so your elbow can rest." |
| Sat | Nothing new | Rest, as planned. |
| Sun | Runs 12 km, the watch says so | Monday's heavy legs move to Tuesday. |

Seven days, three changes by Drona, one by Maya.

## One thing to add

People almost never note how hard a set was. So: **two taps after a workout.**
"How was it?" [Easy] [Right] [Too hard]. "Any pain?" [No] [Yes, where?].
It is the best news we can get for tomorrow, and it needs no watch.

## How we prove it, before any user sees it

1. **Real past mornings of one person** (`scripts/today-engine/think.mts`). Done.
2. **Two weeks on the owner's account only.** Each morning you get a short page: what Drona would
   offer, and why. You say good or bad. To pass: 12 of 14 good, none unsafe.
3. **Hidden for everyone on a plan.** Saved, shown to nobody. I read all changes on injuries.
4. **Show it** to a small group, then to all.
   The number to watch: Today workouts started, per day the app was opened.

If step 2 fails, we do not go on. We fix it, or we keep only the week plan.

## Build order

| Step | What | State |
|---|---|---|
| 1 | Save every message when it arrives | **Live** since 2026-12-13 |
| 2 | The full page about a person, for the week plan | Built |
| 3 | Week plan and the daily "is something new?" check | Built |
| 4 | Daily Drona, tick list, how long a message is true, second AI | Built |
| 5 | A place to save the plans and Drona's conclusions | On the server |
| 6 | Two weeks on the owner's account, shown on the TODAY card | Started 2026-12-13 |
| 7 | Two taps after a workout | Not built. Can go out early, on its own. |

Cost, measured: 15 to 40 cents for a week plan, 3 to 10 cents for a morning with news, nothing for
a quiet morning. A guess for one active person: about 1 to 2 dollars a month.
