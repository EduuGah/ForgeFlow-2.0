import { createContext, useContext, useSyncExternalStore } from 'react';
import { systemExercises } from '../src/data/seeds/systemExercises';
import type { Exercise } from '../src/domain/training/entities';
import {
  loginWithGoogle,
  logoutSupabase,
  onAuthStateChanged,
  supabaseSetDocument,
  supabaseDeleteDocument,
  supabaseFetchRows,
  supabaseSetProfile,
  supabaseGetProfile,
  takeRedirectLoginError,
  supabaseDeleteMyData,
  supabaseDeleteMyAccount,
  forgetSession,
  type AppUser,
} from './supabase';
import { uid } from './lib/id';
import {
  IDLE_REST_TIMER,
  adjustRest,
  normalizeRestTimer,
  startRest,
  toggleRestPause,
} from './lib/rest';
import {
  buildCompletedWorkout,
  computeStreakWeeks,
  dedupeRecords,
  describeRecord,
  detectPersonalRecords,
  goalCurrentValue,
  goalReached,
  hydrationDate,
  mealDate,
  previousSetsFor,
  alignPreviousSets,
  cardioFields,
  isCardio,
  repairExerciseRefs,
  replayRecords,
  sortByCompletedDesc,
} from './lib/training';
import { deloadSets } from './lib/trainingPlan';
import { mergePartner, type DuoExercise, type DuoPlan } from './lib/duoPlan';
import {
  MAX_DROPS,
  applyDropPlan,
  chainEnd,
  dropWeight,
  followDrops,
  isDrop,
} from './lib/dropSets';
import {
  DEFAULT_CARDIO_MINUTES,
  DEFAULT_WEEKLY_TARGETS,
  type WeeklyTargets,
} from './lib/weeklySets';
import { reconcileCollection } from './lib/sync';
import {
  describeRoutineChanges,
  routineFromSession,
} from './lib/routineChanges';
import { removeUntouchedSamples } from './lib/samples';
import {
  moveFolder,
  nextFolderOrder,
  placeFolder,
  placeRoutine,
  removeFolder,
  sortFolders,
} from './lib/folders';
import { suggestGymId } from './lib/gyms';
import type { ImportPlan, MeasurementPlan } from './lib/importCsv';
import type {
  ActiveExerciseSession,
  ActiveWorkoutState,
  BodyMeasurement,
  CompletedExercise,
  CompletedWorkout,
  DropSetPlan,
  GoalItem,
  Gym,
  HydrationLog,
  MealItem,
  NotificationPrefs,
  PersonalRecordItem,
  RestTimerState,
  RoutineFolder,
  SetEntry,
  SetTag,
  SetType,
  SyncStatus,
  TemplateExercise,
  WorkoutTemplateItem,
  UserProfile,
} from './lib/types';

export type {
  ActiveExerciseSession,
  ActiveWorkoutState,
  CompletedWorkout,
  GoalItem,
  HydrationLog,
  MealItem,
  PersonalRecordItem,
  RestTimerState,
  SetEntry,
  WorkoutTemplateItem,
} from './lib/types';

const DEFAULT_REST_SECONDS = 90;

/* ------------------------------------------------------------------ */
/* State shape                                                         */
/* ------------------------------------------------------------------ */

type RemoteCollection =
  | 'templates'
  | 'history'
  | 'prs'
  | 'goals'
  | 'hydration'
  | 'meals'
  | 'custom_exercises'
  | 'measurements'
  | 'folders'
  | 'gyms';

interface PersistedData {
  templates: WorkoutTemplateItem[];
  /** Routine folders, in display order. */
  folders: RoutineFolder[];
  /** Places where the person trains, by name. */
  gyms: Gym[];
  history: CompletedWorkout[];
  prs: PersonalRecordItem[];
  goals: GoalItem[];
  hydrationTargetMl: number;
  hydrationLogs: HydrationLog[];
  nutritionTargetKcal: number;
  nutritionTargetProtein: number;
  nutritionTargetCarbs: number;
  nutritionTargetFat: number;
  /** Weekly working sets wanted per muscle group (missing = default). */
  weeklySetTargets: WeeklyTargets;
  /** Weekly cardio minutes wanted; 0 = not tracked. */
  weeklyCardioMinutes: number;
  meals: MealItem[];
  /** Body measurements, newest first. */
  measurements: BodyMeasurement[];
  activeWorkout: ActiveWorkoutState | null;
  favorites: string[];
  customExercises: Exercise[];
  userProfile: UserProfile;
  notificationPrefs: NotificationPrefs;
  restTimer: RestTimerState;
  social: { joinedChallenges: string[]; acceptedFriends: string[] };
  /** Deletions not yet confirmed by the server; keeps sync from resurrecting them. */
  pendingDeletes: string[];
  /**
   * Writes not yet confirmed by the server (`collection/id`, or `profile`);
   * the local copy wins the next sync and is sent again.
   */
  pendingWrites: string[];
  lastSyncedAt: string | null;
}

interface RuntimeState {
  currentUser: AppUser | null;
  isAuthLoading: boolean;
  isSyncingWithFirestore: boolean;
  syncStatus: SyncStatus;
  isOnline: boolean;
  hasOnboarded: boolean;
  /** Error from a redirect sign-in, shown once after the page reloads. */
  loginError: unknown;
}

export type AppState = PersistedData & RuntimeState;

const ONBOARDING_KEY = 'forgeflow_v2_welcome_done';

function storageKey(userId: string | null | undefined): string {
  return userId ? `forgeflow_v2_user_${userId}` : 'forgeflow_v2_guest';
}

/**
 * The workout in progress and its rest timer, saved apart: they change on
 * every set, and rewriting the whole history each time stalls the phone.
 */
function sessionKey(userId: string | null | undefined): string {
  return `${storageKey(userId)}_session`;
}

/** The saved data, with the workout in progress from its own entry. */
function readSaved(
  userId: string | null | undefined,
): Record<string, unknown> | null {
  const saved = localStorage.getItem(storageKey(userId));
  if (!saved) return null;
  const raw = JSON.parse(saved) as Record<string, unknown>;
  const session = localStorage.getItem(sessionKey(userId));
  if (session) {
    const current = JSON.parse(session) as Record<string, unknown>;
    raw.activeWorkout = current.activeWorkout ?? null;
    if (current.restTimer) raw.restTimer = current.restTimer;
  }
  return raw;
}

function removeSaved(userId: string | null | undefined) {
  localStorage.removeItem(storageKey(userId));
  localStorage.removeItem(sessionKey(userId));
}

function defaultProfile(user: AppUser | null): UserProfile {
  return {
    name: user?.displayName || (user ? 'Atleta ForgeFlow' : 'Atleta'),
    username: user?.email ? user.email.split('@')[0] : 'atleta',
    email: user?.email || '',
    bio: '',
    // Unknown until the person fills them in (0 / '' = not informed).
    experience: '',
    weightKg: 0,
    heightCm: 0,
    mainGoal: '',
    streakWeeks: 0,
    // Present (empty) so a photo saved on another device is read on sync.
    photoDataUrl: '',
  };
}

function defaultData(user: AppUser | null): PersistedData {
  return {
    // Every account starts empty: no sample routines, goals or favorites.
    templates: [],
    folders: [],
    gyms: [],
    history: [],
    prs: [],
    goals: [],
    hydrationTargetMl: 2500,
    hydrationLogs: [],
    nutritionTargetKcal: 2300,
    nutritionTargetProtein: 160,
    nutritionTargetCarbs: 240,
    nutritionTargetFat: 70,
    weeklySetTargets: DEFAULT_WEEKLY_TARGETS,
    weeklyCardioMinutes: DEFAULT_CARDIO_MINUTES,
    meals: [],
    measurements: [],
    activeWorkout: null,
    favorites: [],
    customExercises: [],
    userProfile: defaultProfile(user),
    notificationPrefs: {
      workoutReminders: true,
      restTimerAlerts: true,
      hydrationAlerts: true,
      weeklyReport: true,
      friendAlerts: true,
      workoutProgress: true,
    },
    restTimer: IDLE_REST_TIMER,
    social: { joinedChallenges: [], acceptedFriends: [] },
    pendingDeletes: [],
    pendingWrites: [],
    lastSyncedAt: null,
  };
}

