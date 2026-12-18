import { demoLive } from './duoDemo';
import {
  decodeExercise,
  encodeExercise,
  fitDetail,
  jsonbBytes,
  mergePartner,
  partnerSets,
  planOf,
  sameExercises,
  type DuoExercise,
} from './duoPlan';
import { liveSnapshot, readLiveDetail, type LiveDetail } from './friends';
import type {
  ActiveExerciseSession,
  ActiveWorkoutState,
  SetEntry,
} from './types';

const BENCH = '00000000-0000-4000-8000-000000001041';
let seed = 0;
const set = (extra: Partial<SetEntry> = {}): SetEntry => ({
  id: `s${(seed += 1)}`,
  setNumber: 1,
  setType: 'working',
  weightKg: 60,
  repetitions: 8,
  completed: false,
  ...extra,
});
const exercise = (
  exerciseId: string,
  sets: SetEntry[] = [set(), set(), set()],
  extra: Partial<ActiveExerciseSession> = {},
): ActiveExerciseSession => ({
  exerciseId,
  exerciseName: `Nome ${exerciseId.slice(-4)}`,
  primaryMuscleGroup: 'Peito',
  equipment: 'Barra',
  restSeconds: 120,
  sets,
  ...extra,
});
const workout = (
  exercises: ActiveExerciseSession[],
  duo?: ActiveWorkoutState['duo'],
): ActiveWorkoutState => ({
  id: 'w',
  name: 'Push',
  startedAt: '2026-12-18T10:00:00.000Z',
  exercises,
  ...(duo ? { duo } : {}),
});
const plan = (...ids: string[]) => ({
  complete: true,
  exercises: ids.map((id): DuoExercise => ({
    exerciseId: id,
    exerciseName: id.toUpperCase(),
    primaryMuscleGroup: 'Peito',
    equipment: null,
    targetSets: 3,
    targetReps: 10,
    restSeconds: 90,
  })),
});
const make = (item: DuoExercise) => exercise(item.exerciseId);
const ids = (list: ActiveExerciseSession[]) =>
  list.map((item) => item.exerciseId);

describe('the workout a partner receives', () => {
  it('has the same exercises, sets, goals, rest and drops', () => {
    const mine = exercise(
      BENCH,
      [
        set({ setType: 'warmup' }),
        set(),
        set(),
        set({ tag: 'dropset' }),
        set({ tag: 'dropset' }),
      ],
      { targetReps: { min: 8, max: 12 } },
    );
    expect(decodeExercise('Supino', encodeExercise(mine))).toEqual({
      exerciseId: BENCH,
      exerciseName: 'Supino',
      primaryMuscleGroup: 'Peito',
      equipment: 'Barra',
      warmupSets: 1,
      targetSets: 2,
      targetReps: 8,
      targetRepsMax: 12,
      dropSet: { drops: 2, on: 'last' },
      restSeconds: 120,
    });
  });

  it('carries cardio minutes and custom exercises', () => {
    const run = exercise('custom-a|b', [set({ durationSeconds: 1500 })], {
      primaryMuscleGroup: 'Cardio',
      equipment: null,
      restSeconds: 0,
    });
    expect(decodeExercise('Corrida', encodeExercise(run))).toEqual({
      exerciseId: 'custom-a/b',
      exerciseName: 'Corrida',
      primaryMuscleGroup: 'Cardio',
      equipment: null,
      targetSets: 1,
      targetReps: 0,
      targetMinutes: 25,
      restSeconds: 0,
    });
  });

  it('clamps or refuses what another phone should never send', () => {
    expect(decodeExercise('X', 'lixo')).toBeNull();
    expect(decodeExercise('  ', '1041|Peito||0|3|8|0|0|90|0|l')).toBeNull();
    expect(
      decodeExercise('X', '1041|Peito||-5|9999|NaN|1e9|0|999999|77|a'),
    ).toMatchObject({
      targetSets: 20,
      targetReps: 0,
      targetRepsMax: 100,
      restSeconds: 900,
      dropSet: { drops: 4, on: 'all' },
    });
  });

  it('travels in the live workout and reads back on the other side', () => {
    const sent = liveSnapshot(
      workout([exercise(BENCH, [set({ completed: true }), set()])], {
        sessionId: 7,
      }),
    ).detail;
    const read = readLiveDetail(JSON.parse(JSON.stringify(sent)));
    expect(planOf(read)).toMatchObject({
      sessionId: 7,
      complete: true,
      exercises: [{ exerciseId: BENCH, targetSets: 2 }],
    });
    expect(partnerSets(read, BENCH)).toEqual({
      sets: [[60, 8]],
      done: 1,
      total: 2,
    });
    expect(partnerSets(read, 'outro')).toBeNull();
    // An app from before this: there is nothing to open.
    expect(planOf({ e: [{ n: 'Supino', s: [], t: 3 }] })).toBeNull();
  });
});

