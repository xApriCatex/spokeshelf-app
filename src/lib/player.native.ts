// Plays one book at a time on the iPhone's audio engine (expo-audio's AudioPlayer), with lock-screen and Control
// Centre controls and playback in the background. A book of several files plays them in order, one after another;
// everything the screens see is in book seconds, so a skip or a chapter jump crosses from one file to the next.
// The place in the book is saved every few seconds while playing, and at once on pause, part change and leaving.
//
// Why AudioPlayer and not AudioPlaylist (read in node_modules/expo-audio/ios, 2026-11-23): the playlist never sets the
// pitch algorithm, so a sped-up voice could go high, and it reports no load error; the single player takes a pitch
// quality with every speed change and puts `error` in its status when a file fails. Both cap speed at 2x on iOS.
//
// The lock screen's play, pause and skip buttons act on the native player directly (MediaController.swift); JS hears
// of them only through status updates, so onStatus works out what happened: a play or pause there becomes the
// listener's wish, and a skip forward that ran off the end of a file carries on into the next one.
import { AppState } from 'react-native';
import { useSyncExternalStore } from 'react';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer, type AudioStatus } from 'expo-audio';
import { File } from 'expo-file-system';

import { bookOfPart, bookTime, chapterAt, partAt, progressFor, type Book, type Track } from './library';
import { covers, shelf } from './paths.native';
import { noteHeard } from './rate';
import { isStoryBook } from './story';
import { onProChange } from './pro';
import { AppError, errorWords } from './error-words';
import { getBook, getBooks, getData, libraryUnreadable, onChange, ownSpeedOn, placeUnsaved, READ_FAILED, retryUnsaved, saveProgress, SAVE_FAILED, setBookSpeed,
  setCurrent, setDuration, setFinished as storeSetFinished, setFlash, setSetting, skipLengths, speedFor, startAgain as storeStartAgain } from './store';

export const STILL_MOVING = 'Spokeshelf is still moving to the new place in the book. Try again in a moment.';

// ---- what the screens show ----
/**
 * `time` and `duration` are in book seconds. `failed`: the file playing wouldn't load (damaged, or not really audio):
 * the player screen offers Try again. `sleepAt`: when the sleep timer stops play, or 'chapter' for the end of this one.
 */
export type Now = { key: string | null; part: string | null; playing: boolean; time: number; duration: number;
  sleepAt: number | 'chapter' | null; failed: boolean };
let now: Now = { key: null, part: null, playing: false, time: 0, duration: 0, sleepAt: null, failed: false };
const listeners = new Set<() => void>();
function setNow(n: Partial<Now>) {
  now = { ...now, ...n };
  listeners.forEach(l => l());
}
export const useNow = () => useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l); }; }, () => now, () => now);
export const getNow = () => now;

export const CANT_PLAY = "This book can't be played on iPhone: none of its files are a kind the iPhone plays.";

// ---- the native side ----
let pl: AudioPlayer | null = null;
/** The book loaded, the part (file) in the player, and the file address it was loaded from. */
let book: Book | null = null;
let partId: string | null = null;
let partUri: string | null = null;
/** A place to go to once the file has loaded (a seek before then is lost). */
let pendingAt: number | null = null;
/** Until the loaded file reports its first status, its time-0 reports are not the listener's place. */
let settling = false;
/** A seek in flight: its number, so a slower, older one finishing late is ignored, and status times wait for it. */
let seekGen = 0;
let seeking = false;
/** Counts file loads, so a status or a seek from the file before is told apart from one in the file now. */
let loadGen = 0;
/**
 * The place was just set from outside the player (Start again, Mark as finished, a restored backup): nothing is saved
 * from the player until the listener plays or moves, so a background save can't undo what they chose.
 */
let holdSave = false;
/** The listener moved the place themselves (a skip, a chapter, the bar): its save says so if it fails, never silently. */
let loudSave = false;
let lastSaved = 0;
/** The native player's last report, to tell its own changes (lock screen, end of file) from ours. */
let lastNative = { time: 0, playing: false, at: 0 };
const mark = (time: number, playing: boolean) => { lastNative = { time, playing, at: Date.now() }; };

const uriOf = (t: Track) => new File(shelf(), ...t.file.split('/')).uri;
const playable = (b: Book) => b.parts.filter(p => p.playable);
const partOf = (b: Book, id: string | null) => b.parts.find(p => p.id === id) ?? null;

