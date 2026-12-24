import { notify } from '@/components/confirm';
import { errorWords } from '@/lib/error-words';
import { noteTrouble } from '@/lib/rate';

/** Says in plain words that something didn't work, and nobody is asked for a rating on the back of it (41r). */
export function failed(title: string, message: string) {
  noteTrouble();
  notify(title, message);
}

/** Runs a change to the records; if it couldn't be saved, says so in plain words and returns false (the screen stays as it was). */
export function attempt(step: () => void, title = "Couldn't save"): boolean {
  try {
    step();
    return true;
  } catch (e) {
    failed(title, errorWords(e));
    return false;
  }
}
