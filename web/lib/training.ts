import { calculateEstimatedOneRepMax } from '../../src/domain/training/personalRecords';
import {
  addDays,
  addMonths,
  startOfDay,
  startOfMonth,
  startOfWeek,
  timestampFromLegacyId,
} from './dates';
import { isDrop } from './dropSets';
import type {
  ActiveExerciseSession,
  ActiveWorkoutState,
  CompletedExercise,
  CompletedSet,
  CompletedWorkout,
  GoalItem,
  HydrationLog,
  MealItem,
  PersonalRecordItem,
  PersonalRecordType,
  SetEntry,
  SetTag,
  WorkoutTemplateItem,
} from './types';

/* ------------------------------------------------------------------ */
/* Catalog vocabulary                                                  */
/* ------------------------------------------------------------------ */

export const MUSCLE_GROUPS = [
  'Peito',
  'Costas',
  'Pernas',
  'Ombros',
  'Biceps',
  'Triceps',
  'Antebracos',
  'Core',
  'Cardio',
];

/** Cardio exercises log time and distance instead of load × reps. */
export function isCardio(group: string | null | undefined): boolean {
  return group === 'Cardio';
}

const MUSCLE_LABELS: Record<string, string> = {
  Abdomen: 'Abdômen',
  Antebracos: 'Antebraços',
  Biceps: 'Bíceps',
  Obliquos: 'Oblíquos',
  Gluteos: 'Glúteos',
  Quadriceps: 'Quadríceps',
  Trapezio: 'Trapézio',
  Triceps: 'Tríceps',
};

const MUSCLE_CODES: Record<string, string> = {
  Peito: 'PEI',
  Costas: 'COS',
  Pernas: 'PER',
  Ombros: 'OMB',
  Biceps: 'BÍC',
  Triceps: 'TRÍ',
  Antebracos: 'ANT',
  Core: 'CORE',
  Cardio: 'CAR',
};

export function muscleLabel(group: string | null | undefined): string {
  if (!group) return 'Geral';
  return MUSCLE_LABELS[group] ?? group;
}

/** Short stamped code used on exercise "plates". */
export function muscleCode(group: string | null | undefined): string {
  if (!group) return 'FF';
  return MUSCLE_CODES[group] ?? group.slice(0, 3).toUpperCase();
}

/* ------------------------------------------------------------------ */
/* Sets & sessions                                                     */
/* ------------------------------------------------------------------ */

/** A cardio set with something to show: time or distance. */
export function hasCardioResult(set: {
  durationSeconds?: number;
  distanceKm?: number;
}): boolean {
  return (set.durationSeconds ?? 0) > 0 || (set.distanceKm ?? 0) > 0;
}

/** Done with something recorded: reps, or time/distance for cardio. */
export function hasResult(
  set: Pick<SetEntry, 'repetitions' | 'durationSeconds' | 'distanceKm'>,
): boolean {
  return set.repetitions > 0 || hasCardioResult(set);
}

export function isCountedSet(
  set: Pick<
    SetEntry,
    'setType' | 'completed' | 'repetitions' | 'durationSeconds' | 'distanceKm'
  >,
): boolean {
  return set.completed && set.setType === 'working' && hasResult(set);
}

/** Time and distance of a cardio set, only the parts that were filled. */
export function cardioFields(set: {
  durationSeconds?: number;
  distanceKm?: number;
}): { durationSeconds?: number; distanceKm?: number } {
  return {
    ...((set.durationSeconds ?? 0) > 0
      ? { durationSeconds: set.durationSeconds }
      : {}),
    ...((set.distanceKm ?? 0) > 0 ? { distanceKm: set.distanceKm } : {}),
  };
}

export function setVolume(set: {
  weightKg: number;
  repetitions: number;
}): number {
  return Math.max(0, set.weightKg) * Math.max(0, set.repetitions);
}

export function estimateOneRepMax(
  weightKg: number,
  repetitions: number,
): number {
  return calculateEstimatedOneRepMax({ weightKg, repetitions });
}

/**
 * Set labels: warm-ups show "A" (aquecimento), working sets are numbered
 * 1..n and the drops under a set D1, D2…
 */
export function setLabels(sets: Pick<SetEntry, 'setType' | 'tag'>[]): string[] {
  let working = 0;
  let drops = 0;
  return sets.map((set) => {
    if (isDrop(set)) {
      drops += 1;
      return `D${drops}`;
    }
    drops = 0;
    if (set.setType === 'warmup') return 'A';
    working += 1;
    return String(working);
  });
}

/** The same sets in words: "série 2", "drop 1 da série 3". */
export function setNames(sets: Pick<SetEntry, 'setType' | 'tag'>[]): string[] {
  const labels = setLabels(sets);
  let parent = '';
  return labels.map((label, index) => {
    if (!isDrop(sets[index])) {
      parent = `série ${label}`;
      return parent;
    }
    return parent
      ? `drop ${label.slice(1)} da ${parent}`
      : `drop ${label.slice(1)}`;
  });
}