let lockSkips = '';
function lockScreen() {
  if (!pl || !book) return;
  const k = skipLengths();
  lockSkips = `${k.back},${k.forward}`;
  const meta = {
    title: book.title,
    artist: book.author,
    albumTitle: book.chapters[chapterAt(book, now.time)]?.title ?? undefined,
    artworkUrl: book.art ? new File(covers(), book.art).uri : undefined,
  };
  try {
    pl.setActiveForLockScreen(true, meta, {
      showSeekForward: true, showSeekBackward: true,
      seekForwardIntervalSeconds: k.forward, seekBackwardIntervalSeconds: k.back,
    });
  } catch (e) { console.warn('lock screen', e); }
}

let lockChapter = -1;
function lockMeta() {
  if (!pl || !book) return;
  const c = chapterAt(book, now.time);
  if (c === lockChapter) return;
  lockChapter = c;
  try {
    pl.updateLockScreenMetadata({ title: book.title, artist: book.author, albumTitle: book.chapters[c]?.title ?? undefined,
      artworkUrl: book.art ? new File(covers(), book.art).uri : undefined });
  } catch (e) { console.warn('lock screen', e); }
}

// ---- a file that won't load ----
// The single player puts `error` in its status when AVPlayerItem fails (AudioPlayer.swift, setupPublisher). Timing
// stays as a second net (APP-CHECKLIST 43ac): a file iOS hangs on reports nothing at all.
let wantPlay = false;
let loadCheck: ReturnType<typeof setTimeout> | null = null;
const STUCK_MS = 4000;

function watchLoad() {
  if (loadCheck) clearTimeout(loadCheck);
  loadCheck = setTimeout(() => {
    loadCheck = null;
    if (pl && wantPlay && !pl.isLoaded && !now.failed) { wantPlay = false; setNow({ failed: true, playing: false }); }
  }, STUCK_MS);
}

function startPlaying() {
  if (!pl || !book) return;
  wantPlay = true;
  holdSave = false;
  setNow({ failed: false });
  applySpeed();
  pl.play();
  watchLoad();
}

function pause() {
  wantPlay = false;
  pl?.pause();
  save();
}

// ---- saving the place ----
/** Saves the place on screen. `quiet` (the regular save while playing) never shows an error; a failure is retried. */
function save(quiet = false) {
  if (!book || !partId || settling || seeking || pendingAt !== null || holdSave) return;
  const p = partOf(book, partId);
  if (!p) return;
  const at = now.time - book.offsets[book.parts.indexOf(p)];
  lastSaved = Date.now();
  try { saveProgress(book, partId, Math.max(0, at), { quiet }); } catch (e) {
    if (!quiet) setFlash(errorWords(e, SAVE_FAILED));
  }
}

/**
 * Saves the place now (before a backup is saved or restored), once any move in flight has landed, so a backup never
 * goes out with the place from before a jump. Throws in plain words if it can't be saved.
 */
export async function flushPlace(): Promise<void> {
  if (libraryUnreadable()) throw new AppError(READ_FAILED);
  // A move in flight, in this file or into another one still loading, is waited for: the place that goes into the
  // backup is the one the player really landed on (a file shorter than its tags said clamps it), never the one asked.
  const pause = () => new Promise(r => setTimeout(r, 50));
  for (let waited = 0; placePending() && waited < 3000; waited += 50) await (seeking ? Promise.race([seekDone, pause()]) : pause());
  if (placePending()) throw new AppError(STILL_MOVING);
  if (placeUnsaved()) retryUnsaved(); // throws in plain words if a place still can't be saved
  if (!book || !partId || holdSave) return;
  const p = partOf(book, partId);
  if (!p) return;
  saveProgress(book, partId, Math.max(0, now.time - book.offsets[book.parts.indexOf(p)]));
}

export const placePending = () => !!book && !now.failed && (seeking || settling || pendingAt !== null);

