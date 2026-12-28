// JavaScript works out the time zone once, when it starts, and goes on with it for as long as the app stays open: Hermes keeps it
// until it is told to look again, and on an iPhone React Native never tells it. After a flight with Spokeshelf still open, dates would
// be those of the place left behind.
// So on return to the app in another time zone its JavaScript starts afresh, as if the app had been closed and opened: only from a
// first page, with everything saved and nothing under way. Otherwise as soon as that is so, or on the next return (rule 43hx).
import { reloadAppAsync } from 'expo';
import { AppState, Keyboard } from 'react-native';

import { onOver, staying } from '@/lib/stay';
import { zone } from '@/lib/zone';

/** iOS tells an app that was asleep about the new time zone only after it is awake, so it is looked at twice. */
export const AGAIN_MS = 1500;
/** A page just opened has come to rest. */
const REST_MS = 400;
/** Something is unsaved, or an Undo is on offer: looked at again after this long. */
const LATER_MS = 10_000;
const FIRST_PAGES = ['/', '/bookmarks'];
const started = zone();
let page = '';
let going = false;
let again = () => {};
let later: ReturnType<typeof setTimeout> | undefined;

/** The page now in front, from the root layout. */
export const onPage = (path: string) => { page = path; setTimeout(again, REST_MS); };

const free = () => AppState.currentState === 'active' && FIRST_PAGES.includes(page) && !staying() && !Keyboard.isVisible();

/** `calm`: everything is saved and nothing is running that a fresh start would cut off. */
async function look(calm: () => boolean | Promise<boolean>) {
  const now = zone();
  if (going || !started || !now || now === started || !free()) return;
  going = true;
  try {
    if (!await calm()) { clearTimeout(later); later = setTimeout(again, LATER_MS); }
    else if (free()) { await reloadAppAsync('time zone'); return; }
  } catch { console.warn('zone', 'not started afresh'); }
  going = false;
}

/** At launch, from the root layout. Returns how to stop. */
export function watchZone(calm: () => boolean | Promise<boolean>) {
  again = () => void look(calm);
  onOver(() => { setTimeout(again, REST_MS); });
  const sub = AppState.addEventListener('change', s => { if (s === 'active') { again(); setTimeout(again, AGAIN_MS); } });
  return () => { sub.remove(); again = () => {}; };
}