function sortGyms(gyms: Gym[]): Gym[] {
  return [...gyms].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

function asArray<T>(value: unknown, fallback: T[]): T[] {
  return Array.isArray(value) ? (value as T[]) : fallback;
}

function measurementDate(item: BodyMeasurement): Date | null {
  const date = new Date(item.measuredAt);
  return Number.isNaN(date.getTime()) ? null : date;
}

function byDateDesc<T>(items: T[], getDate: (item: T) => Date | null): T[] {
  return [...items].sort(
    (a, b) => (getDate(b)?.getTime() ?? 0) - (getDate(a)?.getTime() ?? 0),
  );
}

const systemNames = new Map(
  systemExercises.map((exercise) => [exercise.id, exercise.name]),
);

function catalogLookup(customExercises: Exercise[]) {
  const custom = new Map(
    customExercises.map((exercise) => [exercise.id, exercise.name]),
  );
  return (id: string) => systemNames.get(id) ?? custom.get(id);
}

function readTargets(value: unknown): WeeklyTargets {
  const targets = { ...DEFAULT_WEEKLY_TARGETS };
  if (value && typeof value === 'object')
    for (const [group, sets] of Object.entries(value))
      if (typeof sets === 'number' && sets >= 0)
        targets[group] = Math.min(40, Math.round(sets));
  return targets;
}

/** Reads and migrates data saved by any previous version of the app. */
function loadData(user: AppUser | null): PersistedData {
  const defaults = defaultData(user);
  let raw: Record<string, unknown> | null = null;
  try {
    raw = readSaved(user?.uid);
  } catch {
    raw = null;
  }
  if (!raw) return defaults;

  const social =
    (raw.social as PersistedData['social'] | undefined) ?? defaults.social;
  const customExercises = asArray<Exercise>(raw.customExercises, []);
  const repaired = repairExerciseRefs(
    asArray<WorkoutTemplateItem>(raw.templates, defaults.templates),
    asArray<PersonalRecordItem>(raw.prs, []),
    catalogLookup(customExercises),
  );
  const history = sortByCompletedDesc(
    asArray<CompletedWorkout>(raw.history, []),
  );
  const savedWorkout = (raw.activeWorkout as ActiveWorkoutState | null) ?? null;
  // Sessions saved before exercises had a key get one (drag to reorder).
  const activeWorkout = savedWorkout && {
    ...savedWorkout,
    exercises: savedWorkout.exercises.map((exercise) =>
      exercise.key ? exercise : { ...exercise, key: uid('ex') },
    ),
  };
  const { templates, goals } = removeUntouchedSamples(
    repaired.templates,
    asArray<GoalItem>(raw.goals, defaults.goals),
    history,
    activeWorkout?.templateId,
  );

  return {
    ...defaults,
    templates,
    folders: sortFolders(asArray<RoutineFolder>(raw.folders, [])),
    gyms: sortGyms(asArray<Gym>(raw.gyms, [])),
    history,
    prs: dedupeRecords(repaired.records),
    goals,
    hydrationTargetMl:
      Number(raw.hydrationTargetMl) || defaults.hydrationTargetMl,
    hydrationLogs: byDateDesc(
      asArray<HydrationLog>(raw.hydrationLogs, []),
      hydrationDate,
    ),
    nutritionTargetKcal:
      Number(raw.nutritionTargetKcal) || defaults.nutritionTargetKcal,
    nutritionTargetProtein:
      Number(raw.nutritionTargetProtein) || defaults.nutritionTargetProtein,
    nutritionTargetCarbs:
      Number(raw.nutritionTargetCarbs) || defaults.nutritionTargetCarbs,
    nutritionTargetFat:
      Number(raw.nutritionTargetFat) || defaults.nutritionTargetFat,
    weeklySetTargets: readTargets(raw.weeklySetTargets),
    weeklyCardioMinutes:
      typeof raw.weeklyCardioMinutes === 'number'
        ? Math.max(0, raw.weeklyCardioMinutes)
        : defaults.weeklyCardioMinutes,
    meals: byDateDesc(asArray<MealItem>(raw.meals, []), mealDate),
    measurements: byDateDesc(
      asArray<BodyMeasurement>(raw.measurements, []),
      measurementDate,
    ),
    activeWorkout,
    favorites: asArray<string>(raw.favorites, defaults.favorites),
    customExercises,
    userProfile: {
      ...defaults.userProfile,
      ...((raw.userProfile as Partial<UserProfile>) ?? {}),
    },
    notificationPrefs: {
      ...defaults.notificationPrefs,
      ...((raw.notificationPrefs as Partial<NotificationPrefs>) ?? {}),
    },
    restTimer: normalizeRestTimer(raw.restTimer),
    social: {
      joinedChallenges: asArray<string>(social.joinedChallenges, []),
      acceptedFriends: asArray<string>(social.acceptedFriends, []),
    },
    pendingDeletes: asArray<string>(raw.pendingDeletes, []),
    pendingWrites: asArray<string>(raw.pendingWrites, []),
    lastSyncedAt:
      typeof raw.lastSyncedAt === 'string' ? raw.lastSyncedAt : null,
  };
}

const GUEST_LISTS = [
  'templates',
  'folders',
  'gyms',
  'history',
  'prs',
  'goals',
  'hydrationLogs',
  'meals',
  'measurements',
  'customExercises',
] as const;

/**
 * What someone recorded before signing in joins their account the first time
 * they sign in on this device; the next sync uploads it.
 */
function adoptGuestData(user: AppUser) {
  try {
    const guest = readSaved(null);
    if (!guest || localStorage.getItem(storageKey(user.uid))) return;
    const hasContent =
      Boolean(guest.activeWorkout) ||
      GUEST_LISTS.some((key) => asArray(guest[key], []).length > 0);
    if (!hasContent) return;

    const placeholder = defaultProfile(null);
    const account = defaultProfile(user);
    const profile: UserProfile = {
      ...placeholder,
      ...((guest.userProfile as Partial<UserProfile>) ?? {}),
    };
    localStorage.setItem(
      storageKey(user.uid),
      JSON.stringify({
        ...guest,
        // The guest placeholders give way to the account's name and e-mail.
        userProfile: {
          ...profile,
          name: profile.name === placeholder.name ? account.name : profile.name,
          username:
            profile.username === placeholder.username
              ? account.username
              : profile.username,
          email: account.email,
        },
        pendingDeletes: [],
        pendingWrites: [],
        lastSyncedAt: null,
      }),
    );
    removeSaved(null);
  } catch {
    // Storage unavailable: the guest data simply stays on the guest side.
  }
}

function pickPersisted(source: AppState): PersistedData {
  return {
    templates: source.templates,
    folders: source.folders,
    gyms: source.gyms,
    history: source.history,
    prs: source.prs,
    goals: source.goals,
    hydrationTargetMl: source.hydrationTargetMl,
    hydrationLogs: source.hydrationLogs,
    nutritionTargetKcal: source.nutritionTargetKcal,
    nutritionTargetProtein: source.nutritionTargetProtein,
    nutritionTargetCarbs: source.nutritionTargetCarbs,
    nutritionTargetFat: source.nutritionTargetFat,
    weeklySetTargets: source.weeklySetTargets,
    weeklyCardioMinutes: source.weeklyCardioMinutes,
    meals: source.meals,
    measurements: source.measurements,
    activeWorkout: source.activeWorkout,
    favorites: source.favorites,
    customExercises: source.customExercises,
    userProfile: source.userProfile,
    notificationPrefs: source.notificationPrefs,
    restTimer: source.restTimer,
    social: source.social,
    pendingDeletes: source.pendingDeletes,
    pendingWrites: source.pendingWrites,
    lastSyncedAt: source.lastSyncedAt,
  };
}

function readOnboarded(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_KEY) === '1';
  } catch {
    return false;
  }
}

function writeOnboarded(value: boolean) {
  try {
    if (value) localStorage.setItem(ONBOARDING_KEY, '1');
    else localStorage.removeItem(ONBOARDING_KEY);
  } catch {
    // Storage unavailable (private mode): onboarding simply shows again.
  }
}

/* ------------------------------------------------------------------ */
/* Store core                                                          */
/* ------------------------------------------------------------------ */

let state: AppState = {
  ...loadData(null),
  currentUser: null,
  isAuthLoading: true,
  isSyncingWithFirestore: false,
  syncStatus: 'idle',
  isOnline: typeof navigator === 'undefined' ? true : navigator.onLine,
  hasOnboarded: readOnboarded(),
  loginError: null,
};

const listeners = new Set<() => void>();
let persistTimer: ReturnType<typeof setTimeout> | null = null;
/** What the main entry last saved, to skip rewriting it when unchanged. */
let savedMain: { key: string; data: PersistedData } | null = null;

/** Only the workout in progress (or its rest timer) changed. */
function onlySessionChanged(previous: PersistedData, next: PersistedData) {
  return (Object.keys(next) as (keyof PersistedData)[]).every(
    (field) =>
      field === 'activeWorkout' ||
      field === 'restTimer' ||
      previous[field] === next[field],
  );
}

function persistNow() {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  const uid = state.currentUser?.uid;
  const key = storageKey(uid);
  const data = pickPersisted(state);
  try {
    if (
      !savedMain ||
      savedMain.key !== key ||
      !onlySessionChanged(savedMain.data, data)
    ) {
      localStorage.setItem(key, JSON.stringify(data));
      savedMain = { key, data };
    }
    localStorage.setItem(
      sessionKey(uid),
      JSON.stringify({
        activeWorkout: data.activeWorkout,
        restTimer: data.restTimer,
      }),
    );
  } catch (error) {
    console.warn('ForgeFlow: não foi possível salvar localmente.', error);
  }
}

function schedulePersist() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(persistNow, 250);
}

function emit() {
  listeners.forEach((listener) => listener());
}

function setState(
  patch: Partial<AppState>,
  options: { persist?: boolean } = {},
) {
  state = { ...state, ...patch };
  if (options.persist !== false) schedulePersist();
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return state;
}

export function getState(): AppState {
  return state;
}

/* ------------------------------------------------------------------ */
/* Cloud sync (Supabase)                                               */
/* ------------------------------------------------------------------ */

function cleanData<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) =>
      item !== null && typeof item === 'object' ? cleanData(item) : item,
    ) as T;
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    const clean: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(
      value as Record<string, unknown>,
    )) {
      if (entry !== undefined) clean[key] = cleanData(entry);
    }
    return clean as T;
  }
  return value;
}

function markSyncError(error: unknown) {
  console.warn('ForgeFlow sync:', error);
  if (state.syncStatus !== 'error')
    setState({ syncStatus: 'error' }, { persist: false });
}

