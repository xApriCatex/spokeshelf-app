// The web preview has no books folder: these keep the screens working there and do nothing.
import { useSyncExternalStore } from 'react';

import type { Book } from './library';

type Progress = { busy: boolean; done: number; total: number; error: string | null; checked: boolean };
const idle: Progress = { busy: false, done: 0, total: 0, error: null, checked: true };
export const useScanProgress = () => useSyncExternalStore(() => () => {}, () => idle, () => idle);
export const scan = async (_fresh = false): Promise<'ok' | 'failed' | 'unreadable'> => 'ok';
export const tidyCovers = () => {};
export type Imported = { added: number; skipped: string[]; scanned: 'ok' | 'failed' | 'unreadable' };
export const importFromFiles = async (): Promise<Imported> => ({ added: 0, skipped: [], scanned: 'ok' });
export const importOpened = async (_uri: string): Promise<void> => {};
export const deleteBookFiles = async (_b: Book): Promise<'ok' | 'failed' | 'unreadable'> => 'ok';
export const watchFolder = (): (() => void) => () => {};
// A cover given as a data: address shows (store screenshots seed the preview that way); anything else has no file here.
export const coverUri = (art: string | null): string | null => (art?.startsWith('data:image/') ? art : null);
