# Notifications plan

Written 2026-12-13. Status: step 0 and step 1 are built, not live.
Changed by the owner on 2026-12-13: every kind is on by default for everyone with access, and Profile > Notifications switches each one off. With no picked time the reminder comes an hour before the usual start, else at 17:00. So there is no owner-only test and no 1 in 5 held back.
This repo is public, so this file has no numbers about our own people.

## The rule

A notification must help the person do one thing now. If it does not, do not send it.

## What the best do

| App | What they send | What we take |
|---|---|---|
| Duolingo | Practice reminder each day. Late "you are about to lose your streak" note. | Protect the channel: test words and times freely, but more volume needs a strong reason. |
| Fitbod | Workout preview on training days, at a time the person picks. Rest timer. Goal reminder. Weekly report. | The preview is our main push. |
| Hevy | Rest timer, live card on the lock screen. | We have this. |
| MyFitnessPal | "Remind me if I have not logged" for each meal, time picked by the person. | Send only if the thing is not done. The person turns it on. |
| WHOOP | Bedtime note at night, note when the day's target is reached. | Say what to do now, from their own data. |
| Strava | Upload done, kudos, comments, challenges. | Tell people about a win. Social is not for us yet. |

Evidence:
- Duolingo paper (KDD 2020): better choice of words gave +0.5% daily users and about +2% return of new users. The same words again and again did worse.
- PEARL trial (Fitbit, 13,463 people, about one nudge a day): random nudges and fixed-rule nudges did not beat no nudge. Nudges that adapted to the person did (+210 steps a day after 2 months).
- HeartSteps trial (44 people): a nudge worked well at first, then the effect faded.

So generic reminders are weak. Ours must use the person's own plan, time and log.

## What we have

- Server push: `supabase/functions/drona-push`, hourly cron, one claim per send (`push_sends`).
- One automatic push: the food log went quiet.
- Manual send to chosen people.
- On the phone: trial reminder, price offer, rest over, widget reminder, "Drona finished".
- The day's session is already made on the server at local midnight (`daily_suggestions`, `planned_days`).

## Step 0: make the pipe safe

1. Count every tap. `PushSync` mounts only past the paywall, so a tap from a locked account is not recorded. Record it at the app root. Send `kind` and `campaign` with `push_opened`.
2. Send a feature push only to people who can use the feature. `all: true` includes locked accounts today.
3. One shared limit for all server pushes: 1 a day, 4 a week, 09:00 to 21:00 local.
4. Stop rule: 3 pushes of one kind with no app open within 24 hours = that kind stops for 30 days.
5. Profile > Notifications: a switch for each kind, and the workout reminder time.
6. Ask for permission after the first finished workout too. Today we ask on the paywall reminder step, after food on a second day, and when a build runs in the background. Change `ASK_COPY`: it promises only a food nudge, "never about the numbers". Old yeses were given for that, so workout reminders start only after the new switch has been shown.

## Step 1: the first two pushes

| Push | Who | When | Example | Tap opens |
|---|---|---|---|---|
| First workout | Has access, has a plan, never trained | Day after the plan is saved, at the chosen time. Once more on day 3, then stop. | "Your first session is ready. Push day, 6 exercises, about 45 minutes." | Today's session |
| Workout today | Trains already, today is a training day, not trained yet | 60 minutes before their usual time | "Pull day today. Last time you rowed 60 kg for 8." | Today's session |

Time: use the time they picked. If none, use the middle start time of their last 10 live workouts, only if at least 6 of 10 are within 2 hours of it. If not, ask. Leave out imported and back-dated workouts.

Never: on a rest day, after they trained, or during a workout. Weights follow the person's unit (`user_profiles.unit_prefs`).

## Step 2: after step 1 shows it works

| Push | When |
|---|---|
| Week nearly done (built): "3 of 4 done. Pull A today finishes your week." The workout reminder says it, so it has the same switch, time and limits. | Saturday or Sunday, one session left, not a rest day. Also on a day they do not usually train, once a weekend |
| Weekly report ready | Once a week, only if they trained or logged food |
| Come back after missed workouts | Once after two missed sessions, once 7 days later, then stop |
| Drona changed your day | Only when the day really changed, and why (`drona-today`) |
| No food today (built): "Nothing logged today yet" | 20:00 on their own clock, on the first three evenings after their last food day, then quiet until they log again. On by default, with the food switch. It may come on the same day as a workout reminder |

Use a weekly goal, not a daily streak. Rest days are part of training, and a daily streak punishes them.

## Not now

- A learning system that picks the words. Duolingo used about 200 million reminders to train theirs. Use 4 or 5 good lines for each push and never repeat the last one.
- AI-written text for each push. Templates with real numbers are safe and free.
- Guilt, shame, body weight or calorie amounts on a lock screen.
- Price pushes through this system. Apple guideline 4.5.4 wants a clear yes and an in-app off switch. `lib/offerNotice.ts` already handles that one.

## How we know it works

- Main number: did the person finish a workout within 24 hours of the moment?
- Keep 1 in 5 people without the push (record the moment, do not send), and compare. With few people this shows only big effects, so also read every send by hand for the first two weeks.
- Guard numbers: app deletes, phones that turn notifications off, kinds switched off.

## Build order

1. Step 0, with its tests. Server deploy, migration, then OTA.
2. "First workout" and "Workout today" for the owner only, two weeks.
3. Everyone with access, with the 1 in 5 held back.
4. Step 2, one push at a time.

No store build is needed: all of this is server code and JavaScript. Pictures or buttons on a push would need one check first.

## Sources

- https://www.lennysnewsletter.com/p/how-duolingo-reignited-user-growth
- https://research.duolingo.com/papers/yancey.kdd20.pdf
- https://blog.duolingo.com/hi-its-duo-the-ai-behind-the-meme/
- https://arxiv.org/abs/2508.10060 (PEARL)
- https://pubmed.ncbi.nlm.nih.gov/30192907/ (HeartSteps, read from the search summary only)
- https://help.fitbod.me/hc/en-us/articles/360013245993-Weekly-Workout-Goal-Previews-Streaks
- https://help.fitbod.me/hc/en-us/articles/11884915047575-Notification-Settings-Marketing-Communications
- https://www.hevyapp.com/features/workout-rest-timer/
- https://support.myfitnesspal.com/hc/en-us/articles/360032622391-Can-you-send-me-a-reminder-if-I-forget-to-log-a-meal
- https://www.whoop.com/us/en/thelocker/feature-update-whoop-app-sleep-planner/
- https://support.strava.com/en-us/articles/15402139-strava-notifications
- https://www.airship.com/mobile-app-push-notification-benchmarks-for-2026/