export interface LiveSummary {
  volumeKg: number;
  completedSets: number;
  totalSets: number;
  repetitions: number;
}

export function summarizeActiveWorkout(
  active: ActiveWorkoutState | null,
): LiveSummary {
  const summary: LiveSummary = {
    volumeKg: 0,
    completedSets: 0,
    totalSets: 0,
    repetitions: 0,
  };
  if (!active) return summary;
  for (const exercise of active.exercises) {
    for (const set of exercise.sets) {
      // Warm-ups never count as done, so they stay out of the total too; a
      // drop is part of the set above it.
      if (set.setType === 'working' && !isDrop(set)) summary.totalSets += 1;
      if (isCountedSet(set)) {
        if (!isDrop(set)) summary.completedSets += 1;
        summary.volumeKg += setVolume(set);
        summary.repetitions += set.repetitions;
      }
    }
  }
  return summary;
}

/** "2/4 séries" of an exercise in progress: warm-ups and drops stay out. */
export function setProgress(
  sets: Pick<SetEntry, 'setType' | 'tag' | 'completed'>[],
): { done: number; total: number } {
  const full = sets.filter((set) => set.setType === 'working' && !isDrop(set));
  return {
    done: full.filter((set) => set.completed).length,
    total: full.length,
  };
}

/** Working sets done: a set with its drops is one. */
export function countSets(working: { tag?: SetTag }[]): number {
  const sets = working.filter((set) => !isDrop(set)).length;
  return sets || Math.min(1, working.length);
}

export function countPendingSets(active: ActiveWorkoutState | null): number {
  if (!active) return 0;
  return active.exercises.reduce(
    (total, exercise) =>
      total + exercise.sets.filter((set) => !set.completed).length,
    0,
  );
}

export function buildCompletedWorkout(
  active: ActiveWorkoutState,
  now: Date,
  id: string,
): CompletedWorkout {
  const startedAt = new Date(active.startedAt);
  const durationMinutes = Math.max(
    1,
    Math.round((now.getTime() - startedAt.getTime()) / 60000),
  );

  let totalVolumeKg = 0;
  let totalSets = 0;
  let totalReps = 0;

  const exercises: CompletedExercise[] = active.exercises
    .map((exercise: ActiveExerciseSession) => {
      const done = exercise.sets.filter(
        (set) => set.completed && hasResult(set),
      );
      const working = done.filter((set) => set.setType === 'working');
      const volume = working.reduce((sum, set) => sum + setVolume(set), 0);
      const setsCount = countSets(working);
      totalVolumeKg += volume;
      totalSets += setsCount;
      totalReps += working.reduce((sum, set) => sum + set.repetitions, 0);

      const completed: CompletedExercise = {
        exerciseId: exercise.exerciseId,
        exerciseName: exercise.exerciseName,
        primaryMuscleGroup: exercise.primaryMuscleGroup,
        setsCount,
        bestWeightKg: working.reduce(
          (best, set) => Math.max(best, set.weightKg),
          0,
        ),
        totalVolumeKg: volume,
        sets: done.map((set) => ({
          type: set.setType,
          weightKg: set.weightKg,
          repetitions: set.repetitions,
          ...(set.tag ? { tag: set.tag } : {}),
          ...cardioFields(set),
        })),
      };
      const notes = exercise.notes?.trim();
      if (notes) completed.notes = notes;
      if (exercise.otherEquipment) completed.otherEquipment = true;
      return completed;
    })
    .filter((exercise) => (exercise.sets?.length ?? 0) > 0);

  const workout: CompletedWorkout = {
    id,
    name: active.name.trim() || 'Treino',
    startedAt: active.startedAt,
    completedAt: now.toISOString(),
    durationMinutes,
    totalVolumeKg,
    totalSets,
    totalReps,
    exercises,
    prsAchieved: [],
  };
  if (active.templateId) workout.templateId = active.templateId;
  return workout;
}

/* ------------------------------------------------------------------ */
/* Personal records                                                    */
/* ------------------------------------------------------------------ */

export const RECORD_LABELS: Record<PersonalRecordType, string> = {
  weight: 'Maior peso',
  estimated_1rm: 'Melhor 1RM',
  volume: 'Melhor série (volume)',
  repetitions: 'Mais repetições',
};

const TRACKED_RECORDS: PersonalRecordType[] = [
  'weight',
  'estimated_1rm',
  'volume',
];

