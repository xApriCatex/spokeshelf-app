// The phone's keychain, for the few small things that belong to this phone rather than the book: the remembered Pro
// purchase and whether the app lock is on. (Copied from Plainbill's storage.native.ts.)
import * as SecureStore from 'expo-secure-store';

const pause = (ms: number) => new Promise(r => setTimeout(r, ms));

/** The keychain value, null when there is none, or undefined when the keychain could not be read (after retries). */
export async function readSecret(key: string): Promise<string | null | undefined> {
  for (let i = 0; i < 3; i++) {
    try {
      return await SecureStore.getItemAsync(key);
    } catch {
      await pause(150 * (i + 1));
    }
  }
  return undefined;
}

/** True once the keychain has it. */
export async function writeSecret(key: string, value: string): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    try {
      await SecureStore.setItemAsync(key, value);
      return true;
    } catch {
      await pause(150 * (i + 1));
    }
  }
  return false;
}
