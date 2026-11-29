// Run with: deno test --allow-all lib/routineSave.test.ts
//
// Sign-up's phase 1 Continue: the paywall opens when the sheet closes, so the
// sheet must not close before the routines are on the server. A save that
// fails or never ends is reported to PostHog, never only shown in a toast.

import { assertEquals } from "jsr:@std/assert@1";
import { claimPhaseSave, CleanupPendingError, clearLeftoversFirst, dropUnfinished, staleSavedIds, failedPlanKey, holdLockUntilHidden, resumeFailedSave, runRoutineSave, scrubErrorMessage, SupersededSave, type RoutineSaveRun } from "./routineSave.ts";

function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const never = () => new Promise<void>(() => {});
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** A run with a log of what happened, in order, and a hand-cranked stall timer. */
function setup(over: Partial<RoutineSaveRun> = {}) {
  const log: string[] = [];
  const events: { event: string; props: Record<string, string | number | boolean | null> }[] = [];
  let fireStall: (() => void) | null = null;
  const run: RoutineSaveRun = {
    count: 3,
    phaseId: "phase-1",
    isRetry: false,
    signup: true,
    close: () => log.push("close"),
    unlink: async () => { log.push("unlink"); },
    insert: async () => { log.push("insert"); },
    onSaved: () => log.push("saved"),
    onFailed: (_e, unlinkDone) => log.push(`failed(unlinkDone=${unlinkDone})`),
    track: (event, props) => { events.push({ event, props }); log.push(event); },
    stallMs: 15000,
    timer: {
      set: (fn) => { fireStall = fn; return 1; },
      clear: () => { fireStall = null; },
    },
    ...over,
  };
  return { run, log, events, stall: () => fireStall?.() };
}

Deno.test("sign-up: the sheet closes (and the paywall opens) only after the routines are saved", async () => {
  const insert = deferred();
  const { run, log } = setup({ insert: () => { log.push("insert"); return insert.promise; } });
  const done = runRoutineSave(run);
  await tick();
  assertEquals(log, ["unlink", "insert"]); // still saving: the sheet is open
  insert.resolve();
  assertEquals(await done, "saved");
  assertEquals(log, ["unlink", "insert", "saved", "close"]);
});

Deno.test("sign-up: a failed save keeps the sheet open and sends coach_routines_save_failed with the step", async () => {
  const err = Object.assign(new Error("No auth token available (offline?)"), { code: "" });
  const { run, log, events } = setup({ unlink: () => Promise.reject(err) });
  assertEquals(await runRoutineSave(run), "failed");
  assertEquals(log.includes("close"), false);
  assertEquals(log.at(-1), "failed(unlinkDone=false)");
  const failed = events.find((e) => e.event === "coach_routines_save_failed");
  assertEquals(failed?.props.step, "unlink");
  assertEquals(failed?.props.signup, true);
  assertEquals(failed?.props.linked_to_phase, true);
  assertEquals(failed?.props.error, "No auth token available (offline?)");
});

Deno.test("an insert failure names the insert step, and a retry may skip the unlink", async () => {
  const { run, log, events } = setup({ insert: () => Promise.reject(new Error("boom")) });
  assertEquals(await runRoutineSave(run), "failed");
  assertEquals(events.find((e) => e.event === "coach_routines_save_failed")?.props.step, "insert");
  assertEquals(log.at(-1), "failed(unlinkDone=true)");
});

Deno.test("a save that never finishes is reported, and sign-up moves on instead of waiting forever", async () => {
  const { run, log, events, stall } = setup({ unlink: () => { log.push("unlink"); return never(); } });
  void runRoutineSave(run);
  await tick();
  assertEquals(log, ["unlink"]);
  stall();
  const stalled = events.find((e) => e.event === "coach_routines_save_stalled");
  assertEquals(stalled?.props.step, "unlink");
  assertEquals(stalled?.props.after_ms, 15000);
  // The user is not stuck on a spinner: the sheet closes, the save keeps going.
  assertEquals(log.filter((l) => l === "close").length, 1);
});

Deno.test("a stalled save that lands later still counts as saved and closes nothing twice", async () => {
  const insert = deferred();
  const { run, log, stall } = setup({ insert: () => { log.push("insert"); return insert.promise; } });
  const done = runRoutineSave(run);
  await tick();
  stall();
  insert.resolve();
  assertEquals(await done, "saved");
  assertEquals(log.filter((l) => l === "close").length, 1);
  assertEquals(log.includes("saved"), true);
});

