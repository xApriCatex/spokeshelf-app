// The browser preview's stand-in for the iPhone player (player.native.ts): the same buttons and the same saved place,
// with a clock in place of sound, so every screen can be checked on the PC. Nothing is heard.
import { useSyncExternalStore } from 'react';

import { bookOfPart, bookTime, chapterAt, partAt, progressFor, type Book } from './library';
import { AppError } from './error-words';
import { getBook, getBooks, getData, ownSpeedOn, saveProgress, setBookSpeed, setCurrent, setFinished as storeSetFinished, setFlash, setSetting, speedFor,
  startAgain as storeStartAgain } from './store';

export type Now = { key: string | null; part: string | null; playing: boolean; time: number; duration: number;
  sleepAt: number | 'chapter' | null; failed: boolean };
let now: Now = { key: null, part: null, playing: false, time: 0, duration: 0, sleepAt: null, failed: false };
const listeners = new Set<() => void>();
const setNow = (n: Partial<Now>) => { now = { ...now, ...n }; listeners.forEach(l => l()); };
export const useNow = () => useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l); }; }, () => now, () => now);
export const getNow = () => now;

export const CANT_PLAY = "This book can't be played on iPhone: none of its files are a kind the iPhone plays.";

let book: Book | null = null;
let tick: ReturnType<typeof setInterval> | null = null;
let sleepEnd: number | null = null;
let sleepTimer: ReturnType<typeof setTimeout> | null = null;

function save() {
  if (!book) return;
  const { part, at } = partAt(book, now.time);
  try { saveProgress(book, book.parts[part].id, at, { quiet: true }); } catch { /* the preview forgets */ }
}

function stop() {
  if (tick) clearInterval(tick);
  tick = null;
  setNow({ playing: false });
  save();
}

function start() {
  if (!book) return;
  if (tick) clearInterval(tick);
  setNow({ playing: true, failed: false });
  tick = setInterval(() => {
    if (!book) return;
    const time = Math.min(book.seconds, now.time + 0.5 * speedFor(book));
    setNow({ time, part: book.parts[partAt(book, time).part].id });
    if (now.sleepAt === 'chapter' && sleepEnd !== null && time >= sleepEnd) { setNow({ sleepAt: null }); stop(); }
    if (time >= book.seconds) {
      stop();
      const last = book.parts[book.parts.length - 1];
      try { saveProgress(book, last.id, last.duration ?? 0, { finished: true }); } catch { /* preview */ }
    }
  }, 500);
}

export function openBook(key: string, opts: { part?: string; at?: number; play?: boolean } = {}) {
  const b = getBook(key);
  if (!b) return;
  if (!b.playable) { setFlash(CANT_PLAY); return; }
  if (book && book.key !== key) stop();
  const prog = progressFor(b, getData().progress);
  const part = opts.part ?? (prog && !prog.finished ? prog.part : b.parts[0].id);
  const at = opts.part ? opts.at ?? 0 : prog && !prog.finished ? prog.at : 0;
  book = b;
  setNow({ key, part, time: bookTime(b, part, at), duration: b.seconds, failed: false });
  try { setCurrent(part); } catch { /* preview */ }
  if (opts.part !== undefined || opts.at !== undefined) save(); // a chosen place is kept, as on the phone
  if (opts.play) start();
}

export function toggle() {
  if (!book) {
    const cur = getData().settings.current;
    const b = cur ? bookOfPart(getBooks(), cur) : undefined;
    if (b) openBook(b.key, { play: true });
    return;
  }
  if (now.playing) stop();
  else if (now.time >= book.seconds - 1 && book.seconds > 0) { setNow({ time: 0, part: book.parts[0].id }); start(); }
  else start();
}

export function seek(sec: number) {
  if (!book) return;
  const time = Math.max(0, Math.min(sec, book.seconds));
  setNow({ time, part: book.parts[partAt(book, time).part].id });
  save();
}
export const skipBy = (s: number) => seek(now.time + s);
export function nextChapter() {
  if (!book) return;
  goToChapter(chapterAt(book, now.time) + 1);
}
/** The start of chapter `i`, by its file and second in that file, as on the phone. */
export function goToChapter(i: number) {
  const c = book?.chapters[i];
  if (!book || !c) return;
  seek(bookTime(book, book.parts[c.part].id, c.partStart));
}
export function prevChapter() {
  if (!book) return;
  const i = chapterAt(book, now.time);
  const c = book.chapters[i];
  if (!c) return;
  goToChapter(now.time - c.start > 3 || i === 0 ? i : i - 1);
}
export const retry = () => start();

export const SPEED_STALE = 'The speed choices changed (Pro or the book changed). Open Speed again.';
export function setSpeed(rate: number, scope?: { key: string; own: boolean }) {
  if (scope && (book?.key !== scope.key || (!!book && ownSpeedOn(book)) !== scope.own)) throw new AppError(SPEED_STALE);
  if (book && ownSpeedOn(book)) setBookSpeed(book, rate);
  else setSetting('speed', rate);
}
export function setOwnSpeed(on: boolean) {
  if (book) setBookSpeed(book, on ? speedFor(book) : null);
}

export function setSleep(after: number | 'chapter' | null) {
  if (sleepTimer) clearTimeout(sleepTimer);
  sleepTimer = null;
  sleepEnd = null;
  if (typeof after === 'number') {
    sleepTimer = setTimeout(() => { setNow({ sleepAt: null }); stop(); }, after * 60_000);
    setNow({ sleepAt: Date.now() + after * 60_000 });
  } else if (after === 'chapter' && book) {
    sleepEnd = book.chapters[chapterAt(book, now.time)]?.end ?? null;
    setNow({ sleepAt: sleepEnd === null ? null : 'chapter' });
  } else setNow({ sleepAt: null });
}

export function resync() {
  if (!book) return;
  const b = getBook(book.key);
  if (!b) { stop(); book = null; setNow({ key: null, part: null, time: 0, duration: 0 }); return; }
  book = b;
  setNow({ duration: b.seconds });
}

export async function startPlayer() {
  const cur = getData().settings.current;
  const b = cur ? bookOfPart(getBooks(), cur) : undefined;
  if (b) openBook(b.key);
}

/** The part and second a bookmark goes at. */
export function placeNow(): { part: string; at: number } | null {
  if (!book) return null;
  const { part, at } = partAt(book, now.time);
  return { part: book.parts[part].id, at };
}
export async function flushPlace(): Promise<void> { if (book) { const { part, at } = partAt(book, now.time); saveProgress(book, book.parts[part].id, at); } }
const loaded = (b: Book) => book?.key === b.key;
export function startAgain(b: Book) {
  if (loaded(b)) { if (tick) clearInterval(tick); tick = null; setNow({ playing: false, time: 0, part: b.parts[0].id }); }
  storeStartAgain(b);
}
export function setFinished(b: Book, on: boolean) {
  if (loaded(b) && on) { if (tick) clearInterval(tick); tick = null; setNow({ playing: false }); }
  storeSetFinished(b, on);
}
export function afterRestore() {
  if (!book) return;
  if (tick) clearInterval(tick); tick = null;
  setNow({ playing: false });
  openBook(book.key);
}
