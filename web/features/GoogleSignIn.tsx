import { useEffect, useState } from 'react';
import { actions, useStoreValue } from '../store';
import { describeLoginError, isLoginDismissed } from '../supabase';
import { Spinner } from '../ui/Button';
import { cx } from '../ui/core';
import { useToast } from '../ui/Overlay';

/**
 * Starts the Google sign-in: on Android it opens the native Credential Manager
 * sheet and finishes inline; on the web (or browser fallback) it redirects and
 * leaves the page. Failures to start are reported here; redirect failures come
 * back through LoginErrorWatcher.
 */
export function useGoogleSignIn() {
  const toast = useToast();
  const [signingIn, setSigningIn] = useState(false);

  const signIn = async () => {
    setSigningIn(true);
    try {
      const result = await actions.login();
      if (result === 'completed') setSigningIn(false);
    } catch (error) {
      setSigningIn(false);
      if (!isLoginDismissed(error))
        toast({ tone: 'error', ...describeLoginError(error) });
    }
  };

  return { signIn, signingIn };
}

/** Shows, once, the error of a sign-in that went through a page redirect. */
export function LoginErrorWatcher() {
  const loginError = useStoreValue((current) => current.loginError);
  const toast = useToast();
  useEffect(() => {
    if (!loginError) return;
    toast({ tone: 'error', ...describeLoginError(loginError) });
    actions.clearLoginError();
  }, [loginError, toast]);
  return null;
}

/** The official four-color "G", drawn inline so it works offline. */
export function GoogleLogo({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

/**
 * Google's own light button (white, grey outline, colored G). It reads as
 * "sign in with Google" at a glance on both the dark and the light theme.
 */
export function GoogleButton({
  onClick,
  loading = false,
  label = 'Continuar com o Google',
  className,
}: {
  onClick: () => void;
  loading?: boolean;
  label?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={loading}
      aria-busy={loading || undefined}
      className={cx(
        'pressable text-headline flex h-14 w-full items-center justify-center gap-3 rounded-lg border border-[#747775] bg-white px-5 font-semibold text-[#1f1f1f] shadow-sm transition-colors active:bg-[#f2f2f2] disabled:opacity-70',
        className,
      )}
    >
      {loading ? (
        <Spinner size={20} className="text-[#1f1f1f]" />
      ) : (
        <GoogleLogo size={22} />
      )}
      <span>{loading ? 'Abrindo o Google…' : label}</span>
    </button>
  );
}