Deno.test("a save that lands in time sends no stall and no failure", async () => {
  const { run, events } = setup();
  assertEquals(await runRoutineSave(run), "saved");
  assertEquals(events, []);
});

Deno.test("outside sign-up the sheet still closes at once, and a failure is still reported", async () => {
  const { run, log, events } = setup({ signup: false, phaseId: null, unlink: null, insert: () => Promise.reject(new Error("x")) });
  assertEquals(await runRoutineSave(run), "failed");
  assertEquals(log[0], "close");
  assertEquals(events.map((e) => e.event), ["coach_routines_save_failed"]);
  assertEquals(events[0].props.linked_to_phase, false);
});

Deno.test("an after-save step that throws is still a saved save: no failure event, and the sheet closes", async () => {
  const { run, log, events } = setup({ onSaved: () => { log.push("saved"); throw new Error("refresh broke"); } });
  assertEquals(await runRoutineSave(run), "saved");
  assertEquals(events, []);
  assertEquals(log.at(-1), "close");
});

Deno.test("a stall lets go of the sheet's saving state, so a later save is not blocked", async () => {
  let released = 0;
  const { run, stall } = setup({ unlink: never, onStalled: () => { released += 1; } });
  void runRoutineSave(run);
  await tick();
  stall();
  assertEquals(released, 1);
});

Deno.test("Continue after a failed save on the same plan resumes like Retry, never a second full save", () => {
  const plan = ["A", "B", "C"];
  // The insert landed, B and C's exercises did not: only B and C, no unlink.
  const failed = { workouts: plan, remaining: ["B", "C"], unlinkDone: true };
  assertEquals(resumeFailedSave(failed, plan, false), { workouts: ["B", "C"], isRetry: true });
  // The unlink itself failed: everything again, unlink again.
  assertEquals(resumeFailedSave({ workouts: plan, remaining: plan, unlinkDone: false }, plan, false), { workouts: plan, isRetry: false });
});

Deno.test("a changed plan after a failure, or the toast's own Retry, is taken as it is", () => {
  const plan = ["A", "B", "C"];
  const failed = { workouts: plan, remaining: ["B", "C"], unlinkDone: true };
  const changed = ["A", "B", "D"];
  assertEquals(resumeFailedSave(failed, changed, false), { workouts: changed, isRetry: false });
  assertEquals(resumeFailedSave(failed, ["C"], true), { workouts: ["C"], isRetry: true });
  assertEquals(resumeFailedSave(null, plan, false), { workouts: plan, isRetry: false });
});

Deno.test("a stalled save that fails later is reported as failed and stalled, with Retry, and closes nothing twice", async () => {
  const insert = deferred();
  const { run, log, events, stall } = setup({ insert: () => { log.push("insert"); return insert.promise; } });
  const done = runRoutineSave(run);
  await tick();
  stall();
  insert.reject(new Error("Network request failed"));
  assertEquals(await done, "failed");
  const failed = events.find((e) => e.event === "coach_routines_save_failed");
  assertEquals(failed?.props.stalled, true);
  assertEquals(failed?.props.step, "insert");
  assertEquals(log.filter((l) => l === "close").length, 1);
  assertEquals(log.at(-1), "failed(unlinkDone=true)");
});

Deno.test("a failure handler that throws still resolves as failed, after the failure is reported", async () => {
  const { run, events } = setup({
    insert: () => Promise.reject(new Error("x")),
    onFailed: () => { throw new Error("toast broke"); },
  });
  assertEquals(await runRoutineSave(run), "failed");
  assertEquals(events.map((e) => e.event), ["coach_routines_save_failed"]);
});

Deno.test("the error sent to PostHog keeps the words and drops any row value", () => {
  assertEquals(
    scrubErrorMessage('duplicate key value violates unique constraint "routines_pkey" Key (name)=(Push day)'),
    'duplicate key value violates unique constraint "routines_pkey" Key (name)=(…)',
  );
  assertEquals(scrubErrorMessage('invalid input syntax for type uuid: "Leg day"'), 'invalid input syntax for type uuid: "…"');
  assertEquals(scrubErrorMessage("value 'Upper A' is not allowed"), "value '…' is not allowed");
  assertEquals(
    scrubErrorMessage('new row for relation "routines" violates check constraint "x" Failing row contains (r1, user_1, Push day, null).'),
    'new row for relation "routines" violates check constraint "x" Failing row contains (…).',
  );
  assertEquals(
    scrubErrorMessage("duplicate key value Key (user_id, name)=(user_1, Push (heavy)) already exists."),
    "duplicate key value Key (user_id, name)=(…)",
  );
  assertEquals(scrubErrorMessage("Key (name)=Push day already exists"), "Key (name)=(…)");
  assertEquals(scrubErrorMessage('value "Push day heavy" too long for type character varying(20)'), 'value "…" too long for type character varying(20)');
  assertEquals(scrubErrorMessage("Key (name)=(Push\nday heavy) exists"), "Key (name)=(…)");
  assertEquals(scrubErrorMessage("violates check Failing row contains (r1,\nPush day)."), "violates check Failing row contains (…).");
  assertEquals(scrubErrorMessage("No auth token available (offline?)"), "No auth token available (offline?)");
  assertEquals(scrubErrorMessage("can't reach the server, it doesn't answer"), "can't reach the server, it doesn't answer");
  assertEquals(scrubErrorMessage("x".repeat(200)).length, 120);
});

