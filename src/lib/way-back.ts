// The way back after a jump. One stray tap on a chapter, a bookmark or "next chapter" moves the place in a book of many
// hours, and the place is saved where it lands: without this, the listener hunts for where they were. The player offers it.
import { useSyncExternalStore } from 'react';

import { type Book, bookTime, progressFor } from './library';
import * as P from './player';
import { getData } from './store';

type Place = { key: string; part: string; at: number };
export type Note = Place & { jumped: number };

/** A move shorter than this is easily made good with the skip buttons. */
export const FAR = 60;
/** Tapping on through the chapters is one search: the way back stays the place it began from. */
export const ONE_SEARCH_MS = 2 * 60_000;
/** After this long the listener has settled in the new place. */
export const KEPT_MS = 60 * 60_000;

let note: Note | null = null;
let search: Note | null = null; // where the jumps still going on began, near or far
const listeners = new Set<() => void>();
function set(n: Note | null) { note = n; listeners.forEach(l => l()); }
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const getNote = () => note;

function placeIn(b: Book): Place | null {
  const now = P.getNow();
  if (now.key === b.key) { const here = P.placeNow(); return here && { key: b.key, ...here }; }
  const p = progressFor(b, getData().progress);
  return p && !p.finished ? { key: b.key, part: p.part, at: p.at } : null;
}

/** Makes a jump the listener chose in this book, and keeps the place they left. A jump that fails leaves the old way back. */
export function jump(b: Book, go: () => void) {
  const from = placeIn(b), t = performance.now();
  go();
  const start = search && search.key === b.key && t - search.jumped < ONE_SEARCH_MS ? search : from;
  if (!start) return;
  search = { ...start, jumped: t };
  // Judged where it lands, not later: a small move, or "next chapter" in the last one, never takes the place of a real
  // way back, and listening on after one never turns it into a jump.
  const to = P.placeNow();
  if (to && Math.abs(bookTime(b, to.part, to.at) - bookTime(b, start.part, start.at)) >= FAR) set(search);
}

/** Where "Back to…" goes, in seconds of the book, or null when there is nothing worth going back to. */
export function wayBack(n: Note | null, b: Book, time: number, t = performance.now()): number | null {
  if (!n || n.key !== b.key || t - n.jumped > KEPT_MS || !b.parts.some(p => p.id === n.part)) return null;
  const at = bookTime(b, n.part, n.at);
  return Math.abs(at - time) >= FAR ? at : null;
}
export function useWayBack(b: Book | undefined, time: number): number | null {
  const n = useSyncExternalStore(subscribe, getNote, getNote);
  return b ? wayBack(n, b, time) : null;
}

export function goBack() {
  const n = note;
  if (!n) return;
  P.openBook(n.key, { part: n.part, at: n.at, play: P.getNow().playing });
  search = null;
  set(null);
}
