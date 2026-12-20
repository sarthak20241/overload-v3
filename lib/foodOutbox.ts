// Food the person logged, on its way to the database.
//
// A log is finished the moment it is tapped: the lines go in here, the diary
// draws them like any other line, and the write runs behind. No internet, a
// lost answer or a closed app only means a later try.
//
// Each line gets its database id here, on the phone. So:
//   - the row on screen keeps one id for good (no second draw when it lands);
//   - a try whose answer was lost cannot log the food twice: the second insert
//     hits the same ids and the database refuses it (`save` says it is in).
//
// Lines taken off before they were saved are `gone`: they are left out of the
// write, and deleted after it in case an earlier try had put them in.
//
// A change of a logged line (`edit`) waits here too. It is drawn at the tap,
// over whatever a read says, and written behind, after the line itself is in.
//
// Pure (storage, network and clock are handed in), so it is tested without
// React: lib/foodOutbox.test.ts. The app's one instance is in lib/dietData.ts.

/** One diary line as the database stores it, less its meal and position. */
export interface OutboxRow { id: string; [column: string]: unknown }

export interface OutboxItem {
  id: string;
  /** The day it belongs to (YYYY-MM-DD), and the time a new meal row gets. */
  dayIso: string;
  loggedAt: string;
  mealType: string;
  rows: OutboxRow[];
  /** Ids taken off again before they were known to be saved. */
  gone: string[];
  /** A write was sent at least once, so the lines may be in the database. */
  tried: boolean;
  attempts: number;
  /** The meal row in the database, once one was found or made. */
  mealId: string | null;
  /** The outbox clock when it was saved; null while it waits. */
  savedAt: number | null;
}

/** A change of one logged line. */
export interface OutboxEdit {
  id: string;
  rowId: string;
  /** What the diary draws over the line. */
  patch: Record<string, unknown>;
  /** What `saveEdit` needs to write it. */
  payload: unknown;
  attempts: number;
  savedAt: number | null;
}

/** `saveEdit` throws this code when the line is not in the database. */
export const LINE_GONE = 'line_gone';

export interface OutboxDeps {
  load(userId: string): Promise<string | null>;
  store(userId: string, json: string | null): Promise<void>;
  /** Write `rows`. Sets item.mealId as soon as it is known. Resolves when the
   *  rows are in, also when an earlier try had put them in. Throws otherwise. */
  save(item: OutboxItem, rows: OutboxRow[]): Promise<void>;
  /** Write a change. Must be safe to run again after a lost answer. */
  saveEdit(edit: OutboxEdit): Promise<void>;
  /** Delete these lines if they are there. Throws when it could not ask. */
  remove(ids: string[]): Promise<void>;
  /** Drop the meal row if no line is left in it. */
  cleanup(mealId: string): Promise<void>;
  /** The lines the database will never take: they left the diary. */
  lost(item: OutboxItem, error: unknown): void;
  /** The change the database will never take: the line reads as before. */
  lostEdit(edit: OutboxEdit, error: unknown): void;
  /** Everything that waited is in. */
  drained(): void;
  newId(): string;
}

/** Waits between tries, then the last one again and again. */
export const RETRY_MS = [1_000, 3_000, 10_000, 30_000, 60_000];
/** A line the database refuses is refused the next time too. A few tries rule
 *  out a race (its meal row deleted between the find and the insert). */
export const REFUSED_TRIES = 3;
/** Some other no from the database (access, a missing column): it may pass, so
 *  it gets far more tries, but it never holds up the food behind it. */
export const BLOCKED_TRIES = 20;
/** Saved lines kept in memory for screens that have not read them back. */
const KEEP_SAVED = 60;

/** The database said no to the data itself (a check, a key), as opposed to no
 *  internet, a sign-in that ran out or a busy server. */
export function isRefused(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^2[23]/.test(code) && code.length === 5;
}

/** The database answered with a no that is about this write, not about the
 *  connection, the sign-in (PGRST3xx) or a busy server. */
export function isBlocked(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^(42...|P0...|PGRST[12]\d\d)$/.test(code);
}

/** One try. A request lost on a dead connection must not hold up the rest. */
const TRY_MS = 30_000;

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, no) => { t = setTimeout(() => no(new Error('Timed out')), ms); });
  return Promise.race([work, late]).finally(() => clearTimeout(t));
}

export function retryDelay(attempts: number): number {
  return RETRY_MS[Math.min(Math.max(attempts, 1), RETRY_MS.length) - 1];
}

