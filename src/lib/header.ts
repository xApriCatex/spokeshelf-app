// Header buttons are drawn by _layout.tsx (APP-CHECKLIST 27): a screen only says what its button does and what it
// reads, here; the layout's button reads this and redraws by itself. The newest action always runs, never a stale one.
import { useEffect, useSyncExternalStore } from 'react';

type Action = { run: () => void; label: string | null };
const actions = new Map<string, Action>();
const listeners = new Set<() => void>();
const labels = new Map<string, string | null>();

function set(key: string, a: Action | null) {
  if (a) actions.set(key, a); else actions.delete(key);
  const label = a ? a.label : null;
  if (labels.get(key) !== label) {
    labels.set(key, label);
    listeners.forEach(l => l());
  }
}

/** In a screen: what its header button does now, and (for buttons whose words change) what it says. */
export function useHeaderAction(key: string, run: () => void, label: string | null = null) {
  useEffect(() => { set(key, { run, label }); });
  useEffect(() => () => set(key, null), [key]);
}

export const runHeaderAction = (key: string) => actions.get(key)?.run();
export const useHeaderLabel = (key: string): string | null =>
  useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l); }; }, () => labels.get(key) ?? null, () => labels.get(key) ?? null);
