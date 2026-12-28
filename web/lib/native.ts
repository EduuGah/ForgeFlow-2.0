import { Capacitor, registerPlugin } from '@capacitor/core';

/*
 * The Android app (Capacitor, native/android): the same web app, with native
 * pieces where a browser falls short — vibration, the screen kept on, the
 * share sheet for text and files, the system browser for Google sign-in.
 * Plugins load only inside the app; the website never downloads them.
 */

/** Running inside the Android app, not a browser. */
export const isNativeApp = Capacitor.isNativePlatform();

/** Where Google sign-in returns to the app (intent filter in AndroidManifest). */
export const AUTH_CALLBACK = 'app.forgeflow://auth-callback';

/**
 * The site's address for links people share (invites, workouts). Inside the
 * app the page runs from the device, so it comes from VITE_PUBLIC_URL.
 */
export function publicOrigin(): string | undefined {
  if (!isNativeApp) return window.location.origin;
  const url = import.meta.env.VITE_PUBLIC_URL as string | undefined;
  return url ? url.replace(/\/+$/, '') : undefined;
}

/* ------------------------------------------------------------------ */
/* Screen kept on (a small plugin in MainActivity)                     */
/* ------------------------------------------------------------------ */

const ScreenAwake = registerPlugin<{
  keepOn(): Promise<void>;
  allowSleep(): Promise<void>;
}>('ScreenAwake');

export function setNativeScreenAwake(on: boolean) {
  void (on ? ScreenAwake.keepOn() : ScreenAwake.allowSleep()).catch(
    () => undefined,
  );
}

/* ------------------------------------------------------------------ */
/* Vibration                                                           */
/* ------------------------------------------------------------------ */

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export type HapticPattern = 'tap' | 'success' | 'warning' | 'celebrate';

export function nativeHaptic(pattern: HapticPattern) {
  void import('@capacitor/haptics')
    .then(async ({ Haptics, ImpactStyle, NotificationType }) => {
      if (pattern === 'tap')
        return Haptics.impact({ style: ImpactStyle.Light });
      if (pattern === 'warning')
        return Haptics.notification({ type: NotificationType.Warning });
      await Haptics.notification({ type: NotificationType.Success });
      if (pattern === 'celebrate') {
        await sleep(180);
        await Haptics.impact({ style: ImpactStyle.Heavy });
      }
    })
    .catch(() => undefined);
}

/** A browser-style pattern: on, off, on… (milliseconds). */
export function nativeVibrate(pattern: number[]) {
  void import('@capacitor/haptics')
    .then(async ({ Haptics }) => {
      for (let i = 0; i < pattern.length; i += 2) {
        await Haptics.vibrate({ duration: pattern[i] });
        if (i + 1 < pattern.length) await sleep(pattern[i] + pattern[i + 1]);
      }
    })
    .catch(() => undefined);
}

/* ------------------------------------------------------------------ */
/* Sharing                                                             */
/* ------------------------------------------------------------------ */

function canceled(error: unknown): boolean {
  return /cancel/i.test(String((error as Error)?.message ?? error));
}

/** The phone's share sheet with some text; closing it is not a failure. */
export async function nativeShareText(
  text: string,
  title?: string,
): Promise<void> {
  const { Share } = await import('@capacitor/share');
  try {
    await Share.share({ text, title, dialogTitle: title ?? 'Compartilhar' });
  } catch (error) {
    if (!canceled(error)) throw error;
  }
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * A file through the share sheet: save it to Drive or Files, or send it.
 * (Inside the app a browser-style download does nothing.)
 */
export async function nativeShareFile(
  blob: Blob,
  fileName: string,
): Promise<void> {
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([
    import('@capacitor/filesystem'),
    import('@capacitor/share'),
  ]);
  const { uri } = await Filesystem.writeFile({
    path: fileName,
    data: await toBase64(blob),
    directory: Directory.Cache,
  });
  try {
    await Share.share({ files: [uri], dialogTitle: fileName });
  } catch (error) {
    if (!canceled(error)) throw error;
  }
}

/* ------------------------------------------------------------------ */
/* Google sign-in (native Android sheet + system browser fallback)     */
/* ------------------------------------------------------------------ */

export interface NativeGoogleCredential {
  idToken: string;
  nonce: string;
}

const GoogleAuth = registerPlugin<{
  signIn(options: { serverClientId: string }): Promise<NativeGoogleCredential>;
  signOut(): Promise<void>;
}>('GoogleAuth');

/** Native Android Google account chooser (Credential Manager). */
export function nativeGoogleSignIn(
  serverClientId: string,
): Promise<NativeGoogleCredential> {
  return GoogleAuth.signIn({ serverClientId });
}

/** Clears Android Credential Manager sign-in state when signing out. */
export async function nativeGoogleSignOut(): Promise<void> {
  await GoogleAuth.signOut().catch(() => undefined);
}

/** Fallback when native Google Sign-In is unavailable or unconfigured. */
export async function openSignInPage(url: string) {
  const { Browser } = await import('@capacitor/browser');
  await Browser.open({ url });
}

export async function closeSignInPage() {
  const { Browser } = await import('@capacitor/browser');
  await Browser.close().catch(() => undefined);
}

/* ------------------------------------------------------------------ */
/* Exact alarms (Android 12+: "Alarmes e lembretes")                   */
/* ------------------------------------------------------------------ */

export async function exactAlarmsAllowed(): Promise<boolean> {
  const { LocalNotifications } = await import('@capacitor/local-notifications');
  const status = await LocalNotifications.checkExactNotificationSetting();
  return status.exact_alarm === 'granted';
}

export async function openExactAlarmSettings(): Promise<boolean> {
  const { LocalNotifications } = await import('@capacitor/local-notifications');
  const status = await LocalNotifications.changeExactNotificationSetting();
  return status.exact_alarm === 'granted';
}
