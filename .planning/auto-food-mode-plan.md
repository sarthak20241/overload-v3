# Auto food mode

Status: server and app written, both switched off, 2026-12-19. See the end.

Auto picks Quick or Precise **for each food line**, not for the whole message.

## Decided by the owner

1. Plain foods take the Quick path. Branded or fixed-macro foods take the Precise path.
2. Plain foods also check the user's food memory ("user cache") and the Precise cache before an estimate, so answers are consistent.
3. A mixed message makes one card. Save waits until every line is done. No number changes after a save.
4. Free accounts get web lookups in Auto too (2026-12-19). This includes Connect accounts, because the server sees them as `free`. Precise itself stays Pro-only.

## The ladder

The first source that answers wins.

| Step | Plain line ("2 roti") | Branded line ("Yoga Bar") |
| --- | --- | --- |
| 1 | Numbers the user typed | Numbers the user typed |
| 2 | User memory, any trust level | User memory, **precise trust only** |
| 3 | Precise cache | Precise cache |
| 4 | Quick estimate | Precise lookup (own sources if `PRECISE_MATCH_MODE` is on, then web, then catalog) |
| 5 | | Quick estimate, marked as an estimate |

Why step 2 differs: an old Quick guess for "Yoga Bar" must not block the real lookup. `servesTier` already holds this rule, but `buildMemory` takes one tier for the whole parse. Auto must pass the tier of each line.

## Which lines are branded

Start with fields the Quick call (`estimate_meal`) already returns. No new field, no extra call.

- `brand` is set -> Precise path. This should include restaurant chains; the eval must confirm it.
- `brand` is null -> plain path.
- `label_applies` is not the test: it is false for a packaged food that was cooked (Maggi), and that food still has a brand.

Add a `kind` field or a Jev question only if the eval shows wrong picks.

## Server work (`supabase/functions/ai-coach`)

1. `index.ts`: accept `speed: "auto"` behind a new secret `FOOD_AUTO` (off by default). Today an unknown speed runs as Thorough, so the server must ship before the app. With the secret off, "auto" must run as Quick.
2. `parseMeal.ts`: add the `auto` mode. Extract with the Quick call, then send each line down its ladder, all in parallel.
   - A plain cache hit needs a portion. Cache rows are per 100 g. Use the typed weight, then the row's own serving, then `est_total_g`, as `memoryQuickItem` does.
   - Branded lines reuse `resolveOneItem` + `superLookupOne`, then the normal code fill / decide step, for those lines only.
   - With no branded line left to look up, there is no decide call.
3. Trust label on each line (`numbers_tier`): cache hit or Precise lookup = `precise`, estimate = `fast`. Without it, the whole card gets one tier and a guess can later look like a checked number. The SQL trigger and auto-log already read this field.
4. Streaming: today only `speed: "fast"` streams. Auto must stream too. Send a branded line with `est_kcal: null` until its number is ready.
5. Food box gates: `isPreciseRequest`, `tierSelectedOf`, the first-message gate and the later-message agent only know Quick and Precise. Decide each for Auto. Proposal: later messages go to the food agent, as in Precise.
6. Free accounts: the 402 gate in `index.ts` refuses only `speed: "super"`, so `auto` passes it. Keep that gate. The daily free cap (`FREE_PARSE_LIMIT`) counts messages, not lookups, so one message with many brands can start many web lookups. Measure the cost per free message before rollout.
7. Trace: record each line's path and source, so a wrong pick can be seen.

## App work

- `lib/parseSpeed.ts`: add `auto` (wire value `auto`). `ParseSpeedSheet.tsx`: add the option.
- `MealWaitSheet.tsx` already shows "··· kcal" for a null estimate. Add the words "checking label".
- Save stays off until the final `fill` event.

## Tests and evals