const PROFILE_WRITE = 'profile';

/** Latest write per document, so an older write's success can't clear a newer one. */
const writeSeq = new Map<string, number>();

/** Sync bookkeeping: nothing renders it, so it persists without re-rendering. */
function setPendingWrites(pendingWrites: string[]) {
  state = { ...state, pendingWrites };
  schedulePersist();
}

/**
 * Fire-and-forget cloud write; the local state is already the source of
 * truth. Collection documents are always written whole: Supabase replaces
 * `data`, so a partial object would erase the rest of the document. Profile
 * writes go column by column, so a partial profile is fine.
 */
function remoteSet(path: [RemoteCollection, string] | [], data: object) {
  const user = state.currentUser;
  if (!user) return;
  const key = path.length === 0 ? PROFILE_WRITE : `${path[0]}/${path[1]}`;
  const seq = (writeSeq.get(key) ?? 0) + 1;
  writeSeq.set(key, seq);
  if (!state.pendingWrites.includes(key))
    setPendingWrites([...state.pendingWrites, key]);

  const payload = cleanData({
    ...data,
    userId: user.uid,
    updatedAt: new Date().toISOString(),
  });
  const write =
    path.length === 0
      ? supabaseSetProfile(user.uid, payload)
      : supabaseSetDocument(path[0], path[1], user.uid, payload);
  write
    .then(() => {
      if (writeSeq.get(key) !== seq || state.currentUser?.uid !== user.uid)
        return;
      setPendingWrites(state.pendingWrites.filter((item) => item !== key));
    })
    .catch(markSyncError);
}

function sendDelete(
  collectionName: RemoteCollection,
  id: string,
  user: AppUser,
) {
  supabaseDeleteDocument(collectionName, id, user.uid)
    .then(() => {
      if (state.currentUser?.uid !== user.uid) return;
      setState({
        pendingDeletes: state.pendingDeletes.filter(
          (pending) => pending !== id,
        ),
      });
    })
    .catch(markSyncError);
}

function remoteDelete(collectionName: RemoteCollection, id: string) {
  const user = state.currentUser;
  if (!user) return;
  const key = `${collectionName}/${id}`;
  // A write still in flight must not clear anything once it lands.
  writeSeq.set(key, (writeSeq.get(key) ?? 0) + 1);
  setState({
    pendingWrites: state.pendingWrites.filter((item) => item !== key),
    pendingDeletes: state.pendingDeletes.includes(id)
      ? state.pendingDeletes
      : [...state.pendingDeletes, id],
  });
  sendDelete(collectionName, id, user);
}

let syncInFlight: Promise<void> | null = null;

/** Lets a running sync finish, so it can't upload data that is about to go. */
async function settleSync() {
  if (syncInFlight) await syncInFlight.catch(() => undefined);
}

/** Forgets everything this device keeps for the current person. */
function wipeLocalData() {
  writeSeq.clear();
  state = { ...state, ...defaultData(state.currentUser), syncStatus: 'idle' };
  persistNow();
  emit();
}

/**
 * Removes sample routines and goals created by earlier versions while they
 * are still untouched, here and in the cloud (a sync would bring them back).
 */
function dropUntouchedSamples() {
  const cleanup = removeUntouchedSamples(
    state.templates,
    state.goals,
    state.history,
    state.activeWorkout?.templateId,
  );
  if (
    cleanup.removedTemplateIds.length === 0 &&
    cleanup.removedGoalIds.length === 0
  )
    return;
  setState({ templates: cleanup.templates, goals: cleanup.goals });
  cleanup.removedTemplateIds.forEach((id) => remoteDelete('templates', id));
  cleanup.removedGoalIds.forEach((id) => remoteDelete('goals', id));
}

function syncFromSupabase(user: AppUser): Promise<void> {
  if (!syncInFlight) {
    syncInFlight = runSync(user).finally(() => {
      syncInFlight = null;
    });
  }
  return syncInFlight;
}

async function runSync(user: AppUser) {
  const stillCurrent = () => state.currentUser?.uid === user.uid;
  if (!stillCurrent()) return;
  setState(
    { isSyncingWithFirestore: true, syncStatus: 'syncing' },
    { persist: false },
  );
  let failed = false;
  const deletesAtStart = new Set(state.pendingDeletes);
  const stillOnServer = new Set<string>();

  try {
    const profile = await supabaseGetProfile(user.uid);
    if (!stillCurrent()) return;
    if (profile && !state.pendingWrites.includes(PROFILE_WRITE)) {
      // Empty columns keep the local value instead of turning it into null.
      const known = Object.entries(profile).filter(
        ([key, value]) =>
          key in state.userProfile && value !== null && value !== undefined,
      );
      setState({
        userProfile: {
          ...state.userProfile,
          ...Object.fromEntries(known),
          name:
            (profile.name as string) ||
            user.displayName ||
            state.userProfile.name,
          email:
            (profile.email as string) || user.email || state.userProfile.email,
        },
      });
    } else {
      // New account, or local changes the server never got.
      remoteSet([], state.userProfile);
    }
  } catch (error) {
    failed = true;
    markSyncError(error);
  }

  async function syncList<T extends { id: string }>(
    name: RemoteCollection,
    read: () => T[],
    write: (items: T[]) => Partial<AppState>,
  ) {
    try {
      const rows = await supabaseFetchRows(name, user.uid);
      if (!stillCurrent()) return;
      // Read after the fetch: edits made meanwhile are newer than `rows`.
      const prefix = `${name}/`;
      const unsent = new Set(
        state.pendingWrites
          .filter((key) => key.startsWith(prefix))
          .map((key) => key.slice(prefix.length)),
      );
      const { merged, upload, deleteAgain } = reconcileCollection(
        rows,
        read(),
        new Set(state.pendingDeletes),
        unsent,
      );
      setState(write(merged));
      upload.forEach((item) => remoteSet([name, item.id], item));
      deleteAgain.forEach((id) => {
        stillOnServer.add(id);
        sendDelete(name, id, user);
      });
    } catch (error) {
      failed = true;
      markSyncError(error);
    }
  }

  await syncList<Gym>(
    'gyms',
    () => state.gyms,
    (items) => ({ gyms: sortGyms(items) }),
  );
  await syncList<RoutineFolder>(
    'folders',
    () => state.folders,
    (items) => ({ folders: sortFolders(items) }),
  );
  await syncList<WorkoutTemplateItem>(
    'templates',
    () => state.templates,
    (items) => ({ templates: items }),
  );
  await syncList<CompletedWorkout>(
    'history',
    () => state.history,
    (items) => ({ history: sortByCompletedDesc(items) }),
  );
  await syncList<PersonalRecordItem>(
    'prs',
    () => state.prs,
    (items) => ({ prs: dedupeRecords(items) }),
  );
  await syncList<GoalItem>(
    'goals',
    () => state.goals,
    (items) => ({ goals: items }),
  );
  await syncList<HydrationLog>(
    'hydration',
    () => state.hydrationLogs,
    (items) => ({
      hydrationLogs: byDateDesc(items, hydrationDate),
    }),
  );
  await syncList<MealItem>(
    'meals',
    () => state.meals,
    (items) => ({ meals: byDateDesc(items, mealDate) }),
  );
  await syncList<Exercise>(
    'custom_exercises',
    () => state.customExercises,
    (items) => ({ customExercises: items }),
  );
  await syncList<BodyMeasurement>(
    'measurements',
    () => state.measurements,
    (items) => ({ measurements: byDateDesc(items, measurementDate) }),
  );

  if (!stillCurrent()) return;

  // Cloud copies written by older versions may still carry wrong exercise ids.
  const repaired = repairExerciseRefs(
    state.templates,
    state.prs,
    catalogLookup(state.customExercises),
  );
  if (
    repaired.changedTemplates.length > 0 ||
    repaired.changedRecords.length > 0
  ) {
    setState({ templates: repaired.templates, prs: repaired.records });
    repaired.changedTemplates.forEach((template) =>
      remoteSet(['templates', template.id], template),
    );
    repaired.changedRecords.forEach((record) =>
      remoteSet(['prs', record.id], record),
    );
  }

  if (!failed) {
    dropUntouchedSamples();
    // Every collection was read: a delete the server no longer has is done.
    setState({
      pendingDeletes: state.pendingDeletes.filter(
        (id) => !deletesAtStart.has(id) || stillOnServer.has(id),
      ),
    });
  }

  setState({
    isSyncingWithFirestore: false,
    syncStatus: failed ? 'error' : 'idle',
    lastSyncedAt: failed ? state.lastSyncedAt : new Date().toISOString(),
  });
}

/* ------------------------------------------------------------------ */
/* Auth lifecycle                                                      */
/* ------------------------------------------------------------------ */

function switchUser(user: AppUser | null) {
  persistNow();
  if (user && !state.currentUser) adoptGuestData(user);
  state = {
    ...loadData(user),
    currentUser: user,
    isAuthLoading: false,
    isSyncingWithFirestore: false,
    syncStatus: 'idle',
    isOnline: state.isOnline,
    hasOnboarded: user ? true : state.hasOnboarded,
    loginError: state.loginError,
  };
  if (user) writeOnboarded(true);
  emit();
}

/** Coming back after this long (other devices may have written) re-syncs. */
const RESYNC_AFTER_MS = 5 * 60 * 1000;

