import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  Building2,
  Calculator,
  Check,
  ChevronDown,
  ChevronUp,
  ChevronsDown,
  Dumbbell,
  Flag,
  Flame,
  Hourglass,
  Info,
  MoreHorizontal,
  Pencil,
  Plus,
  Replace,
  StickyNote,
  Timer,
  Trash2,
  Trophy,
  Users,
} from 'lucide-react';
import { actions, useAppStore, type FinishResult } from '../store';
import type {
  ActiveExerciseSession,
  CompletedSet,
  PersonalRecordType,
  SetEntry,
} from '../lib/types';
import {
  formatClock,
  formatNumber,
  formatRepRange,
  formatRestLabel,
  formatWeight,
} from '../lib/format';
import {
  RECORD_LABELS,
  alignPreviousSets,
  beatsRecord,
  bestRecordValues,
  cardioFields,
  countPendingSets,
  hasCardioResult,
  hasResult,
  isCardio,
  cachedPreviousSets,
  recordsBySet,
  setLabels,
  setNames,
  setProgress,
  setRecordValue,
  summarizeActiveWorkout,
  type RecordBests,
} from '../lib/training';
import { haptic } from '../lib/haptics';
import { celebrate } from '../lib/celebrate';
import { primeRestSound } from '../lib/restAlert';
import { useNavigation } from '../navigation/Navigator';
import { Button, IconButton } from '../ui/Button';
import {
  EmptyState,
  ExerciseThumb,
  InlineNotice,
  Medal,
  RecordBadge,
} from '../ui/Feedback';
import { NumericInput, TextField } from '../ui/Form';
import {
  ActionSheet,
  Sheet,
  useConfirm,
  useToast,
  type SheetAction,
} from '../ui/Overlay';
import {
  cx,
  useBackLayer,
  useNow,
  usePresence,
  useScrollLock,
} from '../ui/core';
import { ExercisePicker } from './ExercisePicker';
import { RestTimerBar } from './RestTimer';
import { HoldTimerSheet, PlateCalculatorSheet } from './WorkoutTools';
import { MuscleMapCard, activeMuscleWork } from './MuscleMap';
import { DuoInviteBanner, DuoInviteSheet, DuoPanel, DuoSets } from './Duo';
import { isTimedExercise } from '../lib/plates';
import {
  MAX_DROPS,
  chainEnd,
  dropPlanChoices,
  dropPlanKey,
  dropPlanLabel,
  dropPlanOf,
  isDrop,
} from '../lib/dropSets';
import { ExerciseDetailView } from '../screens/ExerciseDetailScreen';
import { SwipeToDelete, usePullDown } from '../ui/Swipe';
import { DragHandle, SortableList, type DragHandleProps } from '../ui/Sortable';

const REST_OPTIONS = [0, 30, 45, 60, 75, 90, 120, 150, 180, 240, 300];
const SET_GRID =
  'grid grid-cols-[2.5rem_minmax(0,1fr)_4.25rem_3.75rem_2.75rem] items-center gap-2';

/* ------------------------------------------------------------------ */
/* Screen                                                              */
/* ------------------------------------------------------------------ */

