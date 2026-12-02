// Browser preview only: a pretend store, so the free and Pro screens can both be checked on the PC.
// ?pro=1 in the address starts with Pro. Nothing is ever charged here. (Plainbill's unlock.ts.)
import { useSyncExternalStore } from 'react';

import type { ProState, RestoreResult } from './pro-common';

export { FREE_FOREVER, NEEDS_PRO, PRO_FEATURES, type ProState, type RestoreResult, SKU } from './pro-common';

const start = typeof location !== 'undefined' && new URLSearchParams(location.search).get('pro') === '1';
let state: ProState = { status: start ? 'owned' : 'free', price: '$4.99', product: 'ready', busy: false, error: null };
const listeners = new Set<() => void>();

function set(next: Partial<ProState>) {
  state = { ...state, ...next };
  listeners.forEach(l => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export const onProChange = subscribe;

export function usePro() {
  const s = useSyncExternalStore(subscribe, () => state, () => state);
  return { ...s, pro: s.status === 'owned' };
}

export const _state = () => state;

export function isPro() {
  return state.status === 'owned';
}

export async function startPro() {}
export async function loadPrice() {}
export async function refresh() {}
export async function retryProSave() {}

export async function buy() {
  set({ status: 'owned' });
}

export async function restore(): Promise<RestoreResult> {
  return state.status === 'owned' ? 'restored' : 'none';
}

export function clearError() {
  set({ error: null });
}
