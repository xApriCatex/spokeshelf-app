/* eslint-disable import/first, @typescript-eslint/no-require-imports -- each version is loaded fresh on the same fake phone */
// Update proof for 1.0.1 (APP-CHECKLIST 43ez, 43gp): someone who bought Pro on the live 1.0 (build 4) still has Pro after
// the App Store updates them to this version. The 1.0 purchase code is copied word for word from the live build's commit
// (8ce8b335) into fixtures/v1.0; it runs first on the shared fake phone (keychain, Application Support, App Store), then
// this version's code opens what it left. The simulator cannot buy, so this is the purchase half of the upgrade run.
jest.mock('expo-file-system', () => jest.requireActual('../../../test-support/native-fakes').fsModule());
jest.mock('react-native', () => jest.requireActual('../../../test-support/native-fakes').reactNativeModule());
jest.mock('expo-secure-store', () => jest.requireActual('../../../test-support/native-fakes').secureStoreModule());
jest.mock('expo-iap', () => jest.requireActual('../../../test-support/native-fakes').iapModule());

import { phone, resetPhone, ROOT } from '../../../test-support/native-fakes';

type Pro = typeof import('../pro.native');
const OLD = './fixtures/v1.0/pro.native';
const NEW = '../pro.native';
function open(path: string): Pro {
  jest.resetModules();
  phone().appState = [];
  return require(path) as Pro;
}
const tick = (ms = 0) => jest.advanceTimersByTimeAsync(ms);
const cache = `${ROOT}/Library/Application Support/pro-cache`;
const readCopy = (path: string) => {
  const bytes = phone().files.get(path)?.bytes;
  return bytes && new TextDecoder().decode(bytes);
};

/** A person on 1.0 whose launch check found their Pro purchase, and 1.0 remembered it. */
async function boughtOn10() {
  phone().iap.owned = true;
  const old = open(OLD);
  await old.startPro();
  await tick(2000);
  expect(old.isPro()).toBe(true);
}

beforeEach(() => {
  resetPhone();
  jest.useFakeTimers();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

describe('Pro bought on 1.0 is still on after the update to 1.0.1', () => {
  it('1.0 left the purchase where the new version reads it', async () => {
    await boughtOn10();
    expect(phone().keychain.get('pro')).toMatch(/^1( \d+)?$/);
    expect(readCopy(cache)).toMatch(/^1( \d+)?$/);
  });

  it.each([['the App Store still says owned', true], ['no signal', false]])('%s: Pro is on', async (_, online) => {
    await boughtOn10();
    phone().iap.online = online;
    const pro = open(NEW);
    await pro.startPro();
    await tick(2000);
    expect(pro.isPro()).toBe(true);
  });

  it('the App Store never answers: Pro is on before it gives up, and stays on', async () => {
    await boughtOn10();
    phone().iap.stallMs = 10 * 60_000;
    const pro = open(NEW);
    void pro.startPro();
    await tick(100);
    expect(pro.isPro()).toBe(true);
    await tick(120_000);
    expect(pro.isPro()).toBe(true);
  });

  it('only the keychain copy survived (the file is gone): Pro is on offline', async () => {
    await boughtOn10();
    phone().files.delete(cache);
    phone().iap.online = false;
    const pro = open(NEW);
    await pro.startPro();
    await tick(2000);
    expect(pro.isPro()).toBe(true);
  });

  it('after the update saves again, a later offline restart still has Pro', async () => {
    await boughtOn10();
    await open(NEW).startPro();
    await tick(2000);
    phone().iap.online = false;
    const again = open(NEW);
    await again.startPro();
    await tick(2000);
    expect(again.isPro()).toBe(true);
  });

  // 43gm: the keychain holding the 1.0 purchase can't be read at the first launch after the update (the file copy is gone
  // too) and the App Store says "not owned" once: no "0" may be written over it.
  it('a locked keychain plus one "not owned" answer never overwrites the 1.0 purchase', async () => {
    await boughtOn10();
    phone().files.delete(cache);
    const paid = phone().keychain.get('pro');
    phone().keychainReadFail = true;
    phone().iap.owned = false;
    const pro = open(NEW);
    void pro.startPro();
    await tick(5000);
    expect(pro.isPro()).toBe(false);
    expect(phone().keychain.get('pro')).toBe(paid);
    expect(readCopy(cache) ?? null).toBeNull();
    phone().keychainReadFail = false;
    phone().iap.online = false;
    const again = open(NEW);
    await again.startPro();
    await tick(2000);
    expect(again.isPro()).toBe(true);
  });

  it('someone who never bought on 1.0 stays free after the update', async () => {
    await open(OLD).startPro();
    await tick(2000);
    phone().iap.online = false;
    const pro = open(NEW);
    await pro.startPro();
    await tick(2000);
    expect(pro.isPro()).toBe(false);
  });

  it('a refund 1.0 recorded stays off after the update', async () => {
    await boughtOn10();
    phone().iap.owned = false;
    await open(OLD).startPro();
    await tick(2000);
    expect(phone().keychain.get('pro')).toMatch(/^0/);
    phone().iap.online = false;
    const pro = open(NEW);
    await pro.startPro();
    await tick(2000);
    expect(pro.isPro()).toBe(false);
  });
});
