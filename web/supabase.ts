import {
  createClient,
  type SupabaseClient,
  type User as SupabaseAuthUser,
} from '@supabase/supabase-js';
import {
  AUTH_CALLBACK,
  isNativeApp,
  nativeGoogleSignIn,
  nativeGoogleSignOut,
  openSignInPage,
} from './lib/native';

const supabaseUrl =
  import.meta.env.VITE_SUPABASE_URL ||
  'https://vuotoadogfazkycjfbrv.supabase.co';
const supabaseAnonKey =
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  'sb_publishable_VAKlxNcHT0eDW_SFdXXJxQ_MfhxBios';
const googleWebClientId = (
  (import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID as string | undefined) || ''
).trim();

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase: SupabaseClient = createClient(
  supabaseUrl,
  supabaseAnonKey,
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      // The app gets the sign-in back as a link (handleAuthCallback), with a
      // code to exchange: the browser that signed in is not the app's page.
      detectSessionInUrl: !isNativeApp,
      ...(isNativeApp ? { flowType: 'pkce' as const } : {}),
    },
  },
);

export interface AppUser {
  id: string;
  uid: string; // Alias for id so existing store logic works seamlessly
  email?: string | null;
  displayName?: string | null;
  photoURL?: string | null;
}

export function toAppUser(
  user: SupabaseAuthUser | null | undefined,
): AppUser | null {
  if (!user) return null;
  const meta = user.user_metadata || {};
  return {
    id: user.id,
    uid: user.id,
    email: user.email,
    displayName:
      (meta.full_name as string) ||
      (meta.name as string) ||
      (user.email ? user.email.split('@')[0] : 'Atleta'),
    photoURL: (meta.avatar_url as string) || (meta.picture as string) || null,
  };
}

/* ------------------------------------------------------------------ */
/* Auth Helpers                                                       */
/* ------------------------------------------------------------------ */

export function isLoginDismissed(error: unknown): boolean {
  const msg = (error as { message?: string })?.message?.toLowerCase() || '';
  // "Cancel" on Google's consent screen comes back as error=access_denied,
  // and closing Android's native account chooser comes back as CANCELED.
  const code =
    (error as { code?: string })?.code ||
    (error as { details?: { error?: string } })?.details?.error;
  return (
    code === 'CANCELED' ||
    code === 'access_denied' ||
    msg.includes('user cancelled') ||
    msg.includes('login cancelado') ||
    msg.includes('popup closed')
  );
}

/**
 * The error of a Google sign-in that came back through the redirect (the URL
 * carries it), or null. Also strips the error from the address bar.
 */
export async function takeRedirectLoginError(): Promise<unknown> {
  const { error } = await supabase.auth.initialize();
  if (!error) return null;
  try {
    const url = new URL(window.location.href);
    ['error', 'error_code', 'error_description'].forEach((key) =>
      url.searchParams.delete(key),
    );
    url.hash = '';
    window.history.replaceState(window.history.state, '', url.toString());
  } catch {
    // Cosmetic only.
  }
  return error;
}

export function describeLoginError(error: unknown): {
  title: string;
  description?: string;
} {
  const code = (error as { code?: string })?.code;
  const msg = (error as { message?: string })?.message || String(error);
  if (code === 'NO_CREDENTIAL') {
    return {
      title: 'Não foi possível entrar pelo Google',
      description:
        'Verifique se há uma conta Google ativa neste aparelho e se o cliente Android (SHA-1) está configurado no Google Cloud.',
    };
  }
  if (msg.includes('provider is not enabled')) {
    return {
      title: 'Provedor Google não ativado no Supabase',
      description:
        'Ative o provedor Google em Authentication › Providers no painel do Supabase, ou crie uma conta com E-mail/Senha.',
    };
  }
  if (msg.includes('Invalid login credentials')) {
    return {
      title: 'E-mail ou senha incorretos',
      description: 'Verifique os dados digitados e tente novamente.',
    };
  }
  return {
    title: 'Erro de autenticação',
    description: msg,
  };
}

export async function loginWithGoogle(): Promise<'completed' | 'redirect'> {
  if (isNativeApp) {
    if (googleWebClientId) {
      try {
        const { idToken, nonce } = await nativeGoogleSignIn(googleWebClientId);
        const { error } = await supabase.auth.signInWithIdToken({
          provider: 'google',
          token: idToken,
          nonce,
        });
        if (error) throw error;
        return 'completed';
      } catch (error) {
        const code = (error as { code?: string })?.code;
        if (code !== 'UNSUPPORTED') throw error;
        // Device has no Credential Manager provider: fall back to the browser.
      }
    }
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: AUTH_CALLBACK, skipBrowserRedirect: true },
    });
    if (error) throw error;
    if (data.url) await openSignInPage(data.url);
    return 'redirect';
  }
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo:
        typeof window !== 'undefined' ? window.location.origin : undefined,
    },
  });
  if (error) throw error;
  return 'redirect';
}

/**
 * The app opened from the sign-in link (app.forgeflow://auth-callback):
 * trades its code for the session. False when the link is not sign-in's.
 */
