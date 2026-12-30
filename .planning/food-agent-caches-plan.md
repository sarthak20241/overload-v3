# Food agent: user cache, Precise cache, and questions about the card

Status: PART 1 CODED (2026-12-24), not live. Part 1 = changes 1, 2, 7, 8, 9, 10
and the Starbucks label fix (11). Real model (Haiku, API credit, about $0.14):
77 of 81 (25 cases x 3, the bread case x 6), 40 of 40 on
whose weight it is (8 cases x 5). See "What the runs of
2026-12-24 showed".
Changes 3 to 6 (the lists) are not started. Follows `food-one-agent-plan.md`.

## Goal

The agent sees the best few matches from the user cache and the Precise cache,
knows what each list is, and prefers the person's own food. It never gets a
whole cache. A question about a number on the card is not taken as an order.

## What happens today (checked in code and live data, 2026-12-23)

- The one agent has no extract step. Code cuts the message into pieces
  (`cutMessage`) and searches before the one model call.
- **User cache: already shown**, up to 12 foods (`relevantOwnFoods`). It is a
  whole-word match, so typos miss. Empty places are filled with the most logged
  foods. The list does not say when a food was logged, or if its numbers were
  typed, read off a label, or guessed. Since the switch, 81 of 185 lines the
  agent wrote used an own food.
- **Precise cache: never read** by the agent. `find_label` still writes to it.
  0 hits since the switch. 201 rows, 78 of them copied to the catalog.
- `precise_cache_candidates` (fuzzy name + alias search) exists and took 11 ms
  inside the database for one query, with no embedding.
- That fuzzy search is loose. On live pieces it found "sainsburys pepperoni
  pizza" (0.86) and "alpino coffee protein oats" (1.00), but also gave
  "chai" -> "chana" (0.38) and "milk" -> "milk cake" (0.50). So rows are shown as
  candidates, and the agent decides. A score alone must never pick a food.

## The "2 anjeer 200 cals??" fault

Three faults in a row:

1. **The 200 was ours.** The first message had no calories in it. The list said
   "usual 2 piece (40 g)". The agent wrote 80 g for 2 pieces. The app had no
   weight for one piece, because the row with the most trusted numbers was
   logged in grams, so it used the agent's 80 g: 200 kcal, not the usual 100.
2. **The agent did see the point.** Its first answer was "Your 2 anjeer are
   about 50 cal, not 200". (50 was also not the person's usual 100.)
3. **Our check overruled it.** `checkLines` found "200 cals" in the text and
   said: "They typed 200 kcal, and no line has it. Their numbers win: use source
   user_typed". The agent obeyed and put 200 back.

## Changes

### 1. A question about the card is not an order (`foodOne.ts`)

- `checkLines`: no typed-calories warning when the number is one the card
  already showed before this message (that line's kcal, or the card's total,
  same 2% tolerance). The person is quoting our number, not giving one.
- For any other typed number, the warning becomes a hint: "200 kcal is in their
  message and no line has it. If they GAVE that number, use it. If they question
  it, keep your answer."