function resyncIfNeeded() {
  const user = state.currentUser;
  if (!user || !state.isOnline) return;
  const last = state.lastSyncedAt ? Date.parse(state.lastSyncedAt) : 0;
  if (
    state.syncStatus === 'error' ||
    state.pendingWrites.length > 0 ||
    state.pendingDeletes.length > 0 ||
    Date.now() - last > RESYNC_AFTER_MS
  )
    void syncFromSupabase(user);
}

let authInitialized = false;

function initAuth() {
  if (authInitialized || typeof window === 'undefined') return;
  authInitialized = true;

  // Never leave the splash screen up if the auth SDK cannot answer.
  const fallback = setTimeout(() => {
    if (state.isAuthLoading)
      setState({ isAuthLoading: false }, { persist: false });
  }, 5000);

  void takeRedirectLoginError().then((error) => {
    if (error) setState({ loginError: error }, { persist: false });
  });

  onAuthStateChanged((user) => {
    clearTimeout(fallback);
    const previousUid = state.currentUser?.uid ?? null;
    const nextUid = user?.uid ?? null;
    const firstAnswer = state.isAuthLoading;
    if (previousUid !== nextUid) {
      switchUser(user);
    } else if (firstAnswer) {
      setState({ isAuthLoading: false, currentUser: user }, { persist: false });
    }
    // Hourly token refreshes land here too; only a new session needs a sync.
    if (user && (previousUid !== nextUid || firstAnswer))
      void syncFromSupabase(user);
  });

  window.addEventListener('online', () => {
    setState({ isOnline: true }, { persist: false });
    resyncIfNeeded();
  });
  window.addEventListener('offline', () =>
    setState({ isOnline: false }, { persist: false }),
  );
  window.addEventListener('pagehide', persistNow);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persistNow();
    else resyncIfNeeded();
  });
}

initAuth();

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

let exerciseCache: {
  custom: Exercise[];
  all: Exercise[];
  byId: Map<string, Exercise>;
} | null = null;

function exerciseIndex() {
  if (!exerciseCache || exerciseCache.custom !== state.customExercises) {
    const all = [...systemExercises, ...state.customExercises];
    exerciseCache = {
      custom: state.customExercises,
      all,
      byId: new Map(all.map((ex) => [ex.id, ex])),
    };
  }
  return exerciseCache;
}

export function findExercise(id: string): Exercise | undefined {
  return exerciseIndex().byId.get(id);
}

function updateActive(
  mutate: (workout: ActiveWorkoutState) => ActiveWorkoutState,
) {
  if (!state.activeWorkout) return;
  setState({ activeWorkout: mutate(state.activeWorkout) });
}

function updateExercise(
  index: number,
  mutate: (exercise: ActiveExerciseSession) => ActiveExerciseSession,
) {
  updateActive((workout) => ({
    ...workout,
    exercises: workout.exercises.map((exercise, i) =>
      i === index ? mutate(exercise) : exercise,
    ),
  }));
}

function renumber(sets: SetEntry[]): SetEntry[] {
  return sets.map((set, i) =>
    set.setNumber === i + 1 ? set : { ...set, setNumber: i + 1 },
  );
}

function newSet(
  setNumber: number,
  setType: SetType,
  weightKg: number,
  repetitions: number,
  /** Cardio's time and distance, and whether it is a drop. */
  extra: {
    durationSeconds?: number;
    distanceKm?: number;
    tag?: SetTag;
  } = {},
): SetEntry {
  return {
    id: uid('set'),
    setNumber,
    setType,
    weightKg,
    repetitions,
    completed: false,
    ...(isDrop(extra) ? { tag: 'dropset' as const } : {}),
    ...cardioFields(extra),
  };
}

const newDrop = (weightKg: number, repetitions: number) =>
  newSet(0, 'working', weightKg, repetitions, { tag: 'dropset' });

/** An exercise of a routine (own or a training partner's), ready to start. */
function sessionFromTemplate(
  item: TemplateExercise,
  catalog: { primaryMuscleGroup: string; equipment: string | null } | undefined,
  options: { deload?: boolean } = {},
): ActiveExerciseSession {
  const minutes = item.targetMinutes ?? 0;
  const working = options.deload
    ? deloadSets(item.targetSets)
    : Math.max(1, item.targetSets);
  const sets = [
    // Warm-ups first, empty: their loads vary too much to suggest.
    ...Array.from({ length: Math.max(0, item.warmupSets ?? 0) }, () =>
      newSet(0, 'warmup', 0, 0),
    ),
    ...Array.from({ length: working }, () =>
      newSet(
        0,
        'working',
        item.targetWeightKg ?? 0,
        minutes > 0 ? 0 : (item.targetReps ?? 0),
        { durationSeconds: minutes * 60 },
      ),
    ),
  ];
  return {
    key: uid('ex'),
    exerciseId: item.exerciseId,
    exerciseName: item.exerciseName,
    primaryMuscleGroup: catalog?.primaryMuscleGroup ?? 'Geral',
    equipment: catalog?.equipment ?? null,
    restSeconds: item.restSeconds ?? DEFAULT_REST_SECONDS,
    ...(minutes > 0
      ? { targetMinutes: minutes }
      : {
          targetReps: {
            min: item.targetReps,
            ...(item.targetRepsMax ? { max: item.targetRepsMax } : {}),
          },
        }),
    sets: renumber(
      // An easier week has no drops.
      item.dropSet && !options.deload && minutes === 0
        ? applyDropPlan(sets, item.dropSet, newDrop)
        : sets,
    ),
  };
}

/**
 * A training partner's exercise on this phone: their sets and goals with
 * this person's own loads, from the last time they did it.
 */
function sessionFromPartner(item: DuoExercise): ActiveExerciseSession {
  const catalog = findExercise(item.exerciseId);
  const name = catalog?.name ?? item.exerciseName;
  const exercise = sessionFromTemplate(
    { ...item, exerciseName: name },
    catalog ?? item,
  );
  const previous = alignPreviousSets(
    exercise.sets,
    previousSetsFor(state.history, item.exerciseId, name),
  );
  let load = 0;
  const sets = exercise.sets.map((set, i) => {
    if (isDrop(set))
      return { ...set, weightKg: previous[i]?.weightKg ?? set.weightKg };
    if (set.setType === 'warmup')
      return { ...set, weightKg: previous[i]?.weightKg ?? 0 };
    // More sets than last time: the extra ones repeat the last load.
    load = previous[i]?.weightKg ?? load;
    return {
      ...set,
      weightKg: load,
      repetitions: set.repetitions || (previous[i]?.repetitions ?? 0),
    };
  });
  return {
    ...exercise,
    sets: sets.reduce(
      (all, set, i) => (isDrop(set) ? all : followDrops(all, i, 0)),
      sets,
    ),
  };
}

