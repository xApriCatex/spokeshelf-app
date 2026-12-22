/* eslint-disable import/first, @typescript-eslint/no-require-imports -- jest.mock must run before the imports, and a test reopens the app with require() */
// The checklist rule sweep of 2026-11-25 (APP-CHECKLIST 43ce, 43de, 43dh): the phone-side pickers, the restore's
// player step and the cover tidy-up, run on the app's own .native.ts files against in-memory stand-ins for the phone.
// Each test failed on the code before its fix and passes after.
jest.mock('expo-file-system', () => jest.requireActual('../../../test-support/native-fakes').fsModule());
jest.mock('expo-audio', () => jest.requireActual('../../../test-support/native-fakes').audioModule());
jest.mock('react-native', () => jest.requireActual('../../../test-support/native-fakes').reactNativeModule());
jest.mock('expo', () => ({ requireOptionalNativeModule: () => null }));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn(async () => undefined) }));
const mockPick = jest.fn();
jest.mock('expo-document-picker', () => ({ getDocumentAsync: (o: unknown) => mockPick(o) }));
jest.mock('../db', () => jest.requireActual('../../../test-support/native-fakes').dbModule());
jest.mock('../pro', () => jest.requireActual('../../../test-support/native-fakes').proModule());
jest.mock('../tags', () => ({ readTags: (h: { __bytes?: Uint8Array }, name: string) => jest.requireActual('../../../test-support/native-fakes').fakeReadTags(h, name) }));

import { flush, phone, putFile, resetPhone, ROOT, type FakePlayer } from '../../../test-support/native-fakes';

type Store = typeof import('../store');
type Importer = typeof import('../importer.native');
type Player = typeof import('../player.native');
type Share = typeof import('../share.native');

