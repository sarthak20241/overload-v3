# Food box: one agent with tools

Decided 2026-12-20 with the owner. Built the same day, behind the server switch
`FOOD_ONE_AGENT` (off, set nowhere). What is built and measured: "Build status" below.

## Why

Three wrong logs from real users on 2026-12-19 and 2026-12-20 started this.

1. "300 gram guava" was logged as 69 kcal. That is the number for 100 g. The
   model recalled the fact and did the multiplication in one breath, and got
   the multiplication wrong. Our code trusted the total.
2. A typed fix on an open card ("... skyr slur") gave two lines: the right
   one (110 kcal) and a second one with 0 kcal. A repair step in code did not
   see that the renamed line was the same food, and "restored" it from a
   catalog row that had no numbers.
3. "200 gram cooked chicken" gave 62 g protein. Not a fault: the model took
   boneless breast. But the card did not say so.

The owner's rules that came out of the talk:

- The model gets tools and chooses which to call. Code does not change the
  model's numbers in secret.
- A simple log must stay as fast as Quick is now. A message that asks for
  more may take longer.
- The mode is a rule the model reads, not a different code path.
- A check that finds a problem tells the model. The model corrects or confirms.

## Today (measured, last 14 days of `food_bar_traces`)

| Path | Who gives the numbers | Share | Average time |
|---|---|---|---|
| Quick, first message | One Haiku call, from memory, no tools | 46% | 2.6 s |
| Auto, first message | Same call; code looks up branded lines | 5% (new) | 3.3 s |
| Precise, first message | Call 1 names foods, code searches, call 2 picks | 18% | 8.8 s |
| Second message, card open | The old Thorough path, then repair steps | 10% | 5.7 s |
| Food agent | A tool loop; every number comes from the parser | 8% | 5 to 9 s |

Problems:

- Quick has no tools and no way to check itself.
- Code decides what to look up. The model cannot say "I am not sure".
- The second message runs a different path, so one card mixes guesses and
  catalog rows for the same kind of food.
- `parseMeal.ts` is 9,085 lines. Many repair steps, each from one old fault,
  now collide.
- The box cannot ask a question. An unclear food gets a refusal.
- 45% of saved lines are guesses. People changed about 20% of lines by hand.

Search timings, measured inside the database on real queries:

- Text search (`search_foods_ranked_with_servings`): 41 ms average, 71 ms p90
  **as the database admin**. Corrected 2026-12-20: as an app user it is a flat
  210 to 240 ms on every query (20 foods measured), because the row rules on
  `foods` run on every row. The app always searches as the user. So the hints
  cost a plain log about a quarter of a second, not 40 ms. The new path stops
  waiting at 400 ms (`FOOD_ONE_CONTEXT_MS`).
  **Corrected again the same day, from the first live logs:** the real cost as
  an app user is 400 ms and more (the app's own calls average 553 ms), so the
  hints missed the wait 3 times in 3. The hints now search as the server and
  show only rows with no owner: mostly under 100 ms ("milk" 450). No database
  change. The app's manual food search still has the slow path.
- Meaning search (`search_foods_semantic_with_servings`): 427 ms average,
  782 ms p90, plus the Voyage call before it (not timed apart).
- The raw message as the search text: rows for 11 of 120 messages. It fails.
- The message cut by code into pieces: rows for 253 of 340 pieces (74%); all
  pieces found for 56 of 120 messages. Not checked: whether the rows are the
  right food.

## The design

### On each message

1. **Code builds the context**, all at the same time, about 50 ms:
   - The person's own recent foods with their numbers. No search text needed.
   - Catalog hints. Code cuts the message at commas, new lines, "+", "&",
     " and ", " with ", takes off the leading number and unit, and runs the
     text search for each piece (8 pieces at most). The top 3 rows of each
     piece go in the prompt, marked as hints that may be the wrong food.
   - The card on screen, with the source and the stored fact of each line.
   - The thread's earlier messages, as today.
2. **One model call** reads the message, the context and the rule of the mode.
3. **The model's first action is the routing.**
   - A simple log: it calls `log_meal` at once. One call.
   - Anything more (a question, "look it up", an edit, a saved meal): it
     calls other tools first, then finishes.
   There is no router before it that decides simple or complex.
4. **`log_meal` does the arithmetic.** See "Numbers" below.
5. **Checks answer the model**, not the diary. See "Checks" below.

### The rule of each mode

Same tools in all three. One line of the prompt changes.

| Mode | Rule |
|---|---|
| Quick | Log from what you know and the context. Call lookup or other tools only when the person asks for it. |
| Auto | Guess common foods (guava, milk, rice, dal). Look up a food only when it is a brand or a restaurant item you do not know well, and no hint or own food covers it. |
| Precise | Look up every food that is not trivial. Use a label when there is one. |

Paid limits stay in code: who may use the web, and how many lookups a message
may make.

### Tools

**Always there: everything the food screen can need.**

| Tool | Job |
|---|---|
| `log_meal` | The finish: the lines of the card. |
| `lookup_food` | Meaning search in the catalog, then the web label. The model gives the name. |
| `edit_line`, `remove_lines`, `add_lines` | Change the card on screen, one line at a time. |
| `ask_user` | One short question, only when the answer changes the number much. |
| `reply` | Answer in words with no card. |
| `list_logged_meals` | Read the diary. |
| `list_saved_meals`, `save_card_as_meal`, `create_custom_meal`, `create_custom_food` | Saved meals and own foods. |
| `build_recipe` | A home dish from its parts, summed in code. |
| `copy_lines`, `restore_card` | Lines from an earlier card of the thread. |
| `recall_food`, `read_thread`, `search_threads` | What the person logged or said before. |
| `load_tools` | The door to tools outside the food screen. |

These exist today in `foodAgent.ts`, `recipe.ts`, `foodWarmMemory.ts` and
`prompt.ts`, except `lookup_food` (today `find_label` plus code searches),
`ask_user` and the new shape of `log_meal`.

**On demand: the rest of the app.** The prompt holds a short list of what
else there is, a line or two per topic, so the model knows it can ask:

- Training plan, goals and phases.
- Workouts, history and progress.
- Day and week changes (the schedule cards).
- App help and app actions.
- Body weight and other profile data.

The model calls `load_tools` with a topic. The tools and their rules arrive in
that same reply. This is the mechanism the chat already uses
(`onDemandTools.ts`: `defer_loading`, `tool_reference`, cached prefix
unchanged). Reuse it; do not write a second one.

### Numbers: the model gives facts, code multiplies

Each line of `log_meal` holds:

- The food's name, and the amount: quantity, unit, grams when known, and a
  flag when the model assumed the amount because the person gave none.
- **One fact**, in the form the model knows best:
  - per 100 g (or 100 ml): kcal, protein, carbs, fat; or
  - per piece: the same four, and the grams of one piece.
- The source: `own_food` (id), `catalog` (row id), `label` (lookup id),
  `user_typed`, or `estimate`.
- What it assumed, in `note`: for the trace only (owner, 2027-01-02). Words stand
  under a food only when we need an answer or must tell something: a brand with
  no label numbers, a word we do not know. Said plainly, never as "a guess":
  we stand by our estimate, and the card marks it as one.

Rules:

- For `own_food`, `catalog` and `label`, code copies the numbers from the
  row. The model gives the id, never the digits.
- For `estimate`, the model gives the fact. Code does fact x amount.
- The stored line keeps its fact. A later "make it 150 g" is arithmetic on
  the stored fact, so the numbers do not jump between messages.
- Numbers the person typed win over everything, as today.

The model never writes a total. The guava fault cannot happen in this shape.

### Checks: a warning goes back to the model

After `log_meal`, code runs the checks. A failed check is a tool result, in
plain words, and the model answers it in the next call:

- A line with a weight and 0 kcal.
- kcal that does not fit the macros (4, 4, 9).
- A fact outside any real food (more than 900 kcal per 100 g).
- A food in the message with no line; two lines for one food.
- A line of the open card that is gone and was not asked to go.
- A typed number that the line does not honour.

One round of warnings at most. If the model confirms, the line is served and
marked. No check rewrites a number by itself. A clean `log_meal` costs no
extra call.

### What does not change

- The app's wire format and the card it draws. Old app versions keep working.
- The photo read: it still turns a photo into words, and the words go into
  this path.
- The thread store, the user's food memory, the Precise cache.
- Limits, paywall and `user_inputs`.

## Build status (2026-12-20)

Steps 0 to 5 are built on branch `claude/agent-food-log-accuracy-39b2aa`,
behind `FOOD_ONE_AGENT` (unset = nobody). Nothing is deployed and the switch is
set nowhere.

**Not behind the switch.** Step 0 fixed today's path in `parseMeal.ts`, and
those fixes reach every user when `ai-coach` deploys: the decide step's tool
has a new required field `for_item` (Thorough, Precise, and Auto when it looks
a brand up; Quick has no decide step), `representsFood` trusts it first,
`fallbackFromResolved` is never a silent 0 kcal, and `withoutForItem` takes the
field off every result. They have unit tests.

Measured 2026-12-20 with `EVAL_VIA_CLI=1 EVAL_CONCURRENCY=6 npx tsx
scripts/parse-meal-eval/run.ts` (Claude CLI, the subscription, no API credit;
a CLI run says nothing about latency or tokens):

- All 109 messages, switch off: **105 pass**. No CLI time-outs.
- The 4 that failed, run again on this branch and on main's code: 3 of 4 on
  both. Two were CLI errors (`claude -p failed`), one is the known unsteady
  `audit-no-sugar-tea`. The one left, `accept-brand-on-formulated` (a Quest
  bar's catalog row gives 160 kcal, the case wants 170 to 230), fails the same
  way on main, so it is not from this change.
- The full run was made before the last three small fixes (the all-zero row,
  the estimate label, the name match by letters). The 16 messages with three
  or more foods, where those checks do their work, were run again on the final
  code: 16 of 16.

Not measured: latency and the one-time cold cache of the changed tool (a CLI
run cannot show them).

- `supabase/functions/ai-coach/foodOne.ts`: the context builder, the tools,
  fact x amount, the checks, the loop. `foodOneApp.ts`: the app topics.
- `foodBar.ts` `runOneMessage`: the run as the food box's own outcome, or
  null so today's path answers (a failed run, a card the app cut short).
- `index.ts`: both paths (stream and JSON) try the one agent first when the
  switch is on for the account. A photo message stays on today's path.
- Tests (scripted model, no cost): `foodOne.test.ts`, `foodOneBar.test.ts`,
  `foodOneApp.test.ts`.
- `scripts/food-one-eval/run.mts`: 18 real messages against a real model.
  `DRY=1` is free. **A real model has not seen this prompt yet**: no paid run
  was made (owner rule of 2026-12-20: no API credit without a yes).

First real-model run (2026-12-20, API, Haiku 5.5, 18 messages, $0.0072):
17 of 18 passed. Guava 300 g = 204 kcal and skyr 150 g = 95 kcal, each in one
call. Quick did not look up a brand; Auto did, and not for milk and a banana;
Precise did. Card edits moved one line. A plain log took 1.6 to 2.1 s from a
laptop (not the server's time). What it showed, and what was changed after it:

- The laptop's slow network gave that run NO catalog hints, so hints are not
  tested yet. The eval now waits 4 s for them (`HINT_MS`).
- "2 roti with ghee" took two calls: the app refused a line. The reason was
  not kept. It is kept now (`stats.refused`, trace step `one_refused`).
- "Amount is a usual serving, not one you gave" stood on lines where a count
  was given ("1 bowl dal", "a banana"). The tool text now says a count or a
  measure is an amount. Not run again yet.
- Typed calories with some macros missing took two calls (the check asked for
  the rest). The prompt now asks for them in the first call. Not run again yet.
- A note ran into the next sentence with no full stop. Fixed in code.

Second run (same day, API, 18 messages, $0.0075), now WITH catalog hints:
17 of 18 again. The model used the rows well: guava from the catalog row =
204 kcal, chicken curry and dal from rows, milk and banana from rows, and
"2 roti with ghee" and the typed-calories bar in one call each. No wrong row
of the "chicken feet" kind in 18 messages (a small sample). Faults seen, each
one time, and the rule made clearer after it (not run again yet):

- "150 g skyr" took the row of a brand (the catalog has only brand rows for
  skyr), so the card named a brand they did not say. Rule added: no brand
  named, no brand's row.
- `amount_assumed` is not steady. After the first wording change "dal chawal"
  lost its "usual serving" sentence, and "1 <brand> yogurt" still had it. The
  text now asks "whose amount is it?". One sample a case cannot show a rate:
  the next run should be REPEAT=3 on these cases.
- "also had 100 g curd" on a card: edit_line on a line that is not there, then
  add_lines (two calls). The edit_line text now says so.

Times in the second run (1.9 to 3.8 s) include the eval's long wait for hints
on a slow network. They say nothing about the server.

Third run (same day, API, 8 messages x 3, $0.0107, with hints): 7 of 24
passed. Three tries a message showed what one try hid:

- **A line was lost.** "also had 100 g curd" on a card of roti and dal: the
  model sent edit_line on the roti line with curd, 2 times of 3. Roti left the
  card. Fix: a check answers the model when edit_line turns a line into
  another food that their message does not name ("... so Roti leaves the
  card. If they had Curd as well, use add_lines"). The model may still stand
  by it. The tool texts also say which tool is for more food.
- **The model sets amount_assumed for "1 bowl dal", "1 glass milk" and
  "1 serving"** (12 of 12), not only for a food with no amount. So the fixed
  sentence "not one you gave" was false there. It is now "Serving size is a
  usual one.", which is true for both, and the tool text says what the model
  does.
- **"skyr" with no brand: 3 of 3 right** after the brand rule.
- **Their own food took two calls, 2 of 3**, and the reason was not on
  record (only refused lines were). Every reason is kept now. Not known yet.
- **Catalog hints move Quick's numbers.** "1 bowl dal" was 198 kcal with no
  hints (run 1) and 265, 348, 348 with hints: the row "Dal" is 145 kcal per
  100 g and its "1 cup" is 240 g. Names on the card also become the rows'
  names ("Milk, NFS", "Banana, raw"). Open decision: hints in Quick, or only
  in Auto and Precise. The eval can run both ways (`HINT_MS=0` = no hints).

Fourth run (same day, API, 8 messages x 3, two ways: $0.0086 with hints,
$0.0073 with none): 23 of 24 with hints, 22 of 24 with none.

- **The lost line is fixed: "also had 100 g curd" was add_lines 6 of 6**, and
  no line left the card. The tool texts did it; the check never had to speak.
- Their own food: one call, 6 of 6. Guava 300 g: 204 kcal, 6 of 6.
- 2 of 48 tries sent log_meal with no readable lines first, then sent it
  right (one extra call). The run could not say what was sent; the reason now
  says it (`lines was text, not a list` / `was missing`).

Hints against no hints, three tries each (kcal):

| Message | With hints | With no hints |
|---|---|---|
| 150 g skyr | 89 (a brand's row, 1 of 3), 90, 90 | 95, 95, 95 |
| 1 bowl dal | 290, 229, 290 | 198, 220, 180 |
| 2 roti | 240, 240, 240 | 160, 210, 200 |
| 1 glass milk | 127, 127, 127 ("Milk, NFS") | 146, 146, 155 ("Milk") |
| a banana | 122, 122, 122 ("Banana, raw") | 105, 105, 105 |
| dal (no amount) | 171, 158, 198 | 158, 158, 189 |

Read: with hints the same row comes back, so a food repeats its number, but
the card carries the row's name and, 1 time in 6 for skyr, a brand they did
not say. With no hints the names are plain and the log is faster (1.0 to
1.8 s from a laptop, one call and no search). Which numbers are nearer the
truth is NOT known: no weighed answer for these foods. Open owner decision:
catalog hints in Quick, or only in Auto and Precise.

**Decided by the owner, 2026-12-20, with this table in hand: Quick keeps the
catalog hints.** A food then repeats its number. The known costs stay: the
card carries the row's name, a brand's row can come for a plain food (seen 1
time in 6 for skyr), and the search adds its time to every plain log (about
220 ms for an app user, 400 ms at most). The one thing that would lower that
time is a search that applies the "public or mine" rule itself. Done after
the first live logs, in code (`catalogTextSearch` as the server).

Spent on the four runs: 4.1 cents.

Merged with main on 2026-12-20. Main had gained `ask_coach` (askCoach.ts):
the food box hands an app question or change to Drona's full coach, who can
offer a change card. The one agent now holds that tool when FOOD_COACH is on
(a message that is all for the coach: the coach answers the person; beside
food: its answer comes back as data and the food is still logged). The plain
read `load_app_data` is the door only when there is no coach. This wiring has
unit tests; no real model has run it.

Differences from the plan below:

- The on-demand tool is `load_app_data` with six topics (profile, nutrition,
  training, plan, recovery, notes), read from the chat's own user context. It
  is a read. The chat's action tools (change a day, save a routine) are not
  reachable from the food box.
- Not one PR per step: the steps are one change, off by default.
- The tool block is about 5,700 tokens (18 tools). It is cached.

## Build steps

Each step is its own PR. The new path sits beside the old one behind a new
server switch (proposed: `FOOD_ONE_AGENT` = off, on, or account ids). Off
means exactly today.

- **Step 0. Clean up the working tree.** Keep `for_item` (decide says which
  extracted food a line answers) and the "never 0" fallback. Remove the 30%
  code override in `lineEstimate`, the `est_kcal_per_100` field and their
  tests. These fix the old path, which stays live until step 6.
- **Step 1. The new path for a first message in Quick and Auto.** The context
  builder (own foods, catalog hints from the code cut) and `log_meal` with
  fact x amount. No other tools yet.
- **Step 2. Checks that answer the model.**
- **Step 3. `lookup_food`, and the Auto and Precise rules.**
- **Step 4. The second message.** A message on an open card goes to the same
  path with `edit_line`, `remove_lines`, `add_lines`. The old Thorough
  correction path is no longer reached with the switch on.
- **Step 5. The rest of the food tools, `ask_user`, and `load_tools`** with
  the short list of app topics.
- **Step 6. Roll out.** The owner's account, then a share of people, then
  everyone. After two clean weeks, remove the old paths and their repair
  steps, one at a time.

## Proof before a step goes on

- `scripts/parse-meal-eval` and `scripts/food-box-eval` (ADAPTER=live) pass
  with the switch on, and are no worse than with it off.
- New eval cases: a weighed plain food ("300 gram guava"), a typed fix with a
  spelling slip on an open card, a food with no amount, "look it up online"
  in Quick, an app question in the food box.
- A replay script (read only) runs real first messages of the last 30 days
  through the old and the new path and prints both cards side by side.
- Simple logs: the same time as Quick today, measured on the API, not the CLI.
- Fewer than 5% of simple logs make a second call.
- No line with a weight and 0 kcal.

After roll-out, watch: hand-edited lines (about 20% now), the same meal typed
again, lines that are guesses (45% now).

## Risks and open questions

- **Wrong catalog hints.** The code cut is rough. A wrong row once turned
  "chicken" into "Chicken feet" (catalog removed from Quick on 2026-09-15).
  The prompt says to use a row only when it is the same food, and the replay
  measures how often a hint is taken wrongly. If it is often, hints go to
  Auto and Precise only.
- **Cost.** The prompt is longer (hints, own foods, about 17 tool schemas).
  Quick costs about 0.09 cents a meal today. Not measured for the new path.
  The tool block is the same for everyone, so it can sit in the prompt cache.
- **Which model.** Quick is Haiku today; the food agent is Sonnet. Haiku with
  many tools may call one it does not need. Start with Haiku for every
  message and measure. Open: hand a hard message to Sonnet.
- **The meaning search is slow** (427 ms with an index). Not looked into yet.
- **An unknown brand.** First live logs: "prustlr oats" was read as a typo, then
  guessed with no lookup. The prompt now has a hint, not an order (owner's
  word): a strange word next to a food might be a brand, and the model may look
  it up. If it still guesses, the next step
  is a check that suggests the lookup once.
  **Built 2026-12-30** (owner: the agent judges a match itself, and a doubt goes
  to a search). Each line now says, before its source: `said` (their words),
  `doubt` (none, kind, brand, word), `nearest` (the nearest row and what differs) and
  `same_food`. These come first because `tool_choice: any` leaves Haiku no
  thinking. A line on a row carries the model's own fact too. A search is for
  what has a label: a `brand` or `word` doubt with no lookup is handed back once,
  a general dish (`kind`) takes a catalog row that is that very dish, or is
  estimated, with no search. The catalog hints are also searched under the
  catalog's own words (`otherName`: "jeera chawal" finds Jeera Rice). An estimate with a `brand` or `word` doubt says so on the card (a `kind` no longer does, 2027-01-02: it stood on a third of all lines).
  A saved food that IS the food still beats a catalog row. Eval: `match.ts`.
  `same_food` is yes, close or no. Only a yes row is used. When the model names a
  row and says close or no, its own fact stands in, in the same call (`place`); with
  no usable fact the row stays, marked unsure. The model alone judges what a food
  has in it (owner, 2026-12-30): code has no list of ingredients.
  "Tuna, not salmon" sent as an added line: code puts the tuna on the salmon's
  line (`takenBackLine`), with no second call. Only when it is plain: one card
  line fits, one new food, no "also" or "and". Else the model's call
  stands as sent: no check asks about the tool it chose (owner, 2026-12-30), since
  each question is a second call. "1 more roti" is `edit_line` to the new total. When
  the model adds the food as a line instead, code joins it into the food's line, 1 + 1 = 2
  (`joinAgain`), in the same call. What does not add up cleanly stays two lines. `log_meal` stays in the tool list with a card
  open: another list is another prompt cache. An
  estimate with a saved food that the model calls close carries it in `alternatives`, for a build
  that says `guess_swap`: one tap on the card swaps it in.
- **`ask_user` in the app.** A question can be served as a reply today. A
  better look (answer chips) would need an app change by OTA.
