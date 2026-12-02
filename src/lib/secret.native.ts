// The phone's keychain, for the one small thing that belongs to this phone rather than the library: the remembered
// Pro purchase. (Copied from Plainbill's storage.native.ts.)
import * as SecureStore from 'expo-secure-store';

import { limited } from './limited';

const pause = (ms: number) => new Promise(r => setTimeout(r, ms));
// A keychain call that never answers (the phone locked mid-call, say) counts as a failed one after this long, so it can
// never hold the Pro check or the queue of saves behind it (43fc). Callers already handle "could not read" and "not saved".
export const KEYCHAIN_MS = 6000;

/** The keychain value, null when there is none, or undefined when the keychain could not be read (after retries). */
export function readSecret(key: string): Promise<string | null | undefined> {
  return limited(async gaveUp => {
    for (let i = 0; i < 3 && !gaveUp(); i++) {
      try {
        return await SecureStore.getItemAsync(key);
      } catch {
        await pause(150 * (i + 1));
      }
    }
    return undefined;
  }, undefined, KEYCHAIN_MS);
}

/** True once the keychain has it. */
const writes = new Map<string, Promise<boolean>>();
export function writeSecret(key: string, value: string): Promise<boolean> {
  let expired = () => false;
  const previous = writes.get(key);
  const write = (previous ?? Promise.resolve()).then(async () => {
    // This decision may still be the newest one after its caller timed out waiting for the previous write.
    // Let it run once, then leave retries to the next check if it is refused.
    for (let i = 0; i < 3; i++) {
      try {
        await SecureStore.setItemAsync(key, value);
        return true;
      } catch {
        if (expired()) return false;
        await pause(150 * (i + 1));
      }
    }
    return false;
  });
  writes.set(key, write);
  void write.then(() => { if (writes.get(key) === write) writes.delete(key); });
  return limited(gaveUp => { expired = gaveUp; return write; }, false, KEYCHAIN_MS);
}