- Prompt: a doubt about a number on the card ("200??", "that much?", "seems
  high") means: check that line against their own food and its amount. Fix it if
  it is wrong and say what was wrong, or say why it is right. Never answer "you
  typed it" for a number the app gave.
- `openingOne`: mark which card numbers came from the app and which from the
  person, when the line's source tells us.

### 2. The right weight for one piece (`foodWarmMemory.ts`, `foodOne.ts`)

- When any recent line of the food has the same unit, work out the weight of
  one ("2 piece, 40 g" -> "1 piece = 20 g") and show it.
- The agent's weight goes on the line. Code uses the usual piece only when the
  agent gives no weight. No code reads the message to find whose weight it is
  (it did for a day; see the runs below).

### 3. User cache: better search, more facts (`relevantOwnFoods`, `ownFoodLine`)

- For each piece, the top 3 own foods by fuzzy score (`nameSimilarity`, as
  `shortlist` uses it) on names and confirmed aliases. All in memory, no new
  database read.
- Then at most 4 of the most logged foods, so "my usual" still works.
- Each line also says when it was last logged and where its numbers come from:
  typed by them, a label, a catalog row, or a guess.

### 4. Precise cache: a new list, "P" rows (`foodOne.ts`, `foodBar.ts`, `index.ts`)

- New dep `searchPrecise(piece)`: `precise_cache_candidates` with the service
  role, no embedding, top 2 per piece. It shares the 400 ms cap: a slow search
  is left out and counted.
- A line can name a P row; code copies its numbers, serving, site and
  `verified`, as it does for a label.
- Search AGAIN in `lookup_food`, with the agent's own clean name and brand.
  This helps when the message is one long sentence or has a typo.
- `lookup_food` with web true: an exact key or alias hit returns that row and
  skips the web. A near match is returned beside the web read, never in place of
  it, so a wrong near match cannot block the right label.

Bad rows must not reach the agent (checked 2026-12-23, 203 rows, 98 verified):
the Starbucks row is saved at 277.5 kcal per 100 g. It is the middle of two blog
numbers (165 and 390) that look like whole-cup totals, read as "per 100 g". The
Burger King fries row says 83.9 kcal, but its macros add up to 352.

- 4 rows have calories that do not fit their macros; none is verified. One
  (psyllium husk) is fibre and fine. Do not list an unverified row that does not
  fit, unless fibre explains it.
- `findLabel`: when two sources differ this much, do not take the middle and do
  not save it. Treat a cup or serving total as a serving, not as 100 g.
  (Cost, accepted: one of the two may be right, and it is lost too. The line is
  then an estimate. With three or more sources the middle one is kept, if it
  fits its macros.)
- Repair or remove the Starbucks and Burger King rows (needs the owner's yes: it
  changes live data).

### 5. Tell the agent what each list is

One short block in the system prompt (cached, same for everyone):

> - O, their own foods: what THIS person logged before, with their numbers and
>   usual amount. It holds how they make or buy it.
> - P, foods checked online before: numbers read off web pages for any user. Good
>   for brands and restaurants. It does not know how this person cooks.
> - C, the shared food catalog: a rough text search.
>
> When an O row and a P row are both the food they named, use O: their chole
> bhature is not the one from a website. Use P or a label instead when the O
> row's numbers are a guess and the food is a branded product, or when their
> words name a different brand, size or version than the O row.

It is guidance. No code replaces the agent's pick.

### 6. Record the choice

- `one_context`: the O and P rows shown, with scores. The pick is already in
  the agent's turn (its `ref`).
- `food_one` usage row: `precise_rows`, `precise_late`, and web reads skipped.

Then "which food did it pick, and what else could it see" has an answer.

### 7. The same food two times on one card

Found in 30 days of food box logs (kept 30 days), 2026-12-23:

- 4 cards had one food two times under two spellings: "Moong dal khichdi" +
  "moong daal khichdi" (12-11 and 12-16), "Aloo bhujia" + "aaloo bhujiya" (12-12),
  "skyr slurp" + "skyr slur" (12-19). All 4 were on the OLD path, and the second
  line was 0 kcal each time.
- Cause: the AI corrected the spelling. Code compared names, did not find the
  typed spelling, thought the food was lost, and put it back.
- Fixed in the old path by e0d66fdf (2026-12-20). None found since then, but
  that is only about 3 days of logs.
- Another cause: "45 gram 2 roti" became two Roti lines (12-19).
- Not the AI: on 2026-12-09 a whole 8-food meal was saved two times, 5.6 s
  apart, `logged_via` manual. Not traced yet. Look at double taps and retries.

Done in part 1, with no Jev (owner: simpler, and the same food in two meals is
right): a prompt rule ("The same food in another meal, or eaten again, is a new
line. A new spelling or a correction of a line is a change to that line"), each
card line shows its meal, and code joins a re-added food into its line only within
the same meal (`joinAgain`).

### 8. Every number the person gives wins

- Today the prompt says it ("Numbers they typed win"). The code check looks for
  calories only (a text pattern, not Jev). Protein, carbs, fat and fiber have no
  check. A typed fiber value is dropped: `buildLine` sets `fiber_g: null` for
  typed lines.
- Prompt: any number they GIVE for a food (calories, protein, carbs, fat, fiber)
  beats a label, a cache row and an estimate. Keep it exactly. Take the missing
  ones from the matching row if there is one, else estimate them. A number they
  doubt is not a number they give (change 1).
- Tool: a line can carry `fiber_g`, and a row line can carry typed values that
  replace only those fields.
- Check: the same soft hint as change 1, for protein, carbs, fat and fiber.

### 9. Only the same product, in every step (owner, 2026-12-23)

Checked every place a catalog row can get in. "Similar" is not "same": Country
Delight LOW FAT milk is not Country Delight cow milk.

| Step | Today | Gap |
|---|---|---|
| Catalog hints before the call | Prompt says same food, form, brand | Late on 53 of 81 messages since 12-20 (400 ms cap), so often no rows |
| `lookup_food` | "Use a row only when it is the same food" | Does not say same version (low fat, zero, dark) |
| `buildLines` (row -> card line) | Copies the row; `said_name` keeps their words | Nothing compares the two names |
| `checkLines` | Checks numbers only | Never asks "is this the same product?" |
| Own foods | Prefer O | A wrong row picked once is saved, then offered as "their own" |

Real picks: "1 cup spirite" -> "Sprite Summer" (9 kcal per 100 ml; the normal
Sprite rows in the catalog are about 40), so the card said 22.5 kcal, not about 100.
"terrys chocolate orange" -> the DARK one. For your milk, the catalog has the right
row ("Low Fat Cow Milk", Country Delight).

Change:
- Prompt + `lookup_food` note, one sentence: the row must be the same product AND
  version (fat level, flavour, sugar free, size when it changes the numbers). A
  row that adds or drops such a word is another product. No such row: look it up
  or estimate.
- When a row's name differs from their words, the app returns both names to the
  agent once: "They said X, the row is Y. Same product?" The agent decides. Skip
  it for plain synonyms already confirmed (aliases). Measure the extra calls: a
  plain log must stay one call.
- An own food whose numbers came from a catalog row shows that row's name.
- Hints that come late: find out why (53 of 81) before anything is added to that wait.

### 10. Doubt, and no usual amount (owner, 2026-12-23)

Real case, 2026-12-23: a web label gave a tall Starbucks latte 985 kcal. "too
off" -> the agent guessed, said "about 150" but wrote 426 on the card, and told the
person to check the Starbucks site themselves.

Order when a number on the card is doubted:
1. Their usual amount, if there is one.
2. None, and it has a brand or is from a restaurant: look it up online, in
   every mode. A doubt counts as asking for a lookup. Do not use the source they
   just doubted again.
3. None, and it is a plain or home food: estimate again, amount first.
4. Say what changed, and where the new number is from. Never send the person to
   look it up. The number in the words must be the number on the card (check: a
   kcal in `say` that is not the edited line's or the total is sent back once).

### 11. The Starbucks label

The search found the right number on three pages (Tall = 240 kcal, 23 g protein).
Our reader dropped all three: no grams for the cup, no "per" words, or the page
for another size. The backup search gave two blogs, 165 and 390 "per 100". The
code took the middle, 277.5, times 355 g = 985 kcal, and saved it for everybody.

- `servingSize` (`exaLookup.ts`): a cup size in fl oz, ml or oz is a weight. A
  Starbucks Short, Tall or Grande has one known size (Venti has two: not used).
- `badLabel` (`parseMeal.ts`): a label is not used and not saved when its only two
  sources are more than 2x apart, or its kcal do not fit its macros (fibre,
  alcohol and sugar-free foods excepted). Of the 203 saved rows it refuses 3:
  this one, Burger King peri peri fries, Amul skimmed milk.
- Still to do, needs the owner's yes: remove those 3 rows from `precise_cache`.

### Found, not fixed: late catalog hints

53 of 81 messages lost some hints. The wait is 400 ms; the search took 170 ms for
"sattu roti" and 500 ms for an 8-word name (measured in the database).

### Not in this plan

- Jev does not come back as the picker. It stays as it is elsewhere.
- Jev's intent guess still runs on each message and the agent does not read it.
  The backup path needs it. Starting it only when the agent fails would save the
  call, but slow the backup path. Decide apart from this.

## Tests (each must fail on today's code first)

- "2 anjeer 200 cals??" on a card we filled with 200: no typed-calories warning.
- "protein bar 250 kcal" with no card: still warned, still honoured.
- "make it 300 cal" on a card that shows 200: still honoured.
- Own food logged as "2 piece, 40 g" and later in grams: 2 pieces = 40 g.
- A typo finds the own food; an unrelated food is not listed as a match.
- An O and a P row for one dish are both shown, O first.
- An exact Precise hit in `lookup_food` makes no web call; a near hit still does.
- Two spellings of one food on a card: warned. Whole egg + egg white: not warned.
- "protein bar, 20 g protein": 20 g stays, the rest is filled in.
- A typed fiber value is on the line.
- "spirite" with only "Sprite Summer" listed: asked once if it is the same product.
- A doubted restaurant item with no usual amount: looked up online, not guessed.
- "about 150" in the words and 426 on the line: sent back once.
- A Precise search that fails or is late: the log goes on without it.

## Real-model check (needs the owner's yes: it uses API credit)

Add to `scripts/food-one-eval/run.mts`, run with `REPEAT=3`, before and after:

- the anjeer thread, and two other doubts ("that much?", "seems high")
- chole bhature in both O and P -> O
- a branded food with a guessed O row and a label P row -> P
- "chai" with "chana" in the P list -> not chana
- a plain log -> still one call

Go live only if every old case still passes, the new cases pass 3 of 3, and a
plain log is still one call.

## Order

1. Changes 1, 2, 7, 8, 9, 10, 11. Coded. The new checks replayed on 27 real row
   picks of 12-20 to 12-23 ask 2 times, both on true mistakes (Sprite Summer,
   Terry's Dark). Eval cases are in `scripts/food-one-eval/run.mts`.
2. Changes 3 to 6: the two lists.
3. The double save of 2026-12-09, and the wrong saved rows.

## What to expect

- **More consistent:** yes. The same food gets the same saved numbers, not a new
  guess or a new web read.
- **More robust:** yes for typos and for doubts about a number.
- **More accurate:** likely, not proven. A wrong saved number is repeated too.
  Showing where the numbers come from is the guard for that.
- **Cost:** a longer prompt on each log, fewer repeat web reads. Not measured.

## What the runs of 2026-12-24 showed

**Whose weight is it: the missing fact was the fault, not the model.**
"2 anjeer" with the old list (their usual row logged as 50 g, no piece weight):
wrong 6 of 6 (100 g). With "1 piece = 20 g" in the list: right 40 of 40, also
"2 anjeer and 60 g rice", the same in Hinglish, "2 anjeer (60 g)" and "1 scoop
whey, 30 g protein". The code that matched words to weights fixed a problem that
other code made, so it is gone.
(40 of 40 counts the weights. "1 scoop whey, 30 g protein" needed a second call for
the protein 2 times in 5; since then the eval fails a second call here too.)

**Two misses that part 1 brought, both gone in the test.** Neither put a wrong
number on the card. The first try to fix them (the "When sources differ" line taken
out, the `fiber_g` box taken out) was undone: the Starbucks doubt was then looked up
only 4 of 13 times. Second try, three small changes to the text the model reads:

| Change | Case | Before | After |
|---|---|---|---|
| "then a label, then a catalog row" (was "a label or a catalog row") | Precise looks up "2 slices britannia brown bread" | 5 of 10 | 16 of 16 |
| No `fiber_g` box on a line; fiber they gave goes in `typed` | "protein bar 250 kcal 20g protein" in one call | 4 of 9 | 16 of 16 |
| Quick says its two lookup cases in one sentence | "i think the Starbucks coffee is too off" is looked up | 10 of 10 | 16 of 16 |

- The old Quick line also gave 10 of 10 today, so nothing shows that the new one is
  better. It is kept because it says one thing, and it did no harm.
- After: 10 runs of each change apart, and 6 with all three together.
- Price of the second change: "protein bar 50 g, 20 g protein and 11 g fiber" needed
  a second call 6 of 6 times. The numbers were right. Fiber in words is rare.
- All 34 messages once, all three changes in: 33 passed. The miss: "1 cup spirite"
  came out at 69.6 kcal, just under the range of 70 to 125. It is plain Sprite, with
  a low sugar guess.
- The pretend web of the eval has no bread. Whether the real web gives the weight of
  a slice is not tested.