function readStored(raw: string | null): { items: OutboxItem[]; edits: OutboxEdit[] } {
  try {
    const { items, edits } = JSON.parse(raw ?? '{}') as { items?: OutboxItem[]; edits?: OutboxEdit[] };
    return {
      items: (Array.isArray(items) ? items : [])
        .filter((x) => x && typeof x.id === 'string' && typeof x.dayIso === 'string' && Array.isArray(x.rows) && Array.isArray(x.gone)),
      edits: (Array.isArray(edits) ? edits : [])
        .filter((x) => x && typeof x.id === 'string' && typeof x.rowId === 'string' && !!x.patch && typeof x.patch === 'object'),
    };
  } catch {
    return { items: [], edits: [] };
  }
}

/** The newest saved ones stay in memory, older ones go. */
function dropOldSaved<T extends { savedAt: number | null }>(list: T[]): T[] {
  const saved = list.filter((i) => i.savedAt != null);
  if (saved.length <= KEEP_SAVED) return list;
  const old = new Set(saved.slice(0, saved.length - KEEP_SAVED));
  return list.filter((i) => !old.has(i));
}

export class FoodOutbox {
  private user: string | null = null;
  /** The waiting food of this account is read back. Until then the disk is not
   *  written: that would drop what is still on it. */
  private loaded = false;
  private items: OutboxItem[] = [];
  private edits: OutboxEdit[] = [];
  private hidden = new Set<string>();
  private clock = 0;
  private version = 0;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  private writes: Promise<unknown> = Promise.resolve();

  constructor(private deps: OutboxDeps) {}

