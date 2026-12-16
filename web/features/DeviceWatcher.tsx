import { useEffect } from 'react';
import { useStoreValue } from '../store';
import { useKeepAwake } from '../lib/keepAwake';
import { isNativeApp, setNativeScreenAwake } from '../lib/native';
import type { TrainingPlan } from '../lib/trainingPlan';
import type { WorkoutTemplateItem } from '../lib/types';
import { useTrainingPlan } from './trainingPlan';

/*
 * The phone during a workout: the screen stays on, and inside the Android
 * app the notification permission is asked when the first workout starts
 * (the rest alarm needs it) and the agenda's reminders are scheduled.
 */
export function DeviceWatcher() {
  const training = useStoreValue((state) => state.activeWorkout !== null);
  const keepAwake = useKeepAwake();
  const plan = useTrainingPlan();
  const templates = useStoreValue((state) => state.templates);

  useScreenAwake(training && keepAwake);

  useEffect(() => {
    if (isNativeApp && training) void askNotifications();
  }, [training]);

  useEffect(() => {
    if (isNativeApp) void scheduleReminders(plan, templates);
  }, [plan, templates]);

  return null;
}

function useScreenAwake(on: boolean) {
  useEffect(() => {
    if (!on) return;
    if (isNativeApp) {
      setNativeScreenAwake(true);
      return () => setNativeScreenAwake(false);
    }
    // Website: a screen wake lock, taken again when the page comes back
    // (the browser drops it whenever the page is hidden).
    let lock: WakeLockSentinel | null = null;
    let alive = true;
    const take = () => {
      if (
        !('wakeLock' in navigator) ||
        document.visibilityState !== 'visible' ||
        (lock && !lock.released)
      )
        return;
      void navigator.wakeLock.request('screen').then(
        (sentinel) => {
          if (alive) lock = sentinel;
          else void sentinel.release();
        },
        () => undefined,
      );
    };
    take();
    document.addEventListener('visibilitychange', take);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', take);
      void lock?.release().catch(() => undefined);
    };
  }, [on]);
}

let asked = false;

/** Once per launch, while it is still a question (never after a "no"). */
async function askNotifications(): Promise<boolean> {
  const { LocalNotifications } = await import('@capacitor/local-notifications');
  const status = await LocalNotifications.checkPermissions();
  if (status.display === 'granted') return true;
  if (asked || status.display === 'denied') return false;
  asked = true;
  const answer = await LocalNotifications.requestPermissions();
  return answer.display === 'granted';
}

const REMINDER_BASE_ID = 2000;

/** The agenda's days as weekly phone notifications (0 = Sunday). */
async function scheduleReminders(
  plan: TrainingPlan,
  templates: WorkoutTemplateItem[],
) {
  try {
    const { LocalNotifications } =
      await import('@capacitor/local-notifications');
    await LocalNotifications.cancel({
      notifications: plan.days.map((_, day) => ({
        id: REMINDER_BASE_ID + day,
      })),
    });
    if (!plan.reminder.enabled) return;
    const days = plan.days
      .map((id, day) => ({
        day,
        routine: templates.find((template) => template.id === id),
      }))
      .filter((item) => item.routine);
    if (days.length === 0 || !(await askNotifications())) return;
    const hour = Math.floor(plan.reminder.minute / 60);
    const minute = plan.reminder.minute % 60;
    await LocalNotifications.schedule({
      notifications: days.map(({ day, routine }) => ({
        id: REMINDER_BASE_ID + day,
        title: 'Hoje tem treino 💪',
        body: `${routine?.name ?? 'Seu treino'} está na sua agenda.`,
        channelId: 'reminders',
        schedule: {
          // Capacitor counts weekdays from 1 = Sunday.
          on: { weekday: day + 1, hour, minute },
          allowWhileIdle: true,
        },
        isExactNotification: false,
      })),
    });
  } catch (error) {
    console.warn('ForgeFlow lembretes:', error);
  }
}
