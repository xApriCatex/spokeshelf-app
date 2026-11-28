/* eslint-disable import/first, @typescript-eslint/no-require-imports -- jest.mock must run before the imports, and a test reopens the app with require() */
// The checklist rule sweep of 2026-11-25 (APP-CHECKLIST 43cb, 43ch, 43ci): the Pro purchase on pro.native.ts against an
// in-memory App Store, keychain and file system. Each test failed on the code before its fix and passes after.
jest.mock('expo-file-system', () => jest.requireActual('../../../test-support/native-fakes').fsModule());
jest.mock('react-native', () => jest.requireActual('../../../test-support/native-fakes').reactNativeModule());
jest.mock('expo-secure-store', () => jest.requireActual('../../../test-support/native-fakes').secureStoreModule());
jest.mock('expo-iap', () => jest.requireActual('../../../test-support/native-fakes').iapModule());

import { appGoes, phone, resetPhone, ROOT } from '../../../test-support/native-fakes';
import { CHECK_FAILED, SKU } from '../pro-common';

type Pro = typeof import('../pro.native');
function open(): Pro {
  jest.resetModules();
  phone().appState = [];
  return require('../pro.native') as Pro;
}
const settle = () => jest.advanceTimersByTimeAsync(2000);
const CACHE = `${ROOT}/Library/Application Support/pro-cache`;
const putCache = (text: string) => { phone().dirs.add(`${ROOT}/Library`); phone().dirs.add(`${ROOT}/Library/Application Support`); phone().files.set(CACHE, { bytes: new TextEncoder().encode(text), mtime: ++phone().clock }); };

beforeEach(() => {
  resetPhone();
  jest.useFakeTimers();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

describe('a revoked purchase never counts as owned (43cb)', () => {
  test('a purchase Apple lists with a revocation date (a refund) does not unlock Pro', async () => {
    phone().iap.owned = true;
    phone().iap.revoked = true;
    const pro = open();
    void pro.startPro();
    await settle();
    expect(pro.isPro()).toBe(false);
  });

  test('a revoked purchase delivered to the live listener does not unlock Pro either', async () => {
    const pro = open();
    void pro.startPro();
    await settle();
    expect(phone().iap.onPurchase).not.toBeNull();
    await phone().iap.onPurchase!({ productId: SKU, purchaseState: 'purchased', revocationDateIOS: 1 });
    await settle();
    expect(pro.isPro()).toBe(false);
  });

  test('a normal purchase from the listener still unlocks Pro', async () => {
    const pro = open();
    void pro.startPro();
    await settle();
    await phone().iap.onPurchase!({ productId: SKU, purchaseState: 'purchased' });
    await settle();
    expect(pro.isPro()).toBe(true);
  });
});

describe('the "could not check" message clears with its cause (43ch)', () => {
  test('once the keychain reads again and Apple answers, the message goes', async () => {
    phone().keychainReadFail = true;
    phone().iap.online = false;
    const pro = open();
    void pro.startPro();
    await settle();
    expect(pro._state().error).toBe(CHECK_FAILED);
    phone().keychainReadFail = false;
    phone().iap.online = true;
    appGoes('active');
    await settle();
    expect(pro._state().error).toBeNull();
    expect(pro.isPro()).toBe(false);
  });
});

describe('the Pro file is the authority (43ci)', () => {
  test('a Pro file that exists but cannot be read does not fall back to an older keychain "yes"', async () => {
    putCache(`0 ${9e12}`); // the refund, saved in the file only
    phone().keychain.set('pro', '1 5'); // the keychain write of the refund failed
    phone().failReads = 'pro-cache';
    phone().iap.online = false;
    const pro = open();
    void pro.startPro();
    await settle();
    expect(pro.isPro()).toBe(false);
    expect(pro._state().error).toBe(CHECK_FAILED);
  });

  test('a damaged Pro file is unknown too, and the store answer still unlocks a real purchase', async () => {
    putCache('x\u0000');
    phone().keychain.set('pro', '1 5');
    phone().iap.online = false;
    let pro = open();
    void pro.startPro();
    await settle();
    expect(pro.isPro()).toBe(false);
    phone().iap.online = true;
    phone().iap.owned = true;
    pro = open();
    void pro.startPro();
    await settle();
    expect(pro.isPro()).toBe(true);
  });

  test('no file at all (a reinstall) still uses the keychain', async () => {
    phone().keychain.set('pro', '1 5');
    phone().iap.online = false;
    const pro = open();
    void pro.startPro();
    await settle();
    expect(pro.isPro()).toBe(true);
  });
});