  // ── For screens ────────────────────────────────────────────────────────────

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  };
  /** Changes whenever what the diary should draw changes. */
  snapshot = (): number => this.version;

  /** Call as a read of the diary starts; hand the number to `overlay`. */
  readStarts(): number { return ++this.clock; }

  /** Did a save land after the read `at` started? Then that read may miss it. */
  savedSince(at: number): boolean {
    return [...this.items, ...this.edits].some((i) => i.savedAt != null && i.savedAt > at);
  }

  /** Changes a read started at `at` may not hold, by line id. */
  patches(at: number): Map<string, Record<string, unknown>> {
    const out = new Map<string, Record<string, unknown>>();
    for (const e of this.edits) {
      if (e.savedAt == null || e.savedAt > at) out.set(e.rowId, { ...out.get(e.rowId), ...e.patch });
    }
    return out;
  }

  /** The lines of `dayIso` that a read started at `at` may not hold. */
  lines(dayIso: string, at: number): { item: OutboxItem; row: OutboxRow }[] {
    return this.items
      .filter((i) => i.dayIso === dayIso && (i.savedAt == null || i.savedAt > at))
      .flatMap((item) => item.rows.filter((r) => !item.gone.includes(r.id)).map((row) => ({ item, row })));
  }

  /** Taken off here, so never drawn, whatever a slower read still says. */
  isHidden(id: string): boolean { return this.hidden.has(id); }
  hasHidden(): boolean { return this.hidden.size > 0; }

  // ── The account ────────────────────────────────────────────────────────────

  /** The signed-in account. Its waiting food is read back and sent. */
  async setUser(userId: string | null): Promise<void> {
    if (userId === this.user) return;
    this.user = userId;
    this.loaded = false;
    this.items = [];
    this.edits = [];
    this.hidden = new Set();
    this.stopTimer();
    this.changed();
    if (!userId) return;
    let read = true;
    const stored = readStored(await this.deps.load(userId).catch(() => { read = false; return null; }));
    if (this.user !== userId) return;
    this.loaded = read;
    const have = new Set([...this.items, ...this.edits].map((i) => i.id));
    const back = stored.items.filter((i) => !have.has(i.id));
    const backEdits = stored.edits.filter((e) => !have.has(e.id));
    if (back.length > 0 || backEdits.length > 0) {
      this.items = [...back, ...this.items];
      this.edits = [...backEdits, ...this.edits];
      for (const i of back) for (const id of i.gone) this.hidden.add(id);
      this.changed();
    }
    if (this.items.length + this.edits.length > 0) this.persist();
    void this.flush();
  }

  // ── Logging ────────────────────────────────────────────────────────────────

  /** Log `rows` under a meal. Returns the ids the lines have from now on, or
   *  null when nobody is signed in. */
  add(meal: { dayIso: string; loggedAt: string; mealType: string }, rows: Record<string, unknown>[]): string[] | null {
    if (!this.user) return null;
    const item: OutboxItem = {
      ...meal, id: this.deps.newId(), rows: rows.map((r) => ({ ...r, id: this.deps.newId() })),
      gone: [], tried: false, attempts: 0, mealId: null, savedAt: null,
    };
    this.items = dropOldSaved([...this.items, item]);
    this.persist();
    this.changed();
    void this.flush();
    return item.rows.map((r) => r.id);
  }

  /** Change a line, saved or still waiting. False when nobody is signed in. */
  edit(rowId: string, patch: Record<string, unknown>, payload: unknown): boolean {
    if (!this.user) return false;
    this.edits = dropOldSaved([...this.edits, { id: this.deps.newId(), rowId, patch, payload, attempts: 0, savedAt: null }]);
    this.persist();
    this.changed();
    void this.flush();
    return true;
  }

  /** Take lines off. Returns the ids still to be deleted by the caller: those
   *  that are saved, or were never here. The rest are done: gone from the
   *  screen now, and from the database as soon as it can be reached. */
  takeOff(ids: string[]): string[] {
    const left: string[] = [];
    let took = false;
    for (const id of ids) {
      const item = this.waitingWith(id);
      if (!item) { left.push(id); continue; }
      if (!item.gone.includes(id)) item.gone = [...item.gone, id];
      this.hidden.add(id);
      took = true;
    }
    if (took) {
      // Never sent: there is nothing to take back.
      this.items = this.items.filter((i) => i.savedAt != null || i.tried || i.gone.length < i.rows.length);
      this.persist();
      this.changed();
      void this.flush();
    }
    return left;
  }

  /** Saved lines the caller deletes, told before the delete runs so they leave
   *  the screen at the tap (`putBack` when it fails). A read that started earlier, or a copy
   *  kept here, must not draw them again. */
  deleted(ids: string[]): void {
    for (const id of ids) this.hidden.add(id);
    this.changed();
  }

  /** That delete failed: the lines are still in the diary, so draw them. */
  putBack(ids: string[]): void {
    for (const id of ids) this.hidden.delete(id);
    this.changed();
  }

  /** The meal row a line sits in, when it was logged here and is saved. */
  mealIdOf(id: string): string | null {
    return this.items.find((i) => i.savedAt != null && i.rows.some((r) => r.id === id))?.mealId ?? null;
  }

  isWaiting(id: string): boolean {
    return !!this.waitingWith(id) || this.edits.some((e) => e.savedAt == null && e.rowId === id);
  }

  /** True once these lines are in the database (at once when they are not
   *  waiting); false when that took longer than `ms`. */
  async settled(ids: string[], ms: number): Promise<boolean> {
    const done = () => !ids.some((id) => this.isWaiting(id));
    if (done()) return true;
    this.retryNow();
    return await new Promise((resolve) => {
      const end = (ok: boolean) => { clearTimeout(t); off(); resolve(ok); };
      const t = setTimeout(() => end(done()), ms);
      const off = this.subscribe(() => { if (done()) end(true); });
    });
  }

  // ── Sending ────────────────────────────────────────────────────────────────

  /** Try now, whatever the wait was (the app is back, the internet may be). */
  retryNow(): void { void this.flush(); }

  /** Send what waits, oldest first, one at a time: two adds to one empty meal
   *  must not make two meal rows. */
  flush(): Promise<void> {
    this.stopTimer();
    this.running ??= this.run().finally(() => { this.running = null; });
    return this.running;
  }

  private async run(): Promise<void> {
    let sent = false;
    // A refused item waits for the next pass; the ones behind it go on.
    const parked = new Set<string>();
    const parkedRows = new Set<string>();
    for (;;) {
      const user = this.user;
      const item = this.items.find((i) => i.savedAt == null && !parked.has(i.id));
      // New food first. A change waits for its line, and for an older change of
      // the same line, or that one would be written over it.
      const edit = item ? undefined
        : this.edits.find((e) => e.savedAt == null && !parkedRows.has(e.rowId) && !this.waitingWith(e.rowId));
      const job = item ?? edit;
      if (!user || !job) break;
      try {
        await withTimeout(item ? this.send(item) : this.sendEdit(edit!), TRY_MS);
        if (this.user !== user) continue;
        sent = true;
        this.persist();
        // No new version: a save changes nothing on the screen, so it must not
        // cost a draw. The read that `drained` starts brings in the real row.
        this.tell();
      } catch (err) {
        if (this.user !== user) continue;
        job.attempts += 1;
        const refused = isRefused(err) || (err as { code?: unknown } | null)?.code === LINE_GONE;
        if (refused || isBlocked(err)) {
          if (item) parked.add(item.id); else parkedRows.add(edit!.rowId);
          if (job.attempts >= (refused ? REFUSED_TRIES : BLOCKED_TRIES)) { if (item) this.giveUp(item, err); else this.giveUpEdit(edit!, err); }
          this.persist();
          continue;
        }
        this.persist();
        break; // No connection: the rest would fail the same way.
      }
    }
    const waiting = [...this.items, ...this.edits].filter((i) => i.savedAt == null);
    if (this.user && waiting.length > 0) {
      this.stopTimer();
      this.timer = setTimeout(() => { void this.flush(); }, retryDelay(Math.min(...waiting.map((i) => i.attempts))));
    }
    if (sent) this.deps.drained();
  }

  private async send(item: OutboxItem): Promise<void> {
    const rows = item.rows.filter((r) => !item.gone.includes(r.id));
    if (rows.length > 0) {
      if (!item.tried) { item.tried = true; this.persist(); }
      await this.deps.save(item, rows);
    }
    // Taken off while the write ran, or in an earlier try that may have landed.
    let removed = 0;
    while (item.gone.length > removed) {
      const ids = [...item.gone];
      await this.deps.remove(ids);
      removed = ids.length;
    }
    if (item.gone.length === item.rows.length) {
      if (item.mealId) await this.deps.cleanup(item.mealId);
      this.items = this.items.filter((i) => i !== item);
    }
    item.savedAt = ++this.clock;
  }

  private async sendEdit(edit: OutboxEdit): Promise<void> {
    await this.deps.saveEdit(edit);
    edit.savedAt = ++this.clock;
  }

  private giveUpEdit(edit: OutboxEdit, err: unknown): void {
    this.edits = this.edits.filter((e) => e !== edit);
    this.changed();
    if (!this.hidden.has(edit.rowId)) this.deps.lostEdit(edit, err);
  }

  private giveUp(item: OutboxItem, err: unknown): void {
    this.items = this.items.filter((i) => i !== item);
    this.changed();
    if (item.gone.length < item.rows.length) this.deps.lost(item, err);
  }

  private waitingWith(id: string): OutboxItem | undefined {
    return this.items.find((i) => i.savedAt == null && i.rows.some((r) => r.id === id));
  }

  private stopTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private changed(): void {
    this.version += 1;
    this.tell();
  }

  private tell(): void {
    for (const cb of [...this.listeners]) cb();
  }

  /** The waiting food on the phone's disk, one write after another. */
  private persist(): void {
    const user = this.user;
    if (!user || !this.loaded) return;
    const items = this.items.filter((i) => i.savedAt == null);
    const edits = this.edits.filter((e) => e.savedAt == null);
    const json = items.length + edits.length > 0 ? JSON.stringify({ items, edits }) : null;
    this.writes = this.writes.then(() => this.deps.store(user, json)).catch(() => {});
  }
}

