import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, FlaskConical, Replace, Users, X } from 'lucide-react';
import { actions, findExercise, getState, useStoreValue } from '../store';
import { formatRepRange, formatWeight } from '../lib/format';
import { haptic } from '../lib/haptics';
import {
  liveDone,
  partnerSets,
  planOf,
  sameExercises,
  type DuoExercise,
  type DuoPlan,
} from '../lib/duoPlan';
import { isLive, type LiveWorkout, type SocialProfile } from '../lib/friends';
import { useNavigation } from '../navigation/Navigator';
import { fetchPartnerLive, sendMessage } from '../social';
import { Button } from '../ui/Button';
import { Avatar, InlineNotice, ProgressBar } from '../ui/Feedback';
import { Sheet, useConfirm, useToast } from '../ui/Overlay';
import { cx } from '../ui/core';
import { duoActions, duoCandidates, useDuo } from './duoSession';
import { useFriends } from './useFriends';

function nameOf(person: SocialProfile | null): string {
  return person ? person.name || `@${person.username}` : 'Seu amigo';
}

/** The partner's workout, when it is going on and can be opened here. */
function sharedPlan(live: LiveWorkout | null): DuoPlan | null {
  return live && isLive(live) ? planOf(live.detail) : null;
}

/* ------------------------------------------------------------------ */
/* The same workout on both phones                                     */
/* ------------------------------------------------------------------ */

/** The last session whose workout was opened here: opens by itself once. */
const JOINED_KEY = 'forgeflow_duo_joined';

function alreadyJoined(sessionId: number): boolean {
  try {
    return localStorage.getItem(JOINED_KEY) === String(sessionId);
  } catch {
    return false;
  }
}

/** Opens the partner's workout here, asking before dropping sets already done. */
function useJoinWorkout() {
  const confirm = useConfirm();
  const { openWorkout } = useNavigation();
  return useCallback(
    async (live: LiveWorkout, sessionId: number, partner: string) => {
      const plan = sharedPlan(live);
      if (!plan) return false;
      const active = getState().activeWorkout;
      const done = (active?.exercises ?? []).reduce(
        (sum, exercise) =>
          sum + exercise.sets.filter((set) => set.completed).length,
        0,
      );
      if (active && done > 0) {
        const ok = await confirm({
          title: `Trocar pelo treino de ${partner}?`,
          message: `"${active.name}" tem ${done} ${done === 1 ? 'série feita, que será descartada' : 'séries feitas, que serão descartadas'}.`,
          confirmLabel: 'Trocar de treino',
          cancelLabel: 'Manter o meu',
          tone: 'danger',
          icon: Replace,
        });
        if (!ok) return false;
      }
      try {
        localStorage.setItem(JOINED_KEY, String(sessionId));
      } catch {
        // Only guards against opening it twice.
      }
      actions.startSharedWorkout(live.name, plan, sessionId);
      haptic('success');
      openWorkout();
      return true;
    },
    [confirm, openWorkout],
  );
}

/** Accepting an invitation: the host's workout opens here right away. */
function useAcceptDuo() {
  const toast = useToast();
  const join = useJoinWorkout();
  return async (partner: string) => {
    try {
      const accepted = await duoActions.accept();
      if (!accepted) return;
      haptic('success');
      const { live, session } = accepted;
      if (live && sharedPlan(live)) {
        // Without a workout going on, useDuoSync opens it by itself.
        if (getState().activeWorkout && !alreadyJoined(session.id))
          await join(live, session.id, partner);
      } else
        toast({
          tone: 'success',
          title: 'Treino em dupla',
          description: live
            ? `${partner} precisa atualizar o app para dividir o treino.`
            : `Quando ${partner} começar, o mesmo treino abre aqui.`,
        });
    } catch {
      toast({ tone: 'error', title: 'Não foi possível aceitar' });
    }
  };
}

function listNames(names: string[]): string {
  return names.length > 2
    ? `${names.slice(0, 2).join(', ')} e mais ${names.length - 2}`
    : names.join(' e ');
}

/**
 * Mounted once: while together, the guest's phone opens the host's workout
 * when it starts, and what one adds or takes off reaches the other.
 */
