/**
 * A program as the person reads it. The plan is stored in kg and km, in its
 * numbers (weight, lift and distance metrics) and inside the sentences Drona
 * wrote; a plan screen passes what it loaded through programInUnits once, so
 * its rows, hero and charts need no unit rules of their own.
 *
 * target_weight_kg keeps its name and so stays in kg: show it with weightIn.
 * A custom metric is the person's own and is never converted.
 */
import type { ActiveProgram, ActiveProgramPhaseRow } from './programData';
import type { MetricKind, PhaseMetricRow } from './phaseMetrics';
import { METERS_PER_MILE, textInUnits, weightIn, type Units } from './unitPrefs';

type Shown = { to: (v: number) => number; unit: string };

function shownAs(kind: MetricKind, units: Units): Shown | null {
  if (kind === 'bodyweight' && units.body === 'lbs') return { to: (v) => weightIn(v, 'lbs'), unit: 'lbs' };
  if (kind === 'lift_e1rm' && units.lift === 'lbs') return { to: (v) => weightIn(v, 'lbs'), unit: 'lbs' };
  if (kind === 'distance' && units.distance === 'mi') return { to: (v) => (v * 1000) / METERS_PER_MILE, unit: 'mi' };
  return null;
}

/** A metric's reading (a chart point, a logged value) in the person's unit. */
export function metricValueIn(kind: MetricKind, v: number, units: Units): number {
  return shownAs(kind, units)?.to(v) ?? v;
}

export function metricInUnits<M extends Pick<PhaseMetricRow, 'kind' | 'unit' | 'target_value'> & { start_value?: number | null; current_value?: number | null }>(m: M, units: Units): M {
  const s = shownAs(m.kind, units);
  if (!s) return m;
  const at = (v: number) => Math.round(s.to(v) * 10) / 10;
  return {
    ...m,
    unit: s.unit,
    target_value: at(m.target_value),
    ...(m.start_value != null && { start_value: at(m.start_value) }),
    ...(m.current_value != null && { current_value: at(m.current_value) }),
  };
}

function phaseInUnits(ph: ActiveProgramPhaseRow, units: Units): ActiveProgramPhaseRow {
  // A line about a lift reads in the gym's unit, the rest in the scale's.
  const kind = ph.metrics.some((m) => m.is_hero && m.kind === 'lift_e1rm') ? 'lift' : 'body';
  const t = (s: string | null, k: 'lift' | 'body' = kind) => (s ? textInUnits(s, units, k) : s);
  return {
    ...ph,
    job_text: t(ph.job_text),
    coach_line: t(ph.coach_line),
    training_directive: t(ph.training_directive, 'lift'),
    diet_directive: t(ph.diet_directive, 'body'),
    metrics: ph.metrics.map((m) => metricInUnits(m, units)),
  };
}

export function programInUnits<P extends ActiveProgram | null>(program: P, units: Units): P {
  if (!program || (units.lift === 'kg' && units.body === 'kg' && units.distance === 'km')) return program;
  return {
    ...program,
    title: textInUnits(program.title, units, 'body'),
    objective: program.objective ? textInUnits(program.objective, units, 'body') : program.objective,
    phases: program.phases.map((ph) => phaseInUnits(ph, units)),
  };
}
