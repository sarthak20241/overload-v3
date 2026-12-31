import type { CoachGoal } from './fitnessGoals';
export type { CoachGoal } from './fitnessGoals';

/** Phase B — per-set type. 'normal' is the default; 'warmup' is excluded from
 * working volume / 1RM / PR detection. See SET_TYPE_META in components/workout. */
export type SetType = 'normal' | 'warmup' | 'dropset' | 'failure' | 'negative' | 'left' | 'right';
export type ExperienceLevel = 'beginner' | 'intermediate' | 'advanced';

export interface UserProfile {
  id: string;
  clerk_user_id: string;
  name: string;
  email: string;
  avatar_url?: string;
  gender?: 'M' | 'F' | 'O';
  height_cm?: number;
  weight_kg?: number;
  goal_weight_kg?: number;
  body_fat_percent?: number;
  level: number;
  xp: number;
  streak: number;
  created_at: string;
  // Phase 0 — coach context fields. Nullable; UI nudges users to fill them.
  goal?: CoachGoal;
  goals?: CoachGoal[];
  experience_level?: ExperienceLevel;
  training_age_months?: number;
  date_of_birth?: string;
  weekly_target_sessions?: number;
}

export interface Exercise {
  id: string;
  name: string;
  muscle_group: string;
  category: string;
  /** Phase A measurement type. Optional + forward-safe: absent means
   * weight_reps (use metricTypeOf from lib/exercises). */
  metric_type?: import('@/lib/exercises').MetricType;
  /** Catalog enrichment (Phase E ingest). */
  instructions?: string[];
  image_urls?: string[];
}

export interface RoutineExercise {
  exercise_id: string;
  exercise: Exercise;
  sets: number;
  reps_min: number;
  reps_max: number;
  rest_seconds: number;
  order: number;
  // Phase 2.5: coach cue persisted from generate_workout / generate_plan
  // (e.g. "RIR 2", "Hams-focused", "Top set to failure"). Optional — only
  // set on AI-generated routines, not editor-built ones.
  note?: string;
  // Supersets (migration 0060). Grouping ordinal; members of one superset share a
  // value, NULL/undefined = solo. Members are kept contiguous (order = list position).
  superset_group?: number | null;
}

export interface Routine {
  id: string;
  user_id: string;
  name: string;
  description?: string;
  color: string;
  exercises: RoutineExercise[];
  created_at: string;
}

export interface WorkoutSet {
  id: string;
  exercise_id: string;
  exercise?: Exercise;
  weight_kg: number;
  reps: number;
  completed: boolean;
  order: number;
  // Phase A — non-weight/rep axes. Nullable; only the axes the exercise's
  // metric_type uses are populated. weight_kg stores the magnitude for the
  // ±Kg (weighted/assisted) types; the sign is implied by metric_type.
  duration_seconds?: number | null;
  distance_m?: number | null;
  // resistance level for cardio machines (bike/elliptical), resistance_duration.
  resistance?: number | null;
  // Phase B — per-set type + intensity. rpe is the raw 1-10 scale (RIR = 10 - rpe).
  set_type?: SetType;
  rpe?: number | null;
  // Unilateral "L+R" (migration 0056). When true, this ONE row is a set trained one
  // side at a time: reps/rpe hold the LEFT side, reps_right/rpe_right hold the RIGHT.
  // weight_kg is the LEFT weight; weight_kg_right is the RIGHT (null => same as left,
  // migration 0059). Orthogonal to set_type (a set can be failure AND unilateral).
  // Volume counts both sides with their own weight; it still counts as ONE set.
  is_unilateral?: boolean;
  reps_right?: number | null;
  rpe_right?: number | null;
  weight_kg_right?: number | null;
  /** 2 = a dumbbell in each hand; weight_kg is ONE of them. Absent = 1 (lib/sets). */
  weights_held?: number | null;
  // Supersets (migration 0060). Carried per set (stamped from the parent exercise at
  // write time) so history can group members. NULL = not part of a superset.
  superset_group?: number | null;
}

export interface Workout {
  id: string;
  user_id: string;
  routine_id?: string;
  routine?: Routine;
  name: string;
  started_at: string;
  finished_at?: string;
  duration_seconds?: number;
  total_volume_kg?: number;
  notes?: string;
  sets: WorkoutSet[];
}