Deno.test("a landed sign-up save holds Continue's lock only while the sheet still shows", () => {
  // Shown: the sheet's hide lets go of the lock, so no tap lands mid-close.
  assertEquals(holdLockUntilHidden(true, true), true);
  // Already hidden (a stall closed it): no hide is coming, so let go now,
  // or a reopened sheet's Continue would do nothing for good.
  assertEquals(holdLockUntilHidden(true, false), false);
  assertEquals(holdLockUntilHidden(false, true), false);
});

Deno.test("a Retry after a failed unlink keeps the plan on screen as its key, so Continue still resumes", () => {
  const plan = ["A", "B", "C"];
  // The unlink failed: the toast's Retry gets every routine, as a new list.
  const retryList = [...plan];
  const key = failedPlanKey(plan, null, retryList, retryList, false);
  assertEquals(key === plan, true);
  // That Retry failed too, in B's exercises: Continue on the plan resumes it.
  const failed = { workouts: key, remaining: ["B"], unlinkDone: true };
  assertEquals(resumeFailedSave(failed, plan, false), { workouts: ["B"], isRetry: true });
  // A fresh save is keyed to its own list.
  assertEquals(failedPlanKey(undefined, null, plan, plan, false) === plan, true);
});

Deno.test("only the newest save of a phase may write; an older one backs out and its requests abort", () => {
  const first = claimPhaseSave("phase-x");
  assertEquals(first.isLatest(), true);
  assertEquals(first.signal?.aborted, false);
  const second = claimPhaseSave("phase-x");
  assertEquals(first.isLatest(), false);
  // A request of the first save still waiting to leave never goes out.
  assertEquals(first.signal?.aborted, true);
  assertEquals(second.isLatest(), true);
  assertEquals(second.signal?.aborted, false);
  // Another phase is its own line.
  assertEquals(claimPhaseSave("phase-y").isLatest(), true);
  assertEquals(second.isLatest(), true);
});

Deno.test("a save that backs out for a newer one is neither a failure nor a success", async () => {
  const { run, log, events } = setup({ insert: () => Promise.reject(new SupersededSave()) });
  assertEquals(await runRoutineSave(run), "superseded");
  assertEquals(events, []);
  assertEquals(log.some((l) => l.startsWith("failed") || l === "saved"), false);
});

Deno.test("rows a failed save could not clear block the next write until they are cleared", async () => {
  const leftovers = new Set(["b-old"]);
  // The cleanup fails again: stop, so no second B is written beside the old one.
  let threw = false;
  try {
    await clearLeftoversFirst(leftovers, async () => false);
  } catch (e) {
    threw = e instanceof CleanupPendingError;
  }
  assertEquals(threw, true);
  assertEquals([...leftovers], ["b-old"]);
  // The cleanup works: the leftovers are gone and the write may go on.
  const dropped: string[][] = [];
  await clearLeftoversFirst(leftovers, async (ids) => { dropped.push(ids); return true; });
  assertEquals(dropped, [["b-old"]]);
  assertEquals(leftovers.size, 0);
  // Nothing left over: no cleanup call at all.
  await clearLeftoversFirst(leftovers, async () => { throw new Error("should not run"); });
});

Deno.test("a blocked cleanup fails the save with its own words, and Retry is offered", async () => {
  const { run, log, events } = setup({ insert: () => Promise.reject(new CleanupPendingError(1)) });
  assertEquals(await runRoutineSave(run), "failed");
  assertEquals(events[0].props.error_name, "CleanupPendingError");
  assertEquals(log.at(-1), "failed(unlinkDone=true)");
});

