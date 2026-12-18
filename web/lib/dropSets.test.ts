import {
  applyDropPlan,
  dropPlanChoices,
  dropPlanLabel,
  dropPlanOf,
  dropWeight,
  followDrops,
  readDropPlan,
} from './dropSets';
import { describeRoutineChanges, routineFromSession } from './routineChanges';
import { workoutShareText } from './shareText';
import {
  alignPreviousSets,
  buildCompletedWorkout,
  setLabels,
  setNames,
  setProgress,
  summarizeActiveWorkout,
} from './training';
import type { ActiveWorkoutState, CompletedSet, SetEntry } from './types';
import { workoutToRoutine } from './workoutToRoutine';

let seed = 0;
const set = (weightKg: number, extra: Partial<SetEntry> = {}): SetEntry => ({
  id: `s${(seed += 1)}`,
  setNumber: 0,
  setType: 'working',
  weightKg,
  repetitions: 8,
  completed: false,
  ...extra,
});
const drop = (weightKg: number, extra: Partial<SetEntry> = {}) =>
  set(weightKg, { tag: 'dropset', ...extra });

const make = (weightKg: number, repetitions: number) =>
  drop(weightKg, { repetitions });

const session = (sets: SetEntry[]): ActiveWorkoutState => ({
  id: 'a',
  name: 'Peito',
  startedAt: '2026-12-18T10:00:00.000Z',
  exercises: [
    {
      exerciseId: 'supino',
      exerciseName: 'Supino',
      primaryMuscleGroup: 'Peito',
      equipment: 'Barra',
      restSeconds: 90,
      sets,
    },
  ],
});

describe('drop loads', () => {
  it('suggests about 20% less, in steps the gym has', () => {
    expect([100, 60, 30, 20, 12, 5].map(dropWeight)).toEqual([
      80, 47.5, 25, 16, 10, 4,
    ]);
    expect(dropWeight(0)).toBe(0);
    for (const kg of [0.5, 1, 2, 6, 21, 22.5])
      expect(dropWeight(kg)).toBeLessThan(kg);
  });

  it('follows the set above until one is typed by hand or done', () => {
    const typed = [set(60), drop(0), drop(0), set(50)];
    expect(followDrops(typed, 0, 0).map((item) => item.weightKg)).toEqual([
      60, 47.5, 37.5, 50,
    ]);
    const byHand = [set(80), drop(40), drop(32.5)];
    expect(followDrops(byHand, 0, 60).map((item) => item.weightKg)).toEqual([
      80, 40, 32.5,
    ]);
    const done = [set(80), drop(47.5, { completed: true }), drop(37.5)];
    expect(followDrops(done, 0, 60).map((item) => item.weightKg)).toEqual([
      80, 47.5, 37.5,
    ]);
  });
});

describe('drop set plans', () => {
  const tags = (sets: SetEntry[]) => setLabels(sets);

  it('go on the last set or on each, and come off', () => {
    const sets = [set(20, { setType: 'warmup' }), set(60), set(60)];
    const last = applyDropPlan(sets, { on: 'last', drops: 2 }, make);
    expect(tags(last)).toEqual(['A', '1', '2', 'D1', 'D2']);
    expect(last.slice(3).map((item) => item.weightKg)).toEqual([47.5, 37.5]);
    expect(dropPlanOf(last)).toEqual({ on: 'last', drops: 2 });

    const each = applyDropPlan(last, { on: 'all', drops: 1 }, make);
    expect(tags(each)).toEqual(['A', '1', 'D1', '2', 'D1']);
    expect(dropPlanOf(each)).toEqual({ on: 'all', drops: 1 });
    expect(tags(applyDropPlan(each, null, make))).toEqual(['A', '1', '2']);
  });

  it('never throw away a drop already done', () => {
    const sets = [set(60), drop(47.5, { completed: true }), drop(37.5)];
    expect(applyDropPlan(sets, null, make)).toHaveLength(2);
  });

  it('are named, offered and read from elsewhere safely', () => {
    expect(dropPlanLabel({ on: 'last', drops: 1 })).toBe(
      'Última série, 1 drop',
    );
    expect(dropPlanLabel(null)).toBe('Sem drop set');
    const odd = dropPlanChoices({ on: 'all', drops: 4 });
    expect(odd.at(-1)?.key).toBe('all:4');
    expect(readDropPlan({ drops: 99, on: 'x' })).toEqual({
      drops: 4,
      on: 'last',
    });
    expect(readDropPlan({ drops: 'a' })).toBeNull();
    expect(readDropPlan(null)).toBeNull();
  });
});

describe('a set with drops', () => {
  const sets = [
    set(60, { completed: true }),
    set(60, { completed: true }),
    drop(47.5, { completed: true }),
    drop(37.5, { completed: true }),
  ];

  it('counts once, with the volume of every drop', () => {
    const summary = summarizeActiveWorkout(session(sets));
    expect([summary.completedSets, summary.totalSets]).toEqual([2, 2]);
    expect(summary.volumeKg).toBe((60 + 60 + 47.5 + 37.5) * 8);
    expect(setProgress(sets)).toEqual({ done: 2, total: 2 });
    expect(setNames(sets)).toEqual([
      'série 1',
      'série 2',
      'drop 1 da série 2',
      'drop 2 da série 2',
    ]);
  });

  it('is kept in the history, the shared text and the routine', () => {
    const workout = buildCompletedWorkout(
      session(sets),
      new Date('2026-12-18T11:00:00.000Z'),
      'w',
    );
    expect([workout.totalSets, workout.exercises[0].setsCount]).toEqual([2, 2]);
    expect(workout.exercises[0].sets?.map((item) => item.tag)).toEqual([
      undefined,
      undefined,
      'dropset',
      'dropset',
    ]);
    const text = workoutShareText(workout);
    expect(text).toContain('Série 2: 60 kg x 8');
    expect(text).toContain('Drop 2: 37.5 kg x 8');

    expect(workoutToRoutine(workout, () => true)[0]).toMatchObject({
      targetSets: 2,
      dropSet: { on: 'last', drops: 2 },
    });
    const [after] = routineFromSession(session(sets), null);
    expect(after).toMatchObject({
      targetSets: 2,
      dropSet: { on: 'last', drops: 2 },
    });
    const { dropSet: _dropSet, ...before } = after;
    expect(describeRoutineChanges([before], [after])).toEqual([
      'Supino: drop set (última série, 2 drops)',
    ]);
  });

  it('pairs drops with the drops of last time', () => {
    const previous: CompletedSet[] = [
      { type: 'working', weightKg: 50, repetitions: 8 },
      { type: 'working', weightKg: 40, repetitions: 8, tag: 'dropset' },
      { type: 'working', weightKg: 55, repetitions: 8 },
    ];
    const aligned = alignPreviousSets([set(0), set(0), drop(0)], previous);
    expect(aligned.map((item) => item?.weightKg)).toEqual([50, 55, 40]);
  });
});
