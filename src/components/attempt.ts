import { notify } from '@/components/confirm';

/** Runs a change to the records; if it couldn't be saved, says so in plain words and returns false (the screen stays as it was). */
export function attempt(step: () => void, title = "Couldn't save"): boolean {
  try {
    step();
    return true;
  } catch (e) {
    notify(title, (e as Error).message);
    return false;
  }
}
