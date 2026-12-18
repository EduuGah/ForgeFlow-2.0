import { useState } from 'react';
import {
  Building2,
  ChevronRight,
  MapPin,
  MoreHorizontal,
  Share2,
} from 'lucide-react';
import { actions, findExercise, useAppStore } from '../store';
import { gymOf } from '../lib/gyms';
import { GymPickerSheet } from '../features/GymPicker';
import {
  formatDateTime,
  formatDurationMinutes,
  formatNumber,
  formatSetResult,
  formatWeight,
} from '../lib/format';
import {
  RECORD_LABELS,
  estimateOneRepMax,
  setLabels,
  workoutSetRecords,
} from '../lib/training';
import { useNavigation } from '../navigation/Navigator';
import { EmptyState, ExerciseThumb, Medal, RecordBadge } from '../ui/Feedback';
import { Stat, StackHeader } from '../ui/Layout';
import { IconButton } from '../ui/Button';
import { shareWorkout, shareWorkoutImage } from '../features/shareWorkout';
import { ShareSheet } from '../features/ShareSheet';
import { ReceivedReactions, useReactions } from '../features/Reactions';
import { CommentsThread, useComments } from '../features/Comments';
import { MuscleMapCard, historyMuscleWork } from '../features/MuscleMap';
import { ActionSheet, useToast } from '../ui/Overlay';
import { cx } from '../ui/core';

