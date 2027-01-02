# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Start development server
npx expo start

# Run on specific platform
npx expo start --ios
npx expo start --android

# Install new dependency
npx expo install <package>

# parse_meal eval — ALWAYS route model calls through the Claude CLI, so the
# run bills the subscription instead of API credit.
EVAL_VIA_CLI=1 npx tsx scripts/parse-meal-eval/run.ts
# Composable: ONLY=case-a,case-b  FAST_MODE=on  EVAL_WEB_SEARCH=1  DEBUG_STEPS=1
# Wrong-catalog-row set (Thorough): CASE_SET=thorough-match, and
# THOROUGH_MATCH_MODE=on (or shadow) to run Jev's row check (needs JEV_API_KEY).
# Brand not in our catalog (generic or other-brand rows): CASE_SET=branded-oats.

# Auto (secret FOOD_AUTO: unset = nobody, on = everyone, or account ids with commas): Quick's one call, then
# only the branded foods are looked up. Same 8 messages in each mode: AUTO_MODE=on, or FAST_MODE=on, or EVAL_PRECISE=1.
# EVAL_LIVE_SOURCES=1 = Jev, Exa (bills Exa credit) and the Precise cache, read only. API credit. DEBUG_STEPS=1 shows each line's path.
CASE_SET=auto EVAL_LIVE_SOURCES=1 AUTO_MODE=on npx tsx scripts/parse-meal-eval/run.ts

# Saved-food match (Jev only, no model calls): is a food she logged before served?
# ONLY=too-yum,doctors-banana-caramel REPEAT=3 to see how steady a score is.
# ASK=prod CAND_BRAND=brackets runs the app's own matchMemory end to end (score,
# 0.6-0.7 to decide, then the choice question); other knobs are listed at the
# top of the script (FLOOR, MAYBE_FLOOR, RESPELL=0, DROP_RULE, ASK=choice|pipeline).
deno run -A scripts/memory-identity-eval/run.ts

# Use the API key ONLY when the question is latency or token cost. The harness
# warns that CLI timings are not comparable — they measure the CLI, not the
# pipeline. Correctness and per-case pass/fail are identical either way.
ANTHROPIC_API_KEY=sk-ant-... npx tsx scripts/parse-meal-eval/run.ts

# Program coach fuel days: does Drona plan fuel days when the user names hard
# weekdays, and only then? Same CLI rule as above.
EVAL_VIA_CLI=1 npx tsx scripts/program-fuel-eval/run.mts

# Program goal label: a generated cut must carry goal = fat_loss (Drona's
# goals_disagree signal reads coach_programs.goal). Same CLI rule.
EVAL_VIA_CLI=1 npx tsx scripts/program-goal-eval/run.mts

# Program activity goals: a cut gets a step goal, an asked-for run gets a cardio
# goal, a gain or strength hold with no ask gets neither. Same CLI rule.
EVAL_VIA_CLI=1 npx tsx scripts/program-activity-eval/run.mts

# Plan equipment: a sign-up plan stays inside the kit the person has (none / weights
# at home / gym), and has yoga only when their words name it. Runs the program and
# phase 1 build with today's code against the live catalog. API credit. ONLY=id REPEAT=2 SHOW=1
# mixed-bar-no-bench: dumbbells and a pull-up bar, no bench: both used, no bench exercise.
# wish-* cases: exercises and styles the catalog lacks (Jefferson curl, steel mace, L-sit, Pilates) must be in the plan.
# sports-* cases: a sport they name is an optional cardio choice for the week in the phase note, never a fixed day; nobody gets one they did not name.
ANTHROPIC_API_KEY=sk-ant-... npx tsx scripts/plan-kit-eval/run.mts

# Lean chat context: does Drona fetch a held-back section (routines, volume,
# plan changes, tape) when a question needs it, and skip it when the summary
# answers? Same CLI rule.
EVAL_VIA_CLI=1 npx tsx scripts/lean-context-eval/run.mts

# Drona chat, 50 messages like real ones: right answer, right card, true numbers, and what a
# reply costs with a cold and a warm cache. ARM=full (today) or ondemand (CHAT_ON_DEMAND).
# COMPARE=1 = blind side-by-side of the saved answers; SAY="a|b" = your own messages. API credit, ~$2 an arm.
ARM=ondemand deno run -A --node-modules-dir=none scripts/drona-chat-eval/run.ts   # ONLY=id,id REPEAT=3 SHOW=1

# Day change: a stated limit (little time, a sore muscle, no sleep, no kit, a day
# away) gets Drona's change card in that reply, from the chat and from the
# dashboard box; an unrelated message gets none. Same CLI rule (API key: API credit). REPEAT=3 ONLY=id DOOR=box SHOW=1
# fx-* cases: follow-through with the chat's action cards on (a weight that differs
# from the log, a lasting injury, kit or session length, a wrong set, a goal); unrelated talk gets no card.
EVAL_VIA_CLI=1 npx tsx scripts/day-change-eval/run.mts   # ON_DEMAND=1: chat that loads its card rules when needed (API only)

# Region rules (FOOD_REGION_RULES=on, Precise): EVAL_REGION=india|us|uk sets the
# time zone for both evals; EVAL_PRECISE=1 runs parse-meal-eval in Precise.
# Both print a kcal error line (against each kcal range's middle).
# Food box (Precise): 58 cases (44 recorded conversations, 14 with no recording) graded on the outcome
# (card kept, lines not lost, saves with macros, no false claims). ADAPTER=recorded grades
# what the live box served; no model call. Plan: .planning/precise-food-logger-plan.md
# `recorded` replays stored answers, so it says nothing about today's code and
# always exits 0. ADAPTER=live (below) is the run that measures today's code.
npx tsx scripts/food-box-eval/run.mts            # TAG=correction  ONLY=id  WRITE_BASELINE=1
# Thread usage per user, last 7 days (copy_lines, restore_card, index size): scripts/food-box-eval/thread-usage.sql
# The learning loop: real food box messages -> true values -> judge -> cause -> issues + replay cases. `next` says
# what to do now (code steps by itself, agent steps from scripts/ai-loop/briefs). Reads the live data only; what it
# learned is outside the repo (~/.config/overload/loops/food). How it works and how to fix one issue: scripts/ai-loop/README.md
deno run -A --node-modules-dir=none scripts/ai-loop/loop.ts next   # status, issues, issue I4, check, replay --dry
deno test --allow-all --node-modules-dir=none scripts/ai-loop/core.test.ts # its rules: no talk cut in two, the judge tested with planted faults, a fixed issue that comes back, held-back cases, the gate
# Today's food box code on each case, with the case's saved meals, memory and
# diary. Reads the live catalog, writes nothing. Same CLI rule as above.
EVAL_VIA_CLI=1 ADAPTER=live npx tsx scripts/food-box-eval/run.mts   # EVAL_CONCURRENCY=6  DEBUG_STEPS=1
# FOOD_THREADS=on: the case's earlier cards go in an in-memory thread store, the
# agent gets restore_card. Its own BASELINE.md section (live_threads).
FOOD_THREADS=on EVAL_VIA_CLI=1 ADAPTER=live npx tsx scripts/food-box-eval/run.mts
# FOOD_COACH=on: ask_coach is there too (a fixed answer), and each call is printed. Food cases should not call it.
# FOOD_FIRST_GATE=on (step 3): the first message asks Jev "fully plain log?"; plain -> parse,
# else the agent. Measured with FOOD_THREADS=on FOOD_AGENT_LATER=on (section live_first).
FOOD_THREADS=on FOOD_AGENT_LATER=on FOOD_FIRST_GATE=on EVAL_VIA_CLI=1 ADAPTER=live npx tsx scripts/food-box-eval/run.mts
# The gate's floor (PLAIN_LOG_FLOOR) alone, Jev only: every first-message case, then HELD_OUT=1.
npx tsx scripts/food-box-eval/gate-probe.mts
# FOOD_AGENT_LATER=on (step 2): every later message of a thread goes to the food
# agent, with one-line card edits. Its own BASELINE.md section (live_later), and
# the run prints cost and agent turns per message (CLI token counts).
FOOD_THREADS=on FOOD_AGENT_LATER=on EVAL_VIA_CLI=1 ADAPTER=live npx tsx scripts/food-box-eval/run.mts
# FOOD_BUILD_RECIPE=on (step 5): the agent gets build_recipe. Home-dish cases: TAG=recipe-build.
FOOD_BUILD_RECIPE=on FOOD_THREADS=on FOOD_AGENT_LATER=on FOOD_FIRST_GATE=on EVAL_VIA_CLI=1 ADAPTER=live npx tsx scripts/food-box-eval/run.mts
deno test --allow-all scripts/food-box-eval/grade.test.ts