export function ActiveWorkoutScreen({
  onFinished,
}: {
  onFinished: (result: FinishResult) => void;
}) {
  const { activeWorkout, prs, history } = useAppStore();
  const { workoutOpen, closeWorkout } = useNavigation();
  const confirm = useConfirm();
  const toast = useToast();

  const open = workoutOpen && Boolean(activeWorkout);
  const { mounted, closing, onExited } = usePresence(open, 460);
  // Pull the header down to minimize, like closing a sheet.
  const pull = usePullDown(closeWorkout);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) pull.reset();
  }
  useBackLayer(open, closeWorkout);
  useScrollLock(mounted);

  // Keep rendering the last session while the sheet slides away after finishing.
  const [lastWorkout, setLastWorkout] = useState(activeWorkout);
  if (activeWorkout && activeWorkout !== lastWorkout)
    setLastWorkout(activeWorkout);
  const workout = activeWorkout ?? lastWorkout;

  const [pickerOpen, setPickerOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [restPickerOpen, setRestPickerOpen] = useState(false);
  const [duoOpen, setDuoOpen] = useState(false);
  const [infoExerciseId, setInfoExerciseId] = useState<string | null>(null);
  const [swapIndex, setSwapIndex] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const bests = useMemo(() => bestRecordValues(prs), [prs]);
  const exerciseKeys = (workout?.exercises ?? []).map(
    (exercise, index) => exercise.key ?? `${exercise.exerciseId}-${index}`,
  );

  // Scroll to exercises added to the session already on screen — not when a
  // new session opens (it must start at the top).
  const sessionId = workout?.id ?? null;
  const exerciseCount = workout?.exercises.length ?? 0;
  const previous = useRef({ sessionId, exerciseCount });
  useEffect(() => {
    const before = previous.current;
    if (
      before.sessionId === sessionId &&
      exerciseCount > before.exerciseCount
    ) {
      scrollRef.current?.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: 'smooth',
      });
    }
    previous.current = { sessionId, exerciseCount };
  }, [sessionId, exerciseCount]);

  if (!mounted || !workout) return null;

  const summary = summarizeActiveWorkout(workout);
  const currentIndex = workout.exercises.findIndex((exercise) =>
    exercise.sets.some((set) => !set.completed),
  );

  const finish = async () => {
    const completed = workout.exercises.reduce(
      (total, exercise) =>
        total +
        exercise.sets.filter((set) => set.completed && hasResult(set)).length,
      0,
    );
    if (completed === 0) {
      const discard = await confirm({
        title: 'Nenhuma série concluída',
        message:
          'Marque ao menos uma série com ✓ para salvar este treino, ou descarte-o.',
        confirmLabel: 'Descartar treino',
        cancelLabel: 'Continuar treinando',
        tone: 'danger',
        icon: Dumbbell,
      });
      if (discard) {
        actions.discardActiveWorkout();
        closeWorkout();
        toast({ title: 'Treino descartado' });
      }
      return;
    }

    const pending = countPendingSets(workout);
    const ok = await confirm({
      title: 'Finalizar treino?',
      icon: Trophy,
      message: (
        <>
          {formatNumber(summary.completedSets, 0)}{' '}
          {summary.completedSets === 1 ? 'série' : 'séries'} ·{' '}
          {formatWeight(summary.volumeKg)} kg de volume.
          {pending > 0 && (
            <span className="mt-2 block text-warmup">
              {pending}{' '}
              {pending === 1
                ? 'série não marcada será descartada'
                : 'séries não marcadas serão descartadas'}
              .
            </span>
          )}
        </>
      ),
      confirmLabel: 'Finalizar treino',
      cancelLabel: 'Voltar ao treino',
    });
    if (!ok) return;
    const result = actions.finishActiveWorkout();
    if (!result) return;
    haptic(result.records.length > 0 ? 'celebrate' : 'success');
    closeWorkout();
    onFinished(result);
  };

  const discard = async () => {
    const ok = await confirm({
      title: 'Descartar treino?',
      message: 'As séries registradas neste treino serão perdidas.',
      confirmLabel: 'Descartar treino',
      cancelLabel: 'Continuar treinando',
      tone: 'danger',
      icon: Trash2,
    });
    if (!ok) return;
    actions.discardActiveWorkout();
    closeWorkout();
    toast({ title: 'Treino descartado' });
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Treino em andamento: ${workout.name}`}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && closing) onExited();
      }}
      className={cx(
        'fixed inset-0 z-45 flex flex-col bg-canvas',
        closing ? 'animate-sheet-out' : 'animate-sheet-in',
      )}
      style={{
        translate: `0 ${pull.offset}px`,
        transition: pull.pulling ? 'none' : 'translate 240ms var(--ease-sheet)',
      }}
    >
      {/* Top bar + session strip (pull down to minimize) */}
      <header
        {...pull.handlers}
        className="pt-safe shrink-0 touch-none border-b border-line bg-surface select-none"
      >
        <div
          className="mx-auto mt-1.5 h-1 w-9 rounded-full bg-line-strong"
          aria-hidden="true"
        />
        <div className="app-column flex h-13 items-center gap-1 px-2">
          <IconButton
            icon={ChevronDown}
            label="Minimizar treino"
            onClick={closeWorkout}
          />
          <button
            type="button"
            onClick={() => setRenaming(true)}
            className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 py-2 text-left active:bg-raised"
            aria-label={`Renomear treino ${workout.name}`}
          >
            <span className="text-headline truncate font-semibold">
              {workout.name}
            </span>
            <Pencil
              size={14}
              className="shrink-0 text-ink-3"
              aria-hidden="true"
            />
          </button>
          <IconButton
            icon={MoreHorizontal}
            label="Opções do treino"
            onClick={() => setMenuOpen(true)}
          />
          <Button size="sm" icon={Flag} onClick={finish} className="ml-1">
            Finalizar
          </Button>
        </div>
        <div className="app-column px-4 pt-1 pb-3">
          <div className="flex items-end gap-4">
            <div className="min-w-0 flex-1">
              <p className="text-caption text-ink-2">Tempo de treino</p>
              <ElapsedClock startedAt={workout.startedAt} />
            </div>
            <div className="text-right">
              <p className="text-caption text-ink-2">Volume</p>
              <p className="font-metric text-metric-sm tabular">
                {formatWeight(summary.volumeKg)}
                <span className="text-caption ml-0.5 font-sans text-ink-2">
                  kg
                </span>
              </p>
            </div>
            <div className="text-right">
              <p className="text-caption text-ink-2">Séries</p>
              <p className="font-metric text-metric-sm tabular">
                {summary.completedSets}
                <span className="text-caption font-sans text-ink-2">
                  /{summary.totalSets}
                </span>
              </p>
            </div>
          </div>
          <SessionProgress exercises={workout.exercises} />
        </div>
      </header>

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        <div className="app-column space-y-3 px-3 pt-3 pb-40">
          <DuoInviteBanner />
          <DuoPanel />
          {workout.exercises.length === 0 ? (
            <EmptyState
              art="dumbbell"
              title="Treino vazio"
              message="Adicione os exercícios que você vai fazer hoje. Carga e repetições do último treino aparecem como referência."
            />
          ) : (
            <>
              {workout.deload && (
                <InlineNotice tone="info">
                  Semana de deload: metade das séries e cargas confortáveis. O
                  objetivo é recuperar, não bater recorde.
                </InlineNotice>
              )}
              <WorkoutMuscles exercises={workout.exercises} />
              <SortableList
                label="Exercícios do treino"
                ids={exerciseKeys}
                nameOf={(key) =>
                  workout.exercises[exerciseKeys.indexOf(key)]?.exerciseName ??
                  ''
                }
                onMove={actions.reorderActiveExercise}
                className="space-y-3"
                renderOverlay={(key) => {
                  const exercise = workout.exercises[exerciseKeys.indexOf(key)];
                  return exercise ? (
                    <ExercisePreview exercise={exercise} />
                  ) : null;
                }}
              >
                {(key, index, { handle, sorting }) => {
                  const exercise = workout.exercises[index];
                  return (
                    <ExerciseBlock
                      exercise={exercise}
                      index={index}
                      total={workout.exercises.length}
                      current={index === currentIndex}
                      previous={cachedPreviousSets(
                        history,
                        exercise.exerciseId,
                        exercise.exerciseName,
                        Boolean(exercise.otherEquipment),
                      )}
                      bests={bests.get(exercise.exerciseId)}
                      handle={handle}
                      compact={sorting}
                      onShowInfo={() => setInfoExerciseId(exercise.exerciseId)}
                      onSwap={() => setSwapIndex(index)}
                    />
                  );
                }}
              </SortableList>
            </>
          )}

          <div className="pt-2">
            <Button
              size="lg"
              variant="tinted"
              block
              icon={Plus}
              onClick={() => setPickerOpen(true)}
            >
              Adicionar exercício
            </Button>
          </div>
        </div>
      </div>

      <RestTimerBar />

      <ActionSheet
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        title={workout.name}
        actions={[
          {
            label: 'Renomear treino',
            icon: Pencil,
            onSelect: () => setRenaming(true),
          },
          {
            label: 'Iniciar descanso',
            icon: Timer,
            onSelect: () => setRestPickerOpen(true),
          },
          {
            label: 'Treinar junto',
            description:
              'Seu amigo recebe este mesmo treino e cada um marca as suas séries',
            icon: Users,
            onSelect: () => setDuoOpen(true),
          },
          {
            label: 'Descartar treino',
            icon: Trash2,
            tone: 'danger',
            onSelect: discard,
          },
        ]}
      />
      <DuoInviteSheet open={duoOpen} onClose={() => setDuoOpen(false)} />
      <ExercisePicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onConfirm={(exercises) => {
          actions.addExercisesToActiveWorkout(exercises);
          haptic('tap');
        }}
      />
      <ExercisePicker
        open={swapIndex !== null}
        mode="single"
        title={
          swapIndex !== null && workout.exercises[swapIndex]
            ? `Trocar ${workout.exercises[swapIndex].exerciseName}`
            : 'Trocar exercício'
        }
        excludeIds={
          swapIndex !== null && workout.exercises[swapIndex]
            ? [workout.exercises[swapIndex].exerciseId]
            : undefined
        }
        onClose={() => setSwapIndex(null)}
        onConfirm={async ([replacement]) => {
          const index = swapIndex;
          const current = index !== null ? workout.exercises[index] : null;
          if (index === null || !current || !replacement) return;
          const done = current.sets.filter((set) => set.completed).length;
          if (done > 0) {
            const ok = await confirm({
              title: `Trocar ${current.exerciseName}?`,
              message: `${done} ${done === 1 ? 'série concluída dele será descartada' : 'séries concluídas dele serão descartadas'}. As séries continuam, agora para ${replacement.name}.`,
              confirmLabel: 'Trocar exercício',
              icon: Replace,
            });
            if (!ok) return;
          }
          actions.swapActiveExercise(index, replacement);
          haptic('tap');
          toast({
            tone: 'success',
            title: 'Exercício trocado',
            description: `${current.exerciseName} → ${replacement.name}`,
          });
        }}
      />
      <RenameSheet
        open={renaming}
        name={workout.name}
        onClose={() => setRenaming(false)}
      />
      <RestStartSheet
        open={restPickerOpen}
        onClose={() => setRestPickerOpen(false)}
      />
      <Sheet
        open={infoExerciseId !== null}
        onClose={() => setInfoExerciseId(null)}
        size="tall"
        bodyClassName="px-0 pb-0"
      >
        {infoExerciseId && (
          <ExerciseDetailView exerciseId={infoExerciseId} embedded />
        )}
      </Sheet>
    </div>,
    document.body,
  );
}

/** Only this node re-renders every second. */
function ElapsedClock({ startedAt }: { startedAt: string }) {
  const now = useNow(1000);
  const seconds = Math.max(
    0,
    Math.floor((now - new Date(startedAt).getTime()) / 1000),
  );
  return (
    <p
      className="font-metric text-metric-lg text-brand-ink tabular"
      aria-live="off"
    >
      {formatClock(seconds)}
    </p>
  );
}

const MAP_KEY = 'forgeflow_workout_map';

/** Today's muscles lighting up as sets are done; folds away on a tap. */
function WorkoutMuscles({ exercises }: { exercises: ActiveExerciseSession[] }) {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(MAP_KEY) !== 'closed';
    } catch {
      return true;
    }
  });
  const work = useMemo(() => activeMuscleWork(exercises), [exercises]);
  const toggle = () => {
    setOpen(!open);
    try {
      localStorage.setItem(MAP_KEY, open ? 'closed' : 'open');
    } catch {
      // Remembered for this visit only.
    }
  };
  return (
    <section className="rounded-lg border border-line bg-surface">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left"
      >
        <span className="text-callout font-semibold">Músculos de hoje</span>
        {open ? (
          <ChevronUp size={18} className="text-ink-3" aria-hidden="true" />
        ) : (
          <ChevronDown size={18} className="text-ink-3" aria-hidden="true" />
        )}
      </button>
      {open && (
        <MuscleMapCard
          work={work}
          full={6}
          height={140}
          className="px-3 pb-3"
        />
      )}
    </section>
  );
}

/** One segment per exercise, sized by its sets and filled as they are done. */
function SessionProgress({
  exercises,
}: {
  exercises: ActiveExerciseSession[];
}) {
  if (exercises.length === 0) return null;
  return (
    <div className="mt-3 flex h-1.5 gap-1" aria-hidden="true">
      {exercises.map((exercise, index) => {
        const done = exercise.sets.filter((set) => set.completed).length;
        const total = Math.max(1, exercise.sets.length);
        return (
          <span
            key={`${exercise.exerciseId}-${index}`}
            className="h-full overflow-hidden rounded-full bg-raised"
            style={{ flexGrow: total, flexBasis: 0 }}
          >
            <span
              className="block h-full rounded-full bg-brand transition-[width] duration-500 ease-standard"
              style={{ width: `${(done / total) * 100}%` }}
            />
          </span>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Exercise block                                                      */
/* ------------------------------------------------------------------ */

function ExerciseBlock({
  exercise,
  index,
  total,
  current,
  previous,
  bests,
  handle,
  compact,
  onShowInfo,
  onSwap,
}: {
  exercise: ActiveExerciseSession;
  index: number;
  total: number;
  current: boolean;
  previous: CompletedSet[] | null;
  bests: RecordBests | undefined;
  handle: DragHandleProps;
  /** Folded to its header while the exercises are being reordered. */
  compact: boolean;
  onShowInfo: () => void;
  onSwap: () => void;
}) {
  const confirm = useConfirm();
  const [menuOpen, setMenuOpen] = useState(false);
  const [restOpen, setRestOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [platesOpen, setPlatesOpen] = useState(false);
  const [timerOpen, setTimerOpen] = useState(false);
  const [dropOpen, setDropOpen] = useState(false);
  const [collapsedChoice, setCollapsedChoice] = useState<boolean | null>(null);
  const toast = useToast();
  const otherGym = Boolean(exercise.otherEquipment);
  const cardio = isCardio(exercise.primaryMuscleGroup);
  const timed = !cardio && isTimedExercise(exercise.exerciseName);
  // The tools fill the next set still to do (or the last one).
  const nextSet = Math.max(
    0,
    exercise.sets.findIndex((set) => !set.completed) === -1
      ? exercise.sets.length - 1
      : exercise.sets.findIndex((set) => !set.completed),
  );
  const labels = setLabels(exercise.sets);
  const names = setNames(exercise.sets);
  const dropPlan = cardio ? null : dropPlanOf(exercise.sets);
  const progress = setProgress(exercise.sets);
  const previousBySet = alignPreviousSets(exercise.sets, previous);
  const rest = exercise.restSeconds ?? 90;
  const doneCount = exercise.sets.filter((set) => set.completed).length;
  const allDone =
    exercise.sets.length > 0 && doneCount === exercise.sets.length;
  // A finished exercise stays open; the person folds it if they want.
  const collapsed = compact || (allDone && collapsedChoice === true);
  const volume = exercise.sets
    .filter((set) => set.completed && set.setType === 'working')
    .reduce((sum, set) => sum + set.weightKg * set.repetitions, 0);

  // Records this session would set, against the bests before the workout.
  const recordInputs = exercise.sets.map((set) => ({
    counts: set.completed && set.setType === 'working',
    weightKg: set.weightKg,
    repetitions: set.repetitions,
  }));
  const beats = (type: PersonalRecordType, value: number) =>
    // Another gym's machine: its loads never make a record here.
    !otherGym && beatsRecord(bests, type, value);
  const setRecords = recordsBySet(recordInputs, beats);
  const recordsIfCompleted = (setIndex: number, done: SetEntry) =>
    recordsBySet(
      recordInputs.map((input, i) =>
        i === setIndex
          ? {
              counts: done.setType === 'working',
              weightKg: done.weightKg,
              repetitions: done.repetitions,
            }
          : input,
      ),
      beats,
    )[setIndex];

  const remove = async () => {
    if (doneCount > 0) {
      const ok = await confirm({
        title: `Remover ${exercise.exerciseName}?`,
        message: `${doneCount} ${doneCount === 1 ? 'série concluída será perdida' : 'séries concluídas serão perdidas'}.`,
        confirmLabel: 'Remover exercício',
        tone: 'danger',
        icon: Trash2,
      });
      if (!ok) return;
    }
    actions.removeExerciseFromActiveWorkout(index);
  };

  const menu: SheetAction[] = [
    ...(!cardio
      ? [
          {
            label: 'Adicionar série de aquecimento',
            icon: Flame,
            onSelect: () => {
              setCollapsedChoice(false);
              actions.addSetToActiveExercise(index, 'warmup');
            },
          },
        ]
      : []),
    ...(!cardio
      ? [
          {
            label: 'Drop set',
            description: dropPlan
              ? dropPlanLabel(dropPlan)
              : 'Baixar a carga e continuar sem descanso',
            icon: ChevronsDown,
            onSelect: () => setDropOpen(true),
          },
        ]
      : []),
    { label: 'Trocar exercício', icon: Replace, onSelect: onSwap },
    {
      label: otherGym
        ? 'Desmarcar máquina de outra academia'
        : 'Máquina de outra academia',
      description: otherGym
        ? 'Volta a contar para recordes e para "Última vez".'
        : 'Pesos diferentes do normal: não contam para recordes nem para "Última vez".',
      icon: Building2,
      onSelect: () => {
        actions.setExerciseOtherEquipment(index, !otherGym);
        if (!otherGym)
          toast({
            title: 'Máquina de outra academia',
            description:
              'Esses pesos ficam fora dos recordes e da comparação com a última vez.',
          });
      },
    },
    ...(!cardio
      ? [
          {
            label: 'Calculadora de anilhas',
            icon: Calculator,
            onSelect: () => setPlatesOpen(true),
          },
        ]
      : []),
    ...(!timed
      ? [
          {
            label: 'Cronômetro',
            icon: Hourglass,
            onSelect: () => setTimerOpen(true),
          },
        ]
      : []),
    { label: 'Ver detalhes do exercício', icon: Info, onSelect: onShowInfo },
    ...(index > 0
      ? [
          {
            label: 'Mover para cima',
            icon: ArrowUp,
            onSelect: () => actions.moveExerciseInActiveWorkout(index, -1),
          },
        ]
      : []),
    ...(index < total - 1
      ? [
          {
            label: 'Mover para baixo',
            icon: ArrowDown,
            onSelect: () => actions.moveExerciseInActiveWorkout(index, 1),
          },
        ]
      : []),
    {
      label: 'Remover exercício',
      icon: Trash2,
      tone: 'danger',
      onSelect: remove,
    },
  ];

  return (
    <section
      className={cx(
        'rounded-lg border bg-surface transition-shadow',
        current ? 'ember-edge border-transparent' : 'border-line',
      )}
      aria-label={exercise.exerciseName}
    >
      <div className="flex items-center gap-2 px-3 pt-3">
        <DragHandle
          handle={handle}
          label={`Arrastar ${exercise.exerciseName} para reordenar`}
          className="-ml-1.5 w-7"
        />
        <ExerciseThumb
          muscle={exercise.primaryMuscleGroup}
          exerciseId={exercise.exerciseId}
          size={40}
        />
        <button
          type="button"
          onClick={onShowInfo}
          className="min-w-0 flex-1 text-left"
        >
          <h3 className="text-headline truncate font-semibold">
            {exercise.exerciseName}
          </h3>
          <p className="text-caption flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-ink-2 tabular">
            {allDone ? (
              <span className="inline-flex items-center gap-1 font-semibold text-brand-ink">
                <Check size={12} strokeWidth={3} aria-hidden="true" />
                {/* Cardio shows time and distance alone: they fill the line. */}
                {cardio
                  ? cardioTotal(exercise.sets)
                  : `Concluído · ${formatWeight(volume)} kg`}
              </span>
            ) : (
              <>
                {otherGym && (
                  <span className="text-micro inline-flex items-center gap-0.5 rounded-sm bg-raised px-1.5 py-0.5 font-semibold whitespace-nowrap text-ink-2">
                    <Building2 size={11} aria-hidden="true" />
                    OUTRA ACADEMIA
                  </span>
                )}
                {progress.done}/{progress.total}{' '}
                {progress.total === 1 ? 'série' : 'séries'}
                {exercise.targetMinutes && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Meta {exercise.targetMinutes} min</span>
                  </>
                )}
                {exercise.targetReps && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      Meta{' '}
                      {formatRepRange(
                        exercise.targetReps.min,
                        exercise.targetReps.max,
                      )}{' '}
                      reps
                    </span>
                  </>
                )}
                {(bests?.weight ?? 0) > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <Medal size={12} /> {formatWeight(bests?.weight ?? 0)} kg
                    </span>
                  </>
                )}
              </>
            )}
          </p>
        </button>
        {allDone && !compact && (
          <IconButton
            icon={collapsed ? ChevronDown : ChevronUp}
            label={collapsed ? 'Mostrar séries' : 'Recolher séries'}
            size="sm"
            onClick={() => setCollapsedChoice(!collapsed)}
          />
        )}
        <IconButton
          icon={MoreHorizontal}
          label={`Opções de ${exercise.exerciseName}`}
          size="sm"
          onClick={() => setMenuOpen(true)}
        />
      </div>

      {!collapsed && (
        <div className="px-3 pb-3">
          <DuoSets exerciseId={exercise.exerciseId} />
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setRestOpen(true)}
              className="text-footnote inline-flex h-8 items-center gap-1.5 rounded-full bg-raised px-3 font-semibold active:bg-overlay"
              aria-label={`Descanso: ${formatRestLabel(rest)}`}
            >
              <Timer size={14} className="text-brand-ink" aria-hidden="true" />
              {rest > 0 ? formatClock(rest) : 'Sem descanso'}
            </button>
            {timed && (
              <button
                type="button"
                onClick={() => setTimerOpen(true)}
                className="text-footnote inline-flex h-8 items-center gap-1.5 rounded-full bg-brand-soft px-3 font-semibold text-brand-ink active:bg-overlay"
              >
                <Hourglass size={14} aria-hidden="true" />
                Cronômetro
              </button>
            )}
            {!exercise.notes && !noteOpen && (
              <button
                type="button"
                onClick={() => setNoteOpen(true)}
                className="text-footnote inline-flex h-8 items-center gap-1.5 rounded-full bg-raised px-3 font-semibold text-ink-2 active:bg-overlay"
              >
                <StickyNote size={14} aria-hidden="true" />
                Nota
              </button>
            )}
            {!cardio && (
              <button
                type="button"
                onClick={() => setDropOpen(true)}
                aria-label={`Drop set: ${dropPlanLabel(dropPlan)}`}
                className={cx(
                  'text-footnote inline-flex h-8 items-center gap-1.5 rounded-full px-3 font-semibold active:bg-overlay',
                  dropPlan
                    ? 'bg-danger-soft text-danger-ink'
                    : 'bg-raised text-ink-2',
                )}
              >
                <ChevronsDown size={14} aria-hidden="true" />
                Drop set
              </button>
            )}
          </div>

          {(exercise.notes || noteOpen) && (
            <label className="mt-2 block">
              <span className="sr-only">Notas de {exercise.exerciseName}</span>
              <textarea
                value={exercise.notes ?? ''}
                onChange={(event) =>
                  actions.setExerciseNotes(index, event.target.value)
                }
                autoFocus={noteOpen && !exercise.notes}
                placeholder="Como foi? Ajuste de banco, pegada…"
                rows={1}
                maxLength={500}
                className="text-callout w-full resize-none rounded-md bg-raised px-3 py-2 [field-sizing:content] outline-none placeholder:text-ink-3 focus:ring-2 focus:ring-brand-ink"
              />
            </label>
          )}

          <div
            className={cx(
              SET_GRID,
              'text-micro mt-3 px-1 font-semibold tracking-wider text-ink-3 uppercase',
            )}
            aria-hidden="true"
          >
            <span className="text-center">Série</span>
            <span>Última vez</span>
            <span className="text-center">{cardio ? 'Min' : 'kg'}</span>
            <span className="text-center">
              {cardio ? 'Km' : timed ? 'Seg' : 'Reps'}
            </span>
            <span className="grid place-items-center">
              <Check size={14} strokeWidth={3} />
            </span>
          </div>

          <div
            className="mt-1 space-y-1"
            role="list"
            aria-label={`Séries de ${exercise.exerciseName}`}
          >
            {exercise.sets.map((set, setIndex) => (
              <SetRow
                key={set.id}
                set={set}
                label={labels[setIndex]}
                name={names[setIndex]}
                drops={
                  isDrop(set)
                    ? 0
                    : chainEnd(exercise.sets, setIndex) - setIndex - 1
                }
                previous={previousBySet[setIndex]}
                exerciseIndex={index}
                exerciseKey={exercise.key}
                setIndex={setIndex}
                exerciseName={exercise.exerciseName}
                records={setRecords[setIndex]}
                recordsIfCompleted={(done) =>
                  recordsIfCompleted(setIndex, done)
                }
                bests={bests}
                canRemove={
                  // A set leaves with its drops: something must remain.
                  isDrop(set) ||
                  exercise.sets.length >
                    chainEnd(exercise.sets, setIndex) - setIndex
                }
                cardio={cardio}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              setCollapsedChoice(false);
              actions.addSetToActiveExercise(index);
            }}
            className="text-callout mt-2 flex h-10 w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-line-strong font-semibold text-ink-2 active:bg-raised"
          >
            <Plus size={16} strokeWidth={2.5} aria-hidden="true" />
            Adicionar série
          </button>
        </div>
      )}
      {collapsed && <div className="h-3" aria-hidden="true" />}

      <ActionSheet
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        title={exercise.exerciseName}
        actions={menu}
      />
      <PlateCalculatorSheet
        open={platesOpen}
        onClose={() => setPlatesOpen(false)}
        initialKg={exercise.sets[nextSet]?.weightKg ?? 0}
        onUse={(weightKg) =>
          exercise.sets[nextSet] &&
          actions.updateSetActiveWorkout(index, nextSet, { weightKg })
        }
      />
      <HoldTimerSheet
        open={timerOpen}
        onClose={() => setTimerOpen(false)}
        exerciseName={exercise.exerciseName}
        onRecord={(seconds) => {
          if (!exercise.sets[nextSet]) return;
          setCollapsedChoice(false);
          actions.updateSetActiveWorkout(index, nextSet, {
            ...(cardio
              ? { durationSeconds: seconds }
              : { repetitions: seconds }),
            completed: true,
          });
          haptic('success');
        }}
      />
      <ActionSheet
        open={restOpen}
        onClose={() => setRestOpen(false)}
        title="Tempo de descanso"
        actions={REST_OPTIONS.map((seconds) => ({
          label: formatRestLabel(seconds),
          icon: seconds === rest ? Check : undefined,
          tone: seconds === rest ? 'brand' : 'default',
          onSelect: () => actions.setExerciseRest(index, seconds),
        }))}
      />
      <ActionSheet
        open={dropOpen}
        onClose={() => setDropOpen(false)}
        title="Drop set"
        actions={dropPlanChoices(dropPlan).map((choice) => ({
          label: choice.label,
          icon: choice.key === dropPlanKey(dropPlan) ? Check : undefined,
          tone: choice.key === dropPlanKey(dropPlan) ? 'brand' : 'default',
          onSelect: () => {
            setCollapsedChoice(false);
            actions.setDropSetActiveExercise(index, choice.plan);
            haptic('tap');
          },
        }))}
      />
    </section>
  );
}

/** Compact copy of an exercise that follows the finger while dragged. */
function ExercisePreview({ exercise }: { exercise: ActiveExerciseSession }) {
  const { done, total } = setProgress(exercise.sets);
  return (
    <div className="flex items-center gap-3 rounded-lg bg-surface p-3">
      <ExerciseThumb
        muscle={exercise.primaryMuscleGroup}
        exerciseId={exercise.exerciseId}
        size={40}
      />
      <p className="text-headline min-w-0 flex-1 truncate font-semibold">
        {exercise.exerciseName}
      </p>
      <span className="text-footnote text-ink-2 tabular">
        {done}/{total} {total === 1 ? 'série' : 'séries'}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Set row                                                             */
/* ------------------------------------------------------------------ */

/** "20min · 3,2km" for the "last time" column. */
function cardioShort(set: { durationSeconds?: number; distanceKm?: number }) {
  const parts: string[] = [];
  if (set.durationSeconds)
    parts.push(`${formatNumber(set.durationSeconds / 60, 1)}min`);
  if (set.distanceKm) parts.push(`${formatNumber(set.distanceKm, 1)}km`);
  return parts.join(' · ') || '—';
}

/** "25 min · 4,1 km": what the completed cardio sets add up to. */
function cardioTotal(sets: SetEntry[]): string {
  const done = sets.filter((set) => set.completed);
  const seconds = done.reduce(
    (sum, set) => sum + (set.durationSeconds ?? 0),
    0,
  );
  const km = done.reduce((sum, set) => sum + (set.distanceKm ?? 0), 0);
  const parts: string[] = [];
  if (seconds > 0) parts.push(`${formatNumber(seconds / 60, 1)} min`);
  if (km > 0) parts.push(`${formatNumber(km, 2)} km`);
  return parts.join(' · ') || 'cardio';
}

function SetRow({
  set,
  label,
  name,
  drops,
  previous,
  exerciseIndex,
  exerciseKey,
  setIndex,
  exerciseName,
  records,
  recordsIfCompleted,
  bests,
  canRemove,
  cardio,
}: {
  set: SetEntry;
  /** "A", "2" or "D1" (a drop). */
  label: string;
  /** The same in words: "série 2", "drop 1 da série 2". */
  name: string;
  /** Drops right below this set. */
  drops: number;
  previous: CompletedSet | null;
  exerciseIndex: number;
  exerciseKey: string | undefined;
  setIndex: number;
  exerciseName: string;
  /** Record types this set currently holds in the session. */
  records: PersonalRecordType[];
  /** Record types it would take, done with these values. */
  recordsIfCompleted: (done: SetEntry) => PersonalRecordType[];
  bests: RecordBests | undefined;
  canRemove: boolean;
  /** Time and distance instead of load × reps. */
  cardio: boolean;
}) {
  const toast = useToast();
  const [menuOpen, setMenuOpen] = useState(false);
  const [platesOpen, setPlatesOpen] = useState(false);
  const repsRef = useRef<HTMLInputElement>(null);
  const minutesRef = useRef<HTMLInputElement>(null);
  const warmup = set.setType === 'warmup';
  const drop = isDrop(set);
  const of = `${drop ? 'do' : 'da'} ${name}`;
  const title = name.charAt(0).toUpperCase() + name.slice(1);
  const update = (updates: Partial<SetEntry>) =>
    actions.updateSetActiveWorkout(exerciseIndex, setIndex, updates);

  const isRecord = set.completed && records.length > 0;

  // 0 kg typed on purpose: bodyweight today, with load last time.
  const [noLoad, setNoLoad] = useState(false);

  const toggle = (event: MouseEvent<HTMLButtonElement>) => {
    // iOS keeps the field focused, and it would go on showing what was typed.
    if (document.activeElement instanceof HTMLInputElement)
      document.activeElement.blur();
    // A tap here lets the end of the rest play a sound later.
    primeRestSound();
    // An empty field shows last time's number in grey: ticking takes it,
    // instead of saving 0 kg.
    const filled: Partial<SetEntry> =
      set.completed || !previous
        ? {}
        : cardio
          ? hasCardioResult(set)
            ? {}
            : cardioFields(previous)
          : {
              ...(set.weightKg <= 0 && !noLoad
                ? { weightKg: previous.weightKg }
                : {}),
              ...(set.repetitions <= 0
                ? { repetitions: previous.repetitions }
                : {}),
            };
    const done: SetEntry = { ...set, ...filled };
    if (cardio && !set.completed && !hasCardioResult(done)) {
      toast({
        tone: 'error',
        title: 'Informe o tempo',
        description: 'Digite os minutos (ou a distância) desta série.',
      });
      minutesRef.current?.focus();
      return;
    }
    if (!cardio && !set.completed && done.repetitions <= 0) {
      toast({
        tone: 'error',
        title: 'Informe as repetições',
        description: 'Digite quantas repetições você fez nesta série.',
      });
      repsRef.current?.focus();
      return;
    }
    // Celebrate beating an existing best; a first-ever value still gets the
    // medal but no toast, or every new exercise would interrupt the session.
    const beaten = set.completed
      ? []
      : recordsIfCompleted(done).filter((type) => bests?.[type] !== undefined);
    const completedNow = update({ ...filled, completed: !set.completed });
    haptic(completedNow ? 'success' : 'tap');
    if (completedNow && beaten.length > 0) {
      const box = event.currentTarget.getBoundingClientRect();
      celebrate('light', {
        x: box.left + box.width / 2,
        y: box.top + box.height / 2,
      });
      toast({
        tone: 'record',
        title: 'Novo recorde pessoal!',
        description: beaten
          .map(
            (type) =>
              `${RECORD_LABELS[type]}: ${formatWeight(setRecordValue(type, done))} kg`,
          )
          .join(' · '),
      });
    }
  };

  const copyPrevious = () => {
    if (!previous || set.completed) return;
    update(
      cardio
        ? {
            durationSeconds: previous.durationSeconds ?? 0,
            distanceKm: previous.distanceKm ?? 0,
          }
        : { weightKg: previous.weightKg, repetitions: previous.repetitions },
    );
    haptic('tap');
  };
  const previousText = !previous
    ? drop
      ? 'sem pausa'
      : '—'
    : cardio
      ? cardioShort(previous)
      : `${formatWeight(previous.weightKg)}kg × ${previous.repetitions}`;

  const inputClass = cx(
    'text-body h-10 w-full rounded-md text-center font-semibold tabular outline-none transition-colors placeholder:font-normal placeholder:text-ink-3 focus:ring-2 focus:ring-brand-ink',
    set.completed ? 'bg-transparent' : 'bg-raised',
  );

  const removeSet = () => {
    if (!canRemove) return;
    const removed = actions.removeSetFromActiveExercise(
      exerciseIndex,
      setIndex,
    );
    toast({
      title: drop
        ? `${title} apagado`
        : `${warmup ? 'Série de aquecimento' : title} apagada`,
      description: exerciseName,
      action: exerciseKey
        ? {
            label: 'Desfazer',
            onPress: () =>
              actions.restoreSetsToActiveExercise(
                exerciseKey,
                setIndex,
                removed,
              ),
          }
        : undefined,
    });
  };

  return (
    <SwipeToDelete
      role="listitem"
      aria-label={`${warmup ? 'Série de aquecimento' : title}${set.completed ? `, ${drop ? 'concluído' : 'concluída'}` : ''}`}
      disabled={!canRemove}
      onDelete={removeSet}
      className="rounded-md"
    >
      <div
        className={cx(
          SET_GRID,
          'rounded-md px-1 py-1 transition-colors',
          set.completed && 'strike bg-brand-soft',
        )}
      >
        <button
          type="button"
          onClick={() => setMenuOpen(true)}
          aria-label={`Opções ${of}`}
          className={cx(
            'text-body grid h-10 place-items-center rounded-md font-bold',
            set.completed
              ? 'bg-transparent'
              : warmup
                ? 'bg-warmup-soft'
                : drop
                  ? 'bg-danger-soft'
                  : 'bg-raised',
            warmup ? 'text-warmup' : drop ? 'text-danger-ink' : 'text-ink',
          )}
        >
          {label}
        </button>

        {isRecord ? (
          // A record set swaps the reference it just beat for the medal.
          <span className="min-w-0">
            <RecordBadge
              large
              labels={records.map((type) => RECORD_LABELS[type])}
              className="animate-medal"
            />
          </span>
        ) : (
          <button
            type="button"
            onClick={copyPrevious}
            disabled={!previous || set.completed}
            className="text-footnote truncate text-left text-ink-3 tabular disabled:cursor-default"
            aria-label={
              previous
                ? `Copiar anterior: ${previousText}`
                : 'Sem registro anterior'
            }
          >
            {previousText}
          </button>
        )}

        {cardio ? (
          <>
            <NumericInput
              ref={minutesRef}
              aria-label={`Minutos ${of}`}
              value={Math.round((set.durationSeconds ?? 0) / 6) / 10}
              decimal
              max={600}
              zeroAsEmpty
              placeholder={
                previous?.durationSeconds
                  ? formatNumber(previous.durationSeconds / 60, 1)
                  : '0'
              }
              onValueChange={(minutes) =>
                update({ durationSeconds: Math.round(minutes * 60) })
              }
              className={inputClass}
            />
            <NumericInput
              aria-label={`Distância ${of} em km`}
              value={set.distanceKm ?? 0}
              decimal
              max={500}
              zeroAsEmpty
              placeholder={
                previous?.distanceKm
                  ? formatNumber(previous.distanceKm, 2)
                  : '—'
              }
              onValueChange={(distanceKm) => update({ distanceKm })}
              className={inputClass}
            />
          </>
        ) : (
          <>
            <NumericInput
              aria-label={`Carga ${of} em kg`}
              value={set.weightKg}
              decimal
              max={2000}
              // Grey is last time's number: never over a 0 that was meant.
              zeroAsEmpty={!noLoad && !set.completed}
              placeholder={previous ? formatWeight(previous.weightKg) : '0'}
              onValueChange={(weightKg, empty) => {
                setNoLoad(!empty && weightKg === 0);
                update({ weightKg });
              }}
              className={inputClass}
            />
            <NumericInput
              ref={repsRef}
              aria-label={`Repetições ${of}`}
              value={set.repetitions}
              max={999}
              zeroAsEmpty
              placeholder={previous ? String(previous.repetitions) : '0'}
              onValueChange={(repetitions) => update({ repetitions })}
              className={inputClass}
            />
          </>
        )}

        <span className="relative grid place-items-center">
          <button
            type="button"
            role="checkbox"
            aria-checked={set.completed}
            aria-label={`${set.completed ? 'Desmarcar' : 'Concluir'} ${name}`}
            onClick={toggle}
            className={cx(
              'pressable grid size-10 place-items-center rounded-md',
              set.completed
                ? 'animate-set-shine bg-brand text-on-brand'
                : 'bg-raised text-ink-3',
            )}
          >
            <Check
              size={20}
              strokeWidth={3}
              className={set.completed ? 'animate-pop' : undefined}
              aria-hidden="true"
            />
          </button>
        </span>

        <ActionSheet
          open={menuOpen}
          onClose={() => setMenuOpen(false)}
          title={`${exerciseName} · ${name}`}
          actions={[
            ...(cardio
              ? []
              : [
                  ...(!warmup && !drop && drops < MAX_DROPS
                    ? [
                        {
                          label: drops > 0 ? 'Mais um drop' : 'Fazer drop set',
                          description: 'Uns 20% a menos de carga, sem descanso',
                          icon: ChevronsDown,
                          onSelect: () =>
                            actions.addDropToActiveExercise(
                              exerciseIndex,
                              setIndex,
                            ),
                        },
                      ]
                    : []),
                  ...(warmup
                    ? [
                        {
                          label: 'Marcar como série de trabalho',
                          icon: Dumbbell,
                          onSelect: () => update({ setType: 'working' }),
                        },
                      ]
                    : []),
                  ...(drop
                    ? [
                        {
                          label: 'Contar como série normal',
                          icon: Dumbbell,
                          onSelect: () => update({ tag: undefined }),
                        },
                      ]
                    : []),
                  ...(!warmup && !drop && drops === 0
                    ? [
                        {
                          label: 'Marcar como aquecimento',
                          icon: Flame,
                          onSelect: () => update({ setType: 'warmup' }),
                        },
                      ]
                    : []),
                  {
                    label: 'Calculadora de anilhas',
                    icon: Calculator,
                    onSelect: () => setPlatesOpen(true),
                  },
                ]),
            ...(canRemove
              ? [
                  {
                    label: drop
                      ? 'Remover drop'
                      : drops > 0
                        ? 'Remover série e drops'
                        : 'Remover série',
                    icon: Trash2,
                    tone: 'danger' as const,
                    onSelect: removeSet,
                  },
                ]
              : []),
          ]}
        />
        <PlateCalculatorSheet
          open={platesOpen}
          onClose={() => setPlatesOpen(false)}
          initialKg={set.weightKg || previous?.weightKg || 0}
          onUse={set.completed ? undefined : (weightKg) => update({ weightKg })}
        />
      </div>
    </SwipeToDelete>
  );
}

/* ------------------------------------------------------------------ */
/* Small sheets                                                        */
/* ------------------------------------------------------------------ */

function RenameSheet({
  open,
  name,
  onClose,
}: {
  open: boolean;
  name: string;
  onClose: () => void;
}) {
  const [value, setValue] = useState(name);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setValue(name);
  }
  const save = () => {
    const trimmed = value.trim();
    if (trimmed) actions.renameActiveWorkout(trimmed);
    onClose();
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Nome do treino"
      footer={
        <Button size="lg" block disabled={!value.trim()} onClick={save}>
          Salvar nome
        </Button>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <TextField
          label="Nome"
          value={value}
          maxLength={120}
          onChange={(event) => setValue(event.target.value)}
        />
      </form>
    </Sheet>
  );
}

const REST_PRESETS = [30, 60, 90, 120, 180, 300];

function RestStartSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Iniciar descanso"
      description="Um alerta vibra ao terminar."
    >
      <div className="grid grid-cols-3 gap-2">
        {REST_PRESETS.map((seconds) => (
          <button
            key={seconds}
            type="button"
            onClick={() => {
              actions.startRestTimer(seconds);
              haptic('tap');
              onClose();
            }}
            className="pressable font-metric text-metric-sm h-16 rounded-lg bg-raised active:bg-overlay"
          >
            {formatClock(seconds)}
          </button>
        ))}
      </div>
    </Sheet>
  );
}
