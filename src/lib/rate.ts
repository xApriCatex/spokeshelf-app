// Apple's own "enjoying Spokeshelf?" rating prompt, asked only once the app has done its job: the next time the Library
// is on screen with nothing playing after five minutes of a book were really listened to, and again at the fifth book
// finished. Never on first launch, never while a book plays, never while something is wrong, never in Spokeshelf's own
// words. iOS itself shows it at most 3 times a year and may show nothing.
// Why not at the first finished book (43fx; until 1.1.1 it was): a book takes ten hours, and most end with the phone
// locked, where a prompt is lost.
import { AppState } from 'react-native';
import * as StoreReview from 'expo-store-review';

import type { Data, Settings } from './model';

/** Seconds of a book heard before it counts as listened to (jumps and skips are not heard). */
export const LISTENED = 300;
/** Books finished at the second ask. */
export const FINISHED = 5;
/** Up to 1.1.1 nothing was stored about asking, and the prompt came at these many books finished. */
const OLD_ASK_AT = [1, 5];

type Save = <K extends 'listened' | 'rateAsked'>(key: K, value: Settings[K]) => void;
const finished = (d: Data) => d.progress.filter(p => p.finished).length;
const used = (d: Data) => d.settings.rateAsked ?? OLD_ASK_AT.filter(n => finished(d) >= n).length;

let heard = 0;
/** Something went wrong in this run of the app and no book has played well since. */
let trouble = false;

/** Call before a book is marked finished, by itself or by hand: how many asks the older version used up is worked out
 *  from the books finished until then, so it is written down before that number moves. */
export function writeDownAsks(d: Data, save: Save): void {
  if (d.settings.rateAsked !== undefined) return;
  try { save('rateAsked', used(d)); } catch { /* a full phone: tried again the next time */ }
}

/** Call with the seconds of a book just heard. */
export function noteHeard(seconds: number, get: () => Data, save: Save): void {
  heard += seconds;
  if (heard < LISTENED) return;
  heard = 0; // a phone too full to keep it is tried again after another five minutes, not twice a second
  noteListened(get, save);
}

/** Call when a book was listened to: five minutes of it, or a short one to its end. */
export function noteListened(get: () => Data, save: Save): void {
  trouble = false;
  writeDownAsks(get(), save);
  if (get().settings.listened) return;
  try { save('listened', true); } catch { /* as above */ }
}

/** Call when something went wrong on screen: no rating is asked for until a book has played well again. */
export function noteTrouble(): void { trouble = true; }

/** How many asks will be used up by asking now; 0 when none is due. */
function due(d: Data): number {
  const n = !d.settings.listened ? 0 : finished(d) >= FINISHED ? 2 : 1;
  return !trouble && n > used(d) ? n : 0;
}

/** Call when the Library comes into view with nothing playing. Waits for it to settle, then checks again on fresh data
 *  (leaving it or playing on meanwhile cancels; it comes back the next time). `mark` stores that the ask was used and
 *  returns false if the phone refused it (then nothing is asked, so the same prompt can't come back). */
export async function askOnLibrary(get: () => Data, mark: (used: number) => boolean, stillHere: () => boolean): Promise<void> {
  if (!due(get())) return;
  try {
    if (!(await StoreReview.isAvailableAsync())) return;
    await new Promise(r => setTimeout(r, 1500));
    const n = due(get());
    if (!n || !stillHere() || AppState.currentState !== 'active') return; // rule 43l: never prompt in the background
    if (!mark(n)) return;
    await StoreReview.requestReview();
  } catch {
    // A rating prompt is never worth an error message.
  }
}
