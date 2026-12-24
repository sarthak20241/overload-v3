# Job: fix one issue

Run `deno run -A --node-modules-dir=none scripts/ai-loop/loop.ts issue <id>`. It prints the issue, its proof, what was tried before, and its open cases.
Do not open `cases.json` in the loop's folder: one case in three is held back from you, and it tests if the fix is real.

1. Read `tries` first. Do not repeat one that failed.
2. Fix the cause, not the food. No food name, brand or number from a case goes in a prompt or in code.
3. A prompt gives hints and tools. Code may multiply, check once and warn. It never changes the model's number in silence. Quick must not get slower.
4. Add a unit test that fails before the fix.
5. Replay before and after with the same cases (`replay before-<id>`, then `replay after-<id>`), then `gate <id> before-<id> after-<id>`.
   The gate says keep or not. A fix that fails the gate is taken out. Its try stays in the list.
6. Stop there. The owner decides on the merge and the deploy. After the deploy: `fixed <id> <PR>`.