/** A day as read from the database at `at`, with the food it may not hold yet
 *  under its meals and the lines taken off here left out. Returns `byMeal`
 *  itself when there is nothing to change, so memos keyed on it do not rerun. */
export function overlayDay<K extends string, E extends { id: string; meal_type?: K }>(
  byMeal: Record<K, E[]>, box: FoodOutbox, dayIso: string, at: number,
  toEntry: (line: { item: OutboxItem; row: OutboxRow }) => E,
): Record<K, E[]> {
  let next = byMeal;
  if (box.hasHidden()) {
    for (const k of Object.keys(byMeal) as K[]) {
      if (byMeal[k].some((e) => box.isHidden(e.id))) next = { ...next, [k]: byMeal[k].filter((e) => !box.isHidden(e.id)) };
    }
  }
  const lines = box.lines(dayIso, at).filter((l) => !box.isHidden(l.row.id));
  if (lines.length === 0) return withPatches(next, box.patches(at));
  // A read can hold a line already. It is drawn from the read, never twice.
  const ids = new Set((Object.values(byMeal) as E[][]).flat().map((e) => e.id));
  for (const l of lines) {
    if (ids.has(l.row.id)) continue;
    const k = l.item.mealType as K;
    next = { ...next, [k]: [...(next[k] ?? []), toEntry(l)] };
  }
  return withPatches(next, box.patches(at));
}

/** Changed lines drawn as changed, under the meal they were moved to. */
function withPatches<K extends string, E extends { id: string; meal_type?: K }>(
  byMeal: Record<K, E[]>, patches: Map<string, Record<string, unknown>>,
): Record<K, E[]> {
  if (patches.size === 0) return byMeal;
  let next = byMeal;
  for (const k of Object.keys(byMeal) as K[]) {
    for (const e of byMeal[k]) {
      const patch = patches.get(e.id);
      if (!patch) continue;
      const line = { ...e, ...patch } as E;
      const to = line.meal_type ?? k;
      next = to === k
        ? { ...next, [k]: next[k].map((x) => (x.id === e.id ? line : x)) }
        : { ...next, [k]: next[k].filter((x) => x.id !== e.id), [to]: [...(next[to] ?? []), line] };
    }
  }
  return next;
}
