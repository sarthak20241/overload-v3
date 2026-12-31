# How a food message is answered

The map for the cause agent. The code is the truth: if this map and the code differ, trust the code and say so in your last message.
Files are in `supabase/functions/ai-coach/` unless a path is given. The code of the day a message was answered: `git show <code>:supabase/functions/ai-coach/foodOne.ts`
(`code` is in the pack). Use it when `code` and `code_now` differ.

## The path
1. The app sends the words, the mode, the card on screen and the last turns. `index.ts` checks limits (a free account has a daily limit) and picks the path.
2. Since 2026-12-20 15:28 UTC the ONE agent answers (`foodOne.ts`; called by `foodBar.ts` runOneMessage). Its trace has a step `one_outcome`.
   Before that, and when the one agent fails: the older parse (`parseMeal.ts`), the older food agent (`foodAgent.ts`) or a reply. A photo goes to the parse too.
3. `buildContext` makes the lists BEFORE the model runs, each with a time limit:
   - Own foods, up to 12, wait 800 ms: `user_food_cache` plus 10 days of diary (`fetchMemoryEntries` in `index.ts`), merged by `buildMemory` and `recallFoods`.
     Order (`relevantOwnFoods`): all words of the food said, then some words said, then most logged. Exact words only: a typo is no hit. `ownFoodLine` writes the line.
     A food that began as our estimate ends with "saved guess", here and on a card line copied from it. Owner decision 2026-12-30: a guess the person accepted is used again as it is. So a saved guess served again is not a fault by itself. When they doubt it, the web is read (`one_check` with `saved_guess` in the trace when the model had to be reminded).
   - Saved meals, up to 20.
   - Catalog hints: the message is cut in up to 8 pieces (`cutMessage`), 3 rows each, wait 400 ms or as long as the own foods take, by spelling only (`search_foods_ranked_with_servings`).
     `one_context` in the trace says which pieces found rows and how many came late. A late one gives no rows, but still counts for the check for a food with no line, and so do pieces 9 to 24.
4. The model (Haiku) gets `FOOD_ONE_SYSTEM`, the tools, and one message (`openingOne`): day, mode line, card, lists, their words.
5. It calls a tool: `log_meal`, `add_lines`, `edit_line`, `remove_lines`, `reply`, `ask_user`, `lookup_food`, a diary or thread read, `build_recipe`, `ask_coach`. At most 7 turns, 30 s.
   It gives an amount and ONE fact (per 100 g or per piece), or names a row by its id. Code multiplies (`buildFromFact`, `readFactLine`). A shape it cannot read is refused (`one_refused`) and costs one more call.
6. `checkLines` looks for: 0 kcal, calories that do not fit the macros, a row of another version, a strange amount, a double by the same name, a piece with no line, a typed number that is on no line, words and card that differ.
   Before its source, each line of `turn_N` says `said` (their words), `doubt` (none, kind, brand, word), `nearest` and `same_food`: read them first, they say why a row was taken. `same_food` is yes, close or no. A row the model does not call yes gives way to its own fact in the same call (`one_check`, `own_fact_for`).
   What they say about a number is the model's to read: `their_number` on `edit_line` and `reply` (none, gives, questions). A line that became a whole dish names its parts in `takes_in` (on `add_lines` too, unless they only add food), and code takes them off (`one_check`, `inside_the_dish`).
   It warns ONCE (`one_check`). The model may send the same again, and then it is served. No check changes a number.
7. The person sees a card and taps to add it. Only then it goes into the diary (`meal_entries`).

## Where a number can come from
- `user_typed`: the person gave it. Right by rule.
- Own food: a copy of an older save. It is only as good as its first save (`first_save`). Origins rank user_typed, label, catalog, recipe, guess = unknown; a lower one never replaces a higher one.
- Catalog: table `foods`. The app searches it as the person: foods they made themselves (`created_by`) are found too, and foods they logged twice or more come first.
  The `catalog` list in the pack and `model_saw` are searched with no person, and today. So they can miss such a food or show another order. The trace says what was really found.
  `lookup_food` without web also searches by meaning.
- Label: `lookup_food` with web -> `findLabel` -> `superLookupOne` (`parseMeal.ts`): first `precise_cache` (shared by all people, 90 days; `precise_alias` maps other phrases), then the web. Two sources that agree make it `verified`.
- Estimate: the model's own knowledge.

## How a save changes later answers
A trigger on `meal_entries` (`cache_saved_food`, migrations 0149 and 20261107120000) writes each saved line into `user_food_cache` per 100 g. So one wrong save comes back as an own food, for that person only.
A wrong row in `precise_cache` comes back for everybody.

## The steps in a trace
`router`: the older intent check. `one_context`: the lists. `turn_N`: the exact tool calls of the model, and what it got back. `one_lookup`: a lookup. `one_check`: warnings. `one_refused`: a call in a wrong shape. `one_outcome`: the end, with counts.
Not kept: the exact text the model read, and its thoughts. `model_saw` in the pack is that text built again from the person's data of that second with TODAY'S code. So a cause that says "the model thought ..." is a guess. Say so.

## Plans, with the reasons for the design
`.planning/food-one-agent-plan.md`, `.planning/food-agent-caches-plan.md`, `.planning/precise-food-logger-plan.md`.
