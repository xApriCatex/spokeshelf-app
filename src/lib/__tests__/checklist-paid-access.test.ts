/* eslint-disable import/first, @typescript-eslint/no-require-imports -- restart the module against the same fake phone */
jest.mock('expo-file-system', () => jest.requireActual('../../../test-support/native-fakes').fsModule());
jest.mock('react-native', () => jest.requireActual('../../../test-support/native-fakes').reactNativeModule());
const mockSetItem = jest.fn();
jest.mock('expo-secure-store', () => ({
  ...jest.requireActual('../../../test-support/native-fakes').secureStoreModule(),
  setItemAsync: (...args: unknown[]) => mockSetItem(...args),
}));
jest.mock('expo-iap', () => jest.requireActual('../../../test-support/native-fakes').iapModule());

import { appGoes, phone, resetPhone, ROOT, secureStoreModule } from '../../../test-support/native-fakes';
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
const cache = `${ROOT}/Library/Application Support/pro-cache`;
const putCopy = (path: string, value: string) => {
  phone().files.set(path, { bytes: new TextEncoder().encode(value), mtime: ++phone().clock });
};
const readCopy = (path: string) => {
  const bytes = phone().files.get(path)?.bytes;
  return bytes && new TextDecoder().decode(bytes);
};

beforeEach(() => {
  resetPhone();
  mockSetItem.mockReset().mockImplementation(secureStoreModule().setItemAsync);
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

// 43bu as amended by 43gm (2026-12-17; 1.0 behaved this way too): a "0" written while the keychain could not be read
// would outrank a buyer's "1" there at every later offline launch. Free is shown; the refund is recorded once it reads.
test('a negative answer is not written over a copy the app could not read, and is once it reads', async () => {
  phone().keychain.set('pro', '1');
  phone().keychainReadFail = true;
  let { pro } = open();
  void pro.startPro();
  await tick(2000);
  expect(pro.isPro()).toBe(false);
  expect(phone().keychain.get('pro')).toBe('1');
  phone().keychainReadFail = false;
  ({ pro } = open());
  void pro.startPro();
  await tick(2000);
  expect(pro.isPro()).toBe(false);
  expect(phone().keychain.get('pro')).toMatch(/^0 \d+$/);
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
  await pro.buy();
  await pro.refresh(); // newer negative answer, so the purchase event will recheck it
  kit.getAvailablePurchases = async () => { throw new Error('offline'); };
  appGoes('active');
  void phone().iap.onPurchase!(purchased);
  await tick();
  expect(pro.isPro()).toBe(true);
});

test('a timed-out file swap serializes behind the raw move and eventually saves the refund', async () => {
  const { pro } = open();
  await pro.startPro();
  const { File } = require('expo-file-system') as { File: typeof import('../../../test-support/native-fakes').FakeFile };
  const original = File.prototype.move;
  const resume = deferred<void>();
  const moves = jest.spyOn(File.prototype, 'move').mockImplementationOnce(async function (this: InstanceType<typeof File>, ...args) {
    await resume.promise;
    await original.apply(this, args);
  }).mockImplementation(original);
  phone().keychainWriteFail = true;
  void phone().iap.onPurchase!(purchased);
  await tick(7000);
  phone().iap.owned = true;
  phone().iap.revoked = true;
  await pro.refresh();
  await tick(2000);
  expect(moves).toHaveBeenCalledTimes(1);
  resume.resolve();
  await tick(2000);
  expect(readCopy(cache)).toMatch(/^0 \d+$/);
});

test('an empty main cache recovers the previous good file offline', async () => {
  phone().iap.online = false;
  putCopy(cache, '');
  putCopy(`${cache}-backup`, '1 12');
  const { pro } = open();
  await pro.startPro();
  expect(pro.isPro()).toBe(true);
});

test('refusing a repair write leaves the good backup and damaged bytes readable', async () => {
  putCopy(cache, '');
  putCopy(`${cache}-backup`, '1 12');
  const { pro } = open();
  const { File } = require('expo-file-system') as { File: typeof import('../../../test-support/native-fakes').FakeFile };
  const original = File.prototype.move;
  jest.spyOn(File.prototype, 'move').mockImplementation(function (this: InstanceType<typeof File>, ...args) {
    if (this.uri.endsWith('.tmp')) return Promise.reject(new Error('rename refused'));
    return original.apply(this, args);
  });
  await pro.startPro();
  await tick();
  expect(readCopy(`${cache}-backup`)).toBe('1 12');
  expect([...phone().files.keys()].filter(p => p.includes('.unreadable-')).map(readCopy)).toContain('');
});

test.each(['temporary write', 'preservation move', 'main replacement', 'recovery update'] as const)(
  'the good cache survives failure at the %s step',
  async step => {
    phone().iap.online = false;
    phone().keychainWriteFail = true;
    putCopy(cache, '');
    putCopy(`${cache}-backup`, '1 12');
    const { pro } = open();
    const { File } = require('expo-file-system') as { File: typeof import('../../../test-support/native-fakes').FakeFile };
    const move = File.prototype.move;
    if (step === 'temporary write') phone().failWrites = 'pro-cache';
    if (step === 'preservation move' || step === 'main replacement') {
      jest.spyOn(File.prototype, 'move').mockImplementation(function (this: InstanceType<typeof File>, ...args) {
        const temporary = this.uri.endsWith('.tmp');
        if (temporary === (step === 'main replacement')) return Promise.reject(new Error(step));
        return move.apply(this, args);
      });
    }
    if (step === 'recovery update') {
      jest.spyOn(File.prototype, 'copy').mockImplementation(async () => {
        // Simulate a native overwrite that removes its destination before reporting the failure.
        phone().files.delete(`${cache}-backup`);
        throw new Error(step);
      });
      // The next authoritative decision must update both file slots.
      phone().iap.online = true;
      phone().iap.owned = true;
      putCopy(`${cache}-backup`, '0 12');
    }
    await pro.startPro();
    await tick(2000);
    expect([readCopy(cache), readCopy(`${cache}-backup`)].some(value => /^1 \d+$/.test(value ?? ''))).toBe(true);
    expect(pro.isPro()).toBe(true);
  },
);

test('repair keeps the bytes of both damaged cache files', async () => {
  phone().iap.owned = true; // an answer to save over them (a "not owned" is not saved over unread copies, 43gm)
  putCopy(cache, 'torn main');
  putCopy(`${cache}-backup`, 'torn backup');
  const { pro } = open();
  await pro.startPro();
  await tick();
  const saved = [...phone().files.keys()].filter(p => p.includes('.unreadable-')).map(readCopy);
  expect(saved).toEqual(expect.arrayContaining(['torn main', 'torn backup']));
});

test('repair of a missing recovery copy does not leave a staged main file', async () => {
  phone().iap.online = false;
  putCopy(cache, '1 12');
  const { pro } = open();
  await pro.startPro();
  await tick();
  expect(readCopy(`${cache}-backup`)).toBe('1 12');
  expect([...phone().files.keys()].filter(p => p.endsWith('.tmp'))).toEqual([]);
});

test('a legacy keychain answer is rewritten with the time of the migration', async () => {
  phone().keychain.set('pro', '1');
  phone().iap.online = false;
  const { pro } = open();
  const now = Date.now();
  await pro.startPro();
  await tick();
  expect(phone().keychain.get('pro')).toBe(`1 ${now}`);
});

test('a timed-out older keychain write cannot land after a newer decision', async () => {
  open();
  const { writeSecret } = require('../secret.native') as typeof import('../secret.native');
  const old = deferred<void>();
  const write = secureStoreModule().setItemAsync;
  mockSetItem.mockImplementationOnce(async (key: string, value: string) => { await old.promise; await write(key, value); });
  void writeSecret('pro', '1 1');
  await tick(7000);
  void writeSecret('pro', '0 2');
  await tick();
  expect(mockSetItem).toHaveBeenCalledTimes(1);
  old.resolve();
  await tick();
  expect(phone().keychain.get('pro')).toBe('0 2');
});

test('a late purchase prompt event is checked again after a newer negative store reading', async () => {
  const { pro, kit } = open();
  await pro.startPro();
  await pro.buy();
  kit.getAvailablePurchases = jest.fn().mockResolvedValue([]);
  await pro.refresh();
  await phone().iap.onPurchase!(purchased);
  expect(kit.getAvailablePurchases).toHaveBeenCalledTimes(2);
  expect(kit.getAvailablePurchases).toHaveBeenLastCalledWith({ onlyIncludeActiveItemsIOS: false });
  expect(pro.isPro()).toBe(true);
});

test('a price change during the buy handoff stops the native purchase sheet', async () => {
  const { pro, kit } = open();
  await pro.startPro();
  kit.requestPurchase = jest.fn(async () => {});
  const buy = pro.buy();
  void pro.loadPrice();
  await buy;
  expect(kit.requestPurchase).not.toHaveBeenCalled();
});

test('a stalled preservation job shows the save warning after three seconds', async () => {
  phone().iap.owned = true; // an answer to save (a "not owned" is not saved over the unread copy, 43gm)
  phone().keychainWriteFail = true;
  putCopy(cache, 'broken primary');
  const { pro } = open();
  const { File } = require('expo-file-system') as { File: typeof import('../../../test-support/native-fakes').FakeFile };
  const resume = deferred<void>();
  jest.spyOn(File.prototype, 'move').mockImplementationOnce(() => resume.promise);
  void pro.startPro();
  await tick(2500);
  expect(pro._state().cacheWarning).toBeFalsy();
  await tick(2000);
  expect(pro._state().cacheWarning).toBe(true);
});

test('saving a refund updates the recovery copy as well', async () => {
  phone().iap.owned = true;
  const { pro } = open();
  await pro.startPro();
  await tick();
  phone().iap.owned = false;
  await pro.refresh();
  await tick();
  expect(readCopy(`${cache}-backup`)).toMatch(/^0 \d+$/);
});

test('the save warning keeps the original clock across a newer decision and clears on recovery', async () => {
  const { pro, kit } = open();
  await pro.startPro();
  phone().holdWrites = 'pro-cache';
  phone().keychainWriteFail = true;
  void phone().iap.onPurchase!(purchased);
  await tick(2400);
  kit.getAvailablePurchases = async () => [];
  await pro.refresh();
  await tick(700);
  expect(pro._state().cacheWarning).toBe(true);
  phone().holdWrites = null;
  phone().keychainWriteFail = false;
  await tick(3500);
  await pro.retryProSave();
  expect(pro._state().cacheWarning).toBe(false);
});

test('Try again while a save is still failing schedules a second attempt', async () => {
  const { pro } = open();
  await pro.startPro();
  const { File } = require('expo-file-system') as { File: typeof import('../../../test-support/native-fakes').FakeFile };
  const original = File.prototype.write;
  const held = deferred<void>();
  phone().keychainWriteFail = true;
  const writes = jest.spyOn(File.prototype, 'write').mockImplementationOnce(async () => {
    await held.promise;
    throw new Error('first write failed');
  }).mockImplementation(original);
  void phone().iap.onPurchase!(purchased);
  await tick(3200);
  expect(pro._state().cacheWarning).toBe(true);
  const retry = pro.retryProSave();
  phone().keychainWriteFail = false;
  held.resolve();
  await retry;
  expect(writes).toHaveBeenCalledTimes(2);
  expect(pro._state().cacheWarning).toBe(false);
});

test('an earlier ownership answer cannot win over a newer successful answer in seeded interleavings', async () => {
  let random = 0x7173;
  for (let run = 0; run < 12; run++) {
    resetPhone();
    const { pro, kit } = open();
    await pro.startPro();
    const replies = [deferred<unknown[]>(), deferred<unknown[]>(), deferred<unknown[]>()];
    kit.getAvailablePurchases = jest.fn()
      .mockReturnValueOnce(replies[0].promise)
      .mockReturnValueOnce(replies[1].promise)
      .mockReturnValueOnce(replies[2].promise);
    for (let i = 0; i < replies.length; i++) { void pro.refresh(); await tick(); }
    const order = [0, 1, 2];
    for (let i = order.length - 1; i > 0; i--) {
      random = (Math.imul(1664525, random) + 1013904223) >>> 0;
      const j = (random >>> 8) % (i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    // An answer counts unless a newer one already counted; a "not owned" also waits out any newer question still
    // asking (43gm, as in 1.0): only if none is left does it switch Pro off.
    let counted = -1;
    let pro_ = pro.isPro();
    const pending = new Set([0, 1, 2]);
    for (const i of order) {
      replies[i].resolve(i === 1 ? [] : [purchased]);
      pending.delete(i);
      await tick();
      const owned = i !== 1;
      if (i > counted && (owned || ![...pending].some(j => j > i))) { counted = i; pro_ = owned; }
      expect(pro.isPro()).toBe(pro_);
    }
  }
}, 30_000); // twelve restarts: slow on a busy PC, not stuck

// Claude check of the Codex pass, 2026-12-02: an unreadable spare copy is possibly "bought" (43bu).
test('43gm: a store "not owned" is not written over an unreadable spare copy that may say bought', async () => {
  putCopy(`${cache}-backup`, '1 garbled');
  const { pro } = open();
  await pro.startPro();
  await tick(2000);
  expect(pro.isPro()).toBe(false);
  expect(readCopy(`${cache}-backup`)).toBe('1 garbled');
});

// ---- Codex read of the 1.0.1 update (2026-12-17) ----
test('Codex 1.0.1: an older check that says "not owned" while Restore is syncing does not take Pro away', async () => {
  phone().iap.owned = true;
  const { pro, kit } = open();
  await pro.startPro();
  await tick();
  expect(pro.isPro()).toBe(true);
  const older = deferred<unknown[]>();
  const sync = deferred<void>();
  kit.getAvailablePurchases = jest.fn().mockReturnValueOnce(older.promise).mockResolvedValue([purchased]);
  kit.restorePurchases = jest.fn(() => sync.promise);
  void pro.refresh();
  await tick();
  const result = pro.restore();
  await tick();
  older.resolve([]); // the older check's answer lands while Apple is still syncing the Restore
  await tick();
  expect(pro.isPro()).toBe(true);
  sync.resolve();
  await expect(result).resolves.toBe('restored');
  expect(pro.isPro()).toBe(true);
});

test('Codex 1.0.1: a "not owned" is not written while the keychain is unreadable, even when the recovery copy answered', async () => {
  putCopy(`${cache}-backup`, '1 5');
  phone().keychain.set('pro', '1 5');
  phone().keychainReadFail = true;
  const { pro } = open();
  void pro.startPro();
  await tick(2000);
  expect(pro.isPro()).toBe(false); // Apple's answer is shown
  expect(readCopy(`${cache}-backup`)).toBe('1 5'); // but not recorded over the purchase
  expect(readCopy(cache)).toMatch(/^1 /);
  phone().keychainReadFail = false;
  void pro.refresh(); // the keychain reads: the purchase turns up, Apple is asked again and still says "not owned"
  await tick(2000);
  expect(pro.isPro()).toBe(false);
  expect(readCopy(cache)).toMatch(/^0 \d+$/);
  expect(phone().keychain.get('pro')).toMatch(/^0 \d+$/);
});

test('Codex 1.0.1: a 1.0 purchase that turns up once the keychain reads unlocks when Apple cannot be asked', async () => {
  phone().keychain.set('pro', '1 5');
  phone().keychainReadFail = true;
  const { pro } = open();
  void pro.startPro();
  await tick(2000);
  expect(pro.isPro()).toBe(false); // one "not owned" while the keychain could not be read: shown, not recorded
  phone().keychainReadFail = false;
  phone().iap.online = false;
  void pro.refresh();
  await tick(2000);
  expect(pro.isPro()).toBe(true);
  expect(phone().keychain.get('pro')).toBe('1 5');
});

test('Codex 1.0.1: Restore for a buyer does not wait on a stalled finishTransaction', async () => {
  phone().iap.owned = true;
  const { pro, kit } = open();
  await pro.startPro();
  await tick();
  kit.finishTransaction = jest.fn(() => new Promise<void>(() => {}));
  const result = pro.restore();
  let got: string | null = null;
  void result.then(r => { got = r; });
  await tick(100);
  expect(got).toBe('restored');
});