// ---- moving inside the file loaded ----
/** Seeks the loaded file to `at` seconds exactly, and saves the place once the player is really there. */
let seekDone: Promise<void> = Promise.resolve();
function seekNative(at: number, saveAfter = true) {
  if (!pl || !book || !partId) return;
  const gen = ++seekGen;
  const loaded = loadGen, id = partId, player = pl;
  seeking = true;
  setNow({ time: bookTime(book, id, at) });
  let ok = true;
  seekDone = player.seekTo(at, 0, 0).catch(e => { ok = false; console.warn('seek', e); }).finally(() => {
    if (gen !== seekGen || loaded !== loadGen || partId !== id || !book) return; // a newer seek or another file took over
    seeking = false;
    // A refused seek leaves the player where it was: that, not the place asked for, is shown and saved.
    const there = ok ? at : player.currentTime;
    mark(there, lastNative.playing);
    if (!ok) setNow({ time: bookTime(book, id, there) });
    if (saveAfter) { const quiet = !loudSave; loudSave = false; save(quiet); }
  });
}

// ---- loading a part ----
/** Puts one file of the book in the player, to start at `at` seconds into it. */
function load(b: Book, part: Track, at: number) {
  const p = ensure();
  const uri = uriOf(part);
  if (book && book.key !== b.key && now.sleepAt === 'chapter') { sleepEnd = null; setNow({ sleepAt: null }); }
  book = b;
  partId = part.id;
  partUri = uri;
  pendingAt = at > 0.5 ? at : null;
  settling = true;
  loadGen++;
  seekGen++; seeking = false; // a seek in the old file means nothing in this one
  mark(0, false);
  let failed = false;
  try { p.replace({ uri }); } catch (e) { console.warn('load', e); failed = true; }
  setNow({ key: b.key, part: part.id, time: bookTime(b, part.id, at), duration: b.seconds, failed, ...(failed ? { playing: false } : {}) });
  try { setCurrent(part.id); } catch (e) { console.warn('current', e); }
  lockChapter = -1;
  lockScreen();
}

/** Goes to a place in the book that may be in another file; keeps playing if it was. */
function goTo(b: Book, part: Track, at: number) {
  if (part.id === partId && pl?.isLoaded && pendingAt === null && !settling) seekNative(at);
  else {
    const playing = wantPlay;
    load(b, part, at);
    if (at <= 0.5 && !holdSave) {
      const quiet = !loudSave; loudSave = false;
      try { saveProgress(b, part.id, 0, { quiet }); } catch (e) { setFlash(errorWords(e, SAVE_FAILED)); }
    }
    if (playing) startPlaying();
  }
}

function onStatus(s: AudioStatus) {
  if (!book || !partId) return;
  const err = (s as AudioStatus & { error?: string }).error;
  if (err && !now.failed) { console.warn('play failed', err); wantPlay = false; setNow({ failed: true, playing: false }); return; }
  // A late status from the file before can still say loaded: the player itself must have the new file ready too.
  if (s.isLoaded && settling && pl?.isLoaded) {
    settling = false;
    applySpeed(); // a new file gets its own pitch setting
    const part = partOf(book, partId);
    // A file whose tags carried no length: the iPhone knows it now, so the book's times are worked out with it.
    // Read from the player, which holds this file, not from the status, which may be a late one from the file before.
    const length = pl?.isLoaded ? pl.duration : 0;
    if (part && length > 0 && (part.duration === null || Math.abs(part.duration - length) > 1)) { try { setDuration(part.id, length); } catch (e) { console.warn('duration', e); } }
    if (pendingAt !== null) {
      const at = Math.min(pendingAt, Math.max(0, (length || s.duration) - 1));
      pendingAt = null;
      seekNative(at); // saved once there, playing or paused
      return;
    }
    mark(s.currentTime, s.playing);
  }
  if (settling || pendingAt !== null || seeking) return;
  checkSleepClock();
  if (s.didJustFinish) {
    // The lock screen's skip forward ran off the end of this file: the rest of the jump goes on into the next.
    // Told apart from a natural end by time: playing on from the last report could not have reached the end yet.
    const reach = lastNative.time + ((Date.now() - lastNative.at) / 1000) * speedFor(book) + 1.5;
    const jumped = reach < s.duration ? lastNative.time + skipLengths().forward - s.duration : 0;
    partEnded(jumped > 0.5 ? jumped : 0);
    return;
  }
  // A lock-screen skip back that hits the start of a file stops there. It is not carried into the file before: a
  // scrub to 0 on the lock screen reports exactly the same, and a wrong guess would jump into another file.
  // Play or pause pressed on the lock screen, headphones or Control Centre: that is now what the listener wants.
  // (A stop at the very end of a file is not a pause: the next file follows.)
  if (s.isLoaded && s.playing !== lastNative.playing && !s.isBuffering && !(s.duration > 0 && s.currentTime >= s.duration - 1)) {
    if (s.playing) { wantPlay = true; holdSave = false; } else if (wantPlay) { wantPlay = false; mark(s.currentTime, false); setNow({ playing: false }); save(); }
  }
  // Seconds really heard, for the rating prompt (rate.ts): playing on from the last report, never a jump. The story that
  // comes with the app doesn't count (no book of their own is in yet), nor does a book with files that won't play.
  const step = s.currentTime - lastNative.time;
  if (s.playing && lastNative.playing && step > 0 && step < 5 && !isStoryBook(book) && book.parts.every(p => p.playable)) noteHeard(step);
  mark(s.currentTime, s.playing);
  const time = bookTime(book, partId, s.currentTime);
  if (now.playing !== s.playing || Math.abs(now.time - time) >= 0.5) setNow({ playing: s.playing, time, failed: s.isLoaded ? false : now.failed });
  if (s.playing && (Date.now() - lastSaved >= 5000 || (placeUnsaved() && Date.now() - lastSaved >= 1000))) save(true);
  if (s.playing && now.sleepAt === 'chapter' && sleepEnd !== null && sleepKey === book.key && time >= sleepEnd - 0.3) { pause(); setNow({ sleepAt: null, playing: false }); sleepEnd = null; }
  lockMeta();
}

