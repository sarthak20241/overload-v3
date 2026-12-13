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
import { addDaysISO } from "../_shared/plannedDays.ts";
import { dailyPlanStory, type MorningRow, type WeekRow } from "./dailyPlan.ts";
import type { ChatWeek } from "./schedule.ts";

/** How far back "why did you change Tuesday?" can be answered. */
const DAYS_BACK = 10;

// deno-lint-ignore no-explicit-any
type Db = { from: (table: string) => any };

/** An odd saved row costs the reasons, never the week itself. */
function storyOf(week: WeekRow, mornings: MorningRow[]): Record<string, unknown> | null {
  try {
    return dailyPlanStory(week, mornings);
  } catch (e) {
    console.log("[ai-coach] daily-plan story:", String((e as Error)?.message ?? e).slice(0, 200));
    return null;
  }
}

export async function readWeekPlan(db: Db, userId: string, today: string): Promise<{ week: ChatWeek; days: ChatWeek["days"] | null; story: Record<string, unknown> | null } | null> {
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
      one("week", db.from("drona_week_plans").select("id, program, plan, trace").eq("user_id", userId).order("id", { ascending: false }).limit(1).maybeSingle()),
      one("program", db.from("coach_programs").select("title, start_date").eq("user_id", userId).eq("status", "active").order("created_at", { ascending: false }).limit(1).maybeSingle()),
    ]);
    // The same key as programOf in drona-today/run.ts.
    if (!week || !program || week.program !== `${program.start_date}|${program.title}`) return null;
    const mornings: MorningRow[] = await one("days", db.from("drona_day_plans").select("day, week_id, plan, trace").eq("user_id", userId)
      .gte("day", addDaysISO(today, -DAYS_BACK)).lte("day", today).order("day", { ascending: false })) ?? [];
    return {
      week: week.plan,
      // Session ids belong to one week: only a morning of this week may move its days.
      days: mornings.find((m) => m.week_id === week.id)?.plan?.days ?? null,
      story: storyOf(week, mornings),
    };
  } catch (e) {
    console.log("[ai-coach] week-plan read:", String((e as Error)?.message ?? e).slice(0, 200));
    return null;
  }
}
