// Apple's own "enjoying Spokeshelf?" rating prompt, asked only once the app has done its job: when someone has just
// stopped a book of their own after five minutes or more of really listening, and again once five books are finished.
// Never on opening the app, never while a book plays, never on top of a menu or a question, never while something is wrong
// or has just gone wrong, never in Spokeshelf's own words. iOS itself shows it at most 3 times a year and may show nothing.
// Why not at the first finished book (43fx; until 1.1.1 it was): a book takes ten hours, and most end with the phone
// locked, where a prompt is lost.
//
// The moment passes. It is kept in memory only, and is gone once the app is left with nothing playing, two minutes after
// the last word was heard, when anything goes wrong, and when it has been used. The next five minutes earn a new one. So
// it can never come up hours later, in the middle of something else.
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import * as StoreReview from 'expo-store-review';

import type { Data, Settings } from './model';
import { isStory } from './story';

/** Seconds of a book heard before it counts as listened to (jumps and skips are not heard). */
export const LISTENED = 300;
/** Books finished at the second ask. */
export const FINISHED = 5;
/** How long after the last word heard it is still the same moment. */
export const MOMENT_MS = 120_000;
/** Up to 1.1.1 nothing was stored about asking, and the prompt came at these many books finished. */
const OLD_ASK_AT = [1, 5];

type Save = (key: 'rateAsked', value: Settings['rateAsked']) => void;
/** Books of their own finished. The story that comes with the app is not one of them, just as it is not in noteHeard. */
const finished = (d: Data) => {
  const story = new Set([...d.tracks, ...(d.missing ?? [])].filter(isStory).map(t => t.id));
  return d.progress.filter(p => p.finished && !story.has(p.part)).length;
};
const used = (d: Data) => d.settings.rateAsked ?? OLD_ASK_AT.filter(n => finished(d) >= n).length;

let heard = 0;
/** When the last word was heard, on both clocks: the steady one stands still while the phone sleeps, the other can be set. */
let last = { steady: 0, wall: 0 };
/** Counts what the person does and every new ask, so one still waiting to settle knows it is out of date. */
let turn = 0;

const passed = () => Math.max(performance.now() - last.steady, Math.abs(Date.now() - last.wall)) > MOMENT_MS;
const drop = () => { heard = 0; turn++; };

/** Call when the Library is first on screen: how many asks the older version used up is worked out from the books
 *  finished until then, so it is written down before that number moves (a book ticked off, started again or deleted). */
export function writeDownAsks(d: Data, save: Save): void {
  if (d.settings.rateAsked !== undefined) return;
  try { save('rateAsked', used(d)); } catch { /* a full phone: tried again the next time */ }
}

/** Call with the seconds just heard of a book of the listener's own, all of whose files play. */
export function noteHeard(seconds: number): void {
  if (heard >= LISTENED && passed()) heard = 0; // that moment went by unused: a new one is earned from the start
  heard += seconds;
  last = { steady: performance.now(), wall: Date.now() };
}

/** Call when something went wrong or was refused: nothing is asked until a book has played well for five minutes again. */
export const noteTrouble = drop;

/** Call when the app has left the screen with nothing playing: whoever was about to be asked has gone. */
export const noteLeft = drop;

/** Menus and questions on the screen right now. */
let open = 0;
const watchers = new Set<() => void>();
const count = (by: 1 | -1) => { open += by; turn++; watchers.forEach(w => w()); };
/**
 * Call when a menu or a question opens; call what it returns once that is closed. Nothing is asked on top of it, however
 * long it stands there, and an ask already waiting is dropped. The moment itself stays, for when it is closed.
 */
export function noteOpen(): () => void {
  count(1);
  let closed = false;
  return () => { if (!closed) { closed = true; count(-1); } };
}
const watch = (w: () => void) => { watchers.add(w); return () => { watchers.delete(w); }; };
/** True while a menu or a question is on the screen. */
export const useOpenQuestion = (): boolean => useSyncExternalStore(watch, () => open > 0, () => open > 0);

/** How many asks will be used up by asking now; 0 when none is due. */
function due(d: Data): number {
  if (open || heard < LISTENED || passed()) return 0;
  const n = finished(d) >= FINISHED ? 2 : 1;
  return n > used(d) ? n : 0;
}

/**
 * Call when nothing is playing on a screen where a pause is a natural stop. Waits for it to settle, then checks again on
 * fresh data (41r). `mark` stores how many asks are used and returns false if the phone refused it: then nothing is
 * asked, and nothing is remembered as asked either.
 */
export async function askNow(get: () => Data, mark: (used: number) => boolean, stillHere: () => boolean): Promise<void> {
  if (!due(get())) return;
  const mine = ++turn;
  let before: number | null = null;
  try {
    if (!(await StoreReview.isAvailableAsync())) return;
    await new Promise(r => setTimeout(r, 1500));
    const n = due(get());
    if (!n || mine !== turn || !stillHere() || AppState.currentState !== 'active') return; // rule 43l: never in the background
    const was = used(get());
    drop(); // one moment, one ask, whatever comes of it
    if (!mark(n)) return;
    before = was;
    await StoreReview.requestReview();
  } catch {
    // A rating prompt is never worth an error message. One the phone could not put up was not asked.
    if (before !== null) mark(before);
  }
}