export interface ActiveWorkoutExercise {
  exercise: Exercise;
  sets: ActiveSet[];
  // The user's sticky per-exercise note is deliberately NOT session state —
  // it lives in lib/exerciseNotes.ts (user_exercise_notes), keyed by exercise
  // name, so it persists across sessions and survives a discarded workout.
  // How this exercise went TODAY ("shoulders felt sore on the last two sets").
  // Session state on purpose, the mirror image of the sticky note: it belongs
  // to this workout, saves with it (workout_exercise_notes, migration 0080),
  // shows up in history, and dies with a discarded session.
  sessionNote?: string;
  // Phase 2.5: read-only coach cue carried over from the routine
  // (the `routine_exercises.note` column). Displayed as a subtle hint
  // above the exercise; not mutated by the user.
  coachNote?: string;
  previousSets?: { weight_kg: number; reps: number }[];
  allTimeBestWeight?: number;
  targetSets: number;
  repsMin: number;
  repsMax: number;
  // Time / distance target carried from the routine slot
  // (routine_exercises.target_duration_seconds / target_distance_m). Prefills
  // the logger for an exercise measured by time or distance; ignored otherwise.
  targetDurationSeconds?: number | null;
  targetDistanceM?: number | null;
  restSeconds: number;
  // Supersets (migration 0060). Grouping ordinal carried from the routine (or set
  // ad-hoc mid-session). Members of one superset share a value, NULL = solo. Drives
  // the interleaved logging + round rest. Stamped onto each set's superset_group on save.
  supersetGroup?: number | null;
  // Swapped for this session (lib/sessionSwaps): the plan's exercise for this
  // slot and its coach cue, so the person can go back to it. Absent or null =
  // the slot holds what the plan put there.
  swappedFrom?: { exercise: Exercise; coachNote?: string | null } | null;
}

export interface ActiveSet {
  weight_kg: number;
  reps: number;
  completed: boolean;
  // Phase A — populated per the exercise's metric_type (see ActiveSet axes in
  // WorkoutSet). All nullable; weight_kg/reps stay the kg/rep axes.
  duration_seconds?: number | null;
  distance_m?: number | null;
  resistance?: number | null;
  // Phase B — per-set type + intensity (rpe = raw 1-10; RIR = 10 - rpe).
  set_type?: SetType;
  rpe?: number | null;
  // Unilateral "L+R" (migration 0056/0059). See WorkoutSet. reps/rpe = LEFT,
  // reps_right/rpe_right = RIGHT; weight_kg = LEFT weight, weight_kg_right = RIGHT
  // (null => same). One row = one set; volume counts both sides with their own weight.
  is_unilateral?: boolean;
  reps_right?: number | null;
  rpe_right?: number | null;
  weight_kg_right?: number | null;
  /** 2 = a dumbbell in each hand; weight_kg is ONE of them. Absent = 1 (lib/sets). */
  weights_held?: number | null;
  /** The workout clock when it was logged, for the total rest (lib/restTime). Not saved to the server. */
  logged_at_seconds?: number | null;
  /** For a set done back to back in a superset: when the partner's set before it was logged (lib/restTime). Not saved to the server. */
  paired_after_seconds?: number | null;
  /** The workout clock when Skip ended the rest after this set (lib/restTime). Not saved to the server. */
  rest_ended_at_seconds?: number | null;
}

export interface DashboardStats {
  workoutsThisWeek: number;
  streakDays: number;
  totalVolumeKg: number;
  topMuscle: string;
  topMusclePercent: number;
  avgDurationMin: number;
  totalSets: number;
  totalReps: number;
}

export type MuscleGroup =
  | 'Chest' | 'Back' | 'Shoulders' | 'Biceps' | 'Triceps'
  | 'Quads' | 'Hamstrings' | 'Glutes' | 'Calves' | 'Core' | 'Full Body'
  // Finer heads a custom exercise can be tagged with (MUSCLE_GROUP_REFINEMENTS).
  | 'Lats' | 'Upper Back' | 'Lower Back' | 'Traps'
  | 'Front Delts' | 'Side Delts' | 'Rear Delts'
  | 'Upper Chest' | 'Mid Chest' | 'Lower Chest'
  | 'Biceps Long Head' | 'Biceps Short Head' | 'Brachialis'
  | 'Triceps Long Head' | 'Triceps Lateral Head' | 'Triceps Medial Head'
  | 'Forearms' | 'Wrist Flexors' | 'Wrist Extensors' | 'Brachioradialis' | 'Grip'
  | 'Abs' | 'Lower Abs' | 'Obliques'
  | 'Outer Quads' | 'Inner Quads' | 'Hip Flexors' | 'Adductors'
  | 'Glute Max' | 'Glute Medius'
  | 'Gastrocnemius' | 'Soleus' | 'Tibialis' | 'Neck';