/** A file ran to its end: the next playable one starts (`carry` seconds in, after a skip past the end), or the book is finished. */
function partEnded(carry = 0) {
  if (!book || !partId) return;
  const b = book;
  const list = playable(b);
  const i = list.findIndex(p => p.id === partId);
  const next = list[i + 1];
  if (now.sleepAt === 'chapter' && sleepEnd !== null && sleepKey === b.key && sleepEnd <= b.offsets[b.parts.indexOf(list[i])] + (list[i].duration ?? 0) + 0.5) {
    setNow({ sleepAt: null });
    sleepEnd = null;
    wantPlay = false;
    if (next) { load(b, next, 0); try { saveProgress(b, next.id, 0); } catch (e) { setFlash(errorWords(e, SAVE_FAILED)); } }
    return;
  }
  if (next) {
    // The rest of a skip goes on from the end of this file in book seconds, so it can cross a file shorter than it.
    // Walked forward from the file that ended, file by file, so a file before it with no known length can't move it.
    let part = next, at = 0;
    if (carry > 0) {
      let j = i + 1, rest = carry;
      while (j < list.length - 1 && list[j].duration !== null && rest >= list[j].duration!) { rest -= list[j].duration!; j++; }
      part = list[j];
      at = rest;
    }
    if (part.duration !== null) at = Math.min(at, Math.max(0, part.duration - 1));
    load(b, part, at);
    if (!at) saveProgress(b, part.id, 0, { quiet: true });
    if (wantPlay) startPlaying();
    return;
  }
  wantPlay = false;
  const last = list[i];
  setNow({ playing: false, time: b.seconds });
  try { saveProgress(b, last.id, last.duration ?? 0, { finished: true }); } catch (e) { setFlash(errorWords(e, SAVE_FAILED)); }
  holdSave = true; // a background save at the end must not undo "finished"
  if (now.sleepAt === 'chapter') { setNow({ sleepAt: null }); sleepEnd = null; }
}

function ensure(): AudioPlayer {
  if (pl) return pl;
  pl = createAudioPlayer(null, { updateInterval: 500 });
  pl.shouldCorrectPitch = true;
  pl.addListener('playbackStatusUpdate', onStatus);
  return pl;
}

// ---- what the buttons do ----
/**
 * Opens a book in the player: at a given part and second, else where the listener left it, else the start (a
 * finished book starts again from the beginning). `play` starts it.
 */
