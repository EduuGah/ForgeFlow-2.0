import type { CapacitorConfig } from '@capacitor/cli';

/*
 * The Android app: the same web app (built into dist/) inside a native
 * shell, with native alarms, vibration and Google sign-in. The native
 * project lives in native/android (the root /android folder is the old Expo
 * build). How to build and install it: Docs/12-App-Android.md.
 */
const config: CapacitorConfig = {
  appId: 'app.forgeflow',
  appName: 'ForgeFlow',
  webDir: 'dist',
  backgroundColor: '#0d0f12',
  android: {
    path: 'native/android',
  },
  plugins: {
    SplashScreen: {
      // Hidden by the app once its first screen is drawn (web/lib/native.ts).
      launchAutoHide: false,
      backgroundColor: '#0d0f12',
      showSpinner: false,
    },
    LocalNotifications: {
      smallIcon: 'ic_stat_forgeflow',
      iconColor: '#ff7a1a',
    },
    SystemBars: {
      insetsHandling: 'native',
      initialViewportFitValueHint: 'cover',
    },
  },
};

export default config;
