/* eslint-disable import/first, @typescript-eslint/no-require-imports -- restart the module against the same fake phone */
jest.mock('expo-file-system', () => jest.requireActual('../../../test-support/native-fakes').fsModule());
jest.mock('react-native', () => jest.requireActual('../../../test-support/native-fakes').reactNativeModule());
jest.mock('expo-secure-store', () => jest.requireActual('../../../test-support/native-fakes').secureStoreModule());
jest.mock('expo-iap', () => jest.requireActual('../../../test-support/native-fakes').iapModule());

import { appGoes, phone, resetPhone } from '../../../test-support/native-fakes';
import { SKU } from '../pro-common';

const purchased = { productId: SKU, purchaseState: 'purchased' };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
function open() {
  jest.resetModules();
  phone().appState = [];
  return {
    pro: require('../pro.native') as typeof import('../pro.native'),
    kit: require('expo-iap') as {
      fetchProducts: () => Promise<{ id: string; displayPrice: string }[]>;
      getAvailablePurchases: () => Promise<unknown[]>;
      finishTransaction: () => Promise<void>;
      requestPurchase: () => Promise<void>;
      restorePurchases: () => Promise<void>;
    },
  };
}
const tick = (ms = 0) => jest.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  resetPhone();
  jest.useFakeTimers();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => jest.useRealTimers());

test('a new price lookup immediately takes the old price out of use', async () => {
  const { pro, kit } = open();
  await pro.startPro();
  const next = deferred<{ id: string; displayPrice: string }[]>();
  kit.fetchProducts = () => next.promise;
  const price = pro.loadPrice();
  expect(pro._state()).toMatchObject({ price: null, product: 'loading' });
  next.resolve([{ id: SKU, displayPrice: '$6.99' }]);
  await price;
  expect(pro._state()).toMatchObject({ price: '$6.99', product: 'ready' });
});

test('only the newest price response lands and a refusal leaves no price', async () => {
  const { pro, kit } = open();
  await pro.startPro();
  const old = deferred<{ id: string; displayPrice: string }[]>();
  kit.fetchProducts = () => old.promise;
  const earlier = pro.loadPrice();
  await tick();
  kit.fetchProducts = async () => { throw new Error('offline'); };
  await pro.loadPrice();
  old.resolve([{ id: SKU, displayPrice: '$5.99' }]);
  await earlier;
  expect(pro._state()).toMatchObject({ price: null, product: 'failed' });
});

test('a stale buy handler waits for a price and retries a failed fetch without purchasing', async () => {
  const { pro, kit } = open();
  await pro.startPro();
  const pending = deferred<{ id: string; displayPrice: string }[]>();
  kit.fetchProducts = jest.fn(() => pending.promise);
  kit.requestPurchase = jest.fn(async () => {});
  const load = pro.loadPrice();
  await tick();
  await pro.buy();
  expect(kit.requestPurchase).not.toHaveBeenCalled();
  pending.resolve([]);
  await load;
  await pro.buy();
  expect(kit.fetchProducts).toHaveBeenCalledTimes(2);
  expect(kit.requestPurchase).not.toHaveBeenCalled();
});

test('a live purchase whose two saves fail is not finished', async () => {
  const { pro, kit } = open();
  await pro.startPro();
  kit.finishTransaction = jest.fn(async () => {});
  phone().failWrites = 'pro-cache';
  phone().keychainWriteFail = true;
  void phone().iap.onPurchase!(purchased);
  await tick(2000);
  expect(pro.isPro()).toBe(true);
  expect(kit.finishTransaction).not.toHaveBeenCalled();
});

test('a purchase found in the store is finished only after one copy is stored', async () => {
  const { pro, kit } = open();
  const seen: (string | undefined)[] = [];
  kit.finishTransaction = jest.fn(async () => { seen.push(phone().keychain.get('pro')); });
  phone().failWrites = 'pro-cache';
  phone().iap.owned = true;
  await pro.startPro();
  await tick();
  expect(seen).toEqual([expect.stringMatching(/^1 \d+$/)]);
});

test('a hung newer lookup does not discard an older owned answer', async () => {
  const { pro, kit } = open();
  await pro.startPro();
  const earlier = deferred<unknown[]>();
  kit.getAvailablePurchases = jest.fn().mockReturnValueOnce(earlier.promise).mockReturnValue(new Promise(() => {}));
  void pro.refresh();
  await tick();
  void pro.refresh();
  await tick();
  earlier.resolve([purchased]);
  await tick();
  expect(pro.isPro()).toBe(true);
});

test('a negative answer overwrites a possibly owned copy the app could not read', async () => {
  phone().keychain.set('pro', '1');
  phone().keychainReadFail = true;
  let { pro } = open();
  void pro.startPro();
  await tick(2000);
  expect(phone().keychain.get('pro')).toMatch(/^0 \d+$/);
  phone().keychainReadFail = false;
  phone().iap.online = false;
  ({ pro } = open());
  void pro.startPro();
  await tick(2000);
  expect(pro.isPro()).toBe(false);
});

test('an older owned answer cannot bring Pro back after a newer refund', async () => {
  const { pro, kit } = open();
  phone().iap.owned = true;
  await pro.startPro();
  const earlier = deferred<unknown[]>();
  kit.getAvailablePurchases = jest.fn().mockReturnValueOnce(earlier.promise).mockResolvedValue([]);
  void pro.refresh();
  await tick();
  await pro.refresh();
  earlier.resolve([purchased]);
  await tick();
  expect(pro.isPro()).toBe(false);
});

test('a live purchase unlocks when Apple cannot answer another ownership check', async () => {
  const { pro, kit } = open();
  await pro.startPro();
  kit.getAvailablePurchases = async () => { throw new Error('offline'); };
  appGoes('active');
  void phone().iap.onPurchase!(purchased);
  await tick();
  expect(pro.isPro()).toBe(true);
});