export function openBook(key: string, opts: { part?: string; at?: number; play?: boolean } = {}) {
  const b = getBook(key);
  if (!b) return;
  const list = playable(b);
  if (!list.length) { setFlash(CANT_PLAY); return; }
  if (book && book.key !== key) save();
  const prog = progressFor(b, getData().progress);
  let part = partOf(b, opts.part ?? null);
  let at = opts.at ?? 0;
  if (!part && prog && !prog.finished) { part = partOf(b, prog.part); at = prog.at; }
  if (!part || !part.playable) {
    // A part that can't play: the next one that can, from its start.
    const from = part ? b.parts.indexOf(part) : 0;
    part = list.find(p => b.parts.indexOf(p) >= from) ?? list[0];
    at = 0;
  }
  // Only a listener's own choice (a part, a place, Play) lets the player save. Just opening a book (at launch, or a
  // finished one shown from its start) must not write that over the saved place, its "finished" or its time.
  holdSave = !(opts.part !== undefined || opts.at !== undefined || opts.play);
  // A place the listener chose (a bookmark, a chapter) is a jump like any other: if it can't be saved, they are told.
  if (opts.part !== undefined || opts.at !== undefined) loudSave = true;
  if (book?.key === key && partId === part.id && pl?.isLoaded && !now.failed && !settling) {
    book = b;
    seekNative(at, !holdSave);
  } else load(b, part, at);
  if (opts.play) startPlaying();
}

/** Play or pause. A book played to its end starts again from the beginning. */
export function toggle() {
  if (!pl || !book) {
    const cur = getData().settings.current;
    const b = cur ? bookOfPart(getBooks(), cur) : undefined;
    if (b) openBook(b.key, { play: true });
    return;
  }
  if (pl.playing) pause();
  else if (now.failed) retry();
  else if (now.time >= book.seconds - 1 && book.seconds > 0) {
    const first = playable(book)[0];
    if (!first) return;
    holdSave = false;
    load(book, first, 0);
    startPlaying();
  } else startPlaying();
}

/** Goes to a place in the whole book (book seconds), loading another file of it if needed. */
export function seek(sec: number) {
  if (!book) return;
  const b = book;
  holdSave = false;
  loudSave = true;
  const { part, at } = placeAt(b, sec);
  goTo(b, part, at);
}

/** The playable file and second for a book second; a second in a file that can't play goes to the next one's start. */
function placeAt(b: Book, sec: number): { part: Track; at: number } {
  const target = Math.max(0, Math.min(sec, Math.max(0, b.seconds - 0.5)));
  const { part: i, at } = partAt(b, target);
  const part = b.parts[i];
  if (part.playable) return { part, at };
  const list = playable(b);
  return { part: list.find(p => b.parts.indexOf(p) > i) ?? list[list.length - 1], at: 0 };
}

/**
 * Goes to the start of chapter `i`, by the file it is in and its second in that file (as the book screen does): a book
 * second can name another file while a file's length is still unknown.
 */
export function goToChapter(i: number) {
  if (!book) return;
  const b = book;
  const c = b.chapters[i];
  if (!c) return;
  let part = b.parts[c.part];
  let at = c.partStart;
  if (!part?.playable) {
    const list = playable(b);
    part = list.find(p => b.parts.indexOf(p) > c.part) ?? list[list.length - 1];
    at = 0;
    if (!part) return;
  }
  holdSave = false;
  loudSave = true;
  goTo(b, part, at);
}

export const skipBy = (seconds: number) => seek(now.time + seconds);

/** The file playing and the second in it: where a bookmark goes (right even when a file's length isn't known yet). */
export function placeNow(): { part: string; at: number } | null {
  if (!book || !partId) return null;
  const p = partOf(book, partId);
  if (!p) return null;
  return { part: partId, at: Math.max(0, now.time - book.offsets[book.parts.indexOf(p)]) };
}

export function nextChapter() {
  if (!book) return;
  const i = chapterAt(book, now.time);
  if (book.chapters[i + 1]) goToChapter(i + 1);
}

/** Back to the start of this chapter, or to the one before if this one has only just begun. */
export function prevChapter() {
  if (!book) return;
  const i = chapterAt(book, now.time);
  const c = book.chapters[i];
  if (!c) return;
  goToChapter(now.time - c.start > 3 || i === 0 ? i : i - 1);
}

/** A file that wouldn't load: load it again where it was, and play. */
export function retry() {
  if (!book || !partId) return;
  const b = getBook(book.key);
  const part = b && partOf(b, partId);
  if (!b || !part) return;
  load(b, part, Math.max(0, now.time - b.offsets[b.parts.indexOf(part)]));
  startPlaying();
}

