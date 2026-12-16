import { lazy } from 'react';
import { Spinner } from '../ui/Button';
import { loadGuides } from '../data/guideLoader';

/*
 * Screens away from the first view load on demand, so the app opens with
 * less to download and parse. They are fetched in the background once the
 * app is idle (and kept by the service worker), so they open instantly and
 * offline too.
 */
export const RELOADED = 'forgeflow_chunk_reload';
const LOADERS: (() => Promise<unknown>)[] = [loadGuides];

/** Registers a screen module for the idle preload. */
function preloadable<T>(load: () => Promise<T>): () => Promise<T> {
  LOADERS.push(load);
  return load;
}

/** A deploy replaced the files this page knew: reload once for the new ones. */
function orReload<T>(load: () => Promise<T>): Promise<T> {
  return load().catch((error: unknown) => {
    if (!sessionStorage.getItem(RELOADED)) {
      sessionStorage.setItem(RELOADED, '1');
      location.reload();
    }
    throw error;
  });
}

const loadTutorialScreen = preloadable(
  () => import('../screens/TutorialScreen'),
);
export const TutorialScreen = lazy(() =>
  orReload(loadTutorialScreen).then((module) => ({
    default: module.TutorialScreen,
  })),
);
const loadProgressScreen = preloadable(
  () => import('../screens/ProgressScreen'),
);
export const ProgressScreen = lazy(() =>
  orReload(loadProgressScreen).then((module) => ({
    default: module.ProgressScreen,
  })),
);
const loadProfileScreen = preloadable(() => import('../screens/ProfileScreen'));
export const ProfileScreen = lazy(() =>
  orReload(loadProfileScreen).then((module) => ({
    default: module.ProfileScreen,
  })),
);
const loadAchievementsScreen = preloadable(
  () => import('../screens/AchievementsScreen'),
);
export const AchievementsScreen = lazy(() =>
  orReload(loadAchievementsScreen).then((module) => ({
    default: module.AchievementsScreen,
  })),
);
const loadGoalsScreen = preloadable(() => import('../screens/GoalsScreen'));
export const GoalsScreen = lazy(() =>
  orReload(loadGoalsScreen).then((module) => ({ default: module.GoalsScreen })),
);
const loadHydrationScreen = preloadable(
  () => import('../screens/HydrationScreen'),
);
export const HydrationScreen = lazy(() =>
  orReload(loadHydrationScreen).then((module) => ({
    default: module.HydrationScreen,
  })),
);
const loadNutritionScreen = preloadable(
  () => import('../screens/NutritionScreen'),
);
export const NutritionScreen = lazy(() =>
  orReload(loadNutritionScreen).then((module) => ({
    default: module.NutritionScreen,
  })),
);
const loadSocialScreen = preloadable(() => import('../screens/SocialScreen'));
export const SocialScreen = lazy(() =>
  orReload(loadSocialScreen).then((module) => ({
    default: module.SocialScreen,
  })),
);
const loadFriendScreen = preloadable(() => import('../screens/FriendScreen'));
export const FriendScreen = lazy(() =>
  orReload(loadFriendScreen).then((module) => ({
    default: module.FriendScreen,
  })),
);
const loadChatScreen = preloadable(() => import('../screens/ChatScreen'));
export const ChatScreen = lazy(() =>
  orReload(loadChatScreen).then((module) => ({ default: module.ChatScreen })),
);
const loadNotificationsScreen = preloadable(
  () => import('../screens/NotificationsScreen'),
);
export const NotificationsScreen = lazy(() =>
  orReload(loadNotificationsScreen).then((module) => ({
    default: module.NotificationsScreen,
  })),
);
const loadMessagesScreen = preloadable(
  () => import('../screens/MessagesScreen'),
);
export const MessagesScreen = lazy(() =>
  orReload(loadMessagesScreen).then((module) => ({
    default: module.MessagesScreen,
  })),
);
const loadSettingsScreen = preloadable(
  () => import('../screens/SettingsScreen'),
);
export const SettingsScreen = lazy(() =>
  orReload(loadSettingsScreen).then((module) => ({
    default: module.SettingsScreen,
  })),
);
const loadEditProfileScreen = preloadable(
  () => import('../screens/EditProfileScreen'),
);
export const EditProfileScreen = lazy(() =>
  orReload(loadEditProfileScreen).then((module) => ({
    default: module.EditProfileScreen,
  })),
);
const loadLibraryScreen = preloadable(() => import('../screens/LibraryScreen'));
export const LibraryScreen = lazy(() =>
  orReload(loadLibraryScreen).then((module) => ({
    default: module.LibraryScreen,
  })),
);
const loadHistoryScreen = preloadable(() => import('../screens/HistoryScreen'));
export const HistoryScreen = lazy(() =>
  orReload(loadHistoryScreen).then((module) => ({
    default: module.HistoryScreen,
  })),
);
const loadExerciseDetailScreen = preloadable(
  () => import('../screens/ExerciseDetailScreen'),
);
export const ExerciseDetailScreen = lazy(() =>
  orReload(loadExerciseDetailScreen).then((module) => ({
    default: module.ExerciseDetailScreen,
  })),
);
const loadWorkoutDetailScreen = preloadable(
  () => import('../screens/WorkoutDetailScreen'),
);
export const WorkoutDetailScreen = lazy(() =>
  orReload(loadWorkoutDetailScreen).then((module) => ({
    default: module.WorkoutDetailScreen,
  })),
);
const loadRoutineEditorScreen = preloadable(
  () => import('../screens/RoutineEditorScreen'),
);
export const RoutineEditorScreen = lazy(() =>
  orReload(loadRoutineEditorScreen).then((module) => ({
    default: module.RoutineEditorScreen,
  })),
);
const loadImportScreen = preloadable(() => import('../screens/ImportScreen'));
export const ImportScreen = lazy(() =>
  orReload(loadImportScreen).then((module) => ({
    default: module.ImportScreen,
  })),
);
const loadMeasurementsScreen = preloadable(
  () => import('../screens/MeasurementsScreen'),
);
export const MeasurementsScreen = lazy(() =>
  orReload(loadMeasurementsScreen).then((module) => ({
    default: module.MeasurementsScreen,
  })),
);
const loadGymsScreen = preloadable(() => import('../screens/GymsScreen'));
export const GymsScreen = lazy(() =>
  orReload(loadGymsScreen).then((module) => ({ default: module.GymsScreen })),
);
export const GymDetailScreen = lazy(() =>
  orReload(loadGymsScreen).then((module) => ({
    default: module.GymDetailScreen,
  })),
);

/** Fetches every on-demand screen once the app has settled. */
export function preloadScreens() {
  const run = () => LOADERS.forEach((loader) => void loader().catch(() => {}));
  if ('requestIdleCallback' in window)
    requestIdleCallback(run, { timeout: 4000 });
  else setTimeout(run, 2500);
}

export function ScreenLoading() {
  return (
    <div className="grid min-h-[60dvh] place-items-center text-ink-3">
      <Spinner size={24} />
    </div>
  );
}
