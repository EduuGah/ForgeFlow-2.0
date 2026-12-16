import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { App } from '@capacitor/app';
import { LocalNotifications } from '@capacitor/local-notifications';
import { SplashScreen } from '@capacitor/splash-screen';
import { actions, getState } from '../store';
import { handleAuthCallback } from '../supabase';
import { closeSignInPage, exactAlarmsAllowed } from '../lib/native';

/*
 * Started once inside the Android app (main.tsx loads it only there): the
 * splash, the system bars, notification channels, the rest alarm while the
 * app is in the background and the way back from Google sign-in.
 */

export const REST_CHANNEL = 'rest';
export const REMINDER_CHANNEL = 'reminders';
const REST_ALARM_ID = 1001;

export function initNativeShell() {
  // The app draws its own splash while signing in; the native one goes.
  setTimeout(() => void SplashScreen.hide().catch(() => undefined), 250);
  followTheme();
  void createChannels();

  // In the background the page's timers stop: the phone rings instead.
  void App.addListener('pause', () => void scheduleRestAlarm());
  void App.addListener('resume', () => void cancelRestAlarm());

  void App.addListener('appUrlOpen', ({ url }) => {
    void handleAuthCallback(url)
      .then((handled) => {
        if (handled) void closeSignInPage();
      })
      .catch((error: unknown) => {
        void closeSignInPage();
        actions.reportLoginError(error);
      });
  });
}

/** Status and navigation bar icons readable on the app's theme. */
function followTheme() {
  const apply = () => {
    const dark = document.documentElement.dataset.theme !== 'light';
    void SystemBars.setStyle({
      style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light,
    }).catch(() => undefined);
  };
  apply();
  new MutationObserver(apply).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
}

async function createChannels() {
  try {
    await LocalNotifications.createChannel({
      id: REST_CHANNEL,
      name: 'Fim do descanso',
      description: 'Avisa quando o descanso entre séries acaba',
      importance: 5,
      visibility: 1,
      vibration: true,
    });
    await LocalNotifications.createChannel({
      id: REMINDER_CHANNEL,
      name: 'Lembretes de treino',
      description: 'Nos dias da sua agenda',
      importance: 4,
      visibility: 1,
      vibration: true,
    });
  } catch {
    // Older Android versions have no channels.
  }
}

async function scheduleRestAlarm() {
  const { restTimer, notificationPrefs } = getState();
  const endsAt = restTimer.endsAt;
  if (
    !notificationPrefs.restTimerAlerts ||
    restTimer.status !== 'running' ||
    endsAt === null ||
    endsAt - Date.now() < 1500
  )
    return;
  try {
    // Never ask here: the app is going to the background.
    const permission = await LocalNotifications.checkPermissions();
    if (permission.display !== 'granted') return;
    const exact = await exactAlarmsAllowed().catch(() => false);
    await LocalNotifications.schedule({
      notifications: [
        {
          id: REST_ALARM_ID,
          title: 'Descanso concluído',
          body: restTimer.label
            ? `Hora da próxima série · ${restTimer.label}`
            : 'Hora da próxima série.',
          channelId: REST_CHANNEL,
          schedule: { at: new Date(endsAt), allowWhileIdle: true },
          // Without "Alarmes e lembretes" allowed, an inexact alarm (never a
          // settings screen popping up while the phone locks).
          isExactNotification: exact,
          autoCancel: true,
        },
      ],
    });
  } catch (error) {
    console.warn('ForgeFlow alarme do descanso:', error);
  }
}

async function cancelRestAlarm() {
  try {
    await LocalNotifications.cancel({ notifications: [{ id: REST_ALARM_ID }] });
  } catch {
    // Nothing scheduled.
  }
}