// ---- the place changed outside the player: it follows, and saves nothing over it ----
const loadedIs = (b: Book) => !!book && (book.key === b.key || b.parts.some(p => p.id === partId));

/** Start again from the beginning. The book in the player stops and goes to its start. */
export function startAgain(b: Book) {
  const loaded = loadedIs(b);
  if (loaded) { wantPlay = false; pl?.pause(); holdSave = true; }
  storeStartAgain(b);
  if (loaded) { const first = playable(b)[0]; if (first) load(b, first, 0); }
}

/** Mark as finished or not. The book in the player stops, so a later save can't undo it. */
export function setFinished(b: Book, on: boolean) {
  const loaded = loadedIs(b);
  if (loaded && on) { wantPlay = false; pl?.pause(); setNow({ playing: false }); holdSave = true; }
  if (loaded && !on) { save(); holdSave = true; }
  storeSetFinished(b, on);
}

/** After a backup is restored: the book in the player stops and goes to its restored place. */
// Rule 43de: the restore is already saved when this runs, so a player that fails here is logged, never reported as a
// failed restore (the player shows its own "couldn't play" if the file won't load).
export function afterRestore() {
  if (!book) return;
  wantPlay = false;
  try {
    pl?.pause();
    const b = getBook(book.key) ?? (partId ? bookOfPart(getBooks(), partId) : undefined);
    if (!b) return;
    holdSave = true;
    const prog = progressFor(b, getData().progress);
    const part = prog && !prog.finished ? partOf(b, prog.part) : null;
    const first = playable(b)[0];
    if (part?.playable) load(b, part, prog!.at);
    else if (first) load(b, first, 0);
  } catch (e) { console.warn('after restore', e); }
}

/** 0.5x to 2x, free. With Pro and "this book only" on, the speed is kept for this book alone. */
export const SPEED_STALE = 'The speed choices changed (Pro or the book changed). Open Speed again.';
/**
 * `scope` is what the speed menu said when it opened (which book, and whether "this book only" was on): if that is no
 * longer true when a speed is tapped (a refund, another book), nothing changes and the listener is told, so a menu
 * titled "Speed for this book" can never change every book.
 */
export function setSpeed(rate: number, scope?: { key: string; own: boolean }) {
  const b = book;
  if (scope && (b?.key !== scope.key || (!!b && ownSpeedOn(b)) !== scope.own)) throw new AppError(SPEED_STALE);
  if (b && ownSpeedOn(b)) setBookSpeed(b, rate);
  else setSetting('speed', rate);
  applySpeed();
}

/** Pro: keep this book at its own speed (on), or let it follow the normal speed again (off). */
export function setOwnSpeed(on: boolean) {
  if (!book) return;
  setBookSpeed(book, on ? speedFor(book) : null);
  applySpeed();
}

/** Speed and pitch on the file playing: pitch-corrected, at the best quality, so voices sound like themselves. */
function applySpeed() {
  if (!pl) return;
  try { pl.setPlaybackRate(speedFor(book ?? undefined), 'high'); } catch (e) { console.warn('speed', e); }
}

// ---- sleep timer ----
let sleepTimer: ReturnType<typeof setTimeout> | null = null;
/** Book second where "end of chapter" stops play, and the book it belongs to. */
let sleepEnd: number | null = null;
let sleepKey: string | null = null;
/** When the minutes timer runs out on a clock that only moves forward (setting the phone's clock back can't stretch it). */
let sleepDue: number | null = null;
/** The same deadline on the wall clock, fixed when the timer is set (it also runs while iOS holds the app back). */
let sleepWallDue: number | null = null;
const steady = () => performance.now();

function clearSleep() {
  if (sleepTimer) clearTimeout(sleepTimer);
  sleepTimer = null;
  sleepDue = null;
  sleepWallDue = null;
  sleepEnd = null;
  sleepKey = null;
}

