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

const paid = { ...ownedList[0], id: 'sale' };
const refund = { ...paid, revocationDateIOS: 1 };
test('43hi: closing the sheet and dismissing an error keep the reason until Restore', async () => {
  const { pro } = open();
  await pro.startPro();
  phone().iap.onPurchase?.({ ...paid, purchaseState: 'pending' });
  await pro.refresh();
  pro.clearError();
  expect(pro._state()).toMatchObject({ status: 'waiting', error: expect.any(String) });
  await pro.restore();
  expect(pro._state()).toMatchObject({ status: 'free', error: null });
});

test('43hm: a late failure and pending event cannot release Restore', async () => {
  const { pro, kit } = open();
  let fail!: (e: object) => void;
  kit.purchaseErrorListener = (fn: typeof fail) => { fail = fn; };
  await pro.startPro();
  const sync = held<void>();
  kit.restorePurchases = () => sync.promise;
  const r = pro.restore();
  fail({ code: 'failed' });
  expect(pro._state()).toMatchObject({ busy: true, error: null });
  fail({ code: 'pending' });
  expect(pro._state().busy).toBe(true);
  sync.release();
  await r;
  expect(pro._state().busy).toBe(false);
});

test('43hm: timeout checks Apple and a late error cannot release the next Buy', async () => {
  const { pro, kit } = open();
  let fail!: (e: object) => void;
  kit.purchaseErrorListener = (fn: typeof fail) => { fail = fn; };
  await pro.startPro();
  const ask = jest.fn(async () => []);
  kit.getAvailablePurchases = ask;
  await pro.buy();
  await settle(60001);
  expect(pro._state().busy).toBe(false);
  expect(ask).toHaveBeenCalled();
  await pro.buy();
  fail({ code: 'failed' });
  expect(pro._state().busy).toBe(true);
  await phone().iap.onPurchase?.(paid);
  expect(pro.isPro()).toBe(true);
});

test('43hu: a notice beats an empty check immediately and until a matching refund', async () => {
  const { pro, kit } = open();
  await pro.startPro();
  await pro.buy();
  await pro.refresh();
  let history: object[] = [];
  kit.getAvailablePurchases = async (o: { onlyIncludeActiveItemsIOS: boolean }) => o.onlyIncludeActiveItemsIOS ? [] : history;
  const notice = phone().iap.onPurchase?.(paid);
  expect(pro.isPro()).toBe(true);
  await notice;
  history = [{ ...refund, id: 'old' }];
  await pro.refresh();
  expect(pro.isPro()).toBe(true);
  history = [refund];
  await pro.refresh();
  expect(pro.isPro()).toBe(false);
});

test('43hu: history catches a refund before delivery and synced Restore detects another account', async () => {
  const { pro, kit } = open();
  await pro.startPro();
  kit.getAvailablePurchases = async () => [refund];
  await phone().iap.onPurchase?.(paid);
  expect(pro.isPro()).toBe(false);
  kit.getAvailablePurchases = async () => [];
  await phone().iap.onPurchase?.({ ...paid, id: 'new' });
  await pro.refresh();
  expect(pro.isPro()).toBe(true);
  await expect(pro.restore()).resolves.toBe('none');
  expect(pro.isPro()).toBe(false);
});

test('43hu: a stalled history lookup cannot undo a newer purchase and a live refund ends protection', async () => {
  const { pro, kit } = open();
  await pro.startPro();
  const old = held<object[]>();
  kit.getAvailablePurchases = jest.fn().mockReturnValueOnce(old.promise).mockResolvedValue([]);
  const notice = phone().iap.onPurchase?.(paid);
  const newer = { ...paid, id: 'again' };
  await phone().iap.onPurchase?.(newer);
  old.release([refund]);
  await notice;
  expect(pro.isPro()).toBe(true);
  await phone().iap.onPurchase?.({ ...newer, revocationDateIOS: 5 });
  expect(pro.isPro()).toBe(false);
});

test('43hm: a known stale recovery copy cannot restore access after Apple answered no', async () => {
  phone().iap.owned = true;
  const { pro } = open();
  await pro.startPro();
  await settle();
  phone().iap.owned = false;
  phone().failWrites = 'pro-cache';
  phone().keychainWriteFail = true;
  await pro.refresh();
  await settle();
  phone().iap.online = false;
  await pro.refresh();
  expect(pro.isPro()).toBe(false);
});

test('43hu: a sync before a purchase notice cannot disprove that purchase', async () => {
  const { pro, kit } = open();
  await pro.startPro();
  const active = held<object[]>();
  kit.getAvailablePurchases = jest.fn().mockReturnValueOnce(active.promise).mockResolvedValue([]);
  const restoring = pro.restore();
  await settle(1);
  await phone().iap.onPurchase?.(paid);
  active.release([]);
  await expect(restoring).resolves.toBe('restored');
  expect(pro.isPro()).toBe(true);
});
