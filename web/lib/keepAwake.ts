import { useSyncExternalStore } from 'react';

/*
 * Keep the screen on while a workout is in progress. Per device, like the
 * theme; on by default (the phone sits on the bench between sets).
 */

const KEY = 'forgeflow_keep_awake';
let value: boolean | null = null;
const listeners = new Set<() => void>();

export function getKeepAwake(): boolean {
  if (value === null) {
    try {
      value = localStorage.getItem(KEY) !== '0';
    } catch {
      value = true;
    }
  }
  return value;
}

export function setKeepAwake(on: boolean) {
  value = on;
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    // Kept for this visit.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useKeepAwake(): boolean {
  return useSyncExternalStore(subscribe, getKeepAwake, getKeepAwake);
}