export function recordDate(record: PersonalRecordItem): Date | null {
  if (record.achievedAt) return new Date(record.achievedAt);
  const parsed = new Date(record.date);
  if (!Number.isNaN(parsed.getTime())) return parsed;
  const legacy = timestampFromLegacyId(record.id);
  return legacy ? new Date(legacy) : null;
}

export interface RecordDetection {
  /** Updated record list: one entry per exercise + type. */
  records: PersonalRecordItem[];
  achieved: PersonalRecordItem[];
  /** Ids of superseded records stored under a different (legacy) id. */
  replacedIds: string[];
}

/**
 * A record is new when it beats the previous best for the same exercise and
 * type (the first logged value is a record too, as in the domain rules).
 * Only completed working sets count.
 */
export function detectPersonalRecords(
  workout: CompletedWorkout,
  existing: PersonalRecordItem[],
): RecordDetection {
  const records = [...existing];
  const achieved: PersonalRecordItem[] = [];
  const replacedIds: string[] = [];

  for (const exercise of workout.exercises) {
    // Another gym's machine weighs differently: no records from it.
    if (!exercise.exerciseId || !exercise.sets || exercise.otherEquipment)
      continue;
    const working = exercise.sets.filter(
      (set) => set.type === 'working' && set.repetitions > 0,
    );
    if (working.length === 0) continue;

    for (const type of TRACKED_RECORDS) {
      const value = Math.max(
        ...working.map((set) => setRecordValue(type, set)),
      );
      if (!(value > 0)) continue;
      const index = records.findIndex(
        (record) =>
          record.exerciseId === exercise.exerciseId && record.type === type,
      );
      const previous = index === -1 ? undefined : records[index];
      if (previous && value <= previous.value) continue;

      const record: PersonalRecordItem = {
        id: recordId(exercise.exerciseId, type),
        exerciseId: exercise.exerciseId,
        exerciseName: exercise.exerciseName,
        type,
        value: Math.round(value * 10) / 10,
        unit: 'kg',
        date: workout.completedAt,
        achievedAt: workout.completedAt,
        workoutId: workout.id,
      };
      if (index === -1) records.unshift(record);
      else records.splice(index, 1, record);
      if (previous && previous.id !== record.id) replacedIds.push(previous.id);
      achieved.push(record);
    }
  }

  return { records, achieved, replacedIds };
}

/**
 * One document per exercise + record type, so a new record overwrites the
 * previous best instead of piling up stale documents in the cloud.
 */
export function recordId(exerciseId: string, type: PersonalRecordType): string {
  return `pr-${exerciseId}-${type}`;
}

/** Keeps only the best record per exercise + type (legacy data had duplicates). */
export function dedupeRecords(
  records: PersonalRecordItem[],
): PersonalRecordItem[] {
  const best = new Map<string, PersonalRecordItem>();
  for (const record of records) {
    const key = `${record.exerciseId}|${record.type}`;
    const current = best.get(key);
    if (!current || record.value > current.value) best.set(key, record);
  }
  return [...best.values()].sort(
    (a, b) => (recordDate(b)?.getTime() ?? 0) - (recordDate(a)?.getTime() ?? 0),
  );
}

/**
 * Replays the whole history in order, so records reflect every workout even
 * when older sessions arrive later (history import). Workouts without per-set
 * data cannot be replayed and keep what they had.
 */
export function replayRecords(history: CompletedWorkout[]): {
  records: PersonalRecordItem[];
  achievedByWorkout: Map<string, PersonalRecordItem[]>;
} {
  const ordered = [...history].sort(
    (a, b) =>
      new Date(a.completedAt).getTime() - new Date(b.completedAt).getTime(),
  );
  let records: PersonalRecordItem[] = [];
  const achievedByWorkout = new Map<string, PersonalRecordItem[]>();
  for (const workout of ordered) {
    if (!workout.exercises.some((exercise) => exercise.sets)) continue;
    const detection = detectPersonalRecords(workout, records);
    records = detection.records;
    achievedByWorkout.set(workout.id, detection.achieved);
  }
  return { records, achievedByWorkout };
}

export function describeRecord(
  record: Pick<PersonalRecordItem, 'exerciseName' | 'type' | 'value'>,
): string {
  return `${record.exerciseName}: ${RECORD_LABELS[record.type]} ${formatKgPlain(record.value)} kg`;
}

function formatKgPlain(value: number): string {
  return String(Math.round(value * 10) / 10).replace('.', ',');
}

/** The value a single set scores for a record type. */
export function setRecordValue(
  type: PersonalRecordType,
  set: { weightKg: number; repetitions: number },
): number {
  if (type === 'weight') return set.weightKg;
  if (type === 'estimated_1rm')
    return estimateOneRepMax(set.weightKg, set.repetitions);
  if (type === 'volume') return setVolume(set);
  return set.repetitions;
}

function roundRecord(value: number): number {
  return Math.round(value * 10) / 10;
}

