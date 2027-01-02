# The learning loop (food box)

It reads real messages, finds bad answers, finds why, and keeps what it learned. It does not change the app.

```bash
deno run -A --node-modules-dir=none scripts/ai-loop/loop.ts next
```

The very first time, with an empty loop folder, say from when: `next --since 2026-12-23T00:00:00Z`.
`next` always says what to do now. Run it, start the agents it asks for, run it again.

| Step | Who | What | May see |
|---|---|---|---|
| pull | code | new messages since the last round, cut between talks, never in one | live database, read only |
| truth | agent | the true calories of what the person ate | the words only |
| judge | agent | is the answer right, did it do what was asked | words, card, true values |
| cause | agent | why a bad answer happened | everything: steps, saved foods, first saves, precise cache, catalog, code |
| remember | code | issues, replay cases, score for each code version | |
| ideas | agent | what people want, what we could not see, what the loop should change in itself | everything |

One agent never does two steps. An agent that knows the code finds excuses for it.

## The three scheduled jobs

Claude scheduled tasks `food-loop-truth`, `food-loop-judge` and `food-loop-cause` run `job truth --min 15`, `job judge` and `job cause` each day.
Each is a new session that does only its own step. `job` waits for the step before it, so it is safe when the app opens late and all three start together.
A round starts at 15 new messages (`--min 15`; with no `--min` it starts at one). A job that stops half way is picked up by its next run.
When a job has nothing to do it says why. The truth job leaves a note in `pull.json` each time it looks for new messages: how many it found, or that it failed. The other jobs print it, and say PROBLEM when the note is old.
The cause job gets `PIPELINE.md` (the map, `briefs/pipeline.md`: keep it true when the food agent changes) and the complete caches in `data/`.

The ideas step is a fourth job, `food-loop-ideas` (`job ideas`). It reads finished rounds only, so it never holds up the next round.

## Ideas

```bash
deno run -A --node-modules-dir=none scripts/ai-loop/loop.ts think       # one agent thinks about the finished rounds
deno run -A --node-modules-dir=none scripts/ai-loop/loop.ts ideas       # the list (--all: also no and done)
deno run -A --node-modules-dir=none scripts/ai-loop/loop.ts idea N3 no --why "we do this in the chat"
```

Four kinds: `want` (people tried to do it), `log` (a cause could not be seen, so save this), `loop` (a change to the loop itself), `app` (a free idea).
The loop only proposes. It never changes its own code, briefs or limits, or the app: a loop that can move its own bar can pass by lowering it.
Code counts who asked, and the owner's own messages stand apart. The next agent reads each yes and no, with the reason.

## Private data

The packs are **not anonymous**. Account ids become P1, P2, but the messages are the person's own words: a name, a place or a health detail that they typed stays in.
Agents read that text. The cause step also holds the complete saved foods and diaries of those people (`cause/data/`). So never copy any of it into the repo, keep it on this machine, and never put it in a PR, an issue or a chat, and send only food names, brands and amounts to web search.
The loop uses the service key from `.env.local` (`LOOP_ENV` names another file). It can read every account, so `store.ts` allows reads and two searches only.
The agents are trusted: they run as you, so nothing but their brief keeps them away from `.env.local` or `people.json` (which id is which person). Do not give this work to an agent that you would not give your files.
Nothing here is deleted by itself, also not when a person deletes their account. Then take them out by hand: `rounds/`, `cases.json` and `backup/` hold their words and food.

## What makes it learn

All in `~/.config/overload/loops/food` (outside the repo: it holds real messages; `LOOP_HOME` moves it).

- `bank.json`: true values, looked up once. A second round with another number is a conflict, and the owner decides.
- `issues.json`: each cause with proof, what was tried, and its state: open, fixing, watching, came_back, closed.
- `cases.json`: real messages frozen with the card and the person's saved foods of that second. About one in three is held back. Cases that share a food are on one side.
- `ideas.json`: the ideas and the owner's word on each. Only the ideas commands write it.
- `lessons.md`: the owner's corrections. The next truth and judge agents read them.
- `runs.json`: replay results. `owner.json`: the owner's word on truths and marks.

## Checks on the loop itself

- Each judge pack holds old good answers with a fault we put in. A judge that finds under 75% is refused: of four faults it may miss one. The very first round has no old answers to use, so the loop warns that nobody checked its judge.
- A fixed issue closes after 100 clean messages, or more when its fault is rare: three times the messages it took to see it once. Then it had only a 5% chance to stay away by luck.
- "Close" is within 15 kcal or 15% of the true range. For a very small food, 15 kcal is wide on purpose: it does not change a day.
- Code does the arithmetic of each mark again.
- A cause with no proof is refused. A cause "our true value was wrong" is not an issue.
- A score belongs to the code that was live: the merged commit and the second `ai-coach` went live, both read from the log of the deploy. `rescore` looks them up again.
- A score has a range. Few messages give a wide range, so a lucky day is not a better app.

## Fix one issue (`briefs/fix.md`)

```bash
loop() { deno run -A --node-modules-dir=none scripts/ai-loop/loop.ts "$@"; }
loop issues                                         # most seen first
loop issue I4                                       # proof, what was tried, open cases
loop replay --dry --issue I4                        # builds the cases, no model call
LOOP_SPEND=plan loop replay before-I4 --issue I4    # Claude plan, no API credit. Ask the owner first
#   ... change the code, add a unit test ...
LOOP_SPEND=plan loop replay after-I4 --issue I4
loop read before-I4; loop read after-I4           # when an agent had to read answers (the run says so)
loop gate I4 before-I4 after-I4 --what "one line on the change"
loop split I4 parts.json                            # one issue holds two causes: [{title, where, cause, fix_idea, mids}]
loop fixed I4 640                                   # only after the deploy: now it is watched
```

A test must fail on the answer it came from. Where code cannot see the first fault (a question, false words), an agent reads the new answers.
It does not know which code made them.

The gate keeps a change only when the issue's cases got better, the held-back cases did not get worse, and no good answer broke.
With 2 repeats each miss of a good answer counts. If that can be luck, replay both runs with `--repeat 5`: then one miss in five is allowed.
It also refuses a run when the food code changed after it.
The owner decides on each merge and deploy.

## The owner's part

`check` shows a few true values and marks. `owner truth T12 ok`, `owner truth T12 130 --why "label"`, `owner mark 1a2b3c4d no --why "..."`.

A replay cannot do: photos, a day we do not hold, a card changed by hand, web search (it uses the label found on the day), the thread of older cards.
Its catalog is today's, not the catalog of that day.

Tests: `deno test --allow-all --node-modules-dir=none scripts/ai-loop/core.test.ts`
