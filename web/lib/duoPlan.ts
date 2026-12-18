import { dropPlanOf, readDropPlan } from './dropSets';
import type { LiveDetail, LiveSet } from './friends';
import { isCardio, setProgress } from './training';
import type { ActiveExerciseSession, TemplateExercise } from './types';

/*
 * Treinar junto, the same workout on both phones: what each person is doing
 * already rides along their live workout, so the exercises travel there too
 * (one short text each, see `encodeExercise`). The friend's phone opens the
 * workout from it, and later additions and removals are told apart by
 * comparing with the list seen last time.
 */

export interface DuoExercise extends TemplateExercise {
  primaryMuscleGroup: string;
  equipment: string | null;
}

export interface DuoPlan {
  /** The session this workout is shared in; null while it is only theirs. */
  sessionId: number | null;
  exercises: DuoExercise[];
  /** False when the list was too long to travel whole. */
  complete: boolean;
}

/** Exercises that travel (a workout rarely has more than a dozen). */
export const LIVE_EXERCISES = 20;
export const LIVE_VERSION = 2;

const CATALOG_PREFIX = '00000000-0000-4000-8000-00000000';

const plain = (text: string | null | undefined, max: number) =>
  (text ?? '').replace(/\|/g, '/').slice(0, max);

/** "1041|Peito|Barra|1|3|8|12|0|90|2|l": see `decodeExercise` for the order. */
export function encodeExercise(exercise: ActiveExerciseSession): string {
  const working = exercise.sets.filter((set) => set.setType === 'working');
  const cardio = isCardio(exercise.primaryMuscleGroup);
  const drops = cardio ? null : dropPlanOf(exercise.sets);
  const minutes = cardio
    ? (exercise.targetMinutes ??
      Math.round((working[0]?.durationSeconds ?? 0) / 60))
    : 0;
  return [
    exercise.exerciseId.startsWith(CATALOG_PREFIX)
      ? exercise.exerciseId.slice(CATALOG_PREFIX.length)
      : plain(exercise.exerciseId, 64),
    plain(exercise.primaryMuscleGroup, 24),
    plain(exercise.equipment, 24),
    exercise.sets.length - working.length,
    setProgress(exercise.sets).total,
    cardio ? 0 : (exercise.targetReps?.min ?? working[0]?.repetitions ?? 0),
    cardio ? 0 : (exercise.targetReps?.max ?? 0),
    minutes,
    exercise.restSeconds ?? 90,
    drops?.drops ?? 0,
    drops?.on === 'all' ? 'a' : 'l',
  ].join('|');
}

function whole(value: string | undefined, min: number, max: number): number {
  const number = Math.round(Number(value));
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : min;
}

/** Written by another phone: anything odd is clamped or refused. */
export function decodeExercise(name: string, text: string): DuoExercise | null {
  const parts = text.split('|');
  const id = parts[0] ?? '';
  if (parts.length < 11 || !id || !name.trim()) return null;
  const repsMax = whole(parts[6], 0, 100);
  const reps = whole(parts[5], 0, 100);
  const warmups = whole(parts[3], 0, 10);
  const minutes = whole(parts[7], 0, 600);
  const dropSet = readDropPlan({
    drops: whole(parts[9], 0, 4),
    on: parts[10] === 'a' ? 'all' : 'last',
  });
  return {
    exerciseId: /^\d{4}$/.test(id) ? `${CATALOG_PREFIX}${id}` : id,
    exerciseName: name.trim(),
    primaryMuscleGroup: parts[1] || 'Geral',
    equipment: parts[2] || null,
    targetSets: whole(parts[4], 1, 20),
    ...(warmups > 0 ? { warmupSets: warmups } : {}),
    targetReps: reps,
    ...(repsMax > reps ? { targetRepsMax: repsMax } : {}),
    ...(minutes > 0 ? { targetMinutes: minutes } : {}),
    ...(dropSet ? { dropSet } : {}),
    restSeconds: whole(parts[8], 0, 900),
  };
}

/** The workout a live detail carries; null from an older app version. */
export function planOf(detail: LiveDetail | null | undefined): DuoPlan | null {
  if (!detail || detail.v !== LIVE_VERSION) return null;
  const exercises = detail.e
    .map((item) => (item.p ? decodeExercise(item.n, item.p) : null))
    .filter((item) => item !== null);
  return {
    sessionId: detail.d ?? null,
    exercises,
    complete: !detail.o && exercises.length === detail.e.length,
  };
}

/** Sets done of an exercise in a live detail (drops are not sets). */
export function liveDone(item: LiveDetail['e'][number]): number {
  return item.f ?? item.s.filter((set) => !set[2]).length;
}

