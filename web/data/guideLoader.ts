import { useEffect, useSyncExternalStore } from 'react';
import type { ExerciseGuide } from './guides/types';

/*
 * The step-by-step guides are ~150 kB of text, read only on an exercise's
 * "Instruções" tab: they load on demand (and in the idle preload), not
 * with the app.
 */

type GuidesModule = typeof import('./guides');

let loaded: GuidesModule | null = null;
let loading: Promise<GuidesModule> | null = null;
const listeners = new Set<() => void>();

export function loadGuides(): Promise<GuidesModule> {
  loading ??= import('./guides').then(
    (module) => {
      loaded = module;
      listeners.forEach((listener) => listener());
      return module;
    },
    (error: unknown) => {
      // Offline before it ever loaded: try again next time.
      loading = null;
      throw error;
    },
  );
  return loading;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The exercise's guide; `undefined` while the guides are still loading. */
export function useExerciseGuide(
  exerciseId: string,
): ExerciseGuide | null | undefined {
  const guides = useSyncExternalStore(
    subscribe,
    () => loaded,
    () => loaded,
  );
  useEffect(() => {
    if (!guides) void loadGuides().catch(() => undefined);
  }, [guides]);
  return guides ? guides.exerciseGuide(exerciseId) : undefined;
}