export function useDuoSync() {
  const duo = useDuo();
  const toast = useToast();
  const join = useJoinWorkout();
  const self = useStoreValue((state) => state.currentUser?.uid ?? null);
  const active = useStoreValue((state) => state.activeWorkout);
  const sessionId = duo.session?.status === 'active' ? duo.session.id : null;
  const host = duo.demo || duo.session?.hostId === self;
  const live = duo.partnerLive;
  const name = nameOf(duo.partner);
  const training = active !== null;
  const shared = active?.duo?.sessionId === sessionId;
  // Whoever already trained in this session is not handed another workout
  // when theirs ends.
  const trainedIn = useRef<number | null>(null);

  useEffect(() => {
    if (sessionId === null) return;
    if (training) trainedIn.current = sessionId;
    const plan = sharedPlan(live);
    const current = getState().activeWorkout;
    if (!training || !current) {
      if (
        !host &&
        live &&
        plan &&
        trainedIn.current !== sessionId &&
        !alreadyJoined(sessionId)
      )
        void join(live, sessionId, name).then((opened) => {
          if (opened)
            toast({
              tone: 'success',
              title: `Mesmo treino de ${name}`,
              description: 'Cada um marca as próprias séries e cargas.',
            });
        });
      return;
    }
    if (!shared) {
      // The host's workout is the one shared; or both ended up with the same.
      if (
        host ||
        (plan?.sessionId === sessionId &&
          sameExercises(
            current.exercises.map((exercise) => exercise.exerciseId),
            plan.exercises.map((exercise) => exercise.exerciseId),
          ))
      )
        actions.shareActiveWorkout(sessionId);
      return;
    }
    if (!plan) return;
    const changes = actions.followPartner(plan);
    if (!changes) return;
    haptic('tap');
    toast({
      title: `${name} mudou o treino`,
      description: [
        changes.added.length > 0 && `Entrou ${listNames(changes.added)}`,
        changes.removed.length > 0 && `Saiu ${listNames(changes.removed)}`,
      ]
        .filter(Boolean)
        .join('. '),
    });
  }, [sessionId, host, live, name, training, shared, join, toast]);
}

/** The partner's sets of this exercise, under its name, while together. */
export function DuoSets({ exerciseId }: { exerciseId: string }) {
  const duo = useDuo();
  if (duo.session?.status !== 'active' || !duo.partnerLive) return null;
  const partner = partnerSets(duo.partnerLive.detail, exerciseId);
  if (!partner) return null;
  const name = nameOf(duo.partner);
  const recent = partner.sets.slice(-4);
  return (
    <p className="text-footnote mt-2 flex items-center gap-2 rounded-md bg-brand-soft px-2 py-1.5 text-ink-2 tabular">
      <Avatar name={name} photoUrl={duo.partner?.photoUrl} size={20} />
      <span className="min-w-0 flex-1 truncate">
        <span className="font-semibold text-ink">{name.split(' ')[0]}</span>{' '}
        {recent.length === 0
          ? 'ainda não começou este'
          : recent
              .map(
                ([kg, reps, drop]) =>
                  `${drop ? '↓ ' : ''}${kg > 0 ? `${formatWeight(kg)} × ` : ''}${reps}`,
              )
              .join(' · ')}
      </span>
      {partner.total > 0 && partner.done >= partner.total && (
        <Check
          size={14}
          strokeWidth={3}
          className="shrink-0 text-brand-ink"
          aria-label="Terminou"
        />
      )}
    </p>
  );
}

/* ------------------------------------------------------------------ */
/* Inviting                                                            */
/* ------------------------------------------------------------------ */