function sessionFromExercise(exercise: Exercise): ActiveExerciseSession {
  const previous = previousSetsFor(state.history, exercise.id, exercise.name);
  const sets = previous?.length
    ? previous.map((set, i) =>
        newSet(i + 1, set.type, set.weightKg, set.repetitions, set),
      )
    : [newSet(1, 'working', 0, 0)];
  return {
    key: uid('ex'),
    exerciseId: exercise.id,
    exerciseName: exercise.name,
    primaryMuscleGroup: exercise.primaryMuscleGroup,
    equipment: exercise.equipment,
    // Cardio has no rest between "sets".
    restSeconds: isCardio(exercise.primaryMuscleGroup)
      ? 0
      : DEFAULT_REST_SECONDS,
    sets,
  };
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

export interface FinishResult {
  workout: CompletedWorkout;
  records: PersonalRecordItem[];
  goalsReached: GoalItem[];
  workoutNumber: number;
  /**
   * The session as a routine, offered to save. With a routine that it no
   * longer matches, `changes` says how; a free workout has no `templateId`.
   */
  routineUpdate: {
    templateId: string | null;
    templateName: string;
    folderId?: string;
    changes: string[];
    exercises: TemplateExercise[];
  } | null;
}

/**
 * Stores a new history and rebuilds records from it. Records tied to a
 * replayable workout come from the replay; legacy records (no per-set data)
 * are kept. Only changed documents are written to the cloud.
 */
function commitHistory(
  nextHistory: CompletedWorkout[],
  removedIds: Set<string>,
  createdIds: Set<string>,
): { prs: PersonalRecordItem[] } {
  const { records: replayed, achievedByWorkout } = replayRecords(nextHistory);
  const legacy = state.prs.filter(
    (record) =>
      !record.workoutId ||
      (!achievedByWorkout.has(record.workoutId) &&
        !removedIds.has(record.workoutId)),
  );
  const prs = dedupeRecords([...replayed, ...legacy]);
  const history = nextHistory.map((workout) => {
    const achieved = achievedByWorkout.get(workout.id);
    if (!achieved) return workout;
    const prsAchieved = achieved.map(describeRecord);
    return prsAchieved.join('|') === workout.prsAchieved.join('|')
      ? workout
      : { ...workout, prsAchieved };
  });

  const previousWorkouts = new Map(state.history.map((w) => [w.id, w]));
  const previousRecords = new Map(state.prs.map((r) => [r.id, r]));
  const keptRecordIds = new Set(prs.map((record) => record.id));
  const removedRecords = state.prs.filter(
    (record) => !keptRecordIds.has(record.id),
  );

  setState({ history, prs });

  const now = new Date().toISOString();
  history.forEach((workout) => {
    if (createdIds.has(workout.id))
      remoteSet(['history', workout.id], { ...workout, createdAt: now });
    else if (previousWorkouts.get(workout.id) !== workout)
      remoteSet(['history', workout.id], workout);
  });
  prs.forEach((record) => {
    const previous = previousRecords.get(record.id);
    if (
      !previous ||
      previous.value !== record.value ||
      previous.workoutId !== record.workoutId
    )
      remoteSet(['prs', record.id], record);
  });
  removedRecords.forEach((record) => remoteDelete('prs', record.id));
  return { prs };
}

/** The profile weight follows the latest weighed-in measurement. */
function syncProfileWeight() {
  const latest = state.measurements.find((item) => (item.weightKg ?? 0) > 0);
  if (latest?.weightKg && latest.weightKg !== state.userProfile.weightKg)
    actions.updateProfile({ weightKg: latest.weightKg });
}

export const actions = {
  /* Auth */
  login: async () => {
    // State switching happens in onAuthStateChanged, which fires for every
    // sign-in; handling it here as well used to race and sync twice.
    return loginWithGoogle();
  },

  logout: async () => {
    persistNow();
    writeOnboarded(false);
    setState({ hasOnboarded: false }, { persist: false });
    await logoutSupabase();
    switchUser(null);
  },

  /**
   * Erases workouts, routines, records, goals, measurements and the diary,
   * here and (signed in) in the cloud. The login, @ and friends stay.
   */
  deleteAllData: async () => {
    if (state.currentUser) {
      await settleSync();
      await supabaseDeleteMyData();
    }
    wipeLocalData();
  },

  /** Erases everything, the login included, and signs out. */
  deleteAccount: async () => {
    const user = state.currentUser;
    if (!user) return;
    await settleSync();
    await supabaseDeleteMyAccount();
    wipeLocalData();
    writeOnboarded(false);
    setState({ hasOnboarded: false }, { persist: false });
    // Leave the account before dropping the session, so the sign-out event
    // finds nothing left to save.
    switchUser(null);
    try {
      removeSaved(user.uid);
    } catch {
      // Storage unavailable: nothing was kept there either.
    }
    await forgetSession();
  },

  completeOnboarding: () => {
    writeOnboarded(true);
    setState({ hasOnboarded: true }, { persist: false });
  },

  clearLoginError: () => {
    setState({ loginError: null }, { persist: false });
  },

  /** A sign-in that failed away from the page (the app's system browser). */
  reportLoginError: (error: unknown) => {
    setState({ loginError: error }, { persist: false });
  },

  retrySync: () => {
    if (state.currentUser) void syncFromSupabase(state.currentUser);
  },

  /* Active workout */
  startWorkoutFromTemplate: (
    templateId: string,
    options: { deload?: boolean } = {},
  ): boolean => {
    const template = state.templates.find((t) => t.id === templateId);
    if (!template) return false;
    const exercises = template.exercises.map((item) =>
      sessionFromTemplate(item, findExercise(item.exerciseId), options),
    );
    setState({
      activeWorkout: {
        id: uid('session'),
        name: template.name,
        templateId: template.id,
        startedAt: new Date().toISOString(),
        exercises,
        ...(options.deload ? { deload: true } : {}),
      },
      restTimer: IDLE_REST_TIMER,
    });
    return true;
  },

  /* Treinar junto */

  /** Opens a training partner's workout here, with this person's loads. */
  startSharedWorkout: (name: string, plan: DuoPlan, sessionId: number) => {
    setState({
      activeWorkout: {
        id: uid('session'),
        name,
        startedAt: new Date().toISOString(),
        exercises: plan.exercises.map(sessionFromPartner),
        duo: {
          sessionId,
          seen: plan.exercises.map((item) => item.exerciseId),
        },
      },
      restTimer: IDLE_REST_TIMER,
    });
  },

  /** The workout in progress is the one shared in this duo session. */
  shareActiveWorkout: (sessionId: number) => {
    updateActive((workout) =>
      workout.duo?.sessionId === sessionId
        ? workout
        : { ...workout, duo: { sessionId } },
    );
  },

  /**
   * Brings in what the partner added or took off since last time; null when
   * nothing changed for this person.
   */
  followPartner: (
    plan: DuoPlan,
  ): { added: string[]; removed: string[] } | null => {
    const active = state.activeWorkout;
    if (!active?.duo || plan.sessionId !== active.duo.sessionId) return null;
    const merged = mergePartner(
      active.exercises,
      active.duo.seen,
      plan,
      sessionFromPartner,
    );
    const changed = merged.added.length > 0 || merged.removed.length > 0;
    if (changed || merged.seen.join() !== active.duo.seen?.join())
      updateActive((workout) => ({
        ...workout,
        exercises: changed ? merged.exercises : workout.exercises,
        duo: { sessionId: active.duo!.sessionId, seen: merged.seen },
      }));
    return changed ? { added: merged.added, removed: merged.removed } : null;
  },

  startEmptyWorkout: () => {
    setState({
      activeWorkout: {
        id: uid('session'),
        name: 'Treino livre',
        startedAt: new Date().toISOString(),
        exercises: [],
      },
      restTimer: IDLE_REST_TIMER,
    });
  },

  renameActiveWorkout: (name: string) => {
    updateActive((workout) => ({ ...workout, name }));
  },

  addExerciseToActiveWorkout: (exercise: Exercise) => {
    updateActive((workout) => ({
      ...workout,
      exercises: [...workout.exercises, sessionFromExercise(exercise)],
    }));
  },

  addExercisesToActiveWorkout: (exercises: Exercise[]) => {
    updateActive((workout) => ({
      ...workout,
      exercises: [
        ...workout.exercises,
        ...exercises.map((exercise) => sessionFromExercise(exercise)),
      ],
    }));
  },

  removeExerciseFromActiveWorkout: (index: number) => {
    updateActive((workout) => ({
      ...workout,
      exercises: workout.exercises.filter((_, i) => i !== index),
    }));
  },

  /**
   * Puts another exercise in this slot. The sets keep their layout (how many,
   * warm-up or working) but start over, prefilled from the new exercise's
   * last session; rest time stays.
   */
  swapActiveExercise: (index: number, exercise: Exercise) => {
    const previous =
      previousSetsFor(state.history, exercise.id, exercise.name) ?? [];
    updateExercise(index, (current) => {
      const lastOf = alignPreviousSets(current.sets, previous);
      return {
        key: uid('ex'),
        exerciseId: exercise.id,
        exerciseName: exercise.name,
        primaryMuscleGroup: exercise.primaryMuscleGroup,
        equipment: exercise.equipment,
        restSeconds: current.restSeconds,
        // The slot keeps the routine's goal for it.
        ...(current.targetReps ? { targetReps: current.targetReps } : {}),
        ...(current.targetMinutes
          ? { targetMinutes: current.targetMinutes }
          : {}),
        sets: current.sets.map((set, i) => {
          const last = lastOf[i];
          return newSet(
            set.setNumber,
            set.setType,
            last?.weightKg ?? 0,
            last?.repetitions ?? 0,
            { ...cardioFields(last ?? {}), tag: set.tag },
          );
        }),
      };
    });
  },

  /** Moves an exercise of the session from one position to another (drag). */
  reorderActiveExercise: (from: number, to: number) => {
    updateActive((workout) => {
      const { length } = workout.exercises;
      if (from === to || from < 0 || to < 0 || from >= length || to >= length)
        return workout;
      const exercises = [...workout.exercises];
      const [moved] = exercises.splice(from, 1);
      exercises.splice(to, 0, moved);
      return { ...workout, exercises };
    });
  },

  moveExerciseInActiveWorkout: (index: number, direction: -1 | 1) => {
    updateActive((workout) => {
      const target = index + direction;
      if (target < 0 || target >= workout.exercises.length) return workout;
      const exercises = [...workout.exercises];
      [exercises[index], exercises[target]] = [
        exercises[target],
        exercises[index],
      ];
      return { ...workout, exercises };
    });
  },

  setExerciseNotes: (index: number, notes: string) => {
    updateExercise(index, (exercise) => ({ ...exercise, notes }));
  },

  setExerciseRest: (index: number, restSeconds: number) => {
    updateExercise(index, (exercise) => ({ ...exercise, restSeconds }));
  },

  /** Marks an exercise of the session as done on another gym's machine. */
  setExerciseOtherEquipment: (index: number, otherEquipment: boolean) => {
    updateExercise(index, (exercise) => {
      const next = { ...exercise };
      if (otherEquipment) next.otherEquipment = true;
      else delete next.otherEquipment;
      return next;
    });
  },

  addSetToActiveExercise: (
    exerciseIndex: number,
    setType: SetType = 'working',
  ) => {
    updateExercise(exerciseIndex, (exercise) => {
      // Like the last full set, never like the drop under it.
      const full = exercise.sets.filter((set) => !isDrop(set));
      const last =
        [...full].reverse().find((set) => set.setType === setType) ??
        full.at(-1);
      const created = newSet(
        exercise.sets.length + 1,
        setType,
        last?.weightKg ?? 0,
        last?.repetitions ?? 0,
        last,
      );
      // Warm-ups go before the working sets, like on a real session.
      const sets =
        setType === 'warmup'
          ? [
              ...exercise.sets.filter((set) => set.setType === 'warmup'),
              created,
              ...exercise.sets.filter((set) => set.setType !== 'warmup'),
            ]
          : [...exercise.sets, created];
      return { ...exercise, sets: renumber(sets) };
    });
  },

  /** One more drop under a set (at the end of its chain), about 20% lighter. */
  addDropToActiveExercise: (exerciseIndex: number, setIndex: number) => {
    const current = state.activeWorkout?.exercises[exerciseIndex]?.sets;
    if (!current?.[setIndex]) return;
    const end = chainEnd(current, setIndex);
    if (end - setIndex > MAX_DROPS) return;
    const above = current[end - 1];
    // Decided after ticking the set: the rest it started gives way.
    if (above.completed && state.restTimer.status !== 'idle')
      setState({ restTimer: IDLE_REST_TIMER });
    updateExercise(exerciseIndex, (exercise) => {
      const sets = [...exercise.sets];
      sets.splice(
        end,
        0,
        newDrop(dropWeight(above.weightKg), above.repetitions),
      );
      return { ...exercise, sets: renumber(sets) };
    });
  },

  /** Drop set on the last set or on each (null takes the open drops off). */
  setDropSetActiveExercise: (
    exerciseIndex: number,
    plan: DropSetPlan | null,
  ) => {
    updateExercise(exerciseIndex, (exercise) => ({
      ...exercise,
      sets: renumber(applyDropPlan(exercise.sets, plan, newDrop)),
    }));
  },

  /** Removes a set and the drops under it; returns them, for undo. */
  removeSetFromActiveExercise: (
    exerciseIndex: number,
    setIndex: number,
  ): SetEntry[] => {
    const sets = state.activeWorkout?.exercises[exerciseIndex]?.sets;
    if (!sets?.[setIndex]) return [];
    const end = isDrop(sets[setIndex])
      ? setIndex + 1
      : chainEnd(sets, setIndex);
    updateExercise(exerciseIndex, (exercise) => ({
      ...exercise,
      sets: renumber(exercise.sets.filter((_, i) => i < setIndex || i >= end)),
    }));
    return sets.slice(setIndex, end);
  },

  /** Puts back sets removed by mistake (undo), found by exercise key. */
  restoreSetsToActiveExercise: (
    exerciseKey: string,
    setIndex: number,
    removed: SetEntry[],
  ) => {
    updateActive((workout) => ({
      ...workout,
      exercises: workout.exercises.map((exercise) => {
        if (exercise.key !== exerciseKey) return exercise;
        const missing = removed.filter(
          (set) => !exercise.sets.some((item) => item.id === set.id),
        );
        const sets = [...exercise.sets];
        sets.splice(Math.min(setIndex, sets.length), 0, ...missing);
        return { ...exercise, sets: renumber(sets) };
      }),
    }));
  },

  /** Returns true when the change completed a set. */
  updateSetActiveWorkout: (
    exerciseIndex: number,
    setIndex: number,
    updates: Partial<SetEntry>,
  ): boolean => {
    const exercise = state.activeWorkout?.exercises[exerciseIndex];
    const current = exercise?.sets[setIndex];
    if (!exercise || !current) return false;
    const completedNow = !current.completed && updates.completed === true;

    updateExercise(exerciseIndex, (ex) => {
      const sets = ex.sets.map((set, i) =>
        i === setIndex ? { ...set, ...updates } : set,
      );
      return {
        ...ex,
        sets:
          updates.weightKg !== undefined
            ? followDrops(sets, setIndex, current.weightKg)
            : sets,
      };
    });

    const rest = exercise.restSeconds ?? DEFAULT_REST_SECONDS;
    // Straight to the drop: the rest starts when the chain ends.
    const next = exercise.sets[setIndex + 1];
    const dropNext = Boolean(next && isDrop(next) && !next.completed);
    if (completedNow && rest > 0 && !dropNext) {
      setState({
        restTimer: startRest(rest, Date.now(), exercise.exerciseName),
      });
    }
    return completedNow;
  },

  finishActiveWorkout: (): FinishResult | null => {
    const active = state.activeWorkout;
    if (!active) return null;
    const now = new Date();
    const workout = buildCompletedWorkout(active, now, uid('hist'));
    if (workout.exercises.length === 0) return null;
    const template =
      state.templates.find((item) => item.id === active.templateId) ?? null;
    const routine = routineFromSession(active, template);
    const changes = template
      ? describeRoutineChanges(template.exercises, routine)
      : [];
    const routineUpdate: FinishResult['routineUpdate'] =
      template && changes.length === 0
        ? null
        : {
            templateId: template?.id ?? null,
            templateName: template?.name ?? active.name,
            ...(template?.folderId ? { folderId: template.folderId } : {}),
            changes,
            exercises: routine,
          };
    // Pre-filled with the usual gym; the summary lets the person change it.
    const gymId = suggestGymId(state.history, state.gyms, active.templateId);
    if (gymId) workout.gymId = gymId;

    const { records, achieved, replacedIds } = detectPersonalRecords(
      workout,
      state.prs,
    );
    workout.prsAchieved = achieved.map(describeRecord);
    const history = sortByCompletedDesc([workout, ...state.history]);

    const goalsReached: GoalItem[] = [];
    const goals = state.goals.map((goal) => {
      if (goal.status !== 'active') return goal;
      const current = goalCurrentValue(goal, history, records, now);
      if (!goalReached(goal, current)) return goal;
      const reached: GoalItem = {
        ...goal,
        currentValue: current,
        status: 'completed',
      };
      goalsReached.push(reached);
      return reached;
    });

    setState({
      history,
      prs: records,
      goals,
      activeWorkout: null,
      restTimer: IDLE_REST_TIMER,
    });

    remoteSet(['history', workout.id], {
      ...workout,
      createdAt: now.toISOString(),
    });
    achieved.forEach((record) => remoteSet(['prs', record.id], record));
    replacedIds.forEach((id) => remoteDelete('prs', id));
    goalsReached.forEach((goal) => remoteSet(['goals', goal.id], goal));

    return {
      workout,
      records: achieved,
      goalsReached,
      workoutNumber: history.length,
      routineUpdate,
    };
  },

  discardActiveWorkout: () => {
    setState({ activeWorkout: null, restTimer: IDLE_REST_TIMER });
  },

  /* Rest timer */
  startRestTimer: (seconds: number = DEFAULT_REST_SECONDS, label?: string) => {
    setState({ restTimer: startRest(seconds, Date.now(), label) });
  },

  pauseResumeRestTimer: () => {
    setState({ restTimer: toggleRestPause(state.restTimer, Date.now()) });
  },

  addRestTime: (seconds: number) => {
    setState({ restTimer: adjustRest(state.restTimer, seconds, Date.now()) });
  },

  stopRestTimer: () => {
    setState({
      restTimer: {
        ...IDLE_REST_TIMER,
        totalSeconds: state.restTimer.totalSeconds,
      },
    });
  },

  /* Routines */
  createTemplate: (template: Omit<WorkoutTemplateItem, 'id'>): string => {
    const created: WorkoutTemplateItem = { ...template, id: uid('tmpl') };
    setState({ templates: [...state.templates, created] });
    remoteSet(['templates', created.id], {
      ...created,
      createdAt: new Date().toISOString(),
    });
    return created.id;
  },

  updateTemplate: (id: string, updates: Partial<WorkoutTemplateItem>) => {
    const existing = state.templates.find((t) => t.id === id);
    if (!existing) return;
    const updated: WorkoutTemplateItem = { ...existing, ...updates, id };
    // `folderId: undefined` means "no folder": drop the key so the full
    // write below also clears it in the cloud (a merge would keep it).
    if (!updated.folderId) delete updated.folderId;
    setState({
      templates: state.templates.map((t) => (t.id === id ? updated : t)),
    });
    remoteSet(['templates', id], updated);
  },

  moveTemplateToFolder: (id: string, folderId: string | null) => {
    actions.updateTemplate(id, { folderId: folderId ?? undefined });
  },

  /* Gyms */
  createGym: (name: string): string => {
    const gym: Gym = {
      id: uid('gym'),
      name: name.trim(),
      createdAt: new Date().toISOString(),
    };
    setState({ gyms: sortGyms([...state.gyms, gym]) });
    remoteSet(['gyms', gym.id], gym);
    return gym.id;
  },

  renameGym: (id: string, name: string) => {
    const existing = state.gyms.find((gym) => gym.id === id);
    const trimmed = name.trim();
    if (!existing || !trimmed) return;
    const updated = { ...existing, name: trimmed };
    setState({
      gyms: sortGyms(state.gyms.map((gym) => (gym.id === id ? updated : gym))),
    });
    remoteSet(['gyms', id], updated);
  },

  /**
   * Deletes a gym. Workouts keep their (now unknown) `gymId` and simply show
   * no gym, so deleting never rewrites the whole history.
   */
  deleteGym: (id: string) => {
    setState({ gyms: state.gyms.filter((gym) => gym.id !== id) });
    remoteDelete('gyms', id);
  },

  /** Sets (or clears, with `null`) the gym of a finished workout. */
  /**
   * Marks (or unmarks) an exercise of a finished workout as done on another
   * gym's machine; records are rebuilt without (or with) it.
   */
  setWorkoutExerciseOtherEquipment: (
    workoutId: string,
    exerciseIndex: number,
    otherEquipment: boolean,
  ) => {
    const workout = state.history.find((item) => item.id === workoutId);
    const exercise = workout?.exercises[exerciseIndex];
    if (!workout || !exercise) return;
    if (Boolean(exercise.otherEquipment) === otherEquipment) return;
    const changed: CompletedExercise = { ...exercise };
    if (otherEquipment) changed.otherEquipment = true;
    else delete changed.otherEquipment;
    const updated: CompletedWorkout = {
      ...workout,
      exercises: workout.exercises.map((item, index) =>
        index === exerciseIndex ? changed : item,
      ),
    };
    commitHistory(
      state.history.map((item) => (item.id === workoutId ? updated : item)),
      new Set(),
      new Set(),
    );
  },

  setWorkoutGym: (workoutId: string, gymId: string | null) => {
    const existing = state.history.find((workout) => workout.id === workoutId);
    if (!existing || (existing.gymId ?? null) === gymId) return;
    const updated: CompletedWorkout = { ...existing };
    if (gymId) updated.gymId = gymId;
    else delete updated.gymId;
    setState({
      history: state.history.map((workout) =>
        workout.id === workoutId ? updated : workout,
      ),
    });
    // Full write so clearing the gym also clears it in the cloud.
    remoteSet(['history', workoutId], updated);
  },

  /**
   * Puts every workout without a (known) gym at `gymId`, e.g. history
   * imported from another app. Returns how many workouts changed.
   */
  assignGymToUnassigned: (gymId: string): number => {
    const known = new Set(state.gyms.map((gym) => gym.id));
    if (!known.has(gymId)) return 0;
    const changed: CompletedWorkout[] = [];
    const history = state.history.map((workout) => {
      if (workout.gymId && known.has(workout.gymId)) return workout;
      const updated = { ...workout, gymId };
      changed.push(updated);
      return updated;
    });
    if (changed.length === 0) return 0;
    setState({ history });
    changed.forEach((workout) => remoteSet(['history', workout.id], workout));
    return changed.length;
  },

  /* Routine folders */
  /** Creates a folder at the end of `parentId` (`null` = top level). */
  createFolder: (name: string, parentId: string | null = null): string => {
    const parent = state.folders.some((folder) => folder.id === parentId)
      ? parentId
      : null;
    const folder: RoutineFolder = {
      id: uid('folder'),
      name: name.trim(),
      ...(parent ? { parentId: parent } : {}),
      order: nextFolderOrder(state.folders, parent),
      createdAt: new Date().toISOString(),
    };
    setState({ folders: sortFolders([...state.folders, folder]) });
    remoteSet(['folders', folder.id], folder);
    return folder.id;
  },

  renameFolder: (id: string, name: string) => {
    const existing = state.folders.find((folder) => folder.id === id);
    const trimmed = name.trim();
    if (!existing || !trimmed) return;
    const updated = { ...existing, name: trimmed };
    setState({
      folders: state.folders.map((folder) =>
        folder.id === id ? updated : folder,
      ),
    });
    remoteSet(['folders', id], updated);
  },

  /** Drops a routine in a folder (or LOOSE) at a position (drag). */
  placeRoutine: (routineId: string, groupKey: string, index: number) => {
    const changed = placeRoutine(
      state.templates,
      state.folders,
      routineId,
      groupKey,
      index,
    );
    if (changed.length === 0) return;
    const byId = new Map(changed.map((template) => [template.id, template]));
    setState({
      templates: state.templates.map(
        (template) => byId.get(template.id) ?? template,
      ),
    });
    // Full writes so leaving a folder also clears it in the cloud.
    changed.forEach((template) =>
      remoteSet(['templates', template.id], template),
    );
  },

  /**
   * Puts a folder inside `parentId` (`null` = top level) at a position
   * (drag or "Mover para…"). Refuses to put a folder inside itself.
   */
  placeFolder: (
    id: string,
    parentId: string | null,
    index: number = Number.MAX_SAFE_INTEGER,
  ): boolean => {
    const result = placeFolder(state.folders, id, parentId, index);
    if (!result) return false;
    setState({ folders: result.folders });
    result.changed.forEach((folder) =>
      remoteSet(['folders', folder.id], folder),
    );
    return true;
  },

  moveFolder: (id: string, direction: -1 | 1) => {
    const result = moveFolder(state.folders, id, direction);
    if (!result) return;
    setState({ folders: result.folders });
    result.changed.forEach((folder) =>
      remoteSet(['folders', folder.id], folder),
    );
  },

  /**
   * Deletes a folder. With `withContents` its subfolders and their routines
   * are deleted too; otherwise what it held moves up one level.
   */
  deleteFolder: (id: string, withContents: boolean) => {
    const result = removeFolder(
      state.templates,
      state.folders,
      id,
      withContents,
    );
    if (!result) return;
    const moved = new Map(
      result.changedTemplates.map((template) => [template.id, template]),
    );
    setState({
      folders: result.folders,
      templates: state.templates.map((t) => moved.get(t.id) ?? t),
    });
    result.deletedFolderIds.forEach((folderId) =>
      remoteDelete('folders', folderId),
    );
    // Full writes so moving up a level also clears the old parent remotely.
    result.changedFolders.forEach((folder) =>
      remoteSet(['folders', folder.id], folder),
    );
    result.changedTemplates.forEach((template) =>
      remoteSet(['templates', template.id], template),
    );
    result.deletedTemplateIds.forEach((templateId) =>
      actions.deleteTemplate(templateId),
    );
  },

  deleteTemplate: (id: string) => {
    setState({ templates: state.templates.filter((t) => t.id !== id) });
    remoteDelete('templates', id);
  },

  duplicateTemplate: (id: string): string | null => {
    const original = state.templates.find((t) => t.id === id);
    if (!original) return null;
    const copy: WorkoutTemplateItem = {
      ...original,
      id: uid('tmpl'),
      name: `${original.name} (cópia)`,
    };
    const index = state.templates.findIndex((t) => t.id === id);
    const templates = [...state.templates];
    templates.splice(index + 1, 0, copy);
    setState({ templates });
    remoteSet(['templates', copy.id], {
      ...copy,
      createdAt: new Date().toISOString(),
    });
    return copy.id;
  },

  /* Exercises */
  toggleFavorite: (exerciseId: string) => {
    const favorites = state.favorites.includes(exerciseId)
      ? state.favorites.filter((id) => id !== exerciseId)
      : [...state.favorites, exerciseId];
    setState({ favorites });
  },

  createCustomExercise: (input: {
    name: string;
    primaryMuscleGroup: string;
    equipment: string;
    description?: string;
  }): Exercise => {
    const now = new Date().toISOString();
    const created: Exercise = {
      id: uid('custom'),
      name: input.name,
      primaryMuscleGroup: input.primaryMuscleGroup,
      secondaryMuscleGroups: [],
      equipment: input.equipment || null,
      description: input.description || null,
      isSystem: false,
      ownerUserId: state.currentUser?.uid || 'local-user',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    setState({ customExercises: [created, ...state.customExercises] });
    remoteSet(['custom_exercises', created.id], created);
    return created;
  },

  /* History import */
  /**
   * Adds imported workouts and their custom exercises. Records are replayed
   * over the merged history, since older sessions can change who holds one.
   */
  importHistory: (plan: ImportPlan): { imported: number; records: number } => {
    const known = new Set(state.history.map((workout) => workout.id));
    const incoming = plan.workouts.filter((workout) => !known.has(workout.id));
    if (incoming.length === 0) return { imported: 0, records: 0 };

    const customIds = new Set(state.customExercises.map((e) => e.id));
    const owner = state.currentUser?.uid || 'local-user';
    const newExercises = plan.newExercises
      .filter((exercise) => !customIds.has(exercise.id))
      .map((exercise) => ({ ...exercise, ownerUserId: owner }));

    setState({ customExercises: [...newExercises, ...state.customExercises] });
    newExercises.forEach((exercise) =>
      remoteSet(['custom_exercises', exercise.id], exercise),
    );
    const incomingIds = new Set(incoming.map((workout) => workout.id));
    const { prs } = commitHistory(
      sortByCompletedDesc([...incoming, ...state.history]),
      new Set(),
      incomingIds,
    );
    return {
      imported: incoming.length,
      records: prs.filter(
        (record) => record.workoutId && incomingIds.has(record.workoutId),
      ).length,
    };
  },

  /** Reverts an import: its workouts, and custom exercises nothing else uses. */
  undoImport: (workoutIds: string[], exerciseIds: string[]) => {
    const removed = new Set(workoutIds);
    const history = state.history.filter((workout) => !removed.has(workout.id));
    const stillUsed = new Set([
      ...history.flatMap((w) => w.exercises.map((e) => e.exerciseId)),
      ...state.templates.flatMap((t) => t.exercises.map((e) => e.exerciseId)),
    ]);
    const dropExercises = new Set(
      exerciseIds.filter((id) => !stillUsed.has(id)),
    );
    setState({
      customExercises: state.customExercises.filter(
        (exercise) => !dropExercises.has(exercise.id),
      ),
    });
    dropExercises.forEach((id) => remoteDelete('custom_exercises', id));
    removed.forEach((id) => remoteDelete('history', id));
    commitHistory(history, removed, new Set());
  },

  /* Body measurements */
  addMeasurement: (input: Omit<BodyMeasurement, 'id'>): BodyMeasurement => {
    const created: BodyMeasurement = { ...input, id: uid('measure') };
    setState({
      measurements: byDateDesc(
        [created, ...state.measurements],
        measurementDate,
      ),
    });
    remoteSet(['measurements', created.id], created);
    syncProfileWeight();
    return created;
  },

  updateMeasurement: (id: string, input: Omit<BodyMeasurement, 'id'>) => {
    const updated: BodyMeasurement = { ...input, id };
    setState({
      measurements: byDateDesc(
        state.measurements.map((item) => (item.id === id ? updated : item)),
        measurementDate,
      ),
    });
    // Replace (not merge) so a cleared field disappears in the cloud too.
    remoteSet(['measurements', id], updated);
    syncProfileWeight();
  },

  removeMeasurement: (id: string): BodyMeasurement | null => {
    const removed = state.measurements.find((item) => item.id === id) ?? null;
    setState({
      measurements: state.measurements.filter((item) => item.id !== id),
    });
    remoteDelete('measurements', id);
    syncProfileWeight();
    return removed;
  },

  restoreMeasurement: (item: BodyMeasurement) => {
    setState({
      measurements: byDateDesc([item, ...state.measurements], measurementDate),
      pendingDeletes: state.pendingDeletes.filter((id) => id !== item.id),
    });
    remoteSet(['measurements', item.id], item);
    syncProfileWeight();
  },

  importMeasurements: (plan: MeasurementPlan): number => {
    const known = new Set(state.measurements.map((item) => item.id));
    const incoming = plan.measurements.filter((item) => !known.has(item.id));
    if (incoming.length === 0) return 0;
    setState({
      measurements: byDateDesc(
        [...incoming, ...state.measurements],
        measurementDate,
      ),
    });
    incoming.forEach((item) => remoteSet(['measurements', item.id], item));
    syncProfileWeight();
    return incoming.length;
  },

  undoMeasurementImport: (ids: string[]) => {
    const removed = new Set(ids);
    setState({
      measurements: state.measurements.filter((item) => !removed.has(item.id)),
    });
    removed.forEach((id) => remoteDelete('measurements', id));
    syncProfileWeight();
  },

  /** A small JPEG data URL, or null to go back to the Google photo/initials. */
  setProfilePhoto: (dataUrl: string | null) => {
    actions.updateProfile({ photoDataUrl: dataUrl ?? '' });
  },

  /* Hydration */
  addHydration: (amountMl: number) => {
    const now = new Date();
    const log: HydrationLog = {
      id: uid('h'),
      amountMl,
      timestamp: now.toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
      }),
      loggedAt: now.toISOString(),
    };
    setState({ hydrationLogs: [log, ...state.hydrationLogs] });
    remoteSet(['hydration', log.id], log);
    return log;
  },

  removeHydration: (id: string): HydrationLog | null => {
    const removed = state.hydrationLogs.find((log) => log.id === id) ?? null;
    setState({
      hydrationLogs: state.hydrationLogs.filter((log) => log.id !== id),
    });
    remoteDelete('hydration', id);
    return removed;
  },

  restoreHydration: (log: HydrationLog) => {
    setState({
      hydrationLogs: byDateDesc([log, ...state.hydrationLogs], hydrationDate),
      pendingDeletes: state.pendingDeletes.filter((id) => id !== log.id),
    });
    remoteSet(['hydration', log.id], log);
  },

  setHydrationTarget: (targetMl: number) => {
    setState({ hydrationTargetMl: targetMl });
  },

  /* Weekly sets */
  setWeeklySetTargets: (targets: WeeklyTargets) => {
    setState({ weeklySetTargets: { ...state.weeklySetTargets, ...targets } });
  },

  setWeeklyCardioMinutes: (minutes: number) => {
    setState({ weeklyCardioMinutes: Math.max(0, Math.round(minutes)) });
  },

  /* Nutrition */
  addMeal: (meal: Omit<MealItem, 'id' | 'consumedAt' | 'loggedAt'>) => {
    const now = new Date();
    const created: MealItem = {
      ...meal,
      id: uid('m'),
      consumedAt: now.toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
      }),
      loggedAt: now.toISOString(),
    };
    setState({ meals: [created, ...state.meals] });
    remoteSet(['meals', created.id], created);
    return created;
  },

  removeMeal: (id: string): MealItem | null => {
    const removed = state.meals.find((meal) => meal.id === id) ?? null;
    setState({ meals: state.meals.filter((meal) => meal.id !== id) });
    remoteDelete('meals', id);
    return removed;
  },

  restoreMeal: (meal: MealItem) => {
    setState({
      meals: byDateDesc([meal, ...state.meals], mealDate),
      pendingDeletes: state.pendingDeletes.filter((id) => id !== meal.id),
    });
    remoteSet(['meals', meal.id], meal);
  },

  setNutritionTargets: (targets: {
    kcal: number;
    protein: number;
    carbs: number;
    fat: number;
  }) => {
    setState({
      nutritionTargetKcal: targets.kcal,
      nutritionTargetProtein: targets.protein,
      nutritionTargetCarbs: targets.carbs,
      nutritionTargetFat: targets.fat,
    });
  },

  /* Goals */
  addGoal: (goal: Omit<GoalItem, 'id' | 'status' | 'createdAt'>) => {
    const base: GoalItem = {
      ...goal,
      ...(goal.type === 'weight' || goal.type === 'custom'
        ? { startValue: goal.startValue ?? goal.currentValue }
        : {}),
      id: uid('goal'),
      status: 'active',
      createdAt: new Date().toISOString(),
    };
    const created: GoalItem = {
      ...base,
      status: goalReached(base, base.currentValue) ? 'completed' : 'active',
    };
    setState({ goals: [...state.goals, created] });
    remoteSet(['goals', created.id], created);
    return created;
  },

  updateGoal: (
    id: string,
    updates: Partial<Pick<GoalItem, 'title' | 'targetValue' | 'deadline'>>,
  ) => {
    const goal = state.goals.find((g) => g.id === id);
    if (!goal) return;
    const updated: GoalItem = { ...goal, ...updates };
    updated.status = goalReached(updated, updated.currentValue)
      ? 'completed'
      : 'active';
    setState({ goals: state.goals.map((g) => (g.id === id ? updated : g)) });
    remoteSet(['goals', id], updated);
  },

  updateGoalProgress: (id: string, currentValue: number) => {
    const goal = state.goals.find((g) => g.id === id);
    if (!goal) return;
    // Older goals learn where they started on their first update.
    const started: GoalItem =
      (goal.type === 'weight' || goal.type === 'custom') &&
      goal.startValue === undefined
        ? { ...goal, startValue: goal.currentValue }
        : goal;
    const updated: GoalItem = {
      ...started,
      currentValue,
      status: goalReached(started, currentValue) ? 'completed' : 'active',
    };
    setState({ goals: state.goals.map((g) => (g.id === id ? updated : g)) });
    remoteSet(['goals', id], updated);
  },

  deleteGoal: (id: string) => {
    setState({ goals: state.goals.filter((g) => g.id !== id) });
    remoteDelete('goals', id);
  },

  /* Profile & preferences */
  updateProfile: (updates: Partial<UserProfile>) => {
    setState({ userProfile: { ...state.userProfile, ...updates } });
    remoteSet([], updates);
  },

  updateNotificationPrefs: (updates: Partial<NotificationPrefs>) => {
    setState({ notificationPrefs: { ...state.notificationPrefs, ...updates } });
  },

  /* Social (local preview data) */
  toggleChallenge: (challengeId: string) => {
    const joined = state.social.joinedChallenges;
    setState({
      social: {
        ...state.social,
        joinedChallenges: joined.includes(challengeId)
          ? joined.filter((id) => id !== challengeId)
          : [...joined, challengeId],
      },
    });
  },
};