describe('changes during the workout', () => {
  it('bring additions in under the exercise they follow', () => {
    const merged = mergePartner(
      [exercise('a'), exercise('b'), exercise('meu')],
      ['a', 'b'],
      plan('a', 'novo', 'b'),
      make,
    );
    expect(ids(merged.exercises)).toEqual(['a', 'novo', 'b', 'meu']);
    expect(merged.seen).toEqual(['a', 'novo', 'b']);
    expect([merged.added, merged.removed]).toEqual([['Nome novo'], []]);
  });

  it('never take away an exercise with a set done', () => {
    const merged = mergePartner(
      [exercise('a', [set({ completed: true })]), exercise('b'), exercise('c')],
      ['a', 'b', 'c'],
      plan('c'),
      make,
    );
    expect(ids(merged.exercises)).toEqual(['a', 'c']);
  });

  it('do not bring back what I removed, nor drop what I just added', () => {
    const merged = mergePartner(
      [exercise('a'), exercise('so-meu')],
      ['a', 'b'],
      plan('a', 'b'),
      make,
    );
    expect(ids(merged.exercises)).toEqual(['a', 'so-meu']);
  });

  it('only add the first time, and never remove from a cut list', () => {
    const first = mergePartner([exercise('a')], undefined, plan('b'), make);
    expect(ids(first.exercises)).toEqual(['a', 'b']);
    const cut = mergePartner(
      [exercise('a'), exercise('b')],
      ['a', 'b'],
      { ...plan('a'), complete: false },
      make,
    );
    expect(ids(cut.exercises)).toEqual(['a', 'b']);
    expect(cut.seen).toEqual(['a', 'b']);
  });

  it('settle: both phones end with the same list', () => {
    let a = [exercise('x'), exercise('y')];
    let b = [exercise('x'), exercise('y')];
    let seenByA: string[] | undefined;
    let seenByB: string[] | undefined = ['x', 'y'];
    const sync = () => {
      const toB = mergePartner(b, seenByB, plan(...ids(a)), make);
      b = toB.exercises;
      seenByB = toB.seen;
      const toA = mergePartner(a, seenByA, plan(...ids(b)), make);
      a = toA.exercises;
      seenByA = toA.seen;
    };
    sync();
    // A swaps y for z; B adds w.
    a = [a[0], exercise('z')];
    b = [...b, exercise('w')];
    sync();
    sync();
    expect(sameExercises(ids(a), ids(b))).toBe(true);
    expect(ids(a).sort()).toEqual(['w', 'x', 'z']);
  });
});

describe('the size limit', () => {
  it('keeps a huge workout under it, still saying how much was done', () => {
    const detail: LiveDetail = {
      v: 2,
      e: Array.from({ length: 20 }, (_, i) => ({
        n: `Desenvolvimento com halteres sentado número ${i}`,
        s: Array.from({ length: 12 }, (): [number, number] => [102.5, 12]),
        t: 12,
        p: encodeExercise(exercise(BENCH)),
      })),
    };
    expect(jsonbBytes(detail)).toBeGreaterThan(6000);
    const fitted = fitDetail(detail);
    expect(jsonbBytes(fitted)).toBeLessThan(5600);
    expect(fitted.e[0].f).toBe(12);
    expect(planOf(fitted)?.exercises).toHaveLength(20);
  });
});

describe('the test partner', () => {
  it('does the same workout as the person', () => {
    const mine = workout([exercise(BENCH), exercise('b', [set()])], {
      sessionId: -1,
    });
    const live = demoLive(0, 40_000, mine);
    expect(live.name).toBe('Push');
    expect([live.doneSets, live.totalSets]).toEqual([4, 4]);
    expect(planOf(live.detail)).toMatchObject({ sessionId: -1 });
    expect(partnerSets(live.detail, BENCH)?.done).toBe(3);
  });
});
