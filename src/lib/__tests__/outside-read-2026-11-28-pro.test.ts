/* eslint-disable import/first, @typescript-eslint/no-require-imports -- jest.mock must run before the imports, and a test reopens the app with require() */
// Codex's outside read of 2026-11-28 (APP-CHECKLIST 43fc, 43fd): App Store calls that never answer, or answer late,
// against an in-memory App Store. Each test failed on the code before its fix and passes after.
jest.mock('expo-file-system', () => jest.requireActual('../../../test-support/native-fakes').fsModule());
jest.mock('react-native', () => jest.requireActual('../../../test-support/native-fakes').reactNativeModule());
jest.mock('expo-secure-store', () => jest.requireActual('../../../test-support/native-fakes').secureStoreModule());
jest.mock('expo-iap', () => jest.requireActual('../../../test-support/native-fakes').iapModule());

import { phone, resetPhone } from '../../../test-support/native-fakes';
import { SKU } from '../pro-common';

type Pro = typeof import('../pro.native');
type Kit = Record<string, unknown>;
function open(): { pro: Pro; kit: Kit } {
  jest.resetModules();
  phone().appState = [];
  const pro = require('../pro.native') as Pro;
  return { pro, kit: require('expo-iap') as Kit };
}
const settle = (ms = 2000) => jest.advanceTimersByTimeAsync(ms);
function held<T>() {
  let release!: (v: T) => void;
  const promise = new Promise<T>(r => (release = r));
  return { promise, release };
}
const ownedList = [{ productId: SKU, purchaseState: 'purchased' }];

