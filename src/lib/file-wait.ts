import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
let cancel: (() => void) | null = null;
export const waitingForFile = () => cancel !== null;
export const cancelFileWait = () => cancel?.();
export const useFileWait = () => useSyncExternalStore(subscribe, waitingForFile, waitingForFile);
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
function publish(next: typeof cancel) {
  cancel = next;
  listeners.forEach(fn => fn());
}

// A cancelled picker may outlive its replacement. Only its own caller can release it.
export async function waitForFile<T>(work: (cancelled: () => boolean, finish: () => void) => Promise<T | null>): Promise<T | null> {
  if (cancel) return null;
  let dropped = false;
  let stop!: () => void;
  const abandoned = new Promise<null>(resolve => {
    stop = () => { dropped = true; publish(null); resolve(null); };
  });
  publish(stop);
  const finish = () => { if (cancel === stop) publish(null); };
  try { return await Promise.race([work(() => dropped, finish), abandoned]); }
  finally { finish(); }
}
