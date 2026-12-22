// The library in memory, mirrored to storage on every change. Screens read it with useData() and refresh by themselves.
// Copied from Quarterbook's store: a read that fails never lets an empty stand-in save over the real library.
import { useSyncExternalStore } from 'react';

import * as db from './db';
import { type Book, type Bookmark, books, type Progress, progressFor, type Track } from './library';
import { blank, type Data, DEFAULT_SETTINGS, needsPro, newId, okSpeed, ownSpeedActive, type Settings, themeInUse } from './model';
import { isPro, NEEDS_PRO } from './pro';
import { AppError } from './error-words';

export const SAVE_FAILED = "Couldn't save: there may be no room left on this phone. Nothing was changed. Free up some space and try again.";
export const READ_FAILED = "Spokeshelf couldn't open your library, so it isn't saving anything in case that overwrites it. Your book files are safe in the Files app. Close Spokeshelf fully and open it again.";
export const READ_BACK = 'Your library is back. Nothing was changed; please do that again.';

let readFailed = false;
let justRecovered = false;

function store<T>(step: () => T, warn = true): T {
  if (readFailed && !retryRead()) throw new AppError(READ_FAILED);
  if (justRecovered) { justRecovered = false; throw new AppError(READ_BACK); }
  try { return step(); } catch (e) { console.warn('storage', e); if (warn) saveWarning(); throw new AppError(SAVE_FAILED); }
}

function firstRead(): Data {
  try { return db.loadAll(); } catch (e) { console.warn('storage read', e); readFailed = true; return blank(); }
}
let data: Data = firstRead();
const listeners = new Set<() => void>();

export function retryRead(): boolean {
  if (!readFailed && !db.trackIndexUnreadable()) return true;
  let loaded: Data;
  try { loaded = db.loadAll(); } catch { return false; }
  justRecovered = readFailed;
  readFailed = false;
  setNotice({ readFailed: false, indexUnreadable: db.trackIndexUnreadable(), problem: db.loadProblem() });
  commit({ ...loaded, missing: loaded.missing ?? [] });
  return true;
}