/** The partner's sets of one exercise; null when they are not doing it. */
export function partnerSets(
  detail: LiveDetail | null | undefined,
  exerciseId: string,
): { sets: LiveSet[]; done: number; total: number } | null {
  const plan = planOf(detail);
  const index =
    plan?.exercises.findIndex((item) => item.exerciseId === exerciseId) ?? -1;
  // Indexes only match while every exercise was readable.
  const item = plan?.complete && index >= 0 ? detail?.e[index] : undefined;
  return item ? { sets: item.s, done: liveDone(item), total: item.t } : null;
}

/**
 * What the partner's list says to change in mine. `seen` is their list the
 * last time: only what they added or took off since then counts, so
 * something I removed on my side does not come back. The first time, what I
 * lack is an addition and nothing is a removal.
 */
export function planChanges(
  seen: string[] | undefined,
  mine: string[],
  partner: Pick<DuoPlan, 'exercises' | 'complete'>,
): { added: DuoExercise[]; removed: string[] } {
  const own = new Set(mine);
  const before = new Set(seen ?? []);
  const theirs = new Set(partner.exercises.map((item) => item.exerciseId));
  return {
    added: partner.exercises.filter(
      (item, index, list) =>
        !own.has(item.exerciseId) &&
        !before.has(item.exerciseId) &&
        list.findIndex((other) => other.exerciseId === item.exerciseId) ===
          index,
    ),
    removed: partner.complete
      ? [...before].filter((id) => own.has(id) && !theirs.has(id))
      : [],
  };
}

/**
 * My exercises after the partner's changes: additions come in right below
 * the exercise they follow on the partner's list, removals only leave when I
 * have no set done in them.
 */
export function mergePartner(
  mine: ActiveExerciseSession[],
  seen: string[] | undefined,
  partner: Pick<DuoPlan, 'exercises' | 'complete'>,
  make: (item: DuoExercise) => ActiveExerciseSession,
): {
  exercises: ActiveExerciseSession[];
  seen: string[];
  added: string[];
  removed: string[];
} {
  const { added, removed } = planChanges(
    seen,
    mine.map((exercise) => exercise.exerciseId),
    partner,
  );
  const gone = mine.filter(
    (exercise) =>
      removed.includes(exercise.exerciseId) &&
      !exercise.sets.some((set) => set.completed),
  );
  const exercises = mine.filter((exercise) => !gone.includes(exercise));
  const order = partner.exercises.map((item) => item.exerciseId);
  const created = added.map(make);
  for (const exercise of created) {
    const above = order[order.indexOf(exercise.exerciseId) - 1];
    const at = exercises.findIndex((item) => item.exerciseId === above);
    exercises.splice(at >= 0 ? at + 1 : exercises.length, 0, exercise);
  }
  return {
    exercises,
    seen: partner.complete ? order : [...new Set([...(seen ?? []), ...order])],
    added: created.map((exercise) => exercise.exerciseName),
    removed: gone.map((exercise) => exercise.exerciseName),
  };
}

/** Both lists hold the same exercises, whatever the order. */
export function sameExercises(a: string[], b: string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((id) => right.has(id));
}

/* ------------------------------------------------------------------ */
/* Size (the database refuses a detail of 6000 bytes or more)          */
/* ------------------------------------------------------------------ */

const MAX_DETAIL_BYTES = 5600;

/** Upper estimate of what Postgres takes to store a value as jsonb. */
export function jsonbBytes(value: unknown): number {
  if (typeof value === 'string')
    return 7 + new TextEncoder().encode(value).length;
  if (typeof value === 'number') return 16;
  if (Array.isArray(value))
    return value.reduce<number>((sum, item) => sum + jsonbBytes(item), 11);
  if (value && typeof value === 'object')
    return Object.entries(value).reduce(
      (sum, [key, item]) =>
        item === undefined ? sum : sum + 4 + key.length + jsonbBytes(item),
      11,
    );
  return 4;
}

/**
 * Keeps a long workout within the limit: the older sets of each exercise
 * stay home (`f` still says how many were done).
 */
export function fitDetail(detail: LiveDetail): LiveDetail {
  let fitted = detail;
  for (const keep of [8, 4, 2, 1, 0]) {
    if (jsonbBytes(fitted) < MAX_DETAIL_BYTES) return fitted;
    fitted = {
      ...detail,
      e: detail.e.map((item) =>
        item.s.length > keep
          ? { ...item, s: keep ? item.s.slice(-keep) : [], f: liveDone(item) }
          : item,
      ),
    };
  }
  return fitted;
}
