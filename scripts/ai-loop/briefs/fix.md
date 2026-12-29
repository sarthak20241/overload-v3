# Job: fix one issue

Run `deno run -A --node-modules-dir=none scripts/ai-loop/loop.ts issue <id>`. It prints the issue, its proof, what was tried before, and its open cases.
Do not open `cases.json` in the loop's folder: one case in three is held back from you, and it tests if the fix is real.

1. Read `tries` first. Do not repeat one that failed.
2. Before you change any code, replay the cases: `replay before-<id> --issue <id>`. It needs the owner's yes.
3. Fix the cause, not the food. No food name, brand or number from a case goes in a prompt or in code.
4. A prompt gives hints and tools. Code may multiply, check once and warn. It never changes the model's number in silence. Quick must not get slower.
5. Add a unit test that fails before the fix.
6. Replay the same cases again: `replay after-<id> --issue <id>`. Then `gate <id> before-<id> after-<id>`.
   The gate says keep or not. A fix that fails the gate is taken out. Its try stays in the list. If you change the code after the replay, replay again.
7. Stop there. The owner decides on the merge and the deploy. After the deploy: `fixed <id> <PR>`.