beforeEach(() => {
  resetPhone();
  jest.useFakeTimers();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

test('a Restore whose sync never answers is given up on after a minute and the buttons work again', async () => {
  const { pro, kit } = open();
  void pro.startPro();
  await settle();
  kit.restorePurchases = () => new Promise(() => {});
  const r = pro.restore();
  await settle();
  expect(pro._state().busy).toBe(true);
  await settle(60_000);
  await expect(r).resolves.toBe('failed');
  expect(pro._state().busy).toBe(false);
});

test('a dropped Restore whose lookup answers late never throws away a newer check\'s "owned"', async () => {
  const { pro, kit } = open();
  void pro.startPro();
  await settle();
  const restoreLookup = held<unknown[]>();
  const newer = held<unknown[]>();
  const queue = [restoreLookup.promise, newer.promise];
  kit.restorePurchases = () => new Promise(r => setTimeout(r, 50_000));
  kit.getAvailablePurchases = () => queue.shift() ?? Promise.resolve(ownedList);
  void pro.restore();
  await settle(51_000); // sync answered; its lookup is waiting
  void pro.refresh(); // a newer check, also waiting
  await settle(10_000); // Restore dropped (60 s from the tap)
  restoreLookup.release([]);
  await settle(10);
  newer.release(ownedList);
  await settle();
  expect(pro.isPro()).toBe(true);
});

test('an older check answering "not owned" never clears an Ask to Buy wait that started after it', async () => {
  const { pro, kit } = open();
  void pro.startPro();
  await settle();
  const older = held<unknown[]>();
  kit.getAvailablePurchases = () => older.promise;
  void pro.refresh();
  await settle(10);
  kit.requestPurchase = async () => { throw Object.assign(new Error('deferred'), { code: 'deferred-payment' }); };
  await pro.buy();
  expect(pro._state().status).toBe('waiting');
  older.release([]);
  await settle();
  expect(pro._state().status).toBe('waiting');
});

test('a paid user whose launch check and Restore both run out of time is asked about again and unlocked', async () => {
  phone().iap.owned = true;
  const { pro, kit } = open();
  const original = kit.getAvailablePurchases as () => Promise<unknown[]>;
  let slow = true;
  kit.getAvailablePurchases = () => (slow ? new Promise(r => setTimeout(() => r(ownedList), 16_000)) : original());
  void pro.startPro();
  await settle(100);
  void pro.restore(); // supersedes the launch check
  await settle(35_000); // both lookups ran past their 15 s limit
  expect(pro.isPro()).toBe(false);
  slow = false;
  await settle(61_000);
  expect(pro.isPro()).toBe(true);
});

test('a price lookup that never answers ends in the retry button, not "getting the price" for good', async () => {
  const { pro, kit } = open();
  kit.fetchProducts = () => new Promise(() => {});
  void pro.startPro();
  await settle(20_000);
  expect(pro._state().product).toBe('failed');
});

// Codex's re-read of the fixes above (2026-11-28): a Restore whose re-check gets no answer must not fall back on its
// own older "not owned" once something newer happened (a purchase, an Ask to Buy wait, a newer check).
test('a purchase approved while Restore waits is never undone by Restore\'s older "none" and a stalled re-check', async () => {
  const { pro, kit } = open();
  void pro.startPro();
  await settle();
  const first = held<unknown[]>();
  const queue: Promise<unknown[]>[] = [first.promise];
  kit.getAvailablePurchases = () => queue.shift() ?? new Promise(() => {});
  const r = pro.restore();
  await settle(10);
  phone().iap.onPurchase?.({ productId: SKU, purchaseState: 'purchased' });
  await settle(10);
  expect(pro.isPro()).toBe(true);
  first.release([]);
  await settle(20_000);
  expect(pro.isPro()).toBe(true);
  await expect(r).resolves.toBe('restored');
});

test('an Ask to Buy wait that starts while Restore waits survives Restore\'s older "none" and a stalled re-check', async () => {
  const { pro, kit } = open();
  void pro.startPro();
  await settle();
  const first = held<unknown[]>();
  const queue: Promise<unknown[]>[] = [first.promise];
  kit.getAvailablePurchases = () => queue.shift() ?? new Promise(() => {});
  void pro.restore();
  await settle(10);
  phone().iap.onPurchase?.({ productId: SKU, purchaseState: 'pending' });
  await settle(10);
  expect(pro._state().status).toBe('waiting');
  first.release([]);
  await settle(20_000);
  expect(pro._state().status).toBe('waiting');
});

test('a newer check\'s "owned" overtaken by Restore\'s stalled re-check still unlocks within a minute or so', async () => {
  const { pro, kit } = open();
  void pro.startPro();
  await settle();
  const first = held<unknown[]>();
  const newer = held<unknown[]>();
  const queue: Promise<unknown[]>[] = [first.promise, newer.promise, new Promise(() => {})];
  kit.getAvailablePurchases = () => queue.shift() ?? Promise.resolve(ownedList);
  void pro.restore();
  await settle(10);
  void pro.refresh();
  await settle(10);
  first.release([]);
  await settle(10);
  newer.release(ownedList);
  await settle(20_000);
  expect(pro.isPro()).toBe(true); // a question that has not answered cannot overtake the owned answer
  await settle(61_000);
  expect(pro.isPro()).toBe(true);
});

test('a Restore that unlocks Pro but whose save outlasts the minute still says "restored"', async () => {
  const { pro, kit } = open();
  void pro.startPro();
  await settle();
  phone().iap.owned = true;
  kit.restorePurchases = () => new Promise(r => setTimeout(r, 55_000));
  phone().keychainStallMs = 30_000;
  const r = pro.restore();
  await settle(70_000);
  await expect(r).resolves.toBe('restored');
  expect(pro.isPro()).toBe(true);
});

// Codex's third read (2026-11-28): the Restore message must match what Apple said, not just whether Pro is on.
test('a Restore that gets no answer while Pro was already on says "couldn\'t check", never "found"', async () => {
  phone().iap.owned = true;
  const { pro, kit } = open();
  void pro.startPro();
  await settle();
  expect(pro.isPro()).toBe(true);
  kit.restorePurchases = () => new Promise(() => {});
  const r = pro.restore();
  await settle(61_000);
  await expect(r).resolves.toBe('failed');
});

test('a purchase approved while Restore saves a refund ends in "Pro is on", not "No purchase found"', async () => {
  phone().iap.owned = true;
  const { pro } = open();
  void pro.startPro();
  await settle();
  phone().iap.owned = false; // refunded
  phone().keychainStallMs = 30_000;
  const r = pro.restore();
  await settle(1000);
  phone().iap.onPurchase?.({ productId: SKU, purchaseState: 'purchased' });
  await settle(20_000);
  expect(pro.isPro()).toBe(true);
  await expect(r).resolves.toBe('restored');
});