export interface RecordSetInput {
  /** Completed working set (warm-ups and pending sets never hold records). */
  counts: boolean;
  weightKg: number;
  repetitions: number;
}

/**
 * Which record types each set of one exercise holds in a session: per type,
 * the first set reaching the session's best value, when `beats` accepts that
 * value. Mirrors `detectPersonalRecords`, so the medal lands on the set the
 * workout summary credits.
 */
export function recordsBySet(
  sets: RecordSetInput[],
  beats: (type: PersonalRecordType, value: number) => boolean,
): PersonalRecordType[][] {
  const result = sets.map((): PersonalRecordType[] => []);
  for (const type of TRACKED_RECORDS) {
    let best = 0;
    let bestIndex = -1;
    sets.forEach((set, index) => {
      if (!set.counts || set.repetitions <= 0) return;
      const value = setRecordValue(type, set);
      if (value > best) {
        best = value;
        bestIndex = index;
      }
    });
    if (bestIndex !== -1 && beats(type, best)) result[bestIndex].push(type);
  }
  return result;
}

export type RecordBests = Partial<Record<PersonalRecordType, number>>;

/** Best stored value per exercise and record type. */
export function bestRecordValues(
  records: PersonalRecordItem[],
): Map<string, RecordBests> {
  const map = new Map<string, RecordBests>();
  for (const record of records) {
    const bests = map.get(record.exerciseId) ?? {};
    bests[record.type] = Math.max(bests[record.type] ?? 0, record.value);
    map.set(record.exerciseId, bests);
  }
  return map;
}

/** A value beats the stored best (the first logged value always does). */
export function beatsRecord(
  bests: RecordBests | undefined,
  type: PersonalRecordType,
  value: number,
): boolean {
  const previous = bests?.[type];
  return previous === undefined || value > previous;
}

/** Record types each set of a finished exercise set in that workout. */
export function workoutSetRecords(
  workout: Pick<CompletedWorkout, 'prsAchieved'>,
  exercise: Pick<CompletedExercise, 'exerciseName' | 'sets'>,
): PersonalRecordType[][] {
  const sets = exercise.sets ?? [];
  if (workout.prsAchieved.length === 0) return sets.map(() => []);
  const achieved = new Set(workout.prsAchieved);
  return recordsBySet(
    sets.map((set) => ({
      counts: set.type === 'working',
      weightKg: set.weightKg,
      repetitions: set.repetitions,
    })),
    (type, value) =>
      achieved.has(
        describeRecord({
          exerciseName: exercise.exerciseName,
          type,
          value: roundRecord(value),
        }),
      ),
  );
}

export interface RecordOrigin {
  workoutId: string;
  workoutName: string;
  completedAt: string;
  /** The set that scored the record, when the workout kept per-set data. */
  set?: CompletedSet;
}

/**
 * Where a record was set: its workout and the set that scored it. Records
 * without a workout id (older versions) are matched to the first workout
 * with a set scoring the same value.
 */
