// The library in memory, mirrored to storage on every change. Screens read it with useData() and refresh by themselves.
// Copied from Quarterbook's store: a read that fails never lets an empty stand-in save over the real library.
import { useSyncExternalStore } from 'react';

import * as db from './db';
import { type Book, type Bookmark, bookOfPart, books, type Progress, progressFor, type Track } from './library';
import { blank, type Data, DEFAULT_SETTINGS, needsPro, newId, okSpeed, ownSpeedActive, type Settings, themeInUse } from './model';
import { isPro, NEEDS_PRO } from './pro';

export const SAVE_FAILED = "Couldn't save: there may be no room left on this phone. Nothing was changed. Free up some space and try again.";
export const READ_FAILED = "Spokeshelf couldn't open your library, so it isn't saving anything in case that overwrites it. Your book files are safe in the Files app. Close Spokeshelf fully and open it again.";
export const READ_BACK = 'Your library is back. Nothing was changed; please do that again.';

let readFailed = false;
let justRecovered = false;

function store<T>(step: () => T): T {
  if (readFailed && !retryRead()) throw new Error(READ_FAILED);
  if (justRecovered) { justRecovered = false; throw new Error(READ_BACK); }
  try { return step(); } catch (e) { console.warn('storage', e); throw new Error(SAVE_FAILED); }
}

function firstRead(): Data {
  try { return db.loadAll(); } catch (e) { console.warn('storage read', e); readFailed = true; return blank(); }
}
let data: Data = firstRead();
const listeners = new Set<() => void>();

export function retryRead(): boolean {
  if (!readFailed) return true;
  try { data = db.loadAll(); } catch { return false; }
  readFailed = false; justRecovered = true;
  setNotice({ readFailed: false, problem: db.loadProblem() });
  listeners.forEach(l => l());
  return true;
}

