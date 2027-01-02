/**
 * The words a program phase's workouts are asked for with. Pure (no imports),
 * so the server's tests and scripts/plan-kit-eval send exactly what the app
 * sends. The request itself is in lib/phaseBuild.ts.
 */

/** The part of a program phase the words are made from. */
interface BuildPhase {
  name: string;
  training_block?: { split_type?: string | null; emphasis?: string | null; note?: string | null } | null;
  training_directive?: string | null;
}

export interface PhaseBuildSeed {
  goal?: string;
  days?: string;
  note?: string;
}

/** What the plan screen and the background build ask Drona for. */
export function phaseBuildSeed(ph: BuildPhase): PhaseBuildSeed {
  const b = ph.training_block;
  const desc = [b?.split_type, b?.emphasis].filter(Boolean).join(', ');
  // Both lines: the limits for an injury are as often in the block's note.
  const line = ph.training_directive?.trim() ?? '';
  const more = b?.note?.trim() ?? '';
  const guide = [line, line.includes(more) ? '' : more].filter(Boolean).join(' ');
  return {
    goal: b?.emphasis || b?.split_type || undefined,
    note: `Build the training split for the "${ph.name}" phase of my current program${desc ? `: ${desc}` : ''}.${guide ? ` ${guide}` : ''} Follow that exact split and cadence.`,
  };
}

/**
 * The opening request of an automatic build, where nobody filled in the form:
 * experience and session length come from what Drona already knows about the
 * user (onboarding wrote both), not from the form's defaults.
 */
export function phaseBuildPrompt(note: string): string {
  return `Design my training split. ${note} Use my profile for my experience level and session length; if they are not set, keep sessions about 45-60 minutes. Match that split and cadence exactly, do not convert it into a generic fixed number of days per week. Use my training data for exercise selection, volume, and progression. Give each day a short "note" with its theme. Before calling generate_plan, write one short sentence (5-15 words) signaling your intent.`;
}
