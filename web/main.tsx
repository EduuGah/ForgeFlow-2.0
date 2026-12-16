import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { applyTheme, readThemePreference } from './lib/theme';
import { registerServiceWorker } from './lib/offlineMedia';
import { keepAliveSupabase } from './supabase';
import { captureInvite } from './features/invite';
import { watchInstallPrompt } from './lib/install';
import { captureDeepLink } from './features/deepLink';
import { isNativeApp } from './lib/native';

captureInvite();
watchInstallPrompt();
captureDeepLink();
applyTheme(readThemePreference());
registerServiceWorker();
void keepAliveSupabase();

// Inside the Android app: splash, system bars, rest alarm, sign-in return.
if (isNativeApp)
  void import('./features/nativeShell').then((shell) =>
    shell.initNativeShell(),
  );

const rootElement = document.getElementById('root');
if (rootElement) {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
