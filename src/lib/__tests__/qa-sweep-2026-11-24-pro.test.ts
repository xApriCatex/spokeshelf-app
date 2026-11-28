/* eslint-disable import/first, @typescript-eslint/no-require-imports -- jest.mock must run before the imports, and a test reopens the app with require() */
// The QA sweep of 2026-11-24: the Pro purchase findings (C3, C7, H8), run on pro.native.ts against an in-memory App
// Store, keychain and file system. Each test failed on the code before the fixes and passes after.
jest.mock('expo-file-system', () => jest.requireActual('../../../test-support/native-fakes').fsModule());
jest.mock('react-native', () => jest.requireActual('../../../test-support/native-fakes').reactNativeModule());
jest.mock('expo-secure-store', () => jest.requireActual('../../../test-support/native-fakes').secureStoreModule());
jest.mock('expo-iap', () => jest.requireActual('../../../test-support/native-fakes').iapModule());

import { appGoes, phone, releaseWrites, resetPhone } from '../../../test-support/native-fakes';

type Pro = typeof import('../pro.native');
function open(): Pro {
  jest.resetModules();
  phone().appState = [];
  return require('../pro.native') as Pro;
}
/** Lets the store, the keychain's retries and the file writes finish. */
const settle = () => jest.advanceTimersByTimeAsync(2000);

beforeEach(() => {
  resetPhone();
  jest.useFakeTimers();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

describe('Pro is remembered for an offline start (C3)', () => {
  test('a keychain that refused every write still leaves Pro on at the next offline start', async () => {
    phone().iap.owned = true;
    phone().keychainWriteFail = true;
    let pro = open();
    void pro.startPro();
    await settle();
    expect(pro.isPro()).toBe(true);
    phone().iap.online = false; // next morning, no signal
    pro = open();
    void pro.startPro();
    await settle();
    expect(pro.isPro()).toBe(true);
  });

  test('the keychain write is tried again at the next check', async () => {
    phone().iap.owned = true;
    phone().keychainWriteFail = true;
    const pro = open();
    void pro.startPro();
    await settle();
    expect(phone().keychain.get('pro')).toBeUndefined();
    phone().keychainWriteFail = false;
    appGoes('active');
    await settle();
    expect(phone().keychain.get('pro')).toMatch(/^1 \d+$/);
  });
});

describe('a refund found by Restore (C7)', () => {
  test('"No purchase found" also turns Pro off, now and at the next offline start', async () => {
    phone().iap.owned = true;
    let pro = open();
    void pro.startPro();
    await settle();
    expect(pro.isPro()).toBe(true);
    phone().iap.owned = false; // refunded
    phone().keychainWriteFail = true; // only the cache file can carry the answer over
    const r = pro.restore();
    await settle();
    expect(await r).toBe('none');
    expect(pro.isPro()).toBe(false);
    phone().iap.online = false;
    pro = open();
    void pro.startPro();
    await settle();
    expect(pro.isPro()).toBe(false);
  });
});

describe('the price (H8)', () => {
  test('a price Apple changed shows when the paywall opens again or the app comes back', async () => {
    const pro = open();
    void pro.startPro();
    await settle();
    expect(pro._state().price).toBe('£2.99');
    phone().iap.price = '£4.99';
    void pro.loadPrice();
    await settle();
    expect(pro._state().price).toBe('£4.99');
    phone().iap.price = '£5.99';
    appGoes('active');
    await settle();
    expect(pro._state().price).toBe('£5.99');
  });
});

// Outside re-read of the fixes (reports/qa-sweep-2026-11-24-spokeshelf-reread.md, problems 2 and 3).
describe('the two remembered copies never disagree in the wrong direction', () => {
  test('a refund saved only in the keychain is not undone by an older file at the next offline start', async () => {
    phone().iap.owned = true;
    let pro = open();
    void pro.startPro();
    await settle();
    phone().iap.owned = false; // refunded
    phone().failWrites = 'pro-cache'; // the file cannot be written today
    appGoes('active');
    await settle();
    expect(pro.isPro()).toBe(false);
    phone().iap.online = false;
    pro = open();
    void pro.startPro();
    await settle();
    expect(pro.isPro()).toBe(false);
  });

  test('a purchase saved only in the keychain is not undone by an older "free" file', async () => {
    phone().iap.owned = true;
    let pro = open();
    void pro.startPro();
    await settle();
    phone().iap.owned = false;
    appGoes('active');
    await settle(); // refund saved in both copies
    phone().iap.owned = true; // bought again
    phone().failWrites = 'pro-cache';
    appGoes('active');
    await settle();
    expect(pro.isPro()).toBe(true);
    phone().iap.online = false;
    pro = open();
    void pro.startPro();
    await settle();
    expect(pro.isPro()).toBe(true);
  });

  test('a slow purchase write that finishes after a refund cannot bring Pro back', async () => {
    phone().iap.owned = true;
    phone().holdWrites = 'pro-cache'; // the first save of Pro is slow
    let pro = open();
    void pro.startPro();
    await settle();
    expect(pro.isPro()).toBe(true);
    phone().iap.owned = false; // refunded meanwhile
    const r = pro.restore();
    await settle();
    phone().holdWrites = null;
    releaseWrites(); // the old "Pro" write lands now
    await settle();
    expect(await r).toBe('none');
    expect(phone().keychain.get('pro')).toMatch(/^0 /);
    phone().iap.online = false;
    pro = open();
    void pro.startPro();
    await settle();
    expect(pro.isPro()).toBe(false);
  });

  test('a copy from before revisions still counts, and is brought up to date', async () => {
    phone().keychain.set('pro', '1');
    phone().iap.online = false;
    const pro = open();
    void pro.startPro();
    await settle();
    expect(pro.isPro()).toBe(true);
    expect(phone().keychain.get('pro')).toMatch(/^1 \d+$/);
  });

  test('when neither copy can be saved the listener is told', async () => {
    phone().iap.owned = true;
    phone().failWrites = 'pro-cache';
    phone().keychainWriteFail = true;
    const pro = open();
    void pro.startPro();
    await settle();
    expect(pro.isPro()).toBe(true);
    expect(pro._state().error).toBe(pro.SAVE_FAILED);
  });
});