/** The minutes timer's deadline is checked on every status and on return to the app, not only by its JS timeout. */
function checkSleepClock() {
  if (typeof now.sleepAt !== 'number') return;
  // The sooner of the two: the steady clock, and the wall clock (which also runs while iOS holds the app back).
  // The wall deadline is never moved: a clock put back and then corrected again ends the timer on time, not early.
  const left = Math.min(sleepDue === null ? Infinity : sleepDue - steady(), (sleepWallDue ?? now.sleepAt) - Date.now());
  if (left <= 0) {
    clearSleep();
    if (wantPlay || pl?.playing) pause();
    setNow({ sleepAt: null, playing: false });
    return;
  }
  // The minutes shown follow the real time left, even after the phone's clock was changed (display only).
  if (Math.abs(Date.now() + left - now.sleepAt) > 1000) setNow({ sleepAt: Date.now() + left });
}

/** Stop after some minutes, or at the end of this chapter (free). Null turns it off. */
export function setSleep(after: number | 'chapter' | null) {
  clearSleep();
  if (typeof after === 'number') {
    sleepTimer = setTimeout(() => { sleepTimer = null; checkSleepClock(); }, after * 60_000);
    sleepDue = steady() + after * 60_000;
    sleepWallDue = Date.now() + after * 60_000;
    setNow({ sleepAt: sleepWallDue });
  } else if (after === 'chapter' && book) {
    sleepEnd = book.chapters[chapterAt(book, now.time)]?.end ?? null;
    sleepKey = book.key;
    setNow({ sleepAt: sleepEnd === null ? null : 'chapter' });
  } else setNow({ sleepAt: null });
}

/** After a scan changed the library: a book that is gone stops; a file that moved is loaded from where it is now. */
export function resync() {
  if (!book) return;
  const b = getBook(book.key) ?? (partId ? bookOfPart(getBooks(), partId) : undefined);
  const part = b && partOf(b, partId);
  if (!b || !part) {
    // The native player goes too: its lock-screen and headphone controls act on it directly and would play on.
    const old = pl;
    pl = null;
    if (loadCheck) { clearTimeout(loadCheck); loadCheck = null; }
    try { old?.pause(); } catch (e) { console.warn('stop', e); }
    try { old?.clearLockScreenControls(); } catch (e) { console.warn('lock screen', e); }
    try { old?.remove(); } catch (e) { console.warn('player', e); }
    wantPlay = false;
    clearSleep();
    book = null; partId = null; partUri = null; pendingAt = null; settling = false; seeking = false; seekGen++; loadGen++;
    setNow({ key: null, part: null, playing: false, time: 0, duration: 0, failed: false, sleepAt: null });
    return;
  }
  const oldIndex = book.parts.findIndex(p => p.id === part.id);
  const at = Math.max(0, now.time - book.offsets[oldIndex]);
  if (uriOf(part) !== partUri) {
    const playing = wantPlay;
    load(b, part, at);
    if (playing) startPlaying();
    return;
  }
  // Same file, but the book around it may have grown (a CD 2 copied in later, a length learnt): times are worked out afresh.
  book = b;
  setNow({ key: b.key, time: bookTime(b, part.id, at), duration: b.seconds });
}

let started = false;
/** At launch: background audio, the lock screen, and the book last played, paused at its place. */
export async function startPlayer() {
  if (started) return;
  started = true;
  try {
    await setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' });
  } catch (e) { console.warn('audio mode', e); }
  const cur = getData().settings.current;
  const b = cur ? bookOfPart(getBooks(), cur) : undefined;
  if (b) openBook(b.key);
  // Buying or refunding Pro changes the speed and the lock screen's skip lengths at once.
  onProChange(() => { applySpeed(); lockScreen(); });
  let tracks = getData().tracks;
  onChange(() => {
    const d = getData();
    if (d.tracks !== tracks) { tracks = d.tracks; resync(); }
    const k = skipLengths();
    if (`${k.back},${k.forward}` !== lockSkips) lockScreen();
  });
  // Leaving the app or the phone locking: the place is saved now, not up to five seconds ago. Coming back: a sleep
  // timer that ran out while iOS held the app back stops play now.
  // A place that a full phone kept from saving is tried again then, and a failure is said, not kept quiet.
  AppState.addEventListener('change', s => {
    if (s !== 'active') save(!placeUnsaved());
    else {
      checkSleepClock();
      if (placeUnsaved()) {
        try { retryUnsaved(); } catch (e) { setFlash(errorWords(e, SAVE_FAILED)); }
        save();
      }
    }
  });
}
