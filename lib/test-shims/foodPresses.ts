// Stand-ins for what lib/foodPresses.ts reaches outside the phone, for lib/foodPresses.test.ts.
// deno-lint-ignore-file no-explicit-any
export const out = {
  user: 'u1' as string | null, loads: true, heard: { ok: true, text: 'two eggs' } as any, parsed: null as any,
  undoError: null as string | null, undone: [] as string[][], sent: [] as any[], deleted: [] as string[], token: null as any, duringParse: null as null | (() => void),
};
const clerk = {
  loaded: false, user: null as any, session: { getToken: () => Promise.resolve('t') },
  load: () => out.loads ? Promise.resolve().then(() => { clerk.user = out.user && { id: out.user }; }) : Promise.reject(new Error('offline')),
};
export const signOut = () => { clerk.user = null; };
export const getClerkInstance = () => clerk;
export const hasClerkKey = true;
export const track = () => {};
export const addPending = () => Promise.resolve();
export const removePending = () => Promise.resolve();
export const markAddedByDrona = () => {};
export const tokenCache = {};
export const diaryChanged = () => {};
export const parseMeal = (_db: unknown, args: any) => { out.sent.push(args); out.duringParse?.(); return Promise.resolve(out.parsed); };
export const readDayTotals = () => Promise.resolve({ kcal: 640, protein_g: 40, carb_g: 60, fat_g: 20 });
export const undoEntries = (_db: unknown, ids: string[]) => { out.undone.push(ids); return Promise.resolve({ error: out.undoError }); };
export const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const setPendingParse = () => {};
export const noteFoodLogged = () => {};
export const setSupabaseTokenGetter = (fn: unknown) => { out.token = fn; };
export const userClient = () => ({});
export const deleteClip = (uri: string) => { out.deleted.push(uri); };
export const transcribeClip = () => Promise.resolve(out.heard);