export type AppActions = typeof actions;

/* ------------------------------------------------------------------ */
/* React binding                                                       */
/* ------------------------------------------------------------------ */

let streakCache: {
  history: CompletedWorkout[];
  day: string;
  value: number;
} | null = null;

function streakFor(history: CompletedWorkout[]): number {
  const day = new Date().toDateString();
  if (
    !streakCache ||
    streakCache.history !== history ||
    streakCache.day !== day
  ) {
    streakCache = { history, day, value: computeStreakWeeks(history) };
  }
  return streakCache.value;
}

/** The chosen profile photo, else the Google account photo, else none. */
export function useProfilePhoto(): string | null {
  const chosen = useStoreValue((current) => current.userProfile.photoDataUrl);
  const google = useStoreValue((current) => current.currentUser?.photoURL);
  return chosen || google || null;
}

/**
 * Screens hidden behind the open workout: they keep the state they had and
 * skip the workout's own changes (each set typed), which they cannot show
 * anyway. They catch up as soon as the workout is closed.
 */
export const BehindWorkout = createContext(false);

let quietSnapshot: AppState = state;

/** `state`, kept as the same reference while only the workout changed. */
function getQuietSnapshot(): AppState {
  if (quietSnapshot === state) return quietSnapshot;
  const keys = Object.keys(state) as (keyof AppState)[];
  const onlyWorkout = keys.every(
    (key) =>
      key === 'activeWorkout' ||
      key === 'restTimer' ||
      quietSnapshot[key] === state[key],
  );
  if (!onlyWorkout) quietSnapshot = state;
  return quietSnapshot;
}

export function useAppStore() {
  const behindWorkout = useContext(BehindWorkout);
  const read = behindWorkout ? getQuietSnapshot : getSnapshot;
  const snapshot = useSyncExternalStore(subscribe, read, read);
  const index = exerciseIndex();
  return {
    ...snapshot,
    ...actions,
    allExercises: index.all,
    streakWeeks: streakFor(snapshot.history),
  };
}

/**
 * Subscribes to one slice; re-renders only when it changes. The selector must
 * return a primitive or an existing reference (never a freshly built object).
 */
export function useStoreValue<T>(selector: (current: AppState) => T): T {
  return useSyncExternalStore(
    subscribe,
    () => selector(state),
    () => selector(state),
  );
}