# Edge function unit tests (the one real test suite).
deno test --allow-all supabase/functions/ai-coach/
deno test --allow-all supabase/functions/revenuecat-webhook/
deno test --allow-all supabase/functions/ai-coach/routineCard.test.ts # routine cards named the user's way (routine and exercises by name, edits as add/remove/replace/update) become the full card the app reads; anything unresolved goes back to Drona in the same reply, never to the user as a question about ids
# Drona chat eval, routine cards and questions (Cindy, Eilidh Dec 20-21): ONLY=abs-to-push,treadmill-all,listed-routine,which-swap in drona-chat-eval
deno test --allow-all supabase/functions/ai-coach/userInputs.test.ts # every message a person sends is kept in user_inputs when it arrives, before any limit, paywall or model call (a refused or failed message too)
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/user_inputs.check.ts # user_inputs on PGlite: one row per message, profile answers keep their old text and date, a visitor's words move to their account, gone with the account (not in CI)
deno test --allow-all supabase/functions/session-refresh/   # who may get a sign-in ticket
deno test --allow-all supabase/functions/user-sync/ # names and emails copied from Clerk into user_profiles every 15 minutes (pg_cron); an account with no profile row is left out
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/user_contacts.check.ts # the write on PGlite: a blank from Clerk keeps ours, no row is made, server only (not in CI)
deno test --allow-all lib/sessionRefresh.test.ts             # silent re-sign-in: ticket, then sign-out, then sign-in
deno test --allow-all supabase/functions/_shared/   # TODAY pick rules, shared by app + daily-suggestion
# Today engine (.planning/today-engine.md, not wired in yet): week order + a fresh day from the phase plan.
# Both scripts only read. simulate = made-up people on every real plan; replay = real past days (SHOW=8, WHO=all).
npx tsx scripts/today-engine/simulate.mts
npx tsx scripts/today-engine/replay.mts
# days.mts: on real past mornings, how often is there news, and of which kind. Counts only, read only (WHO=all adds admins).
npx tsx scripts/today-engine/days.mts
# The brief the Today agent reads (.planning/today-agent.md): one person on one page. Private data, never commit it.
# AT=<iso time> = as it stood then; ALL=1 = everyone who trained, sizes and gaps only.
USER_ID=user_... npx tsx scripts/today-engine/brief.mts
# The week plan and the daily check (.planning/today-daily-plan.md), run by the drona-today function: todayWords (which days a message is
# about, Drona's own conclusions apart), todayNews (is something new this morning?), todayAgent (week, day, second AI; scripted model).
deno test --allow-all supabase/functions/_shared/todayWords.test.ts supabase/functions/_shared/todayNews.test.ts supabase/functions/_shared/todayAgent.test.ts
# think.mts: what Drona would have offered on real past mornings of one person. Reads only. API credit, about 40 cents
# for a week with news. SAY="06:50 only 20 minutes" SAY_ON=<day> adds a made-up message. OUT must be outside the repo.
deno test --allow-all supabase/functions/drona-today/ # when it runs (03:00 to 10:00 their time, one step a run) and what reaches the TODAY card; a day they set themselves is never touched
# The chat reads that week too (user_context.schedule.week_plan: ai-coach/weekPlanRead.ts, schedule.ts), for mode show only. Eval: ONLY=week-day,week-all,week-after,week-move in drona-chat-eval.
# Why a day is what it is, and how the planning works: ai-coach/dailyPlan.ts, held back until Drona asks for it (coach_get_user_details, section daily_plan). Eval: ONLY=week-why-changed,week-how,week-read-me,week-why-none.
# Who gets it: drona_today_people (mode hidden | show). Off: DRONA_TODAY=off, or select cron.unschedule('drona-today').
# By hand, one step for one person on the list: POST {"mode":"run","user_id":"user_..."} with x-cron-secret (private.runtime_config drona_today_cron_secret).
ANTHROPIC_API_KEY=sk-ant-... USER_ID=user_... FROM=2026-12-11 DAYS=3 OUT=/folder npx tsx scripts/today-engine/think.mts
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/drona_day_plans.check.ts # week plans + day decisions on PGlite: one a day, server only, gone with the account (not in CI)
deno test --allow-all supabase/functions/_shared/ownPattern.test.ts # TODAY with no goal plan: the day that comes next in what they really train (by weekday, order or gap, each scored on their own sessions), a saved routine as itself or the day built from their last sessions, never stuck, "Other" read from target_muscle
# TODAY replay: old pick against new pick on past mornings. Data stays outside the repo; the read-only SQL is in its README.
DATA=/path/data.json OLD=/path/old/todayPick.ts deno run -A scripts/today-replay/run.ts   # PERSON=9 SHOW=1  FROM=2026-11-12
deno test --allow-all supabase/functions/drona-cards/ # weekly phase metrics check, against a fake database
deno test --allow-all supabase/functions/_shared/dronaReflect.test.ts # Drona's nightly think: notes + chat + workouts in, at most 8 save/end changes, an injury, diet or constraint note never ended alone
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/drona_memory_life.check.ts # coach_memory kind + last day, replaces_key ends the old note, ended vs forgotten, who is due a think (PGlite; not in CI)
deno test --allow-all supabase/functions/drona-push/ # server push run: claim before send, one push per food lapse, dead tokens dropped
# Our own push to chosen accounts (or "all": true). Secret = private.runtime_config
# drona_push_cron_secret. One copy per person per campaign; dry_run first.
# curl -X POST https://<ref>.supabase.co/functions/v1/drona-push -H "x-cron-secret: $SECRET" -H 'Content-Type: application/json' \
#   -d '{"mode":"send","campaign":"nov-checkin","title":"Drona here","body":"...","user_ids":["user_..."],"screen":"nutrition","dry_run":true}'
deno test --allow-all lib/pushAsk.test.ts      # push permission ask after a food log on a 2nd day, every yes saves the token at once, a tapped push opens Nutrition; a yes that is not saved says why (push_token_failed, once per reason a day), and the save is tried again from the app's root
deno test --allow-all lib/pushPrefs.test.ts # notification switches: the workout reminder is on until switched off, when the dashboard asks for permission, the time it suggests, which server row a tapped push came from
deno test --allow-all supabase/functions/_shared/workoutPush.test.ts # workout reminder (drona-push): never after training or on a day they do not train, 2 for a first session, a 30 day pause after 3 unused; on a weekend with one session left in their week it says so
deno test --allow-all supabase/functions/_shared/foodDayPush.test.ts # evening food message (drona-push): 20:00 their time when today has no food, three quiet evenings at most
deno test --allow-all supabase/functions/_shared/cardioPush.test.ts # open cardio goal (drona-push): once a week, Saturday or Sunday 16:00 to 19:00 their time, one or two sessions left, never "missed"; follows the workout reminder's switch, list and limits
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/tennis_yoga_rows.check.ts # catalog rows Tennis (Cardio) and Yoga Flow (not Cardio) on PGlite (not in CI)
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/push_prefs.check.ts # push_prefs + push_blocks on PGlite: switches, access, one a day and four a week, who is due (not in CI)
# Who can have the workout reminder: private.runtime_config push_workout_people = 'all' or account ids with commas. No row = nobody.
deno test --allow-all lib/connectOnLaunch.test.ts # a hand-set flag opens the ChatGPT/Claude setup once on the next open, from a main tab only; a push with screen "connect" opens it too
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/open_connect.check.ts # user_profiles.open_connect_pending on PGlite: take_connect_open() true once, own account only (not in CI)
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/push_tokens.check.ts # push_tokens + push_sends on PGlite: own token only, phone moves account, one row per lapse (not in CI)
deno test --allow-all supabase/functions/_shared/claudeBackup.test.ts # Gemini answers when Claude is down, out of credit or busy, in every function that calls Claude (on by default, secret CLAUDE_BACKUP=off stops it; needs GEMINI_API_KEY on Google's paid tier): Claude is always asked first, a fault in our own request still shows; where Claude would search the web, Gemini searches with Exa (ai-coach/backupSearch.ts), not with Google, whose terms do not let us keep results; a reply that breaks half way goes on from the last whole word, Claude once more, then Gemini (healStream.ts)
deno test --allow-all lib/xp.test.ts
deno test --allow-all lib/unitPrefs.test.ts # units by country (kg/lbs, cm/ft, km/mi, g/oz), typed numbers back to kg with no drift, food amounts in oz, our own kg sentences read in lbs
deno test --allow-all --no-check --unstable-sloppy-imports lib/programUnits.test.ts # Goal & Plan screens: a plan stored in kg reads in the person's unit, numbers and sentences together
deno test --allow-all supabase/functions/ai-coach/userUnits.test.ts # the units Drona is told (user_context.units): nothing for a metric person, only the units that differ for the rest
node scripts/i18n/check.mjs # languages: every tr('...') sentence has its words in German, Spanish, French, Italian, Portuguese and Dutch, with the same {values}; `check.mjs es` = one language; --json = every sentence and where it is used
node scripts/i18n/wrap.cjs # lists English text on screens that is not in tr() yet (changes nothing)
deno test --allow-all lib/i18n.test.ts # tr(): English unchanged, the other languages from lib/i18n/<language>.ts, a word with two meanings ("Back||muscle"), which language a phone gets
deno test --allow-all supabase/functions/ai-coach/userLanguage.test.ts # Drona answers in the app's language (`language` in the request): one block after the cached ones, nothing for English
deno test --allow-all lib/fitNumber.test.ts # a typed weight in the set row ("132.3") shrinks to fit between - and +, also with big text
deno test --allow-all lib/otaProps.test.ts # every PostHog event names the running OTA (ota_update_id, channel, runtime, created at, embedded); dev builds send only ota_enabled=false
deno test --allow-all lib/iconScale.test.ts # the app's icons (components/ui/Icon): sizes snap to one scale, the line stays 1.25 to 2 px
deno test --allow-all lib/themeNames.test.ts # app themes: dark (default, white on black), light, and volt (trial); an unknown stored name keeps the default
deno test --allow-all lib/tabShown.test.ts # bottom tabs: a built tab slides in on the tap itself (from its side of the bar), an unbuilt one waits for the library and cuts; two quick taps never flick back; a tap that led nowhere goes back; tap-to-focus time for the tab_switch event; a tab settles (its body and Drona ring may move) only after its slide
deno test --allow-all lib/startSheetList.test.ts # Start Workout sheet: the saved list and the network list show in one order (oldest first), so no row jumps
deno test --allow-all lib/lateOpen.test.ts # a drawer that is built before the tap: the slide starts in the tap, React hears it one task later, and a close in between is not lost
deno test --allow-all lib/sheetSpring.test.ts # a drawer moved by the native driver: a spring with no bounce moves in every picture at 60, 90 and 120 Hz (a timing has only 60 steps a second)
deno test --allow-all lib/sameJson.test.ts # unlessSame: a refresh that reads the same data keeps the old value, so the screen does not redraw
deno test --allow-all lib/keyboardCover.test.ts # keyboard lift: on Android RN's keyboard height leaves out the nav bar (edge-to-edge), so lifts add it back; iOS unchanged
deno test --allow-all lib/clock.test.ts # running clocks (workout, rest, stopwatch): the number lives outside React, so a second redraws one text and not the screen
deno test --allow-all lib/renderCost.test.ts # what a tab switch costs by screen: render time summed per screen, list rows counted; sent with tab_switch as `renders` and `after`
deno test --allow-all lib/growList.test.ts # long lists (Routines, History) are drawn a few cards at a time: the first 8 with the screen, then 10 a step; a month keeps its place and its real count
deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/coachConversations.test-import-map.json lib/localCache.test.ts # saved data at launch: the first screen's entries are read first, a named wait ends on its own entries, one read per key, sign-out reads again
deno test --allow-all lib/muscleThumb.test.ts # small body on workout rows and routine cards: front or back view from the muscles trained
deno test --allow-all lib/todayTitle.test.ts # dashboard: today's session name always shows in full and is cut at its own marks (day label beside Today, bracket note under the name); its size comes from the name and the real column width, so no word is cut in two on a 320 to 430 px phone or with big text
deno test --allow-all lib/bodyHologram.test.ts # dashboard hero's spinning body: every area a session trains is lit (the most trained strongest), the female body only for 'F'. One clip per body, a 3 x 3 grid of the body plus 8 area maps: sh scripts/body-hologram/render-all.sh (Blender 5.2+, body file outside the repo, see render.py)
deno test --allow-all lib/heroScroll.test.ts # dashboard scroll: the spinning body stands still during a scroll and while the sheet is up (its frames are unpacked on the thread that scrolls); the top part is pinned with React Native's own Animated, which moves it in the scroll's own frame on Android
deno test --allow-all lib/bodyPause.test.ts # a drawer over the dashboard stops the spinning body (hooks/useBodyPause): at once when the first goes up, 400 ms after the last goes down; a new drawer calls useBodyPause(open)
deno test --allow-all lib/androidAssetNames.test.ts # no two bundled assets share an Android resource name (Android drops the extension, so m-map.jpg + m-map.webp stop the release build)
deno test --allow-all lib/exerciseProgress.test.ts # "Your progress" in the big exercise view: the best set of each session, warm-ups left out, reps or seconds when there is no weight
deno test --allow-all lib/tiers.test.ts
deno test --unstable-sloppy-imports --import-map=lib/test-import-map.json lib/readiness.test.ts
deno test --allow-all lib/coachErrors.test.ts  # which bucket a failure lands in
deno test --allow-all supabase/functions/ai-coach/cardNotes.test.ts # Drona is told which of his cards were tapped, dismissed or still wait (the app sends `cards`, lib/chatCards cardReports): a note after the user's words, never saved as theirs
deno test --allow-all supabase/functions/_shared/slotTarget.test.ts supabase/functions/ai-coach/routineSlots.test.ts # what one set asks for, all 9 exercise types: reps, a time or a distance; a run's filler "8-8" is never shown to Drona
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/routine_targets_for_coach.check.ts # the same words from SQL on PGlite: get_user_coach_context and the plan log carry the real target (not in CI)
deno test --allow-all supabase/functions/ai-coach/cardioAsk.test.ts # cardio asked for inside the sessions ("strength, then 30 min treadmill"): a plan with none goes back to Drona once, and the time limit never drops it
deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/routineQueue.test-import-map.json lib/routineQueueSource.test.ts # a routine saved from Drona's card is logged as `chat` in the plan log, one saved on a screen as manual
deno test --allow-all lib/chatCards.test.ts lib/coachTurns.test.ts # Drona's chat cards are kept with their message: back after the app is closed, tappable if unused, done if used, never applied twice; a reply with no words (a card only) is never sent to the model
deno test --allow-all --unstable-sloppy-imports lib/netRetry.test.ts # a coach reply or food parse lost to a lock or the background: sent once more when the app is back on screen, never after a card was shown; why it failed goes to coach_failed / meal_parse_failed
deno test --allow-all lib/ssoOutcome.test.ts   # Google/Apple sign-in with no session: next step + user copy; a new account counts as signed_up
deno test --allow-all lib/installReferrer.test.ts # Android install source from Play's referrer (sent once as install_attributed)
deno test --allow-all lib/authEventOnce.test.ts  # a Google/Apple sign-in is reported once, by sso-callback or runSSO
deno test --allow-all lib/authResume.test.ts   # email sign-up: the code step comes back after an app restart; onboarding opens Register; a wrong tab moves you over; auth_failed reason + detail never blank
deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/directFetchRetry.test-import-map.json lib/directFetchRetry.test.ts  # Today pick + weekly card retry an expired token once
deno test --allow-all lib/authRetry.test.ts    # expired Clerk token: one retry with a fresh one
deno test --allow-all lib/purchaseErrors.test.ts # a pending store payment is not a failure; failures keep the store's reason; a cancel logs seconds in the store sheet, price and trial
deno test --allow-all lib/coachBlocks.test.ts  # tables/charts/stats/progress in Drona's replies
deno test --allow-all lib/servingSize.test.ts # food editor portion <-> stored serving
deno test --allow-all lib/logDay.test.ts      # "2 eggs for tomorrow" -> which day a food log lands on
deno test --allow-all --unstable-sloppy-imports lib/phaseMetricHeadline.test.ts # one number per phase metric on every screen
deno test --allow-all lib/screenCache.test.ts  # Goal & Plan screens paint from cache; a pre-write read is never stored
deno test --allow-all lib/syncTick.test.ts     # screens re-read only when a sync flush lands; a local save merges with no read
deno test --allow-all lib/workoutWindows.test.ts # Analytics: the shared 90-day workouts read plus the older half
deno test --allow-all --unstable-sloppy-imports --import-map=lib/test-import-map.json lib/dashboardProgram.test.ts # dashboard TODAY pick + activity goals from the shared program read
deno test --allow-all --unstable-sloppy-imports --import-map=lib/test-import-map.json lib/trainWeek.test.ts # Train screen "This week": today and the coming days by the TODAY card's own rules, so the two screens name the same workout
deno test --allow-all lib/historyRows.test.ts   # History: the year grid is filled by two reads with no gap (90 days shared, older months lean), sets grouped by exercise
deno test --allow-all lib/foodReads.test.ts     # meals with entries, saved meals with items: one read each; the day read fills its week
deno test --allow-all --unstable-sloppy-imports lib/profileReads.test.ts # one shared user_profiles / goal history / day-goal read; every write clears it
deno test --allow-all --unstable-sloppy-imports --import-map=lib/test-import-map.json lib/dashboardCards.test.ts # dashboard Drona cards + bell count from one read
deno test --allow-all lib/chartScale.test.ts   # Goal screen chart: readings width, goal ring at the program end
deno test --allow-all --unstable-sloppy-imports lib/weightTrend.test.ts  # Analytics weight card: one reading a day on its real date, 7-day average, weekly pace (last 4 weeks), pace color follows the goal, 1M-All period counted back from today, the date the goal is reached at this pace, round scale values and dates under the chart
deno test --allow-all lib/phasePick.test.ts    # the active phase by seq, never by list index
deno test --allow-all lib/fitnessGoals.test.ts
deno test --allow-all --unstable-sloppy-imports lib/goalIntake.test.ts # new goal: the question screens, what Drona is sent, ask before build
deno test --allow-all lib/coachAffirm.test.ts  # a "yes, build it" turn forces the build; Build it shows only under a build question
deno test --allow-all lib/coachTopic.test.ts   # chats opened from the app: Drona's hidden topic turn + what is sent
deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/coachConversations.test-import-map.json lib/coachConversations.test.ts  # saved chats: topic title, hidden turn kept
deno test --allow-all lib/missingColumn.test.ts # app-before-migration column fallbacks
deno test --allow-all --no-check --unstable-sloppy-imports lib/foodOrigin.test.ts # food line origins in the app; edit-sheet rule pinned to the SQL trigger
deno run --node-modules-dir=none --allow-read --allow-env --allow-net --allow-write --allow-sys supabase/tests/food_memory_local.ts # food memory triggers on PGlite (downloads it; not in CI)
deno test --allow-all --unstable-sloppy-imports lib/planExercise.test.ts # Drona plan exercise -> exercises + routine rows
deno test --allow-all --unstable-sloppy-imports lib/routineTargets.test.ts # "45s" / "5km" -> routine time + distance targets
deno test --allow-all supabase/functions/_shared/ruledOut.test.ts lib/phaseBuildPrompt.test.ts # lifts a phase or an injury note says no to ("no barbell pressing", "can't do deadlifts"), read by code with no model: a plan build puts the closest allowed lift in their place (coach_traces.spans.ruled_out), and the swap lists show them last, closed, never as best match. Only what is said outright; an injury alone rules nothing out; English only
deno test --allow-all --unstable-sloppy-imports lib/exerciseSwaps.test.ts # swap list for one exercise: same exact muscle first, then the group; done-before and well-known lead a tier
deno test --allow-all lib/sessionSwaps.test.ts # swaps for this session only: Today preview hand-over, in-workout swap before the first logged set, back to the plan
deno test --allow-all supabase/functions/_shared/handWeights.test.ts lib/sets.test.ts # dumbbells: people log the weight of ONE; which lifts hold two, and volume counts both (workout_sets.weights_held, 1 on every older set)
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/weights_held.check.ts # weights_held on PGlite: old sets keep their volume, a pair counts twice in every SQL total (not in CI)
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/search_foods_index.check.ts # food search (search_foods_ranked) on PGlite: an app user's search uses the index, another person's own food never comes back, same rows and order as before (not in CI)
deno test --allow-all --no-check --unstable-sloppy-imports lib/setRows.test.ts # saving sets on a database that has no weights_held column yet
deno test --allow-all lib/warmup.test.ts # the warm-up that opens a workout: which moves a session gets (legs, push, pull, upper, core, full body, run, other cardio: SESSION_WARMUPS; moves that do the same job take turns by day), five 5 min yoga flows that take turns, off after 3 skipped in a row, moves ticked one by one (workouts.warmup_moves when only some), the full-screen player that runs them (three short tips a move, the bars, previous and next, the clip mirrored for the other side; components/workout/WarmupTimer.tsx). Never an exercise: it sits beside the exercise list (workouts.warmup), so no total sees it. Moves and what a clip must show: .planning/warmup-yoga-moves.md
deno test --allow-all lib/yogaOffer.test.ts lib/namedActivities.test.ts # TODAY card's one small line (TodayLine), never two: yoga for who names it (a warm-up on a session day, kept on after 3 days of taps; a 5 min flow by itself on a rest day; gone when ignored for 3 weeks) and a sport while the week's cardio goal is open. With both on offer, or yoga on a rest day, a tap opens a small sheet (TodayExtrasSheet), so nothing starts by surprise
deno test --allow-all lib/exerciseClips.test.ts # exercise form clips: bundled 400 px first, R2 720 px for the big view, R2-only clips added after a build, manifest revision in the URL
deno test --allow-all --unstable-sloppy-imports lib/exerciseSearch.test.ts # exercise search (Add Exercise sheet + Exercise Library, one set of rules): short names (ohp, rdl, db), muscles (lats, delts), words in any order, pull up = pullup, typing mistakes only when nothing matches, exact name first, done before next; the muscle and equipment filters
deno test --allow-all lib/exerciseSteps.test.ts # how-to steps in the app for the everyday lifts whose catalog row has none (squat, bench, deadlift); a row's own steps win
deno test --allow-all lib/silentVideo.test.ts # a clip never stops the person's music: every video player starts with startSilentLoop (on iPhone expo-video's own start setting takes the sound, also for a muted clip)
deno test --allow-all --unstable-sloppy-imports lib/restTime.test.ts # the finish sheet's total rest: time between two logged sets of one exercise (or superset) minus the set itself (3 s a rep, or its own time); a tap on Skip ends that rest; the way to another exercise and a pause are left out; nothing shown when a set has no time
deno test --allow-all --unstable-sloppy-imports lib/workoutEffort.test.ts # the finish sheet's effort score, 1 to 10 (workouts.effort): filled in from the sets (logged effort first, then each set against last time), the person changes it with a swipe or a tap (an up or down swipe on the card still scrolls the sheet); shown in History
deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/routineQueue.test-import-map.json lib/syncQueueEffort.test.ts # the effort score is saved with the workout, and a database without the column still gets the workout
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/workouts_effort.check.ts # workouts.effort on PGlite: 1 to 10 or empty (not in CI)
deno test --allow-all lib/clipWindow.test.ts # Phase 1 plan: only the exercise clips near the screen play (components/exercises/ClipScroll)
deno test --allow-all supabase/functions/ai-coach/formPicture.test.ts # Drona draws a form point in chat (draw_form_picture, FORM_PICTURE=off stops it): reserve, draw, a second model checks, store; a refused picture is never shown
# Form questions in chat: card, drawn picture or words only, and never a made-up link. API credit, about $0.04 a
# case. ONLY=id REPEAT=2 SHOW=1; DRAW=1 GEMINI_API_KEY=... OUT=<folder> really draws (about $0.07 each).
ANTHROPIC_API_KEY=sk-ant-... npx tsx scripts/form-reply-eval/run.mts
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/form_pictures.check.ts # form_picture_usage + the form-pictures bucket on PGlite: burst + day cap, own slots only, account delete (not in CI)
deno test --allow-all lib/exerciseFormSearch.test.ts # "More visual help" in the big clip view: YouTube + Google image search for any exercise name, also one with no clip (custom or invented by Drona)
# Make or add clips (sources outside the repo in ~/.config/overload/exercise-videos): scripts/exercise-clips/render.py header. R2 upload: sh scripts/exercise-clips/upload.sh; Worker: workers/exercise-clips
deno test --allow-all --unstable-sloppy-imports lib/exerciseOrder.test.ts # live workout pill drag: new order, flags follow, a drop never breaks a superset
deno test --allow-all lib/maintenance.test.ts   # the Nutrition screen's maintenance row and sheet
deno test --allow-all lib/foodPatterns.test.ts  # usual foods per meal, and when each meal is offered
deno test --allow-all --unstable-sloppy-imports lib/yourFoods.test.ts # manual search: foods you logged before come first
deno test --allow-all --unstable-sloppy-imports lib/foodQuery.test.ts # amounts in a food search ("2 roti", "20g gajak", "1 cup coffee"): taken out of the words, shown on each row and logged by "+"; a number in a name ("5 star", "2% milk") stays; an amount a food can not weigh is left out, never guessed
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/food_search_smart.check.ts # search_foods_smart (the Add food screen) on PGlite: other spellings and names, typing mistakes, near misses last and marked, another person's own food never comes back. A new synonym: select add_food_search_words('gobi gobhi cauliflower'). Drona's food log still uses search_foods_ranked (not in CI)
deno test --allow-all lib/mealCleanup.test.ts   # empty meal rows go in one safe database step
deno test --allow-all lib/nameMeal.test.ts # naming a meal, so saying its name logs it: the name typed on the card is saved with Add, and Undo takes it back; "Just log it" has no card, so a row over the food box asks (two foods or more, gone after three closes). A meal read from a photo has its own card: the photos on top, the name as the title (components/diet/MealResultScreen); a photo added to any card joins it
deno test --allow-all lib/mealCardSplit.test.ts # big food card: list vs note when the box is short
deno test --allow-all lib/mealReady.test.ts   # AI food log: open the result or toast when it lands; a waiting meal survives a restart; - / + amounts
deno test --allow-all lib/sampleCharts.test.ts # Analytics for a new user: faded example charts (components/ui/SampleChart) only after a finished read found nothing, never while loading or after a failed read
deno test --allow-all lib/calorieBars.test.ts  # Analytics nutrition card: each day against its own goal ±10% (protein is a minimum, carbs and fat are not judged), the average against the goal over the same days; 3 months is one bar a week, from Monday
deno test --allow-all lib/foodOutbox.test.ts # logged food is in the diary at the tap (one normal row, no "saving" look); the write runs behind it with ids made on the phone, is tried again after no internet or a closed app, and never logs twice; a change of a logged line works the same way
deno test --allow-all lib/pendingParse.test.ts  # food search "Log it with Drona": handed to Nutrition once, with its meal and day; the search box asks for the meal
deno test --allow-all lib/foodBarCard.test.ts   # food box: a save card sits beside the meal card, never replaces it
deno test --allow-all lib/foodBoxRow.test.ts    # food box row: one round button, mic while empty and send with text; a clip in progress keeps the mic
deno test --allow-all lib/foodCardBack.test.ts  # food card return arrow: back one message, the card before it, 10 steps kept
deno test --allow-all supabase/functions/ai-coach/foodFirstGate.test.ts # first message: plain -> parse, else the agent with the running parse
deno test --allow-all lib/foodThread.test.ts    # food box thread ids + card versions, counted the way the server counts
deno test --allow-all supabase/functions/ai-coach/foodThreads.test.ts # thread store: stable line ids, one conditional write, restore
deno test --allow-all supabase/functions/ai-coach/foodAgentLater.test.ts # step 2: later messages to the agent, one-line edits in a fixed order, no line lost
deno test --allow-all supabase/functions/ai-coach/foodBarCoach.test.ts # the food box and the rest of the app (ask_coach): an app question or change goes to Drona's chat brain, which loads the app context only then; a plain food log makes no extra call. Secret FOOD_COACH=off stops it
deno test --allow-all lib/coachSeed.test.ts # a change Drona offers in the food box (coach_card): one button opens his chat with the words and the card there; the tap in the chat is the write
# The same on real models, a made-up user, Quick and Precise: app questions, changes, food + question in one message, plain logs. API credit, about 2c per message that reaches the coach. ONLY=id REPEAT=2 SHOW=1 PATHS=quick
ANTHROPIC_API_KEY=... JEV_API_KEY=... deno run -A --node-modules-dir=none scripts/food-coach-eval/run.ts
deno test --allow-all supabase/functions/ai-coach/recipe.test.ts # step 5: build_recipe, parts summed in code, an assumed oil asked about once (FOOD_BUILD_RECIPE)
deno test --allow-all supabase/functions/ai-coach/foodPhoto.test.ts # meal photos (FOOD_PHOTO): size/type caps, flag off = today, label vs plate, the note beats the picture, one assumed fat, never a 0 for an unread label field, the final call gets the note and the read apart, a depth-sensor scale rides with its image, Gemini reads with Haiku as the fallback; a label with no calories read gets a second look from Haiku, then the food agent looks the product up (a front of a pack too), and nobody is asked; a pack beside a plate keeps its printed numbers; a bill or an order is logged dish by dish, a menu only when the note says what they had; a branded food in a photo is looked up on the web in Quick too, with Anthropic's search when Exa finds no label (Pro; FOOD_PHOTO_WEB=off stops both)
deno test --allow-all supabase/functions/_shared/foodPhotoKeep.test.ts # food photos kept in the private bucket food-photos for checks and evals (secret FOOD_PHOTO_KEEP: unset = nobody, on, account ids with commas, -id leaves one out): saved in the background as <user id>/<request id>-<n>.jpg, the request id of food_bar_traces; gone with the account. Only from builds that say so on the photo screen (`food_photo_kept`); the privacy page says it too
deno test --allow-all supabase/functions/ai-coach/bodyLimit.test.ts # every request body read through a byte cap (7 MB, two photos fit): 413 past it, reading stops at the cap
deno test --allow-all supabase/functions/ai-coach/geminiBudget.test.ts # Gemini's limits (free tier 15 RPM / 250K TPM / 500 RPD, 80% kept; GEMINI_RPM/TPM/RPD/LIMIT_SHARE): near one, Haiku reads; a 429 sets Google's wait
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/gemini_budget.check.ts # the shared Gemini counter on PGlite: counted before the call, day = midnight Pacific, a 429 wait stops all calls (not in CI)
deno test --allow-all lib/cameraGate.test.ts # a photo is asked for only while the camera runs (too early closes the app on iPhone: the second meal angle); a camera that takes photos is components/ui/GatedCamera, never a bare Camera
deno test --allow-all lib/foodPhoto.test.ts     # food box camera button: flag + store build + no card; 1568 px upload; the camera screen's hand-off; distance and frame size from a depth map; a gallery pick is one image, re-encoded so it arrives upright; the review step's quick notes (a tap writes into the note, a second tap takes it out) and the big photo's shape
# Photo-read model comparison (FOOD_PHOTO_MODEL), API credit. Smoke cases only in
# the repo; the weighed set lives outside it: CASES=<path>/cases.json. MODELS=, ONLY=, REPEAT=, EFFORT=, OUT=.
# SCALE=1 sends each photo's measured scale (as a LiDAR phone would); NOTE=names sends a note
# naming the foods; E2E=0 skips the Quick end-to-end calories. MODELS=gemini-3.1-flash-lite (the default) runs the
# server's own read with the Haiku fallback (needs GEMINI_API_KEY); FALLBACK=0 measures Gemini alone.
deno run -A scripts/food-photo-eval/run.ts
# The weighed set: 40 Nutrition5k dishes (CC BY 4.0), downloaded outside the repo (N= for more).
deno run -A scripts/food-photo-eval/nutrition5k.ts
CASES=~/.config/overload/food-photos/nutrition5k/cases.json deno run -A scripts/food-photo-eval/run.ts
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/food_threads.check.ts # the food_threads migration on PGlite (real Postgres, downloads it; not in CI)
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/food_card_lines_recipe.check.ts # food_card_lines.recipe: a dish keeps its parts in the thread store (PGlite; not in CI)
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/exercise_swap_tags.check.ts # exercises.target_muscle + swap_pattern: catalog names tagged, muscle_group untouched (PGlite; not in CI)
deno test --allow-all lib/appPermissions.test.ts # no photo-library prompt or storage permission: a gallery photo comes through the phone's own picker (expo-image-picker with NO config plugin, which would block the camera and mic); the mic declared with an honest iOS string
deno test --allow-all supabase/functions/transcribe/ # voice input: clip length read from the file (longest reading, bytes-per-second ceiling), body read with a byte limit, one engine interface (fake, OpenAI, Gemini), Devanagari written in Latin letters, cleanup never adds words, auth and caps before any paid call, no transcript in logs, Flash-Lite backup when the main engine is busy (only on a clip the app heard a voice in), a visitor (no account, plan reveal) on its own limits, chat only, ANON_VOICE=off shuts it
deno test --allow-all lib/voiceInput.test.ts   # voice in the app: text goes after what is typed, mic ask + Settings, mic only on a 1.0.6+ binary, read-aloud text, voiced time sent with the clip
deno test --allow-all lib/micEnd.test.ts       # the mic closes by itself 2.5 s after the talker stops: voice judged against the room and the talker's own level (a loud gym too), words on screen hold it open, nothing said sends nothing
deno test --allow-all lib/micEndSwift.test.ts  # the widget's mic closes by the same rule: same numbers, and on a Mac both hear the same 400 sounds
deno test --allow-all --unstable-sloppy-imports lib/liveWords.test.ts # words on screen while talking (the phone's own speech engine, expo-speech-recognition, store build 1.0.7 with it or later): the phone's words are the text and nothing is uploaded; the clip goes to the server only when the phone's engine failed, wrote nothing or fell silent under the talker; en-IN in India. PostHog `voice_input` says which path (phone / server / none) and why
deno test --allow-all lib/chatAttach.test.ts    # Drona chat box: paperclip + one round button (mic when empty, send with words or a file, stop while replying); caps equal the server's; only this turn's files are sent
deno test --allow-all supabase/functions/ai-coach/chatAttachments.test.ts # chat photos + PDFs: type checked against the bytes, 4 files / 4.5 MB, blocks on the last user turn only, never in a trace
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/voice_rate_limit.check.ts # voice_rate_limit on PGlite: burst + day cap with a wait, own slots only, slot given back by the service role only, 5 refunds a day, account delete (not in CI)
deno test --allow-all supabase/functions/speak/ # talk mode's voice: Gemini TTS request shape, a WAV back (raw PCM gets a header), auth and access before the text, the text before a slot, never the text in logs
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/speak_rate_limit.check.ts # speak_rate_limit on PGlite: burst + day cap with a wait, own slots only, account delete (not in CI)
deno test --allow-all supabase/functions/ai-coach/onDemandTools.test.ts # chat loads the rules and tools few messages need only when it needs them (secret CHAT_ON_DEMAND: off by default, on, or 1-99 = share of users): nothing lost, API request shape, the "I'll load the tool" line never shown
deno test --allow-all supabase/functions/ai-coach/foodDays.test.ts # coach_get_food_days (only with CHAT_ON_DEMAND): average, day list or review with the sums done in code; today in no average, a day with no log is not zero, each day against its own goal
deno test --allow-all supabase/functions/ai-coach/voiceTurn.test.ts # talk mode's spoken turns: plain streamed chat only, Haiku 5.5 at low effort, 2 or 3 sentences, cache prefix unchanged
deno test --allow-all --unstable-sloppy-imports lib/talkMode.test.ts # talk mode in the app: a streaming reply cut into sentences, the turn ends after 1.5 s quiet, copy
deno test --allow-all --unstable-sloppy-imports lib/speakerCore.test.ts # Drona's streaming voice (talk mode + read-aloud): sentences in order while streaming, phone voice on a failed file, finished once, a late callback never touches the next reply
deno test --allow-all lib/readAloud.test.ts # read-aloud reads only a reply seen arriving; never one already on screen; Stop/error/mic silence it once
deno test --allow-all scripts/voice-eval/score.test.ts # engine comparison scoring: word error, food words spelled right, Latin letters
# Speech engines on the owner's clips (Hinglish, food names). Dry run unless SPEND=1;
# bills the engine's own key per audio minute, no Anthropic call. Clips stay in the git-ignored clips/.
deno run -A scripts/voice-eval/run.ts           # SPEND=1 GEMINI_API_KEY=... OPENAI_API_KEY=...  ENGINES=gemini,openai,fake  ONLY=id  STT_LANGUAGES=en-IN  TRANSLITERATE=1 (Haiku on Devanagari, bills ANTHROPIC_API_KEY)  GAP_MS=9000 (free-tier keys 429)
# Voice on a simulator with no key and no deploy: the real handler with a fake engine on :8790.
deno run -A scripts/voice-eval/dev-server.ts    # then Metro with EXPO_PUBLIC_VOICE_DEV=1 EXPO_PUBLIC_VOICE_URL=http://localhost:8790
deno test --allow-all lib/progressPhotos.test.ts # progress photos (app/progress-photos.tsx): the day read from the photo, the nearest weigh-in, which two are shown, one list per account on the phone; the cloud copy only after a yes, turned off = every photo on this phone first, then the cloud emptied. Draw one only with components/progress/PhotoPane (it hides the photo from session replay). New ones come from our own camera (components/progress/ProgressCamera: the last photo lies faint over it, a timer, front and back), or from the gallery
deno test --allow-all lib/photoMeasures.test.ts # tape measurements with a progress photo: saved in the one measurement log (body_measurements, the same as Analytics) on the photo's day, and what changed between two photos
deno test --allow-all supabase/functions/delete-account/ # an account delete removes the progress photo files first; one that stays stops the delete
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/progress_photos.check.ts # progress photo cloud copy on PGlite: no yes = no write, own photos only, private bucket, a deleted row keeps nothing (not in CI)
deno test --allow-all lib/recapLayout.test.ts # the workout share picture (components/share/RecapShareCard): photo on top with the two bodies in front, or the bodies alone; photo height for a tall and a wide photo, a long name gets smaller and no word is cut, three muscles at most
deno test --allow-all --unstable-sloppy-imports lib/progressAsk.test.ts # when the app asks for a progress photo: the before photo once for everyone who has no photo yet (a new account: the first popup, right after the dashboard guide) and once per new plan, and again four weeks after the last photo (a picture with a camera button on the dashboard and very few words, components/progress/PhotoAskCard), one line after a weigh-in (every two weeks), all quiet after a few ignored asks. The Finish Workout sheet has one optional photo row; that photo goes into the share picture, and into progress photos only on a tap under it (components/progress/WorkoutPhoto)
# Cloud copy is offered only with the PostHog flag progress-photos-cloud = on. Before it: the migration, the delete-account and mcp deploys (the question promises that ChatGPT or Claude can compare the photos), the privacy text and store privacy answers.
deno test --allow-all lib/feedbackAsk.test.ts # feedback sheet opens by itself on account day 3, then every 30 days at most; Profile > Send Feedback any day; rows on admin /feedback
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/feedback.check.ts # bug_reports takes problem/idea + source, old apps still write, each one kept in user_inputs (PGlite; not in CI)
deno test --allow-all lib/reviewPrompt.test.ts # store rating ask: a PR kept in the saved workout, 3+ workouts over 3+ days, every 90 days at most
deno test --no-check --unstable-sloppy-imports lib/loggedEntryEdit.test.ts  # editing a logged food; empty meal cleanup on a move
deno test --allow-all lib/questionPin.test.ts  # Drona chat: a reply types in under its question at the top
deno test --allow-all lib/orbTheme.test.ts     # loading orb: which way a tinted orb fades
deno test --allow-all lib/coachSessions.test.ts # coach sheets kept while Drona works: when kept, brought back, dropped
deno test --allow-all lib/coachBack.test.ts      # coach sheet Back: the menu only when the sheet opened on it; a page button gets its page back
deno test --allow-all --unstable-sloppy-imports --import-map=lib/coachConversations.test-import-map.json lib/readyInbox.test.ts # what waits behind the dashboard bell
deno test --allow-all lib/backgroundHolds.test.ts # iOS background time: shared task, a hung hold lets go by itself
deno test --allow-all lib/healthCardio.test.ts  # watch runs -> cardio workouts: cardio types only, long enough, never twice
deno test --allow-all lib/healthExport.test.ts  # finished lifting sessions -> Apple Health: allowed in the connect sheet, iPhone builds from 1.0.9 only (older ones say we never write), no cardio-only, no calories
deno test --allow-all lib/activityView.test.ts  # History's Activity view: hub imports and cardio-only sessions are activities, distance/pace (no pace for a watch left running), this week's line, 7 days of steps (a 0 is no reading); past steps: the year grid's shade (5k, 7.5k, 10k), the days counted, one list row a day; "Activity today" on the TODAY card's two sheets (preview and done-for-today): today's activities totalled by kind ("27 min walk · 5.2 km run"), walks under 10 min left out, a tap opens History's Activity view (?view=activity)
deno test --allow-all --unstable-sloppy-imports lib/cardioLog.test.ts # dashboard cardio sheet: a logged session counts, queued ones count before sync; sports the person named go first in its list
deno test --allow-all supabase/functions/_shared/plannedDays.test.ts supabase/functions/_shared/dailySuggestion.test.ts # days planned with Drona: today and 4 weeks ahead, own routines only, a day's own workout checked and clamped; a planned day replaces that day's TODAY pick only, a planned rest names what follows
deno test --allow-all supabase/functions/ai-coach/schedule.test.ts # what Drona is told about the TODAY card and the planned days (user_context.schedule)
deno test --allow-all --unstable-sloppy-imports lib/coachSchedule.test.ts # Drona's schedule card (change_schedule): rows, refusals, what it sends; the TODAY pick handed to the dashboard
deno test --allow-all --unstable-sloppy-imports lib/planSaved.test.ts # do the planned days already hold what a card asked for (muscles aside, the server fills those)
deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/directFetchRetry.test-import-map.json lib/planChangeRequest.test.ts # a plan card with no answer in 20 s: the saved days are read before it says it failed
deno test --allow-all supabase/functions/_shared/stillOpen.test.ts # "Push is still open": a goal plan session that was up on an earlier day (a rest set by hand, or a day that went by). The Drona popup on the dashboard and the workout reminder's words; the session is today's anyway, so ignoring it moves it. With no goal plan a rest by hand keeps that day's workout too (ownPattern restDays)
deno test --allow-all --unstable-sloppy-imports lib/stillOpen.test.ts # that card: shown one day per session, once a week at most when no rest was set; "Replan my week" opens Drona, who answers with a change_schedule card. Eval: DOOR=replan in day-change-eval
deno test --allow-all --unstable-sloppy-imports lib/dayWorkout.test.ts # a day's own workout from Drona (plan_day_workout): a changed routine or a one-off for one day, saved routine untouched; the routine shape TODAY and Start read; the one-shot start hand-off
deno test --allow-all lib/coachWorkoutLog.test.ts # a workout from another app or a screenshot (log_outside_workout): sets cleaned, 30 days back, linked to its routine so the rotation moves on
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/planned_days.check.ts # planned_days on PGlite: own reads only, the function writes, a deleted routine or account takes its days (not in CI)
deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/coachConversations.test-import-map.json lib/parseSpeed.test.ts # food log mode: Quick / Auto / Precise, what each message tells the server, Auto is the default (Quick where it is not on). Auto shows only with the PostHog flag food-auto = on (dev builds always); deploy ai-coach before the flag, an older server runs "auto" as Thorough
deno test --allow-all lib/sheetText.test.ts     # text boxes in Portal sheets: late owner values never put old text back (Android letter drops)
deno test --allow-all lib/firstOpenUpdate.test.ts # fresh store install: newest update before onboarding, 5 s cap; a later one reloads only the untouched welcome screen, never after the first tap
deno test --allow-all lib/signupTour.test.ts    # the film tour after sign-up: its words, the tap rules, no promise the plan is done
deno test --allow-all lib/spotlight.test.ts     # spotlight guides: the dashboard has ONE (intro: today, log food, goal, recovery, play button), hints on the other screens, what's-new tours per OTA; each shows once in the life of the account; how to add one: top of lib/spotlight.ts
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/guides_seen.check.ts # user_profiles.guides_seen on PGlite: a guide seen on one phone is seen on all, own account only (not in CI)
deno test --allow-all --unstable-sloppy-imports lib/spotlightServer.test.ts # guides we start from the server for one person: a built-in guide again, or our own words on a screen's controls; ours go first on that screen
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/guide_requests.check.ts # guide_requests on PGlite: own rows only, ends once, expires, no table rights for the app (not in CI)
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/admin_activity.check.ts # admin Activity page reads on PGlite: admins only (a NULL is_admin() is a no), one person, time bound capped, anon cannot call (not in CI)
(cd admin && deno test --allow-all --no-check --import-map=lib/activity.test-import-map.json lib/activity.test.ts) # admin /activity: India-day ranges, the plain-words story, each workout start paired with its finish or quit, find a person, the Pro now / new Pro filter
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/admin_pro_people.check.ts # admin Pro filter on PGlite: Pro right now only, admins left out, admins only, anon cannot call (not in CI)
# Send a guide to one person (next app open; how-to and copy rules: top of supabase/migrations/20261130140000_guide_requests.sql):
#   insert into guide_requests (user_id, tour_id, note) values ('user_...', 'intro', 'why');
#   insert into guide_requests (user_id, custom) values ('user_...', '{"screen":"home","steps":[{"target":"today_card","title":"...","body":"..."}]}');
deno test --allow-all lib/commitHold.test.ts    # onboarding commit hold: 2.5 s hold, a buzz at touch-down then a steady beat of thumps from 1 s (every 0.3 s), the lime flood grows at one steady speed
deno test --allow-all lib/revealChoice.test.ts  # onboarding plan reveal: "I'll build my own routines" keeps Drona's plan, lands on Routines
deno test --allow-all lib/hardPaywall.test.ts   # hard paywall: accounts from HARD_PAYWALL_FROM on must pay; older ones keep free; a sign-up still saving waits (no paywall flash before phase 1)
deno test --allow-all lib/signupNext.test.ts     # after sign-up: the paywall, then phase 1's build (compulsory, a note on the phone until it is saved); never a build before the paywall, both doors
deno test --allow-all lib/signupBuild.test.ts    # sign-up's phase 1 build: Back opens Drona to change it, Continue saves, never the coach menu
deno test --allow-all lib/routineSave.test.ts    # coach split save: sign-up's Continue closes into the paywall only once saved; failed + stalled saves go to PostHog
deno test --allow-all --unstable-sloppy-imports lib/planSwap.test.ts # swap an exercise on a built plan before Save: name swaps, sets stay, Back to the plan's pick
deno test --allow-all lib/planEdit.test.ts       # plan reveal: change the plan with Drona before saving, 10 changes a run, then a polite sign-up ask; which part of the plan a change moved, so the screen goes to it
deno test --allow-all supabase/functions/ai-coach/planPatch.test.ts # plan reveal edit: Drona writes only the fields that change (edit_plan) and code merges them, same response shape for every app version; an unusable patch falls back to the whole rewrite (PLAN_PATCH=off: always the rewrite)
# The same edit on 14 asks: right part changed, the rest untouched, seconds each. API credit. ARM=full = the old whole rewrite. ONLY=id REPEAT=2 SHOW=1
ANTHROPIC_API_KEY=sk-ant-... npx tsx scripts/plan-edit-eval/run.mts
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/anon_edit_usage.check.ts # the no-account plan edit's own rate limit on PGlite (not in CI)
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/anon_voice_usage.check.ts # the no-account mic (plan reveal) own rate limit on PGlite: device day + life, IP hour + day, all visitors a day (not in CI)
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/anon_phase_usage.check.ts # the no-account phase 1 build's own rate limit on PGlite (not in CI)
deno test --allow-all lib/paywallPlans.test.ts  # two-sided paywall: Drona = Pro, Your own AI = Connect; trial words only when the store gives one; yearly per-month + save tag; a price struck only for a real offer; the buyer's own plan on the card, never a made-up goal; the trial reminder's day and words
deno test --allow-all lib/quickOffer.test.ts    # day 2 offer: opens on a visit the day after the first, 24 hours from the server start time, its one notification in the daytime and never before the offer can open, offer packages are Pro only
deno test --allow-all --import-map=lib/offerNotice.test-import-map.json lib/offerNotice.test.ts # the price notification: only for an account that agreed to it, a no, a purchase or a sign-out wins over one still being set, never claimed when the phone did not take it
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/quick_offer.check.ts # the offer clock on PGlite: first visit only written down, opens once 18 hours later, an older app's 30 minutes unchanged, clients cannot reset it, account delete (not in CI)
deno test --allow-all lib/aiConnect.test.ts     # ChatGPT/Claude/Grok/Muse connect screen: ChatGPT and Claude open our own page in their directory, Grok gets our link to paste, Muse gets a prompt to send (same text as overload-website app/muse/prompt.ts); which step is lit
deno test --allow-all lib/planKeys.test.ts # store package -> plan: a Connect product is never sold as Pro
deno test --allow-all lib/planProps.test.ts # PostHog person plan from the access RPC: pro / connect / free, trialing, end date (cohorts read `plan`)
deno test --allow-all --no-check lib/invite.test.ts   # referral link + share text, store discount code URLs, refusal words
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/referral_codes.check.ts # referral + campaign codes on PGlite: both get a month, no cap, no own code, old-app rules kept (not in CI)
deno test --allow-all --unstable-sloppy-imports --import-map=lib/test-import-map.json lib/workoutGlance.test.ts # live workout card (Lock Screen + Dynamic Island): what it says for a set, a rest, the next exercise; what its buttons do to the workout; the card after "log" is made ahead
deno test --allow-all --unstable-sloppy-imports --import-map=lib/test-import-map.json lib/widgetData.test.ts # phone widgets: food against each day's goal for a week ahead, today's session and the one after it, trained days
deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/test-import-map.json lib/foodGlance.test.ts # the widgets' food buttons: what the widget says after its mic, an Undo with no internet waits
deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/glance.test-import-map.json lib/glance.test.ts # what the widgets hold: a screen sends only its own part, an Undo that waits stays off the number, sign-out leaves nothing of the last person
deno test --allow-all lib/widgetGuide.test.ts # the guide that puts our widgets on the Home Screen: once, after a food log on the second food day, also for someone who has one of ours (it starts with one they do not have); its words for iOS 17, iOS 18+ and no mic
deno test --allow-all --no-check --import-map=lib/widgetGuideHost.test-import-map.json lib/widgetGuideHost.test.ts # its "Remind me later": one notification four days on, or with none allowed one more guide after a food log; dropped when they add a widget or sign out
deno test --allow-all --unstable-sloppy-imports --import-map=lib/test-import-map.json lib/glanceAttributes.test.ts # the card's struct is the same in the widget, the native module and TypeScript; one App Group name
deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/widgetLinks.test-import-map.json lib/widgetLinks.test.ts # a tap on the live card leaves an open workout screen where it is; the saved rest clock: back after a restart, gone with its workout
deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/workoutAlone.test-import-map.json lib/workoutAlone.test.ts # Android: a button on the live card with the app closed goes into the saved workout, once; a card with no workout goes away
deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/foodPresses.test-import-map.json lib/foodPresses.test.ts # the widgets' mic and Undo, with the app open or closed
deno test --allow-all lib/firstOpenCrash.test.ts # two crashes in Expo's own native code on a first open: iPhone reload (plugins/withReloadCrashFix.js) and the Android 12-13 launch picture (plugins/withSplashExitFix.js). Store build only, never an OTA; drop each plugin when Expo has the fix
deno test --allow-all lib/freshLinks.test.ts # Android: plugins/withFreshLinks.js, a widget tap with the app closed opens its own screen, once
# Body pictures of the widgets (Blender + a Python with pillow + numpy): sh scripts/body-hologram/render-widget.sh
deno test --allow-all lib/paceBand.test.ts      # pace slider bands: which speed picture lights up, where a tap on one puts the slider, each band on the slider under its own picture
deno test --allow-all lib/weightWheel.test.ts    # onboarding weight wheels: whole + one decimal, the top of the scale, kg <-> lbs
deno test --allow-all lib/trainingPlace.test.ts   # sign-up's equipment step: the answer leads the training preferences, once
deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/onboardingSave.test-import-map.json lib/onboardingSave.test.ts # the profile save on a fake table: a kit answer never loses saved training notes (failed read, 500 characters)
deno test --allow-all lib/sessionLength.test.ts   # onboarding session length: saved number survives a coach form build
deno test --allow-all supabase/functions/_shared/exerciseKit.test.ts # equipment labels (exercises.equipment: all a row needs, 'a|b' = either, {} = nothing, NULL = not known) against what a person has (user_profiles.equipment): one check for plans, chat and swaps; fails when a catalog row has no label. A migration that adds catalog exercises must set equipment
deno test --allow-all supabase/functions/_shared/yogaPoses.test.ts # the 17 yoga poses with clips: one list for the app's flows, the catalog rows and Drona's search ("yoga" finds them all, with how to build a session). A yoga day is built pose by pose. Eval: ONLY=chat-yoga,box-yoga in day-change-eval
deno test --allow-all supabase/functions/ai-coach/planCatalog.test.ts supabase/functions/ai-coach/kitCheck.test.ts # what a plan build is shown for a kit list; a chat card with exercises they lack the kit for goes back to Drona once; "I bought bands" changes the saved list, a hotel day does not
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/equipment_labels.check.ts # both equipment columns + coach_change_equipment on PGlite: own row only, a new sign-up answer starts the list again (not in CI)
deno test --allow-all supabase/functions/ai-coach/sessionTime.test.ts # session time limit: "20 minutes" in free text or profile, every built session trimmed to it
deno test --allow-all supabase/functions/ai-coach/freeGoalBuild.test.ts # one free goal plan per account: 1 build, 8 edit turns, a guest build spends it
deno test --allow-all supabase/functions/ai-coach/regionRules.test.ts # FOOD_REGION_RULES: each region gets only its block, no rule lost, off = today
deno test --allow-all supabase/functions/ai-coach/autoMode.test.ts # Auto food mode (FOOD_AUTO): a plain food never reaches the catalog or web, a branded one is looked up alone, a failed lookup is an estimate, each line has its own numbers_tier
deno test --allow-all supabase/functions/ai-coach/foodOne.test.ts supabase/functions/ai-coach/foodOneBar.test.ts supabase/functions/ai-coach/foodOneApp.test.ts # the food box as ONE agent with tools (secret FOOD_ONE_AGENT: unset = nobody, on, or account ids with commas; .planning/food-one-agent-plan.md): a plain log is one Haiku call, the model gives a fact per 100 g or per piece and code multiplies, a failed check goes back to the model once and no number is changed, the mode (Quick / Auto / Precise) is one sentence and the tools are the same, a card edit moves one line and loses none, the rest of the app is ask_coach (or one plain read when FOOD_COACH is off), a failed run falls back to today's path. A photo goes the same way: the vision read and the note go in apart (PHOTO_RULE), only new lines are marked as read from the photo; secret FOOD_PHOTO_ONE=off sends photos back to the parse
# The same agent on 37 messages (doubt-*, piece-weight, sprite, other-meal: real mistakes of Dec 2026; weight-*: whose weight is it). DRY=1 = no model call (prompt sizes and the price of a run, about 1 cent). API credit, or EVAL_VIA_CLI=1 (one tool a turn). ONLY=id SHOW=1 REPEAT=3 (one try hides faults) HINT_MS=0 (no catalog hints) LIVE_WEB=1 (the app's real web search, a little Exa credit)
DRY=1 npx tsx scripts/food-one-eval/run.mts
# Does the agent judge a match right: a word it cannot place, a kind of food, bad typing and a correction must not become a food they
# log often, and a true saved food still wins over the catalog in one call. Fixed lists, no web bill. AGENT=<another checkout's foodOne.ts> compares versions.
# EVAL_VIA_CLI=1 runs it on the Claude CLI (subscription): right or wrong only, no time and no price.
# API credit: MODEL=haiku|haiku-think|sonnet REPEAT=3 MAX_USD=1. On a PR: the label `food-eval` runs old and new on Haiku and Sonnet (food-match-eval.yml).
ANTHROPIC_API_KEY=sk-ant-... deno run -A --node-modules-dir=none scripts/food-one-eval/match.ts
deno test --allow-all supabase/functions/ai-coach/typedWeight.test.ts # "2 slices (~50 g)": the typed weight sets the line's grams in every tier; no label chain on the user's own data
deno test --allow-all --node-modules-dir=none supabase/functions/mcp/ # ChatGPT/Claude connector: sign-in token, every query filtered to the user, read + food write tools. Progress photos (photoTools.ts) open only with two yeses from the app: the cloud copy and progress_photo_cloud.ai, both read on every call
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/mcp_food_writes.check.ts # connector food writes on PGlite: one meal per day, no double log, delete only connector lines (not in CI)
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/connect_plan.check.ts # Connect plan on PGlite: Pro unchanged, Connect = free + connector, no in-app AI for new accounts (not in CI)
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/mcp_workout_writes.check.ts # connector workout writes on PGlite: app volume, no XP for connector workouts, app-edit XP, delete only connector workouts (not in CI)
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/mcp_routine_writes.check.ts # connector save_routine on PGlite: new routines only, source mcp, active-plan phase only, 50 cap (not in CI)
deno test --allow-all --node-modules-dir=none supabase/migrations/checks/mcp_program_writes.check.ts # connector programs on PGlite: save/edit/end/delete in one step, plan log source mcp, started phase kept, 10 a day (not in CI)
# App Store offer codes (key + pool in ~/.config/overload, never in the repo).
# FRIENDMONTH = 1 month free (monthly), the iPhone referral code. "Free year" =
# one-time codes; Apple makes 500+ per batch. The admin site Coupons page keeps
# them in the coupons table, gives one at a time, and makes 500 more per period.
npx tsx scripts/offer-codes/codes.mts list   # also: setup. Handing out codes: admin site -> Coupons (coupons table)
```

There are no configured lint or build scripts.

## Deploying Edge Functions

**Nothing deploys automatically. Merging is not consent to deploy.**

A PR touching `supabase/functions/**` deploys on merge only if it carries the
`deploy:yes` label. Labels are set on the PR page: right sidebar → Labels.

- `deploy:yes` → `deploy-functions.yml` deploys that PR's functions on merge
- `deploy:no` → explicitly recorded as "land it, deploy later"
- **no label → nothing deploys**, and the merge is not blocked

**If you are an agent, never add `deploy:yes` on your own.** It changes
production the moment the PR merges, so the choice is the user's — ask. Leaving
it off is always safe; the code lands and production is untouched, and it can be
deployed later with Actions → "Deploy Edge Functions" → Run workflow.

`.github/workflows/deploy-decision.yml` reports what a merge will do and fails
only on the two contradictions: both labels at once, and `deploy:yes` on a fork
PR (GitHub withholds secrets from fork runs, so that deploy could not run). Its
check is named **"Deploy decision"** — the job name, not the workflow name — if
you want it as a required status check.

A change under `_shared/` fans out to every function importing it, since nothing
rebuilds on its own. To deploy by hand at any time: Actions → "Deploy Edge
Functions" → Run workflow (name functions, or `all`). The deploy is gated on the
Deno suites above — they are the only test CI this repo has.

Deploying requires the `SUPABASE_ACCESS_TOKEN` repo secret; the project ref is
derived from the existing `SUPABASE_URL` secret.

`verify_jwt` lives in `supabase/config.toml`, not in the workflow, so it travels
with the code. **A new function needs a `[functions.<name>]` block there** — the
CLI default is `verify_jwt = true`, which makes the gateway reject Clerk JWTs
before the handler runs, so every call 401s.

Prefer this over deploying from a laptop. The deployed `ai-coach` silently drifted
two commits behind `main` that way, which meant an unrelated refactor shipped
alongside the next fix.

When reporting eval results, say which mode was used — a latency number must
never be quoted from a CLI run.

## Publishing app updates (OTA)

`.github/workflows/ota-update.yml` type-checks every app PR (`npx tsc --noEmit -p tsconfig.app.json`, the bundle only)
and publishes an EAS Update to the `production` channel when app code lands on
main. It needs an `EXPO_TOKEN` repo secret (without it the job stays green and
publishes nothing). It refuses a native change since the oldest finished
production store build of the current app version (that needs a store build), holds back a push that also changes
`supabase/functions` or migrations (deploy those, then Actions -> "OTA update"
-> Run workflow), and fails when a production key is missing. The server check
compares with the commit of the last update published for this app version; when it
cannot read that commit it holds the push back, so the first update of a new app
version is always a Run workflow. Merging a change
to `.github/` or `scripts/` alone publishes nothing.

```bash
node --test scripts/ota/guard.test.mjs   # the workflow's guards: native change, server change, production keys
```

## Environment Setup

Copy `.env.local.example` to `.env.local` and fill in:
- `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` — Clerk auth key
- `EXPO_PUBLIC_SUPABASE_URL` — Supabase project URL
- `EXPO_PUBLIC_SUPABASE_ANON_KEY` — Supabase anon key

## Architecture

**Overload** is an Expo Router (file-based routing) fitness tracking app. Stack: React Native 0.79, Expo 53, Clerk auth, Supabase (PostgreSQL), Reanimated 3.

### Navigation Structure

```
app/
├── _layout.tsx          # Root: ClerkProvider + WorkoutProvider wrapping everything
├── index.tsx            # Redirect: signed-in → /(app), signed-out → /(auth)
├── (auth)/              # Sign-in screens, only accessible when signed out
├── (app)/               # Main tab group, protected by Clerk
│   ├── _layout.tsx      # Custom bottom tab bar + mini workout bar + start-workout modal
│   ├── index.tsx        # Dashboard
│   ├── routines.tsx     # Routine management
│   ├── history.tsx      # Workout history
│   ├── analytics.tsx    # Charts & stats
│   └── profile.tsx      # User profile
└── workout/[id].tsx     # Full-screen workout tracking modal
```

### State Management

Workout state is managed via a single React Context in `hooks/useWorkout.tsx`. It tracks the active workout (ID, routine name, exercises, elapsed time) and runs a `setInterval` timer while a workout is active. No Redux or Zustand — context only.

### Auth Flow

Clerk manages authentication. JWTs are cached in Expo SecureStore (native Keychain/Keystore) via a custom adapter in `lib/supabase.ts`. The root `_layout.tsx` uses `useAuth()` to redirect between `(auth)` and `(app)` groups.

### Database

Supabase (PostgreSQL) with 6 tables: `user_profiles`, `exercises`, `routines`, `routine_exercises`, `workouts`, `workout_sets`. Schema + 50+ seeded exercises in `supabase/schema.sql`. Users are linked via `clerk_user_id`.

### Design System

All design tokens live in `constants/theme.ts`: colors (black and white surfaces, the neon lime is gone; one accent, `C.accent` (`C.accentGradient` is the same colour a little deeper, never a blend of two hues; `C.hero` is the two-stop surface behind the top of the dashboard), marks the single main thing on a screen: the start button, today's session, a progress line; other colour is for data), spacing scale, font sizes, border radii, and shadow presets. The app has a dark and a light theme (`ThemeProvider` / `useTheme()` in `hooks/useTheme.tsx`), and it starts in dark. A third theme, `volt` (`VoltPalette`), is a choice in Profile's theme switch: dark screens, an electric blue sky on every screen, and lime only for each screen's one main button. So a main button (Start, Save, Finish, a paywall or sheet button) reads `C.accent`; chips, tabs, switches and small fills read `C.primary`, which stays white in Volt. In Dark and Light the two are the same colour. Onboarding is not themed for Volt. Read colors from the `C` object that `useTheme()` returns. That includes the main action colour: use `C.primary` / `C.primaryFg`, not `Colors.primary`, because the two themes differ (white on dark, near-black on light). Do not hard-code one theme's tokens: `Colors.light.muted`, for example, shows a light fill in the default dark UI. Draw every icon with `<Icon name size color />` from `components/ui/Icon.tsx` (Lucide line icons; Feather's names still work, plus gym and food ones such as `dumbbell`, `utensils`, `flame`, `footprints`). Do not import `Feather` or another icon set in a screen: `Icon` gives one family, snaps the size to one scale (10, 12, 14, 16, 18, 20, 24, 28, 32, 40) and keeps the line weight even. A new icon needs one import and one line in `ICONS` there. Brand logos (Apple, Instagram, YouTube) and the three solid glyphs on the dashboard's main tiles (`components/ui/SolidGlyph.tsx`) are the only exceptions. The app's icon scale is deliberately compact: inline/row icons match the surrounding text size (12–16px, e.g. 12px glyphs inside the 24x24 `rowIcon` tiles); reserve 24px+ for standalone icons such as tab bar items or empty states.

### Page shape

Every screen has one shape: a sky on top, and a rounded sheet below it.

- The sky is `<HeroWash />` (`components/ui/HeroWash.tsx`), the first child of the root `SafeAreaView`. It paints `C.heroWash` over the full screen. The title and the one main thing of the screen sit on the sky.
- The rest of the page sits on `<PageSheet>` (`components/ui/PageSheet.tsx`): the plain screen colour (`C.background`), round top corners, solid cards. Use `fill` when the sheet is in a scroll view and its content can be short.
- A screen with no sheet (paywall, sign-in, invite, refer, connect, a loading view) uses `<HeroWash fade />`: the sky fades into `C.background` at the foot, so no hard grey band shows.
- The dashboard paints its own sky from `C.hero`. Keep `C.hero` equal to the first two stops of `C.heroWash` in each theme, so all screens share one sky.
- One tone: the dashboard is bold (big type, the spinning body). All other screens are calm: no second accent, no loud fills.
- On a tab screen, read the top gap from `useSafeAreaInsets().top` and set it as `paddingTop` with `edges={[]}`. `SafeAreaView edges={['top']}` gives 0 on the first frame of a tab, and the title then draws under the clock.
- Check a new screen in the light theme too. A fixed white or black (for example a button fill next to `C.primaryFg` text) can hide the words in one theme.

### Every phone

Many Android phones (Realme, Redmi, Galaxy A) are 360 px wide, and many people set big text. A screen that is right on a 402 px iPhone can break there. So:

- Check new UI at 360 px wide with text at 1.0 and 1.3. On the emulator (1280 px screen): `adb shell wm density 569` and `adb shell settings put system font_scale 1.3`; `wm density reset` after.
- Do not write down a column width as a fact. Take it from `useWindowDimensions()` or let flex do it.
- A label in a tight place (a tile, a button in a shared row) gets a `maxFontSizeMultiplier`. Text that people read (tips, steps, chat) wraps and grows freely.
- An icon at the end of text that can wrap goes inside the `<Text>`, after a no-break space.
- A bottom sheet slides with `<SheetSlide>` (`components/ui/SheetSlide.tsx`), or `useSheetSlide` when it lifts above the keyboard, or `useNativeSheet` when it has much to draw (video clips, long lists: keep them out until `slid`). Never put `entering` on the sheet itself: when late content makes it taller, its end goes below the screen.

### Units

Every stored number is metric (kg, cm, m, g). What a person reads and types follows five units: `lift`, `body`, `length`, `distance`, `food`.

- `lib/unitPrefs.ts` holds the rules: the default for each country (the time zone wins over the phone's region), and every conversion. A phone that used the app before this keeps the units it had.
- In a component, read `useUnits()` from `@/hooks/useBasicInfo`. A pure `lib/` function takes the unit as a required argument, so the type check finds a screen that forgot it. Put the units in the `useMemo` deps.
- Never write "kg", "cm", "km" or "g" next to a number by hand. Use `weightText`, `liftInput` / `parseLift`, `distanceTextIn` / `parseDistance`, `heightText`, `formatServing`. Macros stay in grams.
- Where a person types a number, put `<UnitSwitch kind surface />` (`components/ui/UnitSwitch.tsx`) beside it. A tap changes the whole app.
- `parseLift(text, unit, known)`: pass the weights the box was filled from. 60 kg reads 132.3 lbs, and saved untouched it must stay 60 kg.
- Sentences from the server (cards, plan lines) are written in kg. Show them through `textInUnits`. Drona's live chat needs no change: the server tells Drona the person's units (`supabase/functions/ai-coach/userUnits.ts`, from `user_profiles.unit_prefs`).

### Languages

Seven: English, German, Spanish, French, Italian, Portuguese (Brazil) and Dutch (`lib/i18n.ts`, words in `lib/i18n/de.ts`, `es.ts`, `fr.ts`, `it.ts`, `pt.ts`, `nl.ts`). Only English is for everyone: `LIVE` in `lib/i18nStart.ts` has only `en`, and a language goes in there after a native speaker has read it. A development build follows the phone's language, or `EXPO_PUBLIC_LANG=es npx expo start` (`es-MX` for a region). Dates and "1,5" or "1.5" follow the phone's region too.

- The language is set once, when the app starts (`lib/i18nStart.ts`, the first import in `index.js`). A new phone language shows after a restart.
- Every text a person reads goes in `tr('English sentence')`. The English sentence is the key. Then add it to all six files in `lib/i18n/` and run `node scripts/i18n/check.mjs`.
- Write whole sentences with values: `tr('{n} sets left', { n })`, never `` `${n} ${tr('sets left')}` ``. Other languages put words in another order. One and many are two sentences.
- A word that is saved, compared or sent to Drona (a muscle, a goal, a list label) stays English. Translate it where it is shown: `tr(value)`, `trMuscle(name)`. Add such words to `SHOWN` in `de.ts` (the list for all languages).
- One English word, two meanings: `tr('Back||side')`. English shows only the part before `||`.
- `lc(label)` instead of `.toLowerCase()` (German nouns keep their capital), `dec(text)` for a shown decimal, `locale()` in `toLocaleString`. Never `dec` in a box a person types in; a typed comma is a point.
- A file in `supabase/functions/_shared` stays English: the server and Drona read it. If the app shows its words, say them again in the app's own copy (`lib/phaseMetrics.ts`, `lib/activityGoals.ts`), with the shared text unchanged for English.
- German and French are about a third longer than English: check a new screen in German at 360 px.
- "Yes, build it" is understood in each language by `lib/coachAffirm.ts`. A new language needs its words there, and in `supabase/functions/ai-coach/userLanguage.ts`.
- Still English: exercise names and steps, food names, push messages, the cards the server writes, the Swift and Kotlin widgets, the iOS permission texts, the welcome film.

### XP/Leveling

`lib/xp.ts` implements a 50-level progression system (extended from 11 so every `TITLE_TIERS` title, up to Legend at level 50, is reachable). Levels 1-11 are frozen: the thresholds apply to a stored `user_profiles.xp`, so editing an early one re-levels every existing account. XP formula: `(sets × 2) + (volume / 100)`. Covered by `lib/xp.test.ts` (`deno test lib/xp.test.ts`).

### iPhone widgets and the live workout card

SwiftUI code in `targets/widget` (built by `@bacons/apple-targets`; iOS 17+), fed by the native module `modules/glance`. A change to either needs a store build, not an OTA; a change to what they say (`lib/widgetData.ts`, `lib/workoutGlance.ts`) goes by OTA.

- The app writes one JSON into the App Group store (`lib/glance.ts` `updateWidgets`). The dashboard sends today's session and food, the Nutrition screen sends food. Colours are a copy of the app themes in `targets/widget/Theme.swift`: change both.
- `components/workout/WorkoutGlance.tsx` (mounted at the root) keeps the live card in step with the workout. A card button runs in the app's process (`targets/widget/_shared/WorkoutIntents.swift`): it changes the card at once, saves the action, and waits for JavaScript to do it. With the workout screen open, the screen's own handlers do it (`handleCardAction`); else `runAlone` does.
- The food widgets log food with the app closed: a mic and Undo. `targets/widget/_shared/FoodIntents.swift` changes the widget at once and saves the tap; `components/nutrition/FoodGlance.tsx` (at the root) writes the diary and sends the true numbers back. The tap's id is the id of the send, so it logs once.
- The widget's mic is an `AudioRecordingIntent` (iOS 18+). It needs the `audio` background mode in `app.json` and a Live Activity while it records (`targets/widget/FoodVoiceActivity.swift`). From the background, iOS starts only a mic that shares the sound (`.playAndRecord` + `.mixWithOthers`); it refuses `.record` (error 560557684), and the simulator does not show this, so try a mic change on a real iPhone. Before the person allowed the mic, or on iOS 17, the button opens `/nutrition?focus=mic`. A widget cannot show a camera or a text box, so the camera button opens `/nutrition?focus=camera`.
- iOS is sure to redraw a widget only when a button's `perform()` returns; a redraw asked for later from the background can come minutes late. So the mic's `perform()` waits until the food is in (25 s at most), the JS sends the note and the new kcal in one write (`withAdded`), and the mic is a `Toggle`, which iOS flips on the tap itself. A tap on "Stop" never starts the mic (`TalkFoodIntent.stop`): it may be an old picture. The mic closes by `MicEnd.swift`, a copy of `lib/micEnd.ts`: change both.
- That `audio` mode covers the whole app: iOS no longer freezes us in the background while a mic or a voice runs. App Review was told that only the widget's mic uses it. So anything that listens or talks must stop when `AppState` becomes `background` (see `components/voice`).
- A button names the set it is for (`setKey`), so a late or double tap never logs twice.
- iOS can redraw the card a minute after a rest ends. So a rest shows the next set's own buttons the whole time (`LiveCard.step`): nothing on the card may wait for 0:00. The ✓ ignores a second tap for 3 seconds, because the next set's ✓ stands in the same place.
- On a dim (always-on) screen iOS writes a running clock as "1:--". So the card reads `isLuminanceReduced` and says "until 11:32" there.
- The end of a rest is also a notification (`restOverNote`, `setRestOver` in `lib/notifications.ts`), for a locked phone. Only with permission already given, off with "Rest ending heads-up" in the workout settings, and never shown while the app is open.
- `components/widgets/WidgetGuide.tsx` (mounted in `app/(app)/_layout.tsx`) shows people our three widgets and how to add one, in the theme they picked. It comes on the second food day, after the answer to Drona's notification question (`lib/pushRegistration.ts`). `lib/widgetGuide.ts` says when and what; the row "Home Screen widget" in Profile opens it again. On iOS 18+ the person holds the app's icon and picks a shape: iOS then uses the **first** widget in `OverloadWidgets.swift`, so `FuelWidget` must stay first.
- `WidgetPicture.tsx` is a copy of the wide food, wide workout and large widgets in React Native: change it with `targets/widget` and `Theme.swift`. Its body comes from `assets/widget-guide` (`scripts/body-hologram/guide-parts.py`).
- `WorkoutActivityAttributes` lives in two Swift files that must stay the same (`lib/glanceAttributes.test.ts`).

### Android widgets and the live workout card

The same five widgets and the same card, in Kotlin: `modules/glance/android`. Read `modules/glance/README.md` before a change. It is native code, so it needs a store build.

- What they say comes from the same TypeScript as on the iPhone. Their look is a copy: a design change in `targets/widget` also goes into `WidgetArt.kt` and `Palette.kt`, and the other way round.
- With the app closed, a button runs `lib/glanceTask.ts` with no screen (`index.js` registers it). With the app alive, `WorkoutGlance` and `FoodGlance` do the press.
- Play Console must declare the microphone foreground service (the widget's mic).

### Path Aliases

`@/*` maps to the repo root (configured in `tsconfig.json`). Use `@/lib/...`, `@/constants/...`, etc. for imports.

### Key Conventions

- Animations use Reanimated 3 (`withSpring`, `withTiming`, `FadeIn`, `SlideInDown`). The Reanimated babel plugin is required and configured in `babel.config.js`.
- Typed routes are enabled (`experiments.typedRoutes: true` in `app.json`), so route strings are type-checked.
- An on/off switch is `<Toggle value onChange label />` (`components/ui/Toggle.tsx`), not React Native's `Switch`: iOS 26 keeps that one's knob white, so in the dark theme "on" is one white pill.
- Import `useFocusEffect` and `useNavigation` from `@/hooks/useFocusEffect`, never from `expo-router`: expo-router's own redraw the whole screen on every tab switch, also a hidden one. A screen that shows something about today calls `useFocusDay()`. On a main tab, read a link value with `<RouteParam>` (`components/ui/RouteParam.tsx`), not `useLocalSearchParams`, and ask "am I in front?" in a small child, not in the screen: both redraw on every switch too.
- Never keep a running number (a timer, a stopwatch) in `useState` of a screen or in a context. Put it in a `createClock()` (`lib/clock.ts`) and show it with `<ClockText>` (`components/workout/ClockText.tsx`).
- `components/ui/` holds the shared parts (`Icon`, `HeroWash`, `PageSheet`, `Portal`, `Toast`, and more). Look there before you build a new one.