function commit(next: Partial<Data>, quiet = false) {
  data = { ...data, ...next };
  if (!quiet) listeners.forEach(l => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

export const onChange = (l: () => void) => subscribe(l);
export const useData = (): Data => useSyncExternalStore(subscribe, () => data, () => data);
export const getData = (): Data => data;
/** True while the saved library could not be read: nothing may be deleted on the strength of the empty stand-in. */
export const libraryUnreadable = () => readFailed;

// Books are worked out from the file rows once per change of the rows, and shared by every screen.
let booksFor: { tracks: Track[]; books: Book[] } = { tracks: [], books: [] };
export function getBooks(): Book[] {
  if (booksFor.tracks !== data.tracks) booksFor = { tracks: data.tracks, books: books(data.tracks) };
  return booksFor.books;
}
export const useBooks = (): Book[] => useSyncExternalStore(subscribe, getBooks, getBooks);
export const getBook = (key: string) => getBooks().find(b => b.key === key);

type Notice = { flash: { text: string; at: number } | null; problem: number; readFailed: boolean; indexUnreadable: boolean; saveFailed: boolean; placeFailed: boolean };
let notice: Notice = { flash: null, problem: readFailed ? 0 : db.loadProblem(), readFailed, indexUnreadable: db.trackIndexUnreadable(),
  saveFailed: false, placeFailed: false };
function setNotice(n: Partial<Notice>) { notice = { ...notice, ...n }; }
export const useNotices = (): Notice => useSyncExternalStore(subscribe, () => notice, () => notice);
export function dismissProblem() { setNotice({ problem: 0 }); commit({}); }
export function setFlash(text: string) { setNotice({ flash: { text, at: Date.now() } }); commit({}); }
function saveWarning() {
  if (!notice.saveFailed) { setNotice({ saveFailed: true }); commit({}); }
}
export const savingBlocked = () => readFailed || notice.indexUnreadable || notice.saveFailed || placeUnsaved();
export function retrySaving(): boolean {
  if (!retryRead()) return false;
  justRecovered = false; // an explicit retry did not build a change from the unread stand-in
  try { retryUnsaved(); } catch { return false; }
  if (notice.saveFailed) { setNotice({ saveFailed: false }); commit({}); }
  return !notice.indexUnreadable;
}

// ---- files ----
/** An absent recording leaves the visible library. Its identity and choices remain available if it returns. */
export function applyScan(put: readonly Track[], gone: readonly string[]) {
  if (!put.length && !gone.length) return;
  const goneSet = new Set(gone);
  const putIds = new Set(put.map(t => t.id));
  const tracks = [...data.tracks.filter(t => !putIds.has(t.id) && !goneSet.has(t.id)), ...put];
  const hidden = data.tracks.filter(t => goneSet.has(t.id) && !putIds.has(t.id));
  const missing = [...(data.missing ?? []).filter(t => !putIds.has(t.id)), ...hidden];
  store(() => db.batch(() => {
    db.hideTracks(hidden);
    db.putTracks(put);
  }));
  commit({ tracks, missing });
}

/** Only the explicitly confirmed deletion forgets choices, and only for files actually deleted. */
export function forgetDeletedParts(ids: readonly string[]) {
  if (!ids.length) return;
  const gone = new Set(ids);
  const progress = data.progress.filter(p => !gone.has(p.part));
  const bookmarks = data.bookmarks.filter(m => !gone.has(m.part));
  const current = data.settings.current && gone.has(data.settings.current) ? null : data.settings.current;
  store(() => db.batch(() => {
    db.delTracks(ids);
    db.delProgress(data.progress.filter(p => gone.has(p.part)).map(p => p.id));
    db.delBookmarks(data.bookmarks.filter(m => gone.has(m.part)).map(m => m.id));
    if (current !== data.settings.current) db.putSetting('current', current);
  }));
  commit({
    tracks: data.tracks.filter(t => !gone.has(t.id)),
    progress,
    bookmarks,
    settings: { ...data.settings, current },
  });
}

// ---- progress ----
/**
 * Where the listener is in a book. `quiet` (the player's every-few-seconds save) writes without redrawing screens and
 * never throws; a save from a button redraws, and throws with the reason if it can't save.
 */
export function saveProgress(b: Book, part: string, at: number, opts: { quiet?: boolean; finished?: boolean } = {}) {
  if (!Number.isFinite(at) || at < 0 || !b.parts.some(p => p.id === part)) return;
  const old = progressFor(b, data.progress);
  // The place it already has: nothing is written, so the time stays when it was really listened to. Re-stamping an
  // unchanged place as "just now" would make it beat a newer place from a backup (or another phone's) on restore.
  if (old && opts.finished === undefined && old.part === part && Math.abs(old.at - at) < 1) {
    if (!readFailed) clearPlace(b.key);
    return;
  }
  const now = Date.now();
  const next: Progress = old
    ? { ...old, part, at, updatedAt: now, finished: opts.finished ?? (old.finished && at === old.at && part === old.part) }
    : { id: newId(), part, at, updatedAt: now, startedAt: now, finished: !!opts.finished };
  const failed = () => {
    unsaved.set(b.key, { key: b.key, part, at, finished: opts.finished });
    if (!notice.placeFailed) { setNotice({ placeFailed: true }); commit({}); }
  };
  if (opts.quiet) {
    if (readFailed) { failed(); return; }
    try { db.putProgress(next); } catch (e) { console.warn('quiet save', e); failed(); return; } // the next save tries again
    commit({ progress: [...data.progress.filter(p => p.id !== next.id), next] }, true);
    clearPlace(b.key);
    return;
  }
  try { store(() => db.putProgress(next), false); } catch (e) { failed(); throw e; } // remembered, so leaving the app tries again
  commit({ progress: [...data.progress.filter(p => p.id !== next.id), next] });
  clearPlace(b.key);
}

/**
 * Places that could not be saved (a full phone), one per book, each the very place that failed: kept until that book
 * saves, so opening another book never drops one. Tried again by retryUnsaved().
 */
const unsaved = new Map<string, { key: string; part: string; at: number; finished?: boolean }>();
function clearPlace(key: string) {
  unsaved.delete(key);
  if (!unsaved.size && notice.placeFailed) { setNotice({ placeFailed: false }); commit({}); }
}
/** True while any book's place is not yet stored. */
export const placeUnsaved = () => unsaved.size > 0;
/** Tries every unsaved place again. Throws in plain words if one still can't be saved. */
export function retryUnsaved() {
  if (readFailed) throw new AppError(READ_FAILED);
  let err: unknown = null;
  for (const u of [...unsaved.values()]) {
    const b = getBooks().find(book => book.parts.some(p => p.id === u.part))
      ?? books(data.missing ?? []).find(book => book.parts.some(p => p.id === u.part));
    if (!b) continue; // the recording may return
    try {
      saveProgress(b, u.part, u.at, u.finished === undefined ? {} : { finished: u.finished });
      // The book was renamed since (its key changed): the entry under the old key is this place, now saved (Codex 1.0.1).
      if (b.key !== u.key && unsaved.get(u.key) === u) clearPlace(u.key);
    } catch (e) { err = e; }
  }
  if (err) throw err;
  if (unsaved.size) throw new AppError(SAVE_FAILED);
}

/**
 * A file's real length, once the iPhone has opened it (some MP3s carry none in their tags): stored, so the book's
 * chapters, progress bar and skips across files work from it.
 */
export function setDuration(partId: string, seconds: number) {
  const t = data.tracks.find(x => x.id === partId);
  if (!t || !Number.isFinite(seconds) || seconds <= 0 || (t.duration !== null && Math.abs(t.duration - seconds) <= 1)) return;
  applyScan([{ ...t, duration: seconds }], []);
}

/** Skip lengths in use: the listener's own with Pro, else the standard 15 back and 30 forward (also after a refund). */
export function skipLengths(s: Settings = data.settings, pro = isPro()): { back: number; forward: number } {
  return pro ? { back: s.skipBack, forward: s.skipForward } : { back: DEFAULT_SETTINGS.skipBack, forward: DEFAULT_SETTINGS.skipForward };
}

/** Marks a book finished (kept at its place) or not finished. */
export function setFinished(b: Book, on: boolean) {
  const p = progressFor(b, data.progress);
  if (p) saveProgress(b, p.part, p.at, { finished: on });
  else saveProgress(b, b.parts[0].id, 0, { finished: on });
}

/** Back to the very start, as if never played. Bookmarks stay. */
export function startAgain(b: Book) {
  const p = progressFor(b, data.progress);
  store(() => { if (p) db.delProgress([p.id]); });
  if (p) commit({ progress: data.progress.filter(x => x.id !== p.id) });
  clearPlace(b.key);
}

export function setCurrent(part: string | null) {
  if (data.settings.current === part) return;
  store(() => db.putSetting('current', part));
  commit({ settings: { ...data.settings, current: part } });
}

// ---- bookmarks (free, without limit) ----
export function addBookmark(part: string, at: number, note = ''): Bookmark {
  if (!data.tracks.some(t => t.id === part)) throw new AppError('That book is no longer in your library.');
  const m: Bookmark = { id: newId(), part, at: Math.max(0, at), note: note.trim(), createdAt: Date.now() };
  store(() => db.putBookmark(m));
  commit({ bookmarks: [...data.bookmarks, m] });
  return m;
}

export function setBookmarkNote(id: string, note: string) {
  const m = data.bookmarks.find(x => x.id === id);
  if (!m) throw new AppError('That bookmark has been deleted.');
  const next = { ...m, note: note.trim(), editedAt: Math.max(Date.now(), (m.editedAt ?? m.createdAt) + 1) };
  store(() => db.putBookmark(next));
  commit({ bookmarks: data.bookmarks.map(x => (x.id === id ? next : x)) });
}

export function deleteBookmark(id: string) {
  store(() => db.delBookmarks([id]));
  commit({ bookmarks: data.bookmarks.filter(x => x.id !== id) });
}

// ---- settings ----
/** The value a setting has in effect (without Pro, the paid ones fall back to the free choice). */
function inEffect(key: keyof Settings): unknown {
  if (key === 'theme') return themeInUse(data.settings, isPro());
  if (key === 'skipBack') return skipLengths().back;
  if (key === 'skipForward') return skipLengths().forward;
  return data.settings[key];
}

export function setSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
  // Tapping what is already in effect changes nothing, and so writes nothing: after a refund the 45 sec skip or the
  // Moss theme a listener saved stays saved for when Pro comes back.
  if (Object.is(inEffect(key), value)) return;
  const paid = needsPro(key, value);
  if (paid && !isPro()) throw new AppError(NEEDS_PRO[paid]);
  if (key === 'speed' && !okSpeed(value)) return;
  store(() => db.putSetting(key, value));
  commit({ settings: { ...data.settings, [key]: value } });
}

/** Pro: this book always plays at this speed (null forgets it, and the book follows the normal speed). */
export function setBookSpeed(b: Book, rate: number | null) {
  if (!isPro()) throw new AppError(NEEDS_PRO.bookSpeed);
  const next = { ...data.settings.bookSpeed };
  if (rate === null) delete next[b.parts[0].id];
  else if (okSpeed(rate)) next[b.parts[0].id] = rate;
  setSetting('bookSpeed', next);
}

/** The speed a book plays at: its own (with Pro), else the normal speed. */
export function speedFor(b: Book | undefined): number {
  return b && ownSpeedActive(b.parts[0].id, data.settings, isPro()) ? data.settings.bookSpeed[b.parts[0].id] : data.settings.speed;
}

/** Whether "this book only" is on for a book: its own speed is saved and Pro is owned (after a refund it is not). */
export function ownSpeedOn(b: Book | undefined, s: Settings = data.settings, pro = isPro()): boolean {
  return !!b && ownSpeedActive(b.parts[0].id, s, pro);
}

/** Restoring a library backup: progress and bookmarks. */
export function replaceLibrary(next: Pick<Data, 'progress' | 'bookmarks'>) {
  store(() => db.replaceAll(next));
  commit(next);
}
