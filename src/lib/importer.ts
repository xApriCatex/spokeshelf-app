// The web preview has no books folder: these keep the screens working there and do nothing.
import { useSyncExternalStore } from 'react';

import type { Book } from './library';
import { newId } from './model';
import { applyScan, getBooks } from './store';
import { isStoryBook, STORY } from './story';

type Progress = { busy: boolean; done: number; total: number; error: string | null; checked: boolean };
const idle: Progress = { busy: false, done: 0, total: 0, error: null, checked: true };
export const useScanProgress = () => useSyncExternalStore(() => () => {}, () => idle, () => idle);
export const scan = async (_fresh = false): Promise<'ok' | 'failed' | 'unreadable'> => 'ok';
export const tidyCovers = () => {};
export type Imported = { added: number; skipped: string[]; cantPlay: string[]; scanned: 'ok' | 'failed' | 'unreadable' | 'later'; books: string[] };
export const importFromFiles = async (): Promise<Imported> => ({ added: 0, skipped: [], cantPlay: [], scanned: 'ok', books: [] });
/** The story's row without its sound, so the first minutes can be walked in the preview too. */
export const addStory = async (): Promise<string> => {
  if (!getBooks().some(isStoryBook)) applyScan([{ id: newId(), file: STORY.file, size: STORY.size, print: STORY.print, title: STORY.title,
    artist: STORY.author, albumArtist: 'Saki, read by Justin Brett', album: STORY.title, trackNo: null, discNo: null, year: null, genre: null,
    duration: 452, art: null, playable: true, addedAt: Date.now(), mtime: null, tagsOk: true, chapters: null }], []);
  return getBooks().find(isStoryBook)!.key;
};
export const importOpened = async (_uri: string): Promise<void> => {};
export const deleteBookFiles = async (_b: Book): Promise<'ok' | 'failed' | 'unreadable' | 'later'> => 'ok';
export const watchFolder = (): (() => void) => () => {};
// A cover given as a data: address shows (store screenshots seed the preview that way); anything else has no file here.
export const coverUri = (art: string | null): string | null => (art?.startsWith('data:image/') ? art : null);
