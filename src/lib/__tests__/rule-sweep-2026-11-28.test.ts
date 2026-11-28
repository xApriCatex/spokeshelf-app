/* eslint-disable import/first, @typescript-eslint/no-require-imports -- jest.mock must run before the imports, and a test reopens the app with require() */
// The checklist rule sweep of 2026-11-28 (APP-CHECKLIST 43fc): a keychain or App Store call that never answers counts as
// failed after its time limit, never holds the Pro check or the saves queued behind it, and its late answer is dropped.
// Each test failed on the code before the fix (the calls had no time limit) and passes after.
jest.mock('expo-file-system', () => jest.requireActual('../../../test-support/native-fakes').fsModule());
jest.mock('react-native', () => jest.requireActual('../../../test-support/native-fakes').reactNativeModule());
jest.mock('expo-secure-store', () => jest.requireActual('../../../test-support/native-fakes').secureStoreModule());
jest.mock('expo-iap', () => jest.requireActual('../../../test-support/native-fakes').iapModule());

import { phone, resetPhone } from '../../../test-support/native-fakes';

type Pro = typeof import('../pro.native');
type Secret = typeof import('../secret.native');
function open(): { pro: Pro; secret: Secret } {
  jest.resetModules();
  phone().appState = [];
  return { pro: require('../pro.native') as Pro, secret: require('../secret.native') as Secret };
}
const HOUR = 3_600_000;

beforeEach(() => {
  resetPhone();
  jest.useFakeTimers();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

describe('a stuck keychain call has a time limit (43fc)', () => {
  test('a read that never answers counts as "could not read" after the limit', async () => {
    phone().keychain.set('pro', '1');
    phone().keychainStallMs = HOUR;
    const { secret } = open();
    let got: string | null | undefined = 'not yet';
    void secret.readSecret('pro').then(v => { got = v; });
    await jest.advanceTimersByTimeAsync(secret.KEYCHAIN_MS + 100);
    expect(got).toBeUndefined();
    // Its late answer never arrives at the caller.
    await jest.advanceTimersByTimeAsync(HOUR);
    expect(got).toBeUndefined();
  });

  test('a write that never answers counts as "not saved" after the limit', async () => {
    phone().keychainStallMs = HOUR;
    const { secret } = open();
    let ok: boolean | null = null;
    void secret.writeSecret('pro', '1').then(v => { ok = v; });
    await jest.advanceTimersByTimeAsync(secret.KEYCHAIN_MS + 100);
    expect(ok).toBe(false);
  });

  test('a write that timed out makes no further tries, so no old value lands after a newer one', async () => {
    phone().keychainStallMs = 4000; // each try takes 4 s and fails: try 2 is under way when the 6 s limit passes
    phone().keychainWriteFail = true;
    const { secret } = open();
    let ok: boolean | null = null;
    void secret.writeSecret('pro', 'old').then(v => { ok = v; });
    await jest.advanceTimersByTimeAsync(60_000);
    expect(ok).toBe(false);
    expect(phone().keychainWriteTries).toBe(2); // without the limit a third try would start after the caller was answered
  });

  test('the Pro check at launch finishes even when the keychain is stuck', async () => {
    phone().keychainStallMs = HOUR;
    const { pro, secret } = open();
    let done = false;
    void pro.startPro().then(() => { done = true; });
    await jest.advanceTimersByTimeAsync(secret.KEYCHAIN_MS + 20_000);
    expect(done).toBe(true);
    expect(pro.isPro()).toBe(false);
  });
});

describe('a stuck App Store call has a time limit (43fc)', () => {
  test('a purchase list that never comes leaves "checking" instead of waiting for ever, and its late "owned" is dropped', async () => {
    phone().iap.owned = true;
    phone().iap.stallMs = HOUR;
    const { pro } = open();
    let done = false;
    void pro.startPro().then(() => { done = true; });
    await jest.advanceTimersByTimeAsync(40_000);
    expect(done).toBe(true);
    // StoreKit's very late answer to that first question does not unlock anything by itself.
    phone().iap.stallMs = 0;
    phone().iap.owned = false;
    await jest.advanceTimersByTimeAsync(HOUR + 1000);
    expect(pro.isPro()).toBe(false);
  });

  test('once StoreKit answers again, a real purchase still unlocks Pro', async () => {
    phone().iap.owned = true;
    phone().iap.stallMs = HOUR;
    const { pro } = open();
    void pro.startPro();
    await jest.advanceTimersByTimeAsync(40_000);
    expect(pro.isPro()).toBe(false);
    phone().iap.stallMs = 0;
    await pro.refresh();
    await jest.advanceTimersByTimeAsync(1000);
    expect(pro.isPro()).toBe(true);
  });
});