export function recordOrigin(
  record: PersonalRecordItem,
  history: CompletedWorkout[],
): RecordOrigin | null {
  const scoringSet = (workout: CompletedWorkout) => {
    for (const exercise of workout.exercises) {
      if (exercise.exerciseId !== record.exerciseId || !exercise.sets) continue;
      const set = exercise.sets.find(
        (item) =>
          item.type === 'working' &&
          item.repetitions > 0 &&
          Math.abs(
            roundRecord(setRecordValue(record.type, item)) - record.value,
          ) < 0.05,
      );
      if (set) return set;
    }
    return undefined;
  };
  const origin = (workout: CompletedWorkout, set?: CompletedSet) => ({
    workoutId: workout.id,
    workoutName: workout.name,
    completedAt: workout.completedAt,
    ...(set ? { set } : {}),
  });

  if (record.workoutId) {
    const workout = history.find((item) => item.id === record.workoutId);
    return workout ? origin(workout, scoringSet(workout)) : null;
  }
  const ordered = [...history].sort(
    (a, b) =>
      new Date(a.completedAt).getTime() - new Date(b.completedAt).getTime(),
  );
  for (const workout of ordered) {
    const set = scoringSet(workout);
    if (set) return origin(workout, set);
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Dates of logs                                                       */
/* ------------------------------------------------------------------ */

export function hydrationDate(log: HydrationLog): Date | null {
  if (log.loggedAt) return new Date(log.loggedAt);
  const legacy = timestampFromLegacyId(log.id);
  return legacy ? new Date(legacy) : null;
}

export function mealDate(meal: MealItem): Date | null {
  if (meal.loggedAt) return new Date(meal.loggedAt);
  const legacy = timestampFromLegacyId(meal.id);
  return legacy ? new Date(legacy) : null;
}

export function itemsOnDay<T>(
  items: T[],
  getDate: (item: T) => Date | null,
  day: Date,
): T[] {
  const start = startOfDay(day).getTime();
  const end = addDays(startOfDay(day), 1).getTime();
  return items.filter((item) => {
    const date = getDate(item);
    if (!date) return false;
    const time = date.getTime();
    return time >= start && time < end;
  });
}

/* ------------------------------------------------------------------ */
/* Consistency & aggregates                                            */
/* ------------------------------------------------------------------ */

function completedTime(workout: CompletedWorkout): number {
  return new Date(workout.completedAt).getTime();
}

export function sortByCompletedDesc(
  history: CompletedWorkout[],
): CompletedWorkout[] {
  return [...history].sort((a, b) => completedTime(b) - completedTime(a));
}

/**
 * Consecutive Monday-based weeks with at least one workout. The current week
 * does not break the streak while it is still in progress.
 */
export function computeStreakWeeks(
  history: CompletedWorkout[],
  now: Date = new Date(),
): number {
  const trainedWeeks = new Set(
    history.map((w) => startOfWeek(new Date(w.completedAt)).getTime()),
  );
  let cursor = startOfWeek(now);
  if (!trainedWeeks.has(cursor.getTime())) cursor = addDays(cursor, -7);
  let streak = 0;
  while (trainedWeeks.has(cursor.getTime())) {
    streak += 1;
    cursor = addDays(cursor, -7);
  }
  return streak;
}

/** Monday..Sunday flags for the current week. */
export function weekTrainingDays(
  history: CompletedWorkout[],
  now: Date = new Date(),
): boolean[] {
  const start = startOfWeek(now);
  const days = Array.from({ length: 7 }, () => false);
  for (const workout of history) {
    const date = new Date(workout.completedAt);
    const diff = Math.floor(
      (startOfDay(date).getTime() - start.getTime()) / 86_400_000,
    );
    if (diff >= 0 && diff < 7) days[diff] = true;
  }
  return days;
}

export interface PeriodTotals {
  workouts: number;
  durationMinutes: number;
  volumeKg: number;
  sets: number;
  repetitions: number;
}

export function totalsBetween(
  history: CompletedWorkout[],
  start: Date,
  end: Date,
): PeriodTotals {
  const totals: PeriodTotals = {
    workouts: 0,
    durationMinutes: 0,
    volumeKg: 0,
    sets: 0,
    repetitions: 0,
  };
  const from = start.getTime();
  const to = end.getTime();
  for (const workout of history) {
    const time = completedTime(workout);
    if (time < from || time >= to) continue;
    totals.workouts += 1;
    totals.durationMinutes += workout.durationMinutes;
    totals.volumeKg += workout.totalVolumeKg;
    totals.sets += workout.totalSets;
    totals.repetitions += workout.totalReps ?? 0;
  }
  return totals;
}

export interface PeriodComparison {
  current: PeriodTotals;
  previous: PeriodTotals;
}

/** Current window of `days` ending now vs the equal window right before it. */
export function comparePeriods(
  history: CompletedWorkout[],
  days: number,
  now: Date = new Date(),
): PeriodComparison {
  const end = addDays(startOfDay(now), 1);
  const start = addDays(end, -days);
  const previousStart = addDays(start, -days);
  return {
    current: totalsBetween(history, start, end),
    previous: totalsBetween(history, previousStart, start),
  };
}

/** Relative change; undefined when the previous period is zero. */
export function percentChange(
  current: number,
  previous: number,
): number | undefined {
  if (previous === 0) return undefined;
  return Math.round(((current - previous) / previous) * 100);
}

export type ChartPeriod = '1m' | '3m' | '1y';
export type ChartMetric = 'duration' | 'volume' | 'reps';

export interface ChartBucket {
  key: string;
  label: string;
  start: Date;
  end: Date;
  value: number;
}

export function metricValue(totals: PeriodTotals, metric: ChartMetric): number {
  if (metric === 'duration') return totals.durationMinutes;
  if (metric === 'volume') return totals.volumeKg;
  return totals.repetitions;
}

export function bucketHistory(
  history: CompletedWorkout[],
  period: ChartPeriod,
  metric: ChartMetric,
  now: Date = new Date(),
): ChartBucket[] {
  const buckets: ChartBucket[] = [];
  if (period === '1y') {
    const first = addMonths(startOfMonth(now), -11);
    for (let i = 0; i < 12; i += 1) {
      const start = addMonths(first, i);
      const end = addMonths(first, i + 1);
      buckets.push({
        key: start.toISOString(),
        label: start
          .toLocaleDateString('pt-BR', { month: 'short' })
          .replace('.', ''),
        start,
        end,
        value: metricValue(totalsBetween(history, start, end), metric),
      });
    }
    return buckets;
  }

  const weeks = period === '1m' ? 5 : 13;
  const first = addDays(startOfWeek(now), -7 * (weeks - 1));
  for (let i = 0; i < weeks; i += 1) {
    const start = addDays(first, 7 * i);
    const end = addDays(start, 7);
    buckets.push({
      key: start.toISOString(),
      label: start
        .toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' })
        .replace('.', '')
        .replace(' de ', ' '),
      start,
      end,
      value: metricValue(totalsBetween(history, start, end), metric),
    });
  }
  return buckets;
}

/** One bucket per day for the last `days` days (today included). */
export function bucketDays(
  history: CompletedWorkout[],
  days: number,
  metric: ChartMetric,
  now: Date = new Date(),
): ChartBucket[] {
  const first = addDays(startOfDay(now), -(days - 1));
  return Array.from({ length: days }, (_, i) => {
    const start = addDays(first, i);
    const end = addDays(start, 1);
    return {
      key: start.toISOString(),
      label: start
        .toLocaleDateString('pt-BR', { weekday: 'short' })
        .replace('.', ''),
      start,
      end,
      value: metricValue(totalsBetween(history, start, end), metric),
    };
  });
}

/* ------------------------------------------------------------------ */
/* Exercises                                                           */
/* ------------------------------------------------------------------ */

function matchesExercise(
  entry: CompletedExercise,
  exerciseId: string,
  exerciseName: string,
): boolean {
  if (entry.exerciseId) return entry.exerciseId === exerciseId;
  return (
    entry.exerciseName.trim().toLowerCase() ===
    exerciseName.trim().toLowerCase()
  );
}

export interface ExerciseSession {
  workoutId: string;
  workoutName: string;
  completedAt: string;
  notes?: string;
  sets: CompletedSet[] | null;
  /** Record types each set achieved in that workout (parallel to `sets`). */
  setRecords: PersonalRecordType[][];
  bestWeightKg: number;
  bestOneRepMax: number;
  volumeKg: number;
  /** Done on another gym's machine. */
  otherEquipment: boolean;
}

export function exerciseSessions(
  history: CompletedWorkout[],
  exerciseId: string,
  exerciseName: string,
): ExerciseSession[] {
  const sessions: ExerciseSession[] = [];
  for (const workout of sortByCompletedDesc(history)) {
    const entry = workout.exercises.find((ex) =>
      matchesExercise(ex, exerciseId, exerciseName),
    );
    if (!entry) continue;
    const working =
      entry.sets?.filter(
        (set) => set.type === 'working' && set.repetitions > 0,
      ) ?? [];
    sessions.push({
      workoutId: workout.id,
      workoutName: workout.name,
      completedAt: workout.completedAt,
      notes: entry.notes,
      sets: entry.sets ?? null,
      setRecords: workoutSetRecords(workout, entry),
      bestWeightKg: entry.bestWeightKg,
      bestOneRepMax: working.reduce(
        (best, set) =>
          Math.max(best, estimateOneRepMax(set.weightKg, set.repetitions)),
        0,
      ),
      volumeKg: entry.totalVolumeKg,
      otherEquipment: Boolean(entry.otherEquipment),
    });
  }
  return sessions;
}

/**
 * Sets from the most recent session that recorded per-set detail, from the
 * same kind of machine when there is one (`otherEquipment`: another gym's).
 * One pass over the history: it runs for every exercise on every keystroke
 * of a workout, so it skips the sorting and records `exerciseSessions` does.
 */
export function previousSetsFor(
  history: CompletedWorkout[],
  exerciseId: string,
  exerciseName: string,
  otherEquipment = false,
): CompletedSet[] | null {
  let same: { at: number; sets: CompletedSet[] } | null = null;
  let any: { at: number; sets: CompletedSet[] } | null = null;
  for (const workout of history) {
    const entry = workout.exercises.find((ex) =>
      matchesExercise(ex, exerciseId, exerciseName),
    );
    // Only sets with a result are a useful reference: a failed attempt
    // (0 reps) would suggest "0 reps" for the next session.
    const lifted = entry?.sets?.filter(hasResult) ?? [];
    if (!entry || lifted.length === 0) continue;
    const at = completedTime(workout);
    if (!any || at > any.at) any = { at, sets: lifted };
    if (
      Boolean(entry.otherEquipment) === otherEquipment &&
      (!same || at > same.at)
    )
      same = { at, sets: lifted };
  }
  return (same ?? any)?.sets ?? null;
}

const previousCache = new WeakMap<
  CompletedWorkout[],
  Map<string, CompletedSet[] | null>
>();

/**
 * `previousSetsFor`, remembered per history: the same history (state keeps
 * the array until it changes) answers again without another pass.
 */
export function cachedPreviousSets(
  history: CompletedWorkout[],
  exerciseId: string,
  exerciseName: string,
  otherEquipment = false,
): CompletedSet[] | null {
  let cache = previousCache.get(history);
  if (!cache) {
    cache = new Map();
    previousCache.set(history, cache);
  }
  const key = `${exerciseId}\u0000${exerciseName}\u0000${otherEquipment}`;
  if (!cache.has(key))
    cache.set(
      key,
      previousSetsFor(history, exerciseId, exerciseName, otherEquipment),
    );
  return cache.get(key) ?? null;
}

/**
 * Pairs each current set with the previous session's set of the same type
 * and position (warm-up 1 ↔ warm-up 1, working 2 ↔ working 2), so a routine
 * without warm-ups does not show last session's warm-up as "previous". Drops
 * pair with drops.
 */
export function alignPreviousSets(
  sets: Pick<SetEntry, 'setType' | 'tag'>[],
  previous: CompletedSet[] | null,
): (CompletedSet | null)[] {
  if (!previous) return sets.map(() => null);
  const pools = {
    warmup: previous.filter((set) => set.type === 'warmup'),
    working: previous.filter((set) => set.type === 'working' && !isDrop(set)),
    drop: previous.filter(isDrop),
  };
  const used = { warmup: 0, working: 0, drop: 0 };
  return sets.map((set) => {
    const pool = isDrop(set) ? 'drop' : set.setType;
    const match = pools[pool][used[pool]] ?? null;
    used[pool] += 1;
    return match;
  });
}

export interface MuscleShare {
  group: string;
  sets: number;
}

export function muscleDistribution(
  history: CompletedWorkout[],
  since: Date,
  groupOf: (exercise: CompletedExercise) => string | undefined,
): MuscleShare[] {
  const totals = new Map<string, number>();
  for (const workout of history) {
    if (completedTime(workout) < since.getTime()) continue;
    for (const exercise of workout.exercises) {
      const group = exercise.primaryMuscleGroup ?? groupOf(exercise);
      if (!group) continue;
      totals.set(group, (totals.get(group) ?? 0) + exercise.setsCount);
    }
  }
  return [...totals.entries()]
    .map(([group, sets]) => ({ group, sets }))
    .filter((share) => share.sets > 0)
    .sort((a, b) => b.sets - a.sets);
}

/* ------------------------------------------------------------------ */
/* Goals                                                               */
/* ------------------------------------------------------------------ */

export function goalCurrentValue(
  goal: GoalItem,
  history: CompletedWorkout[],
  records: PersonalRecordItem[],
  now: Date = new Date(),
): number {
  if (goal.type === 'frequency') {
    const start = startOfWeek(now);
    return totalsBetween(history, start, addDays(start, 7)).workouts;
  }
  if (goal.type === 'exercise_weight' && goal.exerciseId) {
    const best = records
      .filter(
        (record) =>
          record.exerciseId === goal.exerciseId && record.type === 'weight',
      )
      .reduce((max, record) => Math.max(max, record.value), 0);
    return Math.max(best, goal.currentValue);
  }
  return goal.currentValue;
}

export function goalIsAutomatic(goal: GoalItem): boolean {
  return (
    goal.type === 'frequency' ||
    (goal.type === 'exercise_weight' && Boolean(goal.exerciseId))
  );
}

export function goalPercent(current: number, target: number): number {
  if (!(target > 0)) return 0;
  return Math.max(0, Math.min(100, Math.round((current / target) * 100)));
}

/** A goal whose target is below where it started (losing weight, a time). */
export function goalGoesDown(goal: GoalItem): boolean {
  if (goal.type !== 'weight' && goal.type !== 'custom') return false;
  return goal.targetValue < (goal.startValue ?? goal.currentValue);
}

export function goalReached(goal: GoalItem, current: number): boolean {
  return goalGoesDown(goal)
    ? current <= goal.targetValue
    : current >= goal.targetValue;
}

/** 0..100 toward the target, in whichever direction the goal goes. */
export function goalProgress(goal: GoalItem, current: number): number {
  if (!goalGoesDown(goal)) return goalPercent(current, goal.targetValue);
  const start = goal.startValue ?? current;
  const span = start - goal.targetValue;
  if (!(span > 0)) return 100;
  return Math.max(
    0,
    Math.min(100, Math.round(((start - current) / span) * 100)),
  );
}

/* ------------------------------------------------------------------ */
/* Routines                                                            */
/* ------------------------------------------------------------------ */

/** Routine to suggest today: never-done routines first, then the least recent. */
export function suggestNextTemplate(
  templates: WorkoutTemplateItem[],
  history: CompletedWorkout[],
): WorkoutTemplateItem | null {
  if (templates.length === 0) return null;
  const lastDone = new Map<string, number>();
  for (const workout of history) {
    const template = templates.find(
      (t) =>
        (workout.templateId && t.id === workout.templateId) ||
        t.name === workout.name,
    );
    if (!template) continue;
    lastDone.set(
      template.id,
      Math.max(lastDone.get(template.id) ?? 0, completedTime(workout)),
    );
  }
  let best: WorkoutTemplateItem | null = null;
  let bestTime = Infinity;
  for (const template of templates) {
    const time = lastDone.get(template.id) ?? -Infinity;
    if (time < bestTime) {
      best = template;
      bestTime = time;
    }
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* Data repair                                                         */
/* ------------------------------------------------------------------ */

const CATALOG_PREFIX = '00000000-0000-4000-8000-00000000';

/**
 * Starter routines from earlier versions pointed at the wrong catalog ids
 * (e.g. "Triceps na polia alta (corda)" used the id of "Supino reto com
 * barra"), so records landed on the wrong exercise. Legacy seed name → id.
 */
const LEGACY_SEED_IDS: Record<string, string> = {
  'supino reto com barra': `${CATALOG_PREFIX}1037`,
  'supino inclinado com halteres': `${CATALOG_PREFIX}1041`,
  'desenvolvimento militar': `${CATALOG_PREFIX}1098`,
  'elevacao lateral com halteres': `${CATALOG_PREFIX}1101`,
  'triceps na polia alta (corda)': `${CATALOG_PREFIX}1116`,
  'remada curvada com barra': `${CATALOG_PREFIX}1006`,
  'rosca direta com barra': `${CATALOG_PREFIX}1021`,
  'rosca martelo com halteres': `${CATALOG_PREFIX}1025`,
  'agachamento livre com barra': `${CATALOG_PREFIX}1076`,
  'leg press 45': `${CATALOG_PREFIX}1078`,
  'cadeira extensora': `${CATALOG_PREFIX}1079`,
  'mesa flexora': `${CATALOG_PREFIX}1080`,
  'prancha isometrica': `${CATALOG_PREFIX}1063`,
};

function nameKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function repairExerciseId(
  id: string,
  name: string,
  catalogName: (id: string) => string | undefined,
): string {
  const current = catalogName(id);
  if (current && nameKey(current) === nameKey(name)) return id;
  return LEGACY_SEED_IDS[nameKey(name)] ?? id;
}

export interface RepairResult {
  templates: WorkoutTemplateItem[];
  records: PersonalRecordItem[];
  changedTemplates: WorkoutTemplateItem[];
  changedRecords: PersonalRecordItem[];
}

export function repairExerciseRefs(
  templates: WorkoutTemplateItem[],
  records: PersonalRecordItem[],
  catalogName: (id: string) => string | undefined,
): RepairResult {
  const changedTemplates: WorkoutTemplateItem[] = [];
  const fixedTemplates = templates.map((template) => {
    let changed = false;
    const exercises = template.exercises.map((exercise) => {
      const exerciseId = repairExerciseId(
        exercise.exerciseId,
        exercise.exerciseName,
        catalogName,
      );
      if (exerciseId === exercise.exerciseId) return exercise;
      changed = true;
      return { ...exercise, exerciseId };
    });
    if (!changed) return template;
    const fixed = { ...template, exercises };
    changedTemplates.push(fixed);
    return fixed;
  });

  const changedRecords: PersonalRecordItem[] = [];
  const fixedRecords = records.map((record) => {
    const exerciseId = repairExerciseId(
      record.exerciseId,
      record.exerciseName,
      catalogName,
    );
    if (exerciseId === record.exerciseId) return record;
    const fixed = { ...record, exerciseId };
    changedRecords.push(fixed);
    return fixed;
  });

  return {
    templates: changedTemplates.length > 0 ? fixedTemplates : templates,
    records: changedRecords.length > 0 ? dedupeRecords(fixedRecords) : records,
    changedTemplates,
    changedRecords,
  };
}

/* ------------------------------------------------------------------ */
/* Sync                                                                */
/* ------------------------------------------------------------------ */

export interface MergeResult<T> {
  merged: T[];
  localOnly: T[];
}

/**
 * Union of local and remote documents by id. Remote wins for documents that
 * exist on both sides; local-only documents are kept (and reported so they can
 * be uploaded) instead of being silently dropped; ids deleted locally stay deleted.
 */
export function mergeById<T extends { id: string }>(
  local: T[],
  remote: T[],
  deletedIds: ReadonlySet<string> = new Set(),
): MergeResult<T> {
  const remoteIds = new Set(remote.map((item) => item.id));
  const localOnly = local.filter(
    (item) => !remoteIds.has(item.id) && !deletedIds.has(item.id),
  );
  const merged = [
    ...remote.filter((item) => !deletedIds.has(item.id)),
    ...localOnly,
  ];
  return { merged, localOnly };
}