export function DuoInviteSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const toast = useToast();
  const friends = useFriends();
  const [busy, setBusy] = useState<string | null>(null);
  const people = open ? duoCandidates() : [];

  const invite = async (person: SocialProfile) => {
    setBusy(person.userId);
    try {
      await duoActions.invite(person);
      haptic('success');
      toast({
        tone: 'success',
        title: 'Convite enviado',
        description: `Quando ${nameOf(person)} aceitar, este treino abre no celular dessa pessoa.`,
      });
      onClose();
    } catch (error) {
      console.warn('ForgeFlow dupla:', error);
      toast({
        tone: 'error',
        title: 'Não foi possível convidar',
        description: 'Rode o supabase-schema.sql atualizado ou tente de novo.',
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Treinar junto"
      description="Seu amigo recebe este mesmo treino. Cada um marca as próprias séries e cargas, e vocês se acompanham ao vivo."
    >
      <div className="space-y-3">
        <button
          type="button"
          onClick={() => {
            duoActions.startDemo();
            haptic('success');
            onClose();
          }}
          className="pressable flex w-full items-center gap-3 rounded-lg border border-dashed border-brand bg-brand-soft p-3 text-left"
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand text-on-brand">
            <FlaskConical size={18} aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="text-body block font-semibold">
              Parceiro de teste
            </span>
            <span className="text-footnote block text-ink-2">
              Simulação: ele faz uma série a cada 10 segundos, para você ver
              como funciona.
            </span>
          </span>
        </button>

        {!friends.me ? (
          <InlineNotice tone="info">
            Para treinar com um amigo de verdade, entre na Comunidade e adicione
            amigos.
          </InlineNotice>
        ) : !friends.me.shareStats ? (
          <InlineNotice tone="warning">
            Seu perfil não está compartilhando treinos, então seu amigo não
            receberia este. Ligue “Mostrar meus treinos” em Amigos.
          </InlineNotice>
        ) : people.length === 0 ? (
          <InlineNotice tone="info">
            Nenhum amigo compartilhando treinos ainda. Adicione amigos na
            Comunidade.
          </InlineNotice>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
            {people.map((person) => (
              <li key={person.userId}>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void invite(person)}
                  className="flex w-full items-center gap-3 px-3 py-2.5 text-left active:bg-raised disabled:opacity-60"
                >
                  <Avatar
                    name={nameOf(person)}
                    photoUrl={person.photoUrl}
                    size={36}
                  />
                  <span className="text-body min-w-0 flex-1 truncate">
                    {nameOf(person)}
                  </span>
                  <span className="text-footnote font-semibold text-brand-ink">
                    {busy === person.userId ? 'Enviando…' : 'Convidar'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ */
/* An invitation received                                              */
/* ------------------------------------------------------------------ */

/** "3 × 8–12", "2 × 20 min". */
function planGoal(item: DuoExercise): string {
  if (item.targetMinutes)
    return `${item.targetSets > 1 ? `${item.targetSets} × ` : ''}${item.targetMinutes} min`;
  const reps = item.targetReps
    ? ` × ${formatRepRange(item.targetReps, item.targetRepsMax)}`
    : item.targetSets === 1
      ? ' série'
      : ' séries';
  return `${item.targetSets}${reps}${item.dropSet ? ' + drop' : ''}`;
}

/**
 * The invitation over whatever screen is open, with the workout that is
 * about to start here. "Agora não" leaves the banner on Home.
 */
export function DuoInvitePrompt() {
  const duo = useDuo();
  const accept = useAcceptDuo();
  const [later, setLater] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [host, setHost] = useState<{
    invite: number;
    live: LiveWorkout | null;
  } | null>(null);
  const inviteId = duo.invite?.id ?? null;
  const hostId = duo.invite?.hostId ?? null;
  const open = inviteId !== null && later !== inviteId;
  const name = nameOf(duo.inviter);
  const live = host?.invite === inviteId ? host.live : null;
  const plan = sharedPlan(live);

  useEffect(() => {
    if (!open || inviteId === null || !hostId) return;
    let alive = true;
    const load = () =>
      void fetchPartnerLive(hostId)
        .then((found) => {
          if (alive) setHost({ invite: inviteId, live: found });
        })
        .catch(() => undefined);
    load();
    const timer = setInterval(load, 8_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [open, inviteId, hostId]);

  return (
    <Sheet
      open={open}
      onClose={() => setLater(inviteId)}
      title="Treinar junto"
      footer={
        <div className="space-y-2">
          <Button
            size="lg"
            block
            icon={Check}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await accept(name);
              setBusy(false);
            }}
          >
            {busy ? 'Abrindo…' : 'Entrar no treino'}
          </Button>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={() => setLater(inviteId)}>
              Agora não
            </Button>
            <Button
              variant="danger-ghost"
              onClick={() => void duoActions.decline()}
            >
              Recusar
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <Avatar name={name} photoUrl={duo.inviter?.photoUrl} size={48} />
          <p className="text-body min-w-0 flex-1">
            <span className="font-semibold">{name}</span> te chamou para fazer o
            mesmo treino.
          </p>
        </div>
        {plan && plan.exercises.length > 0 && (
          <div className="rounded-lg border border-line p-3">
            <p className="text-callout font-semibold">{live?.name}</p>
            <ul className="mt-1.5 space-y-1">
              {plan.exercises.map((item, index) => (
                <li
                  key={`${item.exerciseId}-${index}`}
                  className="text-footnote flex justify-between gap-3 text-ink-2"
                >
                  <span className="truncate">
                    {findExercise(item.exerciseId)?.name ?? item.exerciseName}
                  </span>
                  <span className="shrink-0 tabular">{planGoal(item)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="text-footnote text-ink-2">
          O treino abre aqui com os mesmos exercícios e séries. As cargas
          sugeridas são as suas, da última vez que você fez cada um.
        </p>
      </div>
    </Sheet>
  );
}

export function DuoInviteBanner({ className }: { className?: string }) {
  const duo = useDuo();
  const accept = useAcceptDuo();
  if (!duo.invite) return null;
  return (
    <div
      className={cx(
        'flex items-center gap-3 rounded-lg border border-brand bg-brand-soft p-3',
        className,
      )}
      role="status"
    >
      <Avatar
        name={nameOf(duo.inviter)}
        photoUrl={duo.inviter?.photoUrl}
        size={40}
      />
      <p className="text-callout min-w-0 flex-1">
        <span className="font-semibold">{nameOf(duo.inviter)}</span> te chamou
        para treinar junto
      </p>
      <Button
        size="sm"
        icon={Check}
        onClick={() => void accept(nameOf(duo.inviter))}
      >
        Aceitar
      </Button>
      <button
        type="button"
        aria-label="Recusar"
        onClick={() => void duoActions.decline()}
        className="grid size-9 place-items-center rounded-full text-ink-2 active:bg-raised"
      >
        <X size={18} aria-hidden="true" />
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Inside the workout                                                  */
/* ------------------------------------------------------------------ */

function lastSet(live: LiveWorkout | null): string | null {
  const exercises = live?.detail?.e ?? [];
  for (let i = exercises.length - 1; i >= 0; i -= 1) {
    const set = exercises[i].s.at(-1);
    // Numbers first: a long exercise name is what gets cut.
    if (set)
      return `${set[0] > 0 ? `${formatWeight(set[0])} kg × ` : ''}${set[1]} · ${exercises[i].n}`;
  }
  return null;
}

function currentLine(live: LiveWorkout): string {
  const exercise = live.detail?.e.find((item) => liveDone(item) < item.t);
  if (!exercise) return 'Terminou as séries';
  return `${exercise.n} · série ${liveDone(exercise) + 1} de ${exercise.t}`;
}

const CHEERS = [
  '💪 Força!',
  '🔥 Bora!',
  '⏱️ Acabou o descanso?',
  '👏 Boa série!',
];

export function DuoPanel() {
  const duo = useDuo();
  const toast = useToast();
  const self = useStoreValue((state) => state.currentUser?.uid ?? null);
  const [details, setDetails] = useState(false);
  const join = useJoinWorkout();
  const workout = useStoreValue((state) => state.activeWorkout);
  const mine = workout?.duo?.sessionId ?? null;
  const live = duo.partnerLive;
  const plan = sharedPlan(live);
  const sessionId = duo.session?.id ?? null;
  // Equal lists count too: the other phone takes a moment to say it shares.
  const same =
    plan !== null &&
    sessionId !== null &&
    ((mine === sessionId && plan.sessionId === sessionId) ||
      sameExercises(
        (workout?.exercises ?? []).map((exercise) => exercise.exerciseId),
        plan.exercises.map((exercise) => exercise.exerciseId),
      ));
  // A cheer pops after the partner finishes a set.
  const [flash, setFlash] = useState(0);
  const done = live?.doneSets ?? 0;
  const [lastDone, setLastDone] = useState(done);
  if (done !== lastDone) {
    setLastDone(done);
    if (done > lastDone) setFlash((value) => value + 1);
  }
  if (!duo.session && !duo.demo) return null;
  const name = nameOf(duo.partner);

  if (duo.session?.status === 'invited')
    return (
      <section className="flex items-center gap-3 rounded-lg border border-dashed border-line-strong bg-surface p-3">
        <Users size={18} className="shrink-0 text-ink-2" aria-hidden="true" />
        <p className="text-callout min-w-0 flex-1 text-ink-2">
          Esperando <span className="font-semibold text-ink">{name}</span>{' '}
          aceitar. Este treino abre nos dois celulares.
        </p>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void duoActions.end()}
        >
          Cancelar
        </Button>
      </section>
    );

  const cheer = async (text: string) => {
    haptic('tap');
    if (duo.demo || !self || !duo.partner) {
      toast({ title: `Enviado: ${text}`, description: 'Simulação' });
      return;
    }
    try {
      await sendMessage(self, duo.partner.userId, text);
      toast({ tone: 'success', title: `Enviado para ${name}` });
    } catch {
      toast({ tone: 'error', title: 'Não foi possível enviar' });
    }
  };

  return (
    <section
      aria-label={`Treino em dupla com ${name}`}
      className="rounded-lg border border-brand bg-surface p-3"
    >
      <div className="flex items-center gap-3">
        <span className="relative">
          <Avatar name={name} photoUrl={duo.partner?.photoUrl} size={40} />
          <span
            className="absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-surface bg-success"
            aria-hidden="true"
          />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-micro font-semibold tracking-wider text-brand-ink uppercase">
            {same ? 'Mesmo treino' : 'Treinando junto'}
            {duo.demo ? ' · teste' : ''}
          </p>
          <p className="text-body truncate font-semibold">{name}</p>
        </div>
        <button
          type="button"
          onClick={() => void duoActions.end()}
          className="text-footnote font-semibold text-ink-3"
        >
          Encerrar
        </button>
      </div>

      {live ? (
        <>
          <p className="text-callout mt-2 truncate">{currentLine(live)}</p>
          <ProgressBar
            value={live.totalSets ? (live.doneSets / live.totalSets) * 100 : 0}
            label={`${live.doneSets} de ${live.totalSets} séries`}
            thickness="sm"
            className="mt-1.5"
          />
          <p className="text-footnote mt-1.5 flex items-center justify-between gap-2 text-ink-2 tabular">
            <span className="truncate">
              {lastSet(live) ? (
                <span key={flash} className="inline-block animate-pop">
                  ✓ {lastSet(live)}
                </span>
              ) : (
                'Ainda não fez nenhuma série'
              )}
            </span>
            <span className="shrink-0">
              {live.doneSets}/{live.totalSets} séries
            </span>
          </p>
        </>
      ) : (
        <p className="text-footnote mt-2 text-ink-2">
          {mine === sessionId
            ? `O treino está abrindo no celular de ${name}…`
            : `Quando ${name} começar, o mesmo treino abre aqui.`}
        </p>
      )}

      <div className="-mx-3 mt-2.5 flex gap-1.5 overflow-x-auto px-3 [scrollbar-width:none]">
        {live && plan && !same && sessionId !== null && !duo.demo && (
          <button
            type="button"
            onClick={() => void join(live, sessionId, name)}
            className="pressable text-footnote inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-brand px-3 font-semibold text-on-brand"
          >
            <Copy size={14} aria-hidden="true" />
            Fazer o mesmo treino
          </button>
        )}
        {live && (
          <button
            type="button"
            onClick={() => setDetails(true)}
            className="pressable text-footnote h-8 shrink-0 rounded-full bg-brand-soft px-3 font-semibold text-brand-ink"
          >
            Ver treino
          </button>
        )}
        {CHEERS.map((text) => (
          <button
            key={text}
            type="button"
            onClick={() => void cheer(text)}
            className="pressable text-footnote h-8 shrink-0 rounded-full bg-raised px-3 font-semibold text-ink-2"
          >
            {text}
          </button>
        ))}
      </div>
      <PartnerWorkoutSheet
        open={details}
        onClose={() => setDetails(false)}
        name={name}
        live={live}
      />
    </section>
  );
}

function PartnerWorkoutSheet({
  open,
  onClose,
  name,
  live,
}: {
  open: boolean;
  onClose: () => void;
  name: string;
  live: LiveWorkout | null;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={`Treino de ${name}`}
      description={live?.name}
    >
      {!live?.detail ? (
        <p className="text-callout text-ink-2">Sem séries ainda.</p>
      ) : (
        <ul className="space-y-3">
          {live.detail.e.map((exercise, index) => (
            <li
              key={`${exercise.n}-${index}`}
              className="rounded-lg border border-line p-3"
            >
              <p className="text-callout flex justify-between gap-2 font-semibold">
                <span className="truncate">{exercise.n}</span>
                <span className="shrink-0 text-ink-3 tabular">
                  {liveDone(exercise)}/{exercise.t}
                </span>
              </p>
              {exercise.s.length > 0 && (
                <ul className="mt-1.5 flex flex-wrap gap-1.5">
                  {exercise.s.map(([kg, reps, drop], set) => (
                    <li
                      key={set}
                      className="text-footnote rounded-md bg-brand-soft px-2 py-1 font-semibold text-brand-ink tabular"
                    >
                      {drop ? '↓ ' : ''}
                      {kg > 0 ? `${formatWeight(kg)} kg × ` : ''}
                      {reps}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}