export async function handleAuthCallback(link: string): Promise<boolean> {
  if (!link.startsWith(AUTH_CALLBACK)) return false;
  const url = new URL(link);
  const params = new URLSearchParams(url.search || url.hash.replace(/^#/, '?'));
  const failure = params.get('error_description') ?? params.get('error');
  if (failure) throw new Error(failure);
  const code = params.get('code');
  if (!code) return true;
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) throw error;
  return true;
}

export async function logoutSupabase(): Promise<void> {
  await supabase.auth.signOut();
  if (isNativeApp) await nativeGoogleSignOut();
}

/** Deletes every training record and the profile of who is signed in. */
export async function supabaseDeleteMyData(): Promise<void> {
  const { error } = await supabase.rpc('delete_my_data');
  if (error) throw error;
}

/** Deletes the data, the @, the friendships and the login itself. */
export async function supabaseDeleteMyAccount(): Promise<void> {
  const { error } = await supabase.rpc('delete_my_account');
  if (error) throw error;
}

/** Drops the session on this device only (the server may not know it anymore). */
export async function forgetSession(): Promise<void> {
  await supabase.auth.signOut({ scope: 'local' });
  if (isNativeApp) await nativeGoogleSignOut();
}

export function onAuthStateChanged(
  callback: (user: AppUser | null) => void,
): () => void {
  // Subscribing emits INITIAL_SESSION with the stored session, so there is
  // no separate getSession() call (it made every start answer twice).
  const {
    data: { subscription },
  } = supabase.auth.onAuthStateChange((_event, session) => {
    callback(toAppUser(session?.user));
  });

  return () => {
    subscription.unsubscribe();
  };
}

/* ------------------------------------------------------------------ */
/* Supabase Data Sync Helpers                                         */
/* ------------------------------------------------------------------ */

/**
 * Replaces the whole document (`data` is never merged). The conflict target
 * is the primary key, `(user_id, id)` once supabase-schema.sql has run.
 */
export async function supabaseSetDocument(
  table: string,
  id: string,
  userId: string,
  data: object,
): Promise<void> {
  const { error } = await supabase.from(table).upsert({
    id,
    user_id: userId,
    data,
    updated_at: new Date().toISOString(),
  });
  if (error) {
    console.warn(`[Supabase] Erro ao salvar em ${table}:`, error.message);
    throw error;
  }
}

export async function supabaseDeleteDocument(
  table: string,
  id: string,
  userId: string,
): Promise<void> {
  const { error } = await supabase
    .from(table)
    .delete()
    .eq('id', id)
    .eq('user_id', userId);
  if (error) {
    console.warn(`[Supabase] Erro ao excluir de ${table}:`, error.message);
    throw error;
  }
}

export interface DocumentRow {
  id: string;
  data: Record<string, unknown>;
}

export async function supabaseFetchRows(
  table: string,
  userId: string,
): Promise<DocumentRow[]> {
  const { data, error } = await supabase
    .from(table)
    .select('id, data')
    .eq('user_id', userId);
  if (error) {
    console.warn(`[Supabase] Erro ao buscar ${table}:`, error.message);
    throw error;
  }
  if (!data) return [];
  return (data as { id: string; data: unknown }[])
    .filter((row) => row.data !== null && typeof row.data === 'object')
    .map((row) => ({ id: row.id, data: row.data as Record<string, unknown> }));
}

export async function supabaseSetProfile(
  userId: string,
  profile: Record<string, unknown>,
): Promise<void> {
  const { error } = await supabase.from('profiles').upsert({
    id: userId,
    user_id: userId,
    name: profile.name,
    username: profile.username,
    email: profile.email,
    bio: profile.bio,
    experience: profile.experience,
    weight_kg: profile.weightKg,
    height_cm: profile.heightCm,
    main_goal: profile.mainGoal,
    streak_weeks: profile.streakWeeks,
    photo_data_url: profile.photoDataUrl,
    updated_at: new Date().toISOString(),
  });
  if (error) {
    console.warn('[Supabase] Erro ao salvar perfil:', error.message);
    throw error;
  }
}

export async function supabaseGetProfile(
  userId: string,
): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();
  // Thrown, not null: "no profile" makes the sync upload the local one, which
  // would overwrite the real profile after a mere network error.
  if (error) {
    console.warn('[Supabase] Erro ao buscar perfil:', error.message);
    throw error;
  }
  if (!data) return null;
  return {
    name: data.name,
    username: data.username,
    email: data.email,
    bio: data.bio,
    experience: data.experience,
    weightKg: data.weight_kg,
    heightCm: data.height_cm,
    mainGoal: data.main_goal,
    streakWeeks: data.streak_weeks,
    photoDataUrl: data.photo_data_url,
  };
}

/* ------------------------------------------------------------------ */
/* Keep-Alive Mechanism                                               */
/* ------------------------------------------------------------------ */

const PING_STORAGE_KEY = 'forgeflow_supabase_last_ping';
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export async function keepAliveSupabase(): Promise<boolean> {
  if (!isSupabaseConfigured) return false;

  const lastPingStr = localStorage.getItem(PING_STORAGE_KEY);
  const now = Date.now();

  if (lastPingStr) {
    const lastPingTime = new Date(lastPingStr).getTime();
    if (now - lastPingTime < ONE_DAY_MS) {
      return true;
    }
  }

  try {
    // A real database write (getSession() only reads localStorage and never
    // reached the server). Falls back to a plain query while the
    // keep_alive() function from supabase-schema.sql is not installed.
    const ping = await supabase.rpc('keep_alive', { p_source: 'app' });
    if (ping.error) {
      const query = await supabase.from('profiles').select('id').limit(1);
      if (query.error) throw query.error;
    }
    localStorage.setItem(PING_STORAGE_KEY, new Date(now).toISOString());
    return true;
  } catch (error) {
    console.warn('[ForgeFlow] Supabase keep-alive ping falhou:', error);
    return false;
  }
}