- `fastNoCatalog.test.ts` stays as it is: Quick still does no lookup. Auto gets its own test: a plain line reads the cache and never the catalog or web; only a branded line can reach the web.
- A test that a `fast` memory entry does not answer a branded line.
- A test that each line of a mixed card has its own `numbers_tier`.
- Run the same cases in Quick, Precise and Auto: all plain, all branded, mixed, "Maggi with 2 eggs", "oats in Amul milk", a chain item, a brand that is not in our catalog.
- Compare kcal error, cost and seconds. Use API credit (owner rule 2026-11-07), only the cases needed. Never quote seconds from a CLI run.
- Pass: Auto is near Quick on time and cost for plain meals, and near Precise on kcal error for branded lines.

## Risks to measure

- **Cache key misses.** The key is the exact name + preparation + brand. Quick and Precise use different prompts, so they can name one food in two ways ("dal", "arhar dal"). Count the hit rate on plain lines first.
- **Wrong form in the cache.** A row for "dal" serves everyone who types "dal". A bad row spreads. Check the most used plain rows before rollout.
- **Splitting.** The Quick prompt must split "Maggi with 2 eggs" into two lines. Not tested yet.

## Open

- **Default mode.** Proposal: ship Auto as a third option, then make it the default after the numbers look good.

## Order

1. Server path, tests, eval. `FOOD_AUTO` off.
2. Turn it on for the owner's account. Read traces.
3. App option by OTA.
4. Choose the default.

## Status, 2026-12-19: server part built, switched off

In the branch, not deployed. Secret `FOOD_AUTO` is unset, so an app that sends
`speed: "auto"` gets Quick. No app sends it yet.

Differs from the plan above:

- A follow-up in Auto (a card is on screen) runs as it does in Quick, not through
  the food agent as in Precise.
- Unconfirmed rows, and a branded row whose kcal per gram is more than 1.75x away
  from the Quick call's, go to decide. A plain food in that case keeps its estimate.
- A branded food is looked up without a preparation the user did not write
  ("maggi" came back "cooked" and found a cooked dish).

8 messages (`CASE_SET=auto`), API run, one run for Quick and Precise, last two for Auto:

| | Quick | Auto | Precise |
|---|---|---|---|
| Passed (all against the final ranges) | 5 of 8 | 6 of 8, 6 of 8 | 6 of 8 |
| Average seconds | 2.0 | 6.1, 6.5 | 8.4 |
| Plain messages, seconds | 2.3 | 2.2 to 3.8 | 8.4 to 10.7 |
| Cost a message (model + Exa, no Jev) | 0.09c | 0.8c | 1.3c |

The set is small and answers move between runs, so this says "works", not "more
accurate". The protein bar's range was corrected from the label after the first runs.
The eval never writes the Precise cache, so a repeated branded food pays again here
and would not in the app.

Open faults:

- Amul Gold milk: 71 kcal for 200 ml (half) in at least 2 of 11 Auto reads. The page says 71 per
  100 ml, so the shared page reader is the likely cause (not caught in a trace). Auto
  now marks such a line as unsure; the number is still wrong.
- A portion with no printed serving is still the model's guess (the bar at 60 g or 70 g).

## Status, 2026-12-19: app part built, hidden

`lib/parseSpeed.ts` has the `auto` mode; the mode sheet, the food search switch, the
result chip and the waiting card ("Checking label" on a brand with no number yet) show
it. It needs the PostHog flag `food-auto` = `on` (`hooks/useAutoMode.ts`); a dev build
always has it. Auto is the default (owner, 2026-12-19): where the flag
is on, everybody who did not pick Precise moves to Auto, old Quick picks included,
because a Quick pick used to be stored as nothing. Where it is off, they stay on Quick.
Modes are shown by name, with no icon, as Figma Make and
Cursor show "Auto" in their model pickers. The widget's mic still logs in Quick.

Turn on, in this order (an older server runs "auto" as Thorough):

1. Deploy `ai-coach`.
2. Set the secret `FOOD_AUTO` to the owner's account id.
3. Publish the app update.
4. Make the flag `food-auto` with variant `on`, for the owner's account only.

Not tested end to end yet: no app has talked to a server that knows Auto.
