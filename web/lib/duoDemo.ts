import type { LiveDetail, LiveWorkout, SocialProfile } from './friends';
import { LIVE_EXERCISES, LIVE_VERSION, encodeExercise } from './duoPlan';
import { setProgress } from './training';
import type { ActiveWorkoutState } from './types';

/*
 * The test partner for "Treinar junto": a made-up friend who finishes a set
 * every few seconds, so the feature can be tried without a second account.
 * Like a real friend, they get the same workout as the person.
 */

export const DEMO_PARTNER: SocialProfile = {
  userId: 'demo',
  username: 'parceiro.teste',
  name: 'Parceiro de teste',
  photoUrl: null,
  shareStats: true,
};

const DEMO_PLAN = [
  { n: 'Supino reto com barra', w: 70, r: 8 },
  { n: 'Remada curvada com barra', w: 60, r: 10 },
  { n: 'Desenvolvimento com halteres', w: 24, r: 10 },
  { n: 'Tríceps corda', w: 30, r: 12 },
];
const DEMO_SETS_EACH = 3;
/** The test partner finishes a set this often. */
export const DEMO_SET_MS = 10_000;

/** The person's exercises as the test partner does them (lighter). */
function demoPlanOf(workout: ActiveWorkoutState | null) {
  if (!workout || workout.exercises.length === 0)
    return DEMO_PLAN.map((item) => ({
      ...item,
      t: DEMO_SETS_EACH,
      p: undefined,
    }));
  return workout.exercises.slice(0, LIVE_EXERCISES).map((exercise) => {
    const first = exercise.sets.find((set) => set.setType === 'working');
    return {
      n: exercise.exerciseName,
      w: Math.max(5, Math.round((first?.weightKg || 40) * 0.9)),
      r: exercise.targetReps?.min || first?.repetitions || 10,
      t: Math.max(1, setProgress(exercise.sets).total),
      p: encodeExercise(exercise),
    };
  });
}

/**
 * The simulated partner's workout `elapsed` ms after starting: the same as
 * `workout`, or a made-up one without it.
 */
export function demoLive(
  startedAt: number,
  now: number,
  workout: ActiveWorkoutState | null = null,
): LiveWorkout {
  const plan = demoPlanOf(workout);
  const total = plan.reduce((sum, exercise) => sum + exercise.t, 0);
  const done = Math.min(total, Math.floor((now - startedAt) / DEMO_SET_MS));
  let left = done;
  const detail: LiveDetail = {
    v: LIVE_VERSION,
    ...(workout?.duo ? { d: workout.duo.sessionId } : {}),
    e: plan.map((exercise) => {
      const sets = Math.min(exercise.t, left);
      left -= sets;
      return {
        n: exercise.n,
        s: Array.from({ length: sets }, (_, set): [number, number] => [
          exercise.w + (set === 2 ? 2.5 : 0),
          exercise.r - (set === 2 ? 1 : 0),
        ]),
        t: exercise.t,
        ...(exercise.p ? { p: exercise.p } : {}),
      };
    }),
  };
  const current = detail.e.find((exercise) => exercise.s.length < exercise.t);
  return {
    userId: DEMO_PARTNER.userId,
    name: workout?.name ?? 'Push (teste)',
    startedAt: new Date(startedAt).toISOString(),
    doneSets: done,
    totalSets: total,
    currentExercise: current?.n ?? null,
    detail,
    endedAt: null,
    updatedAt: new Date(now).toISOString(),
  };
}