Deno.test("both cleanups fail, then Retry: no second B is written, and A is left alone", async () => {
  // The database: A saved whole; B half-linked and could not be removed or unlinked.
  const db = { routines: ["A-1", "B-1"], linked: ["A-1", "B-1"] };
  const leftovers = new Set(["B-1"]);
  let dropWorks = false;
  const drop = async (ids: string[]) => {
    if (!dropWorks) return false;
    db.routines = db.routines.filter((r) => !ids.includes(r));
    db.linked = db.linked.filter((r) => !ids.includes(r));
    return true;
  };
  // The Retry (or Continue) writes only B, after the leftovers are cleared.
  const retry = () => setup({
    unlink: null,
    isRetry: true,
    count: 1,
    insert: async () => {
      await clearLeftoversFirst(leftovers, drop);
      db.routines.push("B-2");
      db.linked.push("B-2");
    },
  });
  // Cleanup still fails: the Retry stops before writing.
  const first = retry();
  assertEquals(await runRoutineSave(first.run), "failed");
  assertEquals(db.routines, ["A-1", "B-1"]);
  assertEquals(first.events[0].props.error_name, "CleanupPendingError");
  // Cleanup works now: the half B goes, a whole B comes, A never moved.
  dropWorks = true;
  const second = retry();
  assertEquals(await runRoutineSave(second.run), "saved");
  assertEquals(db.routines, ["A-1", "B-2"]);
  assertEquals(db.linked, ["A-1", "B-2"]);
});

Deno.test("the real cleanup: delete and unlink both fail, the ids are kept and reported, and the next try is blocked until they clear", async () => {
  const db = { routines: ["A-1", "B-1"], linked: ["A-1", "B-1"] };
  const leftovers = new Set<string>();
  const reported: number[] = [];
  let dbDown = true;
  const io = {
    remove: async (ids: string[]) => {
      if (dbDown) return { message: "delete failed", code: "500" };
      db.routines = db.routines.filter((r) => !ids.includes(r));
      db.linked = db.linked.filter((r) => !ids.includes(r));
      return null;
    },
    unlink: async (_ids: string[]) => (dbDown ? { message: "update failed" } : null),
    leftovers,
    onBothFailed: (count: number) => { reported.push(count); },
  };
  const drop = (ids: string[]) => dropUnfinished(ids, io);
  // The save's B half-linked: both cleanups fail.
  assertEquals(await drop(["B-1"]), false);
  assertEquals([...leftovers], ["B-1"]);
  assertEquals(reported, [1]);
  // Retry while the database is still down: stopped before any write.
  let wrote = 0;
  const retry = () => setup({ unlink: null, isRetry: true, count: 1, insert: async () => {
    await clearLeftoversFirst(leftovers, drop);
    db.routines.push("B-2");
    db.linked.push("B-2");
    wrote += 1;
  } });
  assertEquals(await runRoutineSave(retry().run), "failed");
  assertEquals(wrote, 0);
  assertEquals(db.linked, ["A-1", "B-1"]);
  // The database is back: the half B goes, one whole B comes, A stays.
  dbDown = false;
  assertEquals(await runRoutineSave(retry().run), "saved");
  assertEquals(wrote, 1);
  assertEquals(db.linked, ["A-1", "B-2"]);
  assertEquals(leftovers.size, 0);
});

Deno.test("the delete fails but the unlink works: cleared, nothing kept, nothing reported", async () => {
  const leftovers = new Set<string>();
  let reported = 0;
  const ok = await dropUnfinished(["B-1"], {
    remove: async () => ({ message: "x" }),
    unlink: async () => null,
    leftovers,
    onBothFailed: () => { reported += 1; },
  });
  assertEquals(ok, true);
  assertEquals(leftovers.size, 0);
  assertEquals(reported, 0);
});

Deno.test("a changed plan after a failure takes back what the failed try saved; a resume keeps it", () => {
  const plan = ["A", "B", "C"];
  const failed = { workouts: plan, remaining: ["B", "C"], unlinkDone: true, savedIds: ["a-1"] };
  // The user changed the plan with Drona: a fresh save, and A's old row goes.
  const changed = ["A", "B", "D"];
  const fresh = resumeFailedSave(failed, changed, false);
  assertEquals(staleSavedIds(failed, fresh.workouts, fresh.isRetry), ["a-1"]);
  // Continue on the same plan resumes: A's row is part of what it finishes.
  const resumed = resumeFailedSave(failed, plan, false);
  assertEquals(staleSavedIds(failed, resumed.workouts, resumed.isRetry), []);
  // The toast's Retry resumes too.
  assertEquals(staleSavedIds(failed, ["B", "C"], true), []);
  assertEquals(staleSavedIds(null, changed, false), []);
});