export function WorkoutDetailScreen({ workoutId }: { workoutId: string }) {
  const { history, gyms, currentUser } = useAppStore();
  const { pop, push } = useNavigation();
  const [gymOpen, setGymOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [menuIndex, setMenuIndex] = useState<number | null>(null);
  const toast = useToast();
  const workout = history.find((item) => item.id === workoutId);
  const reactions = useReactions(
    currentUser && workout ? [{ ownerId: currentUser.uid, workoutId }] : [],
  );
  const received = currentUser ? reactions.of(currentUser.uid, workoutId) : [];
  const comments = useComments(
    currentUser && workout ? [{ ownerId: currentUser.uid, workoutId }] : [],
  );
  const thread = currentUser ? comments.of(currentUser.uid, workoutId) : [];

  if (!workout) {
    return (
      <>
        <StackHeader title="Treino" onBack={pop} />
        <EmptyState
          art="search"
          title="Treino não encontrado"
          message="Ele pode ter sido removido em outro aparelho."
          className="pt-20"
        />
      </>
    );
  }

  const supersetIds = [
    ...new Set(
      workout.exercises
        .map((exercise) => exercise.supersetId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const supersetLetter = (id: string) =>
    String.fromCharCode(65 + Math.max(0, supersetIds.indexOf(id)));

  return (
    <>
      <StackHeader
        title={workout.name}
        onBack={pop}
        right={
          <IconButton
            icon={Share2}
            label="Compartilhar treino"
            onClick={() => setSharing(true)}
          />
        }
      />
      <ShareSheet
        open={sharing}
        onClose={() => setSharing(false)}
        title="Compartilhar treino"
        text={() => shareWorkout(workout)}
        image={() => shareWorkoutImage(workout)}
      />
      <div className="app-column pb-6">
        <div className="px-4 pt-5">
          <p className="text-footnote text-ink-2 first-letter:uppercase">
            {formatDateTime(workout.completedAt)}
          </p>
          <h2 className="text-title-lg font-bold">{workout.name}</h2>
          <button
            type="button"
            onClick={() => setGymOpen(true)}
            className="text-callout mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-full bg-raised py-1 pr-3 pl-2.5 font-medium active:bg-overlay"
          >
            <MapPin size={16} className="text-brand-ink" aria-hidden="true" />
            {gymOf(workout, gyms)?.name ?? (
              <span className="text-ink-2">Adicionar academia</span>
            )}
            <span className="sr-only">. Trocar academia</span>
          </button>
          <div className="mt-4 flex flex-wrap justify-between gap-x-4 gap-y-3">
            <Stat
              label="Tempo"
              value={formatDurationMinutes(workout.durationMinutes)}
              size="sm"
            />
            <Stat
              label="Volume"
              value={formatWeight(workout.totalVolumeKg)}
              unit="kg"
              size="sm"
            />
            <Stat
              label="Séries"
              value={formatNumber(workout.totalSets, 0)}
              size="sm"
            />
            <Stat
              label="Recordes"
              value={workout.prsAchieved.length}
              size="sm"
              icon={
                workout.prsAchieved.length > 0 ? (
                  <Medal size={18} className="self-center" />
                ) : undefined
              }
            />
          </div>
        </div>

        {workout.prsAchieved.length > 0 && (
          <section
            className="mx-4 mt-5 rounded-lg bg-record-soft p-4"
            aria-label="Recordes deste treino"
          >
            <ul className="space-y-2" role="list">
              {workout.prsAchieved.map((text) => (
                <li key={text} className="text-callout flex items-start gap-2">
                  <Medal size={18} className="mt-0.5 shrink-0" />
                  {text}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section
          className="mx-4 mt-5 rounded-lg border border-line bg-surface p-4"
          aria-label="Músculos trabalhados"
        >
          <MuscleMapCard work={historyMuscleWork([workout])} full={6} />
        </section>

        {received.length > 0 && (
          <section
            className="mx-4 mt-5 rounded-lg border border-line bg-surface p-4"
            aria-label="Reações dos amigos"
          >
            <h3 className="text-footnote mb-2 font-semibold text-ink-2">
              Reações dos amigos
            </h3>
            <ReceivedReactions reactions={received} />
          </section>
        )}

        {currentUser && thread.length > 0 && (
          <section
            className="mx-4 mt-5 rounded-lg border border-line bg-surface p-4"
            aria-label="Comentários"
          >
            <CommentsThread
              startOpen
              comments={thread}
              me={comments.me}
              ownerId={currentUser.uid}
              onAdd={(body) => comments.add(currentUser.uid, workoutId, body)}
              onRemove={(comment) => void comments.remove(comment)}
            />
          </section>
        )}

        {workout.notes && (
          <p className="text-callout mx-4 mt-5 rounded-lg border border-line bg-surface px-4 py-3 whitespace-pre-line text-ink-2">
            {workout.notes}
          </p>
        )}

        <ActionSheet
          open={menuIndex !== null}
          onClose={() => setMenuIndex(null)}
          title={
            menuIndex === null
              ? ''
              : (workout.exercises[menuIndex]?.exerciseName ?? '')
          }
          actions={
            menuIndex === null || !workout.exercises[menuIndex]
              ? []
              : [
                  workout.exercises[menuIndex].otherEquipment
                    ? {
                        label: 'Desmarcar máquina de outra academia',
                        description:
                          'Volta a contar para recordes e para "Última vez".',
                        icon: Building2,
                        onSelect: () =>
                          actions.setWorkoutExerciseOtherEquipment(
                            workout.id,
                            menuIndex,
                            false,
                          ),
                      }
                    : {
                        label: 'Máquina de outra academia',
                        description:
                          'Pesos diferentes do normal: saem dos recordes, dos gráficos e de "Última vez".',
                        icon: Building2,
                        onSelect: () => {
                          actions.setWorkoutExerciseOtherEquipment(
                            workout.id,
                            menuIndex,
                            true,
                          );
                          toast({
                            title: 'Marcado como outra academia',
                            description:
                              'Os recordes foram recalculados sem esse exercício.',
                          });
                        },
                      },
                ]
          }
        />
        <ul className="mt-5 space-y-3 px-4" role="list">
          {workout.exercises.map((exercise, index) => {
            const catalog = exercise.exerciseId
              ? findExercise(exercise.exerciseId)
              : undefined;
            const muscle =
              exercise.primaryMuscleGroup ?? catalog?.primaryMuscleGroup;
            const labels = exercise.sets
              ? setLabels(
                  exercise.sets.map((set) => ({
                    setType: set.type,
                    tag: set.tag,
                  })),
                )
              : [];
            const setRecords = workoutSetRecords(workout, exercise);
            return (
              <li
                key={`${exercise.exerciseName}-${index}`}
                className="overflow-hidden rounded-lg border border-line bg-surface"
              >
                <div className="flex items-center">
                  <button
                    type="button"
                    disabled={!catalog}
                    onClick={() =>
                      catalog &&
                      push({ name: 'exercise', exerciseId: catalog.id })
                    }
                    className="flex min-w-0 flex-1 items-center gap-3 p-3 text-left active:bg-raised disabled:cursor-default disabled:active:bg-transparent"
                  >
                    <ExerciseThumb
                      muscle={muscle}
                      exerciseId={catalog?.id}
                      size={40}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="text-headline block truncate font-semibold">
                        {exercise.exerciseName}
                      </span>
                      <span className="text-caption flex flex-wrap items-center gap-x-1.5 text-ink-2 tabular">
                        {exercise.supersetId && (
                          <span className="text-micro rounded-sm bg-brand-soft px-1.5 py-0.5 font-semibold text-brand-ink">
                            SUPERSET {supersetLetter(exercise.supersetId)}
                          </span>
                        )}
                        {exercise.otherEquipment && (
                          <span className="text-micro inline-flex items-center gap-0.5 rounded-sm bg-raised px-1.5 py-0.5 font-semibold text-ink-2">
                            <Building2 size={11} aria-hidden="true" />
                            OUTRA ACADEMIA
                          </span>
                        )}
                        {exercise.setsCount > 0 && (
                          <span>
                            {exercise.setsCount}{' '}
                            {exercise.setsCount === 1 ? 'série' : 'séries'}
                            {exercise.totalVolumeKg > 0 &&
                              ` · ${formatWeight(exercise.totalVolumeKg)} kg`}
                          </span>
                        )}
                      </span>
                    </span>
                    {catalog && (
                      <ChevronRight
                        size={20}
                        className="text-ink-3"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                  <IconButton
                    icon={MoreHorizontal}
                    label={`Opções de ${exercise.exerciseName}`}
                    size="sm"
                    onClick={() => setMenuIndex(index)}
                    className="mr-1.5"
                  />
                </div>
                {exercise.notes && (
                  <p className="text-callout mx-3 mb-3 rounded-md bg-raised px-3 py-2 whitespace-pre-line text-ink-2">
                    {exercise.notes}
                  </p>
                )}
                {exercise.sets && exercise.sets.length > 0 ? (
                  <table className="w-full border-t border-line">
                    <thead className="sr-only">
                      <tr>
                        <th scope="col">Série</th>
                        <th scope="col">Peso e repetições</th>
                        <th scope="col">1RM estimado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {exercise.sets.map((set, setIndex) => {
                        const warmup = set.type === 'warmup';
                        const records = (setRecords[setIndex] ?? []).map(
                          (type) => RECORD_LABELS[type],
                        );
                        return (
                          <tr key={setIndex}>
                            <td className="w-14 py-2 pl-3">
                              <span
                                className={cx(
                                  'text-callout grid h-7 w-8 place-items-center rounded-md font-bold',
                                  warmup
                                    ? 'bg-warmup-soft text-warmup'
                                    : 'bg-raised text-ink',
                                )}
                              >
                                {labels[setIndex]}
                              </span>
                            </td>
                            <td className="text-body py-2 font-medium tabular">
                              {formatSetResult(set)}
                              {(set.tag || set.rpe || records.length > 0) && (
                                <span className="ml-2 inline-flex gap-1 align-middle">
                                  <RecordBadge labels={records} />
                                  {set.tag && (
                                    <span className="text-micro rounded-sm bg-danger-soft px-1.5 py-0.5 font-semibold text-danger-ink">
                                      {set.tag === 'failure' ? 'FALHA' : 'DROP'}
                                    </span>
                                  )}
                                  {set.rpe && (
                                    <span className="text-micro rounded-sm bg-raised px-1.5 py-0.5 font-semibold text-ink-2">
                                      RPE {formatNumber(set.rpe)}
                                    </span>
                                  )}
                                </span>
                              )}
                            </td>
                            <td className="text-footnote py-2 pr-4 text-right text-ink-3 tabular">
                              {!warmup &&
                              set.weightKg > 0 &&
                              set.repetitions > 0
                                ? `1RM ${formatWeight(Math.round(estimateOneRepMax(set.weightKg, set.repetitions)))} kg`
                                : ''}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  !exercise.sets && (
                    <p className="text-callout border-t border-line px-3 py-3 text-ink-2">
                      {exercise.setsCount}{' '}
                      {exercise.setsCount === 1 ? 'série' : 'séries'} · melhor
                      carga {formatWeight(exercise.bestWeightKg)} kg
                    </p>
                  )
                )}
              </li>
            );
          })}
        </ul>
      </div>
      <GymPickerSheet
        open={gymOpen}
        value={workout.gymId ?? null}
        onClose={() => setGymOpen(false)}
        onChange={(id) => actions.setWorkoutGym(workout.id, id)}
      />
    </>
  );
}
