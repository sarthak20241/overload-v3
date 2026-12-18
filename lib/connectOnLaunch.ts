/**
 * Open the ChatGPT/Claude setup (app/connect-ai.tsx) once, on the next app
 * open, for an account we flagged by hand: a Connect buyer who never finished
 * connecting. The flag is user_profiles.open_connect_pending; the server's
 * take_connect_open() answers true one time and clears it in the same step
 * (supabase/migrations/20261130090000_open_connect.sql).
 *
 * Pure: no imports. Unit-tested in lib/connectOnLaunch.test.ts. The wiring is
 * components/push/ConnectOnLaunch.tsx.
 */

/** The main tabs. Anywhere else (a workout, the paywall, sign-up's plan, a
 *  camera) the flag is left for a later open: never pull someone out of a task. */
const TAB_PATHS = new Set(['/', '/nutrition', '/routines', '/history', '/analytics', '/profile']);

export function canOpenConnectFrom(pathname: string): boolean {
  return TAB_PATHS.has(pathname);
}

// The client as far as this needs it; a real SupabaseClient fits.
type Rpc = { rpc: (name: string) => PromiseLike<{ data: unknown; error: unknown }> };

/** True when this open should show the setup. A missing function (the app is
 *  ahead of the migration), no network or any error is false: the flag stays. */
export async function takeConnectOpen(client: Rpc): Promise<boolean> {
  try {
    const { data, error } = await client.rpc('take_connect_open');
    return !error && data === true;
  } catch {
    return false;
  }
}
