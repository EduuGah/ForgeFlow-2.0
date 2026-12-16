import { strengthTrend, trackedLifts } from './projections';
import {
  buildCompletedWorkout,
  cachedPreviousSets,
  detectPersonalRecords,
  previousSetsFor,
} from './training';
import type { CompletedWorkout } from './types';

const LEG_PRESS = '00000000-0000-4000-8000-000000001045';
const now = new Date('2026-12-16T12:00:00');

/** A leg press session `daysAgo` days back, at `kg`, maybe at another gym. */
const session = (
  daysAgo: number,
  kg: number,
  otherEquipment = false,
): CompletedWorkout => {
  const at = new Date(now.getTime() - daysAgo * 86_400_000).toISOString();
  return {
    id: `w-${daysAgo}`,
    name: 'Pernas',
    startedAt: at,
    completedAt: at,
    durationMinutes: 50,
    totalVolumeKg: kg * 30,
    totalSets: 3,
    prsAchieved: [],
    exercises: [
      {
        exerciseId: LEG_PRESS,
        exerciseName: 'Leg press',
        primaryMuscleGroup: 'Pernas',
        setsCount: 3,
        bestWeightKg: kg,
        totalVolumeKg: kg * 30,
        ...(otherEquipment ? { otherEquipment: true } : {}),
        sets: [0, 1, 2].map(() => ({
          type: 'working' as const,
          weightKg: kg,
          repetitions: 10,
        })),
      },
    ],
  };
};

describe('another gym machine', () => {
  it('never makes a record', () => {
    const usual = detectPersonalRecords(session(10, 200), []);
    expect(usual.achieved.length).toBeGreaterThan(0);
    const heavier = detectPersonalRecords(session(1, 320, true), usual.records);
    expect(heavier.achieved).toEqual([]);
  });

  it('keeps "last time" to the same kind of machine', () => {
    const history = [session(1, 320, true), session(8, 200)];
    expect(previousSetsFor(history, LEG_PRESS, 'Leg press')?.[0].weightKg).toBe(
      200,
    );
    expect(
      previousSetsFor(history, LEG_PRESS, 'Leg press', true)?.[0].weightKg,
    ).toBe(320);
    // Only the other gym so far: still a reference.
    expect(
      previousSetsFor([session(1, 320, true)], LEG_PRESS, 'Leg press')?.[0]
        .weightKg,
    ).toBe(320);
    // The cached answer matches and is reused for the same history.
    const first = cachedPreviousSets(history, LEG_PRESS, 'Leg press');
    expect(first?.[0].weightKg).toBe(200);
    expect(cachedPreviousSets(history, LEG_PRESS, 'Leg press')).toBe(first);
  });

  it('stays out of the strength chart', () => {
    const history = [
      session(1, 320, true),
      session(8, 210),
      session(15, 205),
      session(22, 200),
    ];
    const trend = strengthTrend(
      history,
      LEG_PRESS,
      'Leg press',
      now,
      180,
      'weight',
    );
    expect(trend?.sessions.map((item) => item.value)).toEqual([200, 205, 210]);
    expect(trackedLifts(history, now)[0].sessions).toBe(3);
  });

  it('is saved with the finished workout', () => {
    const workout = buildCompletedWorkout(
      {
        id: 's',
        name: 'Pernas',
        startedAt: '2026-12-16T10:00:00.000Z',
        exercises: [
          {
            exerciseId: LEG_PRESS,
            exerciseName: 'Leg press',
            primaryMuscleGroup: 'Pernas',
            equipment: 'Maquina',
            otherEquipment: true,
            sets: [
              {
                id: 'a',
                setNumber: 1,
                setType: 'working',
                weightKg: 300,
                repetitions: 10,
                completed: true,
              },
            ],
          },
        ],
      },
      new Date('2026-12-16T10:40:00.000Z'),
      'w',
    );
    expect(workout.exercises[0].otherEquipment).toBe(true);
  });
});
