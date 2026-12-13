/**
 * Read the week Drona planned (drona-today, 20261213180000) for the chat.
 *
 * The tables are closed to the app, so this reads with the service role: only
 * ever pass the user id from the checked sign-in token.
 *
 * Null for everyone who is not shown the plan ('hidden' is a test run nobody may
 * hear about), and for a week made for another program. Best effort: a failed
 * read costs the week, never the reply.
 */
import type { ChatWeek } from "./schedule.ts";

// deno-lint-ignore no-explicit-any
type Db = { from: (table: string) => any };

export async function readWeekPlan(db: Db, userId: string, today: string): Promise<{ week: ChatWeek; days: ChatWeek["days"] | null } | null> {
  try {
    const one = async (what: string, q: PromiseLike<{ data: unknown; error: { message: string } | null }>) => {
      const { data, error } = await q;
      if (error) throw new Error(`${what}: ${error.message}`);
      // deno-lint-ignore no-explicit-any
      return data as any;
    };
    // One small read for the many people without a plan.
    const person = await one("person", db.from("drona_today_people").select("mode").eq("user_id", userId).maybeSingle());
    if (person?.mode !== "show") return null;
    const [week, program] = await Promise.all([
      one("week", db.from("drona_week_plans").select("id, program, plan").eq("user_id", userId).order("id", { ascending: false }).limit(1).maybeSingle()),
      one("program", db.from("coach_programs").select("title, start_date").eq("user_id", userId).eq("status", "active").order("created_at", { ascending: false }).limit(1).maybeSingle()),
    ]);
    // The same key as programOf in drona-today/run.ts.
    if (!week || !program || week.program !== `${program.start_date}|${program.title}`) return null;
    const last = await one("day", db.from("drona_day_plans").select("plan").eq("user_id", userId).eq("week_id", week.id).lte("day", today).order("day", { ascending: false }).limit(1).maybeSingle());
    return { week: week.plan, days: last?.plan?.days ?? null };
  } catch (e) {
    console.log("[ai-coach] week-plan read:", String((e as Error)?.message ?? e).slice(0, 200));
    return null;
  }
}