function open() {
  jest.resetModules();
  phone().appState = [];
  phone().players = [];
  return {
    S: require('../store') as Store,
    I: require('../importer.native') as Importer,
    P: require('../player.native') as Player,
    Sh: require('../share.native') as Share,
  };
}
const player = (): FakePlayer => phone().players[phone().players.length - 1];
/** A promise the test settles by hand (a picker still open). */
function later<T>() {
  let resolve!: (v: T) => void; let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  resetPhone();
  mockPick.mockReset();
  jest.useFakeTimers({ now: new Date(2026, 10, 25, 12, 0) });
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

describe('the backup picker ends on every outcome (43ce)', () => {
  test('a second tap while the picker is open does not open another one', async () => {
    const { Sh } = open();
    const first = later<unknown>();
    mockPick.mockReturnValueOnce(first.promise);
    const a = Sh.pickText();
    await expect(Sh.pickText()).resolves.toBeNull();
    expect(mockPick).toHaveBeenCalledTimes(1);
    first.resolve({ canceled: true, assets: null });
    await expect(a).resolves.toBeNull();
  });

  test('a file that cannot be read gets a plain refusal, and the picker opens again afterwards', async () => {
    const { Sh } = open();
    const uri = `${ROOT}/Caches/picked.json`;
    phone().files.set(uri, { bytes: new TextEncoder().encode('{}'), mtime: 1 });
    phone().failReads = 'picked.json';
    mockPick.mockResolvedValueOnce({ canceled: false, assets: [{ uri }] });
    await expect(Sh.pickText()).rejects.toThrow(/couldn't read that file/);
    mockPick.mockRejectedValueOnce(new Error('ERR_PICKER_INTERNAL 0x1f'));
    await expect(Sh.pickText()).rejects.toThrow(/couldn't open/);
    mockPick.mockResolvedValueOnce({ canceled: true, assets: null });
    await expect(Sh.pickText()).resolves.toBeNull();
    expect(mockPick).toHaveBeenCalledTimes(3);
  });
});

describe('the Files picker for books (43ce)', () => {
  test('a second tap while it is open does not open another, and a failure releases it', async () => {
    const { I } = open();
    const first = later<{ uri: string }[]>();
    const native = { pickFileAsync: jest.fn().mockReturnValueOnce(first.promise) };
    const a = I.pickAudio(native);
    await expect(I.pickAudio(native)).resolves.toBeNull();
    expect(native.pickFileAsync).toHaveBeenCalledTimes(1);
    first.reject(new Error('picker broke'));
    await expect(a).rejects.toThrow(I.PICKER_FAILED);
    native.pickFileAsync.mockResolvedValueOnce([]);
    await expect(I.pickAudio(native)).resolves.toBeNull();
    expect(native.pickFileAsync).toHaveBeenCalledTimes(2);
  });
});

describe('a restore that was saved is never reported as failed (43de)', () => {
  test('the player step after the restore cannot throw', async () => {
    const { S, I, P } = open();
    putFile('Dune/01.mp3', { title: 'Dune One', album: 'Dune', duration: 300 });
    await I.scan();
    await P.startPlayer();
    P.openBook(S.getBooks()[0].key);
    player().loaded(300);
    await flush();
    player().pause = () => { throw new Error('player gone'); };
    expect(() => P.afterRestore()).not.toThrow();
  });

  test('a file the player refuses to load shows as failed', async () => {
    const { S, I, P } = open();
    putFile('Dune/01.mp3', { title: 'Dune One', album: 'Dune', duration: 300 });
    putFile('Emma.m4b', { title: 'Emma', album: 'Emma', duration: 300 });
    await I.scan();
    await P.startPlayer();
    const [dune, emma] = [S.getBooks().find(b => b.title === 'Dune')!, S.getBooks().find(b => b.title === 'Emma')!];
    P.openBook(dune.key);
    player().replace = () => { throw new Error('cannot load'); };
    P.openBook(emma.key);
    expect(P.getNow().failed).toBe(true);
  });
});

describe('the cover tidy-up (43dh)', () => {
  const COVER = `${ROOT}/Library/Application Support/covers/old.jpg`;
  const putCover = () => {
    for (const d of [`${ROOT}/Library`, `${ROOT}/Library/Application Support`, `${ROOT}/Library/Application Support/covers`]) phone().dirs.add(d);
    phone().files.set(COVER, { bytes: new Uint8Array([1]), mtime: 1 });
  };

  test('skips the whole sweep, and says so, when a saved row could not be read', () => {
    putCover();
    phone().db.problem = 1; // a row that may be the one using this cover
    const { I } = open();
    I.tidyCovers();
    expect(phone().files.has(COVER)).toBe(true);
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/skipped/));
  });

  test('with every row read, an unused cover still goes', () => {
    putCover();
    const { I } = open();
    I.tidyCovers();
    expect(phone().files.has(COVER)).toBe(false);
  });
});

test('43hk: giving up releases Files and discards late book and backup copies', async () => {
  const { I, Sh } = open();
  const picker = require('../file-wait');
  const first = later<{ uri: string }>();
  const uri = ROOT + '/tmp/Inbox/book.mp3';
  phone().files.set(uri, { bytes: new Uint8Array(1), mtime: 1 });
  const a = I.pickAudio({ pickFileAsync: () => first.promise });
  expect(picker.waitingForFile()).toBe(true);
  picker.cancelFileWait();
  await expect(a).resolves.toBeNull();
  const second = later<unknown>();
  mockPick.mockReturnValueOnce(second.promise);
  const b = Sh.pickText();
  first.resolve({ uri });
  await flush();
  expect(phone().files.has(uri)).toBe(false);
  expect(picker.waitingForFile()).toBe(true);
  picker.cancelFileWait();
  const backup = ROOT + '/Caches/old.json';
  phone().files.set(backup, { bytes: new Uint8Array(1), mtime: 1 });
  second.resolve({ canceled: false, assets: [{ uri: backup }] });
  await expect(b).resolves.toBeNull();
  await flush();
  expect(phone().files.has(backup)).toBe(false);
});

test('43hk: cancelling a stalled copy lets the next book through and removes only the late copy', async () => {
  const { I } = open();
  const { File } = require('expo-file-system') as { File: typeof import('../../../test-support/native-fakes').FakeFile };
  const pending = later<void>();
  const copy = File.prototype.copy;
  const spy = jest.spyOn(File.prototype, 'copy').mockImplementationOnce(async function (this: InstanceType<typeof File>, dest) {
    await pending.promise;
    await copy.call(this, dest);
  });
  const pick = (name: string) => {
    const uri = ROOT + '/tmp/Inbox/' + name;
    phone().files.set(uri, { bytes: new TextEncoder().encode('{}'), mtime: 1 });
    phone().picked = [uri];
  };
  pick('late.mp3');
  const first = I.importFromFiles();
  await flush(40);
  expect(spy).toHaveBeenCalled();
  require('../file-wait').cancelFileWait();
  expect((await first).added).toBe(0);
  pick('new.mp3');
  expect((await I.importFromFiles()).added).toBe(1);
  pending.resolve();
  await flush(40);
  expect([...phone().files.keys()].some(k => k.endsWith('/late.mp3'))).toBe(false);
  expect([...phone().files.keys()].some(k => k.endsWith('/new.mp3'))).toBe(true);
});