function commit(next: Partial<Data>) {
  data = { ...data, ...next };
  listeners.forEach(l => l());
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

type Notice = { flash: { text: string; at: number } | null; problem: number; readFailed: boolean };
let notice: Notice = { flash: null, problem: readFailed ? 0 : db.loadProblem(), readFailed };
function setNotice(n: Partial<Notice>) { notice = { ...notice, ...n }; }
export const useNotices = (): Notice => useSyncExternalStore(subscribe, () => notice, () => notice);
export function dismissProblem() { setNotice({ problem: 0 }); commit({}); }
export function setFlash(text: string) { setNotice({ flash: { text, at: Date.now() } }); commit({}); }

// ---- files ----
/**
 * The result of a folder scan: rows to add or update, and files that are gone. A gone file takes its bookmarks with
 * it; progress in it moves to the start of what is left of its book, or goes if the whole book is gone.
 */
export function applyScan(put: readonly Track[], gone: readonly string[]) {
  if (!put.length && !gone.length) return;
  const goneSet = new Set(gone);
  const putIds = new Set(put.map(t => t.id));
  const tracks = [...data.tracks.filter(t => !putIds.has(t.id) && !goneSet.has(t.id)), ...put];
  const after = books(tracks);
  const before = getBooks();
  const delP: string[] = [];
  const movedP: Progress[] = [];
  for (const p of data.progress) {
    if (!goneSet.has(p.part)) continue;
    // What was left of the same book: its first remaining part, from the start (a deleted CD is not a finished book).
    const was = bookOfPart(before, p.part);
    const left = was && after.find(b => b.parts.some(x => was.parts.some(y => y.id === x.id)));
    if (left) movedP.push({ ...p, part: left.parts[0].id, at: 0, updatedAt: Date.now() });
    else delP.push(p.id);
  }
  const delM = data.bookmarks.filter(m => goneSet.has(m.part)).map(m => m.id);
  const current = data.settings.current && goneSet.has(data.settings.current) ? null : data.settings.current;
  store(() => db.batch(() => {
    db.putTracks(put);
    db.delTracks(gone);
    db.delProgress(delP);
    movedP.forEach(db.putProgress);
    db.delBookmarks(delM);
    if (current !== data.settings.current) db.putSetting('current', current);
  }));
  const moved = new Map(movedP.map(p => [p.id, p]));
  commit({
    tracks,
    progress: data.progress.filter(p => !delP.includes(p.id)).map(p => moved.get(p.id) ?? p),
    bookmarks: data.bookmarks.filter(m => !delM.includes(m.id)),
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
  if (old && opts.finished === undefined && old.part === part && Math.abs(old.at - at) < 1) { if (!readFailed) unsaved.delete(b.key); return; }
  const now = Date.now();
  const next: Progress = old
    ? { ...old, part, at, updatedAt: now, finished: opts.finished ?? (old.finished && at === old.at && part === old.part) }
    : { id: newId(), part, at, updatedAt: now, startedAt: now, finished: !!opts.finished };
  const failed = () => unsaved.set(b.key, { key: b.key, part, at, finished: opts.finished });
  if (opts.quiet) {
    if (readFailed) { failed(); return; }
    try { db.putProgress(next); } catch (e) { console.warn('quiet save', e); failed(); return; } // the next save tries again
    unsaved.delete(b.key);
    data.progress = [...data.progress.filter(p => p.id !== next.id), next];
    return;
  }
  try { store(() => db.putProgress(next)); } catch (e) { failed(); throw e; } // remembered, so leaving the app tries again
  unsaved.delete(b.key);
  commit({ progress: [...data.progress.filter(p => p.id !== next.id), next] });
}

/**
 * Places that could not be saved (a full phone), one per book, each the very place that failed: kept until that book
 * saves, so opening another book never drops one. Tried again by retryUnsaved().
 */
const unsaved = new Map<string, { key: string; part: string; at: number; finished?: boolean }>();
/** True while any book's place is not yet stored. */
export const placeUnsaved = () => unsaved.size > 0;
/** Tries every unsaved place again. Throws in plain words if one still can't be saved. */
export function retryUnsaved() {
  let err: unknown = null;
  for (const u of [...unsaved.values()]) {
    const b = getBook(u.key);
    if (!b || !b.parts.some(p => p.id === u.part)) { unsaved.delete(u.key); continue; } // the book or file is gone
    try { saveProgress(b, u.part, u.at, u.finished === undefined ? {} : { finished: u.finished }); } catch (e) { err = e; }
  }
  if (err) throw err;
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
  if (!p) return;
  store(() => db.delProgress([p.id]));
  commit({ progress: data.progress.filter(x => x.id !== p.id) });
}

export function setCurrent(part: string | null) {
  if (data.settings.current === part) return;
  store(() => db.putSetting('current', part));
  commit({ settings: { ...data.settings, current: part } });
}

// ---- bookmarks (free, without limit) ----
export function addBookmark(part: string, at: number, note = ''): Bookmark {
  if (!data.tracks.some(t => t.id === part)) throw new Error('That book is no longer in your library.');
  const m: Bookmark = { id: newId(), part, at: Math.max(0, at), note: note.trim(), createdAt: Date.now() };
  store(() => db.putBookmark(m));
  commit({ bookmarks: [...data.bookmarks, m] });
  return m;
}

export function setBookmarkNote(id: string, note: string) {
  const m = data.bookmarks.find(x => x.id === id);
  if (!m) throw new Error('That bookmark has been deleted.');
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
  if (paid && !isPro()) throw new Error(NEEDS_PRO[paid]);
  if (key === 'speed' && !okSpeed(value)) return;
  store(() => db.putSetting(key, value));
  commit({ settings: { ...data.settings, [key]: value } });
}

/** Pro: this book always plays at this speed (null forgets it, and the book follows the normal speed). */
export function setBookSpeed(b: Book, rate: number | null) {
  if (!isPro()) throw new Error(NEEDS_PRO.bookSpeed);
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
