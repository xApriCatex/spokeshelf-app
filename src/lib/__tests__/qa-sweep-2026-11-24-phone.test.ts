/* eslint-disable import/first, @typescript-eslint/no-require-imports -- jest.mock must run before the imports, and a test reopens the app with require() */
// The QA sweep of 2026-11-24 (reports/qa-sweep-2026-11-24-spokeshelf.md): the findings in the phone-side code, run on
// the app's own .native.ts files against in-memory stand-ins for the phone (test-support/native-fakes.ts). Each test
// failed on the code before the fixes and passes after.
jest.mock('expo-file-system', () => jest.requireActual('../../../test-support/native-fakes').fsModule());
jest.mock('expo-audio', () => jest.requireActual('../../../test-support/native-fakes').audioModule());
jest.mock('react-native', () => jest.requireActual('../../../test-support/native-fakes').reactNativeModule());
jest.mock('expo', () => ({ requireOptionalNativeModule: () => null }));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn(async () => undefined) }));
jest.mock('expo-document-picker', () => ({}));
jest.mock('../db', () => jest.requireActual('../../../test-support/native-fakes').dbModule());
jest.mock('../pro', () => jest.requireActual('../../../test-support/native-fakes').proModule());
jest.mock('../tags', () => ({ readTags: (h: { __bytes?: Uint8Array }, name: string) => jest.requireActual('../../../test-support/native-fakes').fakeReadTags(h, name) }));

import { appGoes, DOCS, flush, hasFile, phone, putFile, putOutside, renameFile, resetPhone, ROOT, type FakePlayer } from '../../../test-support/native-fakes';

type Store = typeof import('../store');
type Importer = typeof import('../importer.native');
type Player = typeof import('../player.native');

/** Opens the app (again) on the same phone: fresh modules, the phone's files and saved library kept. */
function open() {
  jest.resetModules();
  phone().appState = [];
  phone().players = [];
  return {
    S: require('../store') as Store,
    I: require('../importer.native') as Importer,
    P: require('../player.native') as Player,
  };
}
const stored = () => [...phone().db.progress.values()] as unknown as { part: string; at: number; finished: boolean; updatedAt: number }[];
const player = (): FakePlayer => phone().players[phone().players.length - 1];

beforeEach(() => {
  resetPhone();
  jest.useFakeTimers({ now: new Date(2026, 10, 24, 12, 0) });
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

describe('deleting a book (C1)', () => {
  test('a book replaced at the same path after the dialog opened is not deleted', async () => {
    const { S, I } = open();
    putFile('Dune/01.mp3', { title: 'Dune One', album: 'Dune', duration: 300 });
    await I.scan();
    const shown = S.getBooks()[0];
    putFile('Dune/01.mp3', { title: 'Emma One', album: 'Emma', duration: 300 }, 40); // swapped in Files meanwhile
    await I.scan();
    await expect(I.deleteBookFiles(shown)).rejects.toThrow(/changed/);
    expect(hasFile('Dune/01.mp3')).toBe(true);
  });

  test('swapped with no scan in between, the delete checks first and keeps the new file', async () => {
    const { S, I } = open();
    putFile('Dune/01.mp3', { title: 'Dune One', album: 'Dune', duration: 300 });
    await I.scan();
    const shown = S.getBooks()[0];
    putFile('Dune/01.mp3', { title: 'Emma One', album: 'Emma', duration: 300 }, 40);
    await expect(I.deleteBookFiles(shown)).rejects.toThrow(/changed/);
    expect(hasFile('Dune/01.mp3')).toBe(true);
  });

  test('a library that cannot be read deletes nothing', async () => {
    let app = open();
    putFile('Dune/01.mp3', { title: 'Dune One', album: 'Dune', duration: 300 });
    await app.I.scan();
    const shown = app.S.getBooks()[0];
    phone().db.failRead = true;
    app = open();
    await expect(app.I.deleteBookFiles(shown)).rejects.toThrow(/nothing was deleted/);
    expect(hasFile('Dune/01.mp3')).toBe(true);
  });

  test('an unchanged book is deleted, folder and all', async () => {
    const { S, I } = open();
    putFile('Dune/01.mp3', { title: 'Dune One', album: 'Dune', duration: 300 });
    await I.scan();
    await I.deleteBookFiles(S.getBooks()[0]);
    expect(hasFile('Dune/01.mp3')).toBe(false);
    expect(S.getBooks()).toHaveLength(0);
  });
});

describe('which file is which (importer)', () => {
  test('C2: renaming an untagged file in Files keeps its place and bookmark', async () => {
    const { S, I } = open();
    putFile('Walk.mp3', {}, 200);
    await I.scan();
    const b = S.getBooks()[0];
    S.saveProgress(b, b.parts[0].id, 30);
    S.addBookmark(b.parts[0].id, 30, 'the bridge');
    renameFile('Walk.mp3', 'Stroll.mp3');
    await I.scan();
    const [t] = S.getData().tracks;
    expect(t.file).toBe('Stroll.mp3');
    expect(S.getData().bookmarks.map(m => [m.part === t.id, m.note])).toEqual([[true, 'the bridge']]);
    expect(S.getData().progress.map(p => [p.part === t.id, p.at])).toEqual([[true, 30]]);
  });

  test('H3: another recording of the same length put at the same path does not inherit the old notes', async () => {
    const { S, I } = open();
    putFile('Book/01.mp3', { title: 'Chapter One', album: 'Dune', duration: 180 });
    await I.scan();
    const b = S.getBooks()[0];
    S.addBookmark(b.parts[0].id, 45, 'old note');
    S.saveProgress(b, b.parts[0].id, 45);
    putFile('Book/01.mp3', { title: 'Overture', album: 'Emma', duration: 180 }, 800);
    await I.scan();
    const [t] = S.getData().tracks;
    expect(t.title).toBe('Overture');
    expect(S.getData().bookmarks.filter(m => m.part === t.id)).toEqual([]);
    expect(S.getData().progress.filter(p => p.part === t.id)).toEqual([]);
  });

  test('H10: two picked files with the album "Inbox" stay one book', async () => {
    const { S, I } = open();
    phone().picked = [putOutside('a/01.mp3', { title: 'One', album: 'Inbox', duration: 60 }), putOutside('a/02.mp3', { title: 'Two', album: 'Inbox', duration: 60 })];
    const r = await I.importFromFiles();
    expect(r.added).toBe(2);
    await I.scan();
    expect(S.getBooks().map(b => b.parts.length)).toEqual([2]);
  });

  test('M2: a picker that could not open says so; a real cancel stays quiet', async () => {
    const { I } = open();
    const broken = { pickFileAsync: async () => { throw Object.assign(new Error('No view controller to present from'), { code: 'ERR_MISSING_VIEW_CONTROLLER' }); } };
    await expect(I.pickAudio(broken)).rejects.toThrow(I.PICKER_FAILED);
    const cancelled = { pickFileAsync: async () => { throw Object.assign(new Error('File picking was cancelled by the user'), { code: 'ERR_FILE_PICKING_CANCELLED' }); } };
    await expect(I.pickAudio(cancelled)).resolves.toBeNull();
    const picked = await I.pickAudio({ pickFileAsync: async () => [{ uri: `${ROOT}/Elsewhere/x.mp3` }] });
    expect(picked?.map(f => f.uri)).toEqual([`${ROOT}/Elsewhere/x.mp3`]);
  });
});

/** A book on the phone, played once to `at` seconds and left there; the app is then opened again. */
async function leftAt(at: number, opts: { finished?: boolean; files?: [string, number | null][] } = {}) {
  const first = open();
  for (const [name, d] of opts.files ?? [['01.mp3', 600]]) putFile(`Book/${name}`, { title: name, album: 'Book', ...(d === null ? {} : { duration: d }) });
  await first.I.scan();
  const b = first.S.getBooks()[0];
  first.S.setCurrent(b.parts[0].id);
  first.S.saveProgress(b, b.parts[0].id, at, opts.finished ? { finished: true } : {});
  jest.setSystemTime(Date.now() + 100_000); // the app is opened again later
  return b;
}

describe('the player saves only what the listener chose', () => {
  test('C5: opening the app on a finished book, then leaving it, keeps the book finished', async () => {
    await leftAt(600, { finished: true });
    const { P } = open();
    await P.startPlayer();
    player().loaded(600);
    await flush();
    appGoes('background');
    expect(stored().map(p => [p.at, p.finished])).toEqual([[600, true]]);
  });

  test('H1: opening the app at a saved place does not restamp it as just listened to', async () => {
    await leftAt(10);
    const before = stored()[0].updatedAt;
    const { P } = open();
    await P.startPlayer();
    player().loaded(600); // goes to 0:10 by itself
    await flush();
    appGoes('background');
    expect(stored().map(p => [p.at, p.updatedAt])).toEqual([[10, before]]);
  });

  test('H1: the store leaves an unchanged place alone', async () => {
    const b = await leftAt(10);
    const before = stored()[0].updatedAt;
    const { S } = open();
    S.saveProgress(b, b.parts[0].id, 10.2);
    expect(stored()[0].updatedAt).toBe(before);
  });

  test('C6: a jump that could not be saved on a full phone is saved when the app comes back', async () => {
    await leftAt(10);
    const { P, S } = open();
    await P.startPlayer();
    player().loaded(600);
    await flush();
    phone().db.fail = true;
    P.seek(75);
    await flush();
    expect(S.placeUnsaved()).toBe(true);
    appGoes('background');
    phone().db.fail = false; // room freed up
    appGoes('active');
    expect(stored().map(p => p.at)).toEqual([75]);
    expect(S.placeUnsaved()).toBe(false);
  });

  test('H2: a backup waits for a jump still in flight and carries the new place', async () => {
    await leftAt(10);
    const { P } = open();
    await P.startPlayer();
    player().loaded(600);
    await flush();
    player().holdSeeks = true;
    P.seek(70);
    const atBackup = Promise.resolve(P.flushPlace()).then(() => stored()[0].at);
    await flush();
    player().pendingSeeks.forEach(s => s.resolve());
    expect(await atBackup).toBe(70);
  });

  test('H2: a jump that never lands stops the backup with a plain reason', async () => {
    await leftAt(10);
    const { P } = open();
    await P.startPlayer();
    player().loaded(600);
    await flush();
    player().holdSeeks = true;
    P.seek(70);
    const backup = Promise.resolve(P.flushPlace());
    const seen = expect(backup).rejects.toThrow(P.STILL_MOVING);
    await jest.advanceTimersByTimeAsync(3100);
    await seen;
  });
});

describe('the player moves to the right place', () => {
  test('H5: a lock-screen skip past the end of a file carries on across a short file', async () => {
    const b = await leftAt(0, { files: [['01.mp3', 100], ['02.mp3', 5], ['03.mp3', 100]] });
    const { P } = open();
    P.openBook(b.key, { part: b.parts[0].id, at: 90, play: true });
    player().loaded(100);
    await flush();
    player().emit({ playing: true, currentTime: 90 });
    // The lock screen skips 30 s: the file reports its end at once, well before playing could have reached it.
    player().emit({ playing: false, currentTime: 100, didJustFinish: true });
    expect(P.getNow().part).toBe(b.parts[2].id);
    expect(P.getNow().time).toBeCloseTo(120, 0);
  });

  test('H7: a chapter in a file after one of unknown length opens that file', async () => {
    const b = await leftAt(0, { files: [['01.mp3', 100], ['02.mp3', null], ['03.mp3', 50]] });
    const { P } = open();
    P.openBook(b.key, { part: b.parts[0].id, at: 0 });
    player().loaded(100);
    await flush();
    P.goToChapter(b.chapters.findIndex(c => c.part === 2));
    expect(P.getNow().part).toBe(b.parts[2].id);
  });

  test('H6: a book deleted while loaded takes its lock-screen controls with it', async () => {
    const b = await leftAt(0);
    const { P, I } = open();
    await P.startPlayer();
    P.openBook(b.key, { play: true });
    const native = player();
    native.loaded(600);
    await flush();
    expect(native.lockActive).toBe(true);
    phone().files.delete(`${ROOT}/Documents/Book/01.mp3`);
    await I.scan();
    expect(native.lockActive).toBe(false);
    expect(native.removed).toBe(true);
    expect(P.getNow().key).toBeNull();
  });

  test('H11: after a refund, the speed menu and the player both treat speed as for every book', async () => {
    const b = await leftAt(0);
    phone().pro = true;
    const { P, S } = open();
    P.openBook(b.key, { play: true });
    P.setOwnSpeed(true);
    P.setSpeed(1.5);
    expect(S.ownSpeedOn(S.getBook(b.key))).toBe(true);
    phone().pro = false; // refunded
    expect(S.ownSpeedOn(S.getBook(b.key))).toBe(false);
    P.setSpeed(1.25);
    expect(S.getData().settings.speed).toBe(1.25);
  });

  test('H12: setting the phone clock back does not stretch a five-minute sleep timer', async () => {
    const b = await leftAt(0);
    const { P } = open();
    P.openBook(b.key, { play: true });
    player().loaded(600);
    await flush();
    P.setSleep(5);
    jest.setSystemTime(Date.now() - 3_600_000); // the clock is put back an hour
    await jest.advanceTimersByTimeAsync(5 * 60_000 + 100);
    player().emit({ playing: player().playing, currentTime: 300 });
    expect(player().playing).toBe(false);
    expect(P.getNow().sleepAt).toBeNull();
  });
});

describe('sharing a backup (H9)', () => {
  test('a refund while the file is written stops the share sheet from opening', async () => {
    jest.resetModules();
    const { shareText } = require('../share.native') as typeof import('../share.native');
    const Sharing = require('expo-sharing') as { shareAsync: jest.Mock };
    await expect(shareText('{}', 'b.json', 'application/json', () => false, 'Pro is needed')).rejects.toThrow('Pro is needed');
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
    expect([...phone().files.keys()].filter(k => k.includes('/shares/'))).toEqual([]);
    await shareText('{}', 'b.json', 'application/json', () => true, 'Pro is needed');
    expect(Sharing.shareAsync).toHaveBeenCalledTimes(1);
  });
});

// Outside re-read of the fixes (reports/qa-sweep-2026-11-24-spokeshelf-reread.md, problems 1, 4 and 5).
/** Puts other bytes at a path, padded to the very same size and given the same last-changed time (a careful swap). */
function swapKeepingSizeAndTime(path: string, json: string) {
  const uri = `${DOCS}/${path}`;
  const was = phone().files.get(uri)!;
  const text = json + ' '.repeat(was.bytes.length - json.length);
  phone().files.set(uri, { bytes: new TextEncoder().encode(text), mtime: was.mtime });
}

describe('which recording is which, by its own bytes (re-read)', () => {
  test('a delete keeps a different tagged recording swapped in with the same size and time', async () => {
    const { S, I } = open();
    putFile('Dune/01.mp3', { title: 'Dune One', album: 'Dune', duration: 300 }, 60);
    await I.scan();
    const shown = S.getBooks()[0];
    swapKeepingSizeAndTime('Dune/01.mp3', JSON.stringify({ title: 'Emma One', album: 'Emma', duration: 300 }));
    await expect(I.deleteBookFiles(shown)).rejects.toThrow(/changed/);
    expect(hasFile('Dune/01.mp3')).toBe(true);
  });

  test('a delete keeps an untagged file whose bytes changed though size and time did not', async () => {
    const { S, I } = open();
    putFile('Dune/01.mp3', {}, 200);
    await I.scan();
    const shown = S.getBooks()[0];
    swapKeepingSizeAndTime('Dune/01.mp3', '{"other":"recording"}');
    await expect(I.deleteBookFiles(shown)).rejects.toThrow(/changed/);
    expect(hasFile('Dune/01.mp3')).toBe(true);
  });

  test('correcting the only tag keeps the place and the notes', async () => {
    const { S, I } = open();
    putFile('Book/01.mp3', { title: 'Firsst', duration: 90 });
    await I.scan();
    const b = S.getBooks()[0];
    const id = b.parts[0].id;
    S.addBookmark(id, 30, 'keep me');
    putFile('Book/01.mp3', { title: 'First', duration: 90 }); // the tag edited in another app
    await I.scan();
    const [t] = S.getData().tracks;
    expect(t.title).toBe('First');
    expect(t.id).toBe(id);
    expect(S.getData().bookmarks.map(m => [m.part, m.note])).toEqual([[id, 'keep me']]);
  });

  test('an unrelated untagged file of the same size elsewhere does not inherit private notes', async () => {
    const { S, I } = open();
    putFile('North.mp3', {}, 200);
    await I.scan();
    const id = S.getBooks()[0].parts[0].id;
    S.addBookmark(id, 30, 'private');
    const size = phone().files.get(`${DOCS}/North.mp3`)!.bytes.length;
    phone().files.delete(`${DOCS}/North.mp3`);
    const json = '{"other":"recording"}';
    phone().files.set(`${DOCS}/South.mp3`, { bytes: new TextEncoder().encode(json + ' '.repeat(size - json.length)), mtime: ++phone().clock });
    await I.scan();
    const [t] = S.getData().tracks;
    expect(t.file).toBe('South.mp3');
    expect(t.id).not.toBe(id);
    expect(S.getData().bookmarks).toEqual([expect.objectContaining({ part: id, note: 'private' })]);
  });
});

// Outside re-read of the fixes (reports/qa-sweep-2026-11-24-spokeshelf-reread.md, problems 6, 7 and 10 to 13).
describe('the player after the re-read', () => {
  test('6: a place that failed to save survives opening another book, a bookmark jump that fails is said, both saved later', async () => {
    const first = open();
    putFile('A/01.mp3', { title: 'a1', album: 'A', duration: 600 });
    putFile('B/01.mp3', { title: 'b1', album: 'B', duration: 600 });
    await first.I.scan();
    const { P, S } = open();
    const a = S.getBooks().find(x => x.parts[0].file.startsWith('A/'))!;
    const b = S.getBooks().find(x => x.parts[0].file.startsWith('B/'))!;
    await P.startPlayer();
    P.openBook(a.key, { part: a.parts[0].id, at: 10 });
    player().loaded(600);
    await flush();
    phone().db.fail = true; // the phone is full
    P.seek(75);
    await flush();
    const flash = jest.spyOn(S, 'setFlash');
    P.openBook(b.key, { part: b.parts[0].id, at: 40 }); // a bookmark in the other book
    player().loaded(600);
    await flush();
    expect(flash).toHaveBeenCalled();
    phone().db.fail = false; // room freed up
    appGoes('background');
    appGoes('active');
    const at = (id: string) => stored().find(r => r.part === id)?.at;
    expect([at(a.parts[0].id), at(b.parts[0].id)]).toEqual([75, 40]);
    expect(S.placeUnsaved()).toBe(false);
  });

  test('7: a backup during a jump into another file waits for it and keeps the place really landed on', async () => {
    const b = await leftAt(0, { files: [['01.mp3', 100], ['02.mp3', 100]] });
    const { P } = open();
    P.openBook(b.key, { part: b.parts[0].id, at: 10 });
    player().loaded(100);
    await flush();
    P.openBook(b.key, { part: b.parts[1].id, at: 90 }); // a bookmark in the next file
    const atBackup = Promise.resolve(P.flushPlace()).then(() => stored().map(r => [r.part, Math.round(r.at)]));
    await flush();
    player().loaded(50); // the file is shorter than its tags said
    await jest.advanceTimersByTimeAsync(200);
    expect(await atBackup).toEqual([[b.parts[1].id, 49]]);
  });

  test('10: a lock-screen skip carries on correctly when an earlier file has no known length', async () => {
    const b = await leftAt(0, { files: [['01.mp3', null], ['02.mp3', 100], ['03.mp3', 5], ['04.mp3', 100]] });
    const { P } = open();
    P.openBook(b.key, { part: b.parts[1].id, at: 90, play: true });
    player().loaded(100);
    await flush();
    player().emit({ playing: true, currentTime: 90 });
    player().emit({ playing: false, currentTime: 100, didJustFinish: true }); // 30 s skip: 20 s go on past the end
    expect(P.getNow().part).toBe(b.parts[3].id);
  });

  test('11: a speed menu opened as "this book only" changes nothing after a refund, and says so', async () => {
    const b = await leftAt(0);
    phone().pro = true;
    const { P, S } = open();
    P.openBook(b.key, { play: true });
    P.setOwnSpeed(true);
    const menu = { key: b.key, own: S.ownSpeedOn(S.getBook(b.key)) };
    phone().pro = false; // refunded while the menu is open
    expect(() => P.setSpeed(1.25, menu)).toThrow(/speed choices changed/);
    expect(S.getData().settings.speed).toBe(1);
  });

  test('12: putting the clock back and then correcting it does not end a sleep timer early', async () => {
    const b = await leftAt(0);
    const { P } = open();
    P.openBook(b.key, { play: true });
    player().loaded(600);
    await flush();
    expect(player().playing).toBe(true);
    P.setSleep(10);
    jest.setSystemTime(Date.now() - 3_600_000); // the clock is put back an hour
    await jest.advanceTimersByTimeAsync(60_000);
    player().emit({ playing: player().playing, currentTime: 60 });
    jest.setSystemTime(Date.now() + 3_600_000); // and corrected again
    await jest.advanceTimersByTimeAsync(60_000);
    player().emit({ playing: player().playing, currentTime: 120 });
    expect(player().playing).toBe(true);
    expect(typeof P.getNow().sleepAt).toBe('number');
  });

  test('13: tapping the free skip or theme shown after a refund keeps the saved Pro choices', () => {
    phone().pro = true;
    const { S } = open();
    S.setSetting('skipBack', 45);
    S.setSetting('theme', 'moss');
    phone().pro = false; // refunded: the screens show 15 sec and Paper
    S.setSetting('skipBack', 15);
    S.setSetting('theme', 'paper');
    const again = open().S;
    expect([again.getData().settings.skipBack, again.getData().settings.theme]).toEqual([45, 'moss']);
  });
});

describe('Codex read of the 1.0.1 update (2026-12-17)', () => {
  test('a moved book whose file cannot be opened yet keeps its place and bookmark once it opens', async () => {
    const { S, I } = open();
    putFile('Book/01.mp3', { title: 'One', album: 'Book', duration: 600 });
    await I.scan();
    const b = S.getBooks()[0];
    const id = b.parts[0].id;
    S.saveProgress(b, id, 30);
    S.addBookmark(id, 30, 'the bridge');
    renameFile('Book/01.mp3', 'Other/01.mp3');
    phone().failOpens = 'Other/01.mp3'; // iCloud has not downloaded it yet
    await I.scan();
    phone().failOpens = null;
    await I.scan();
    const [t] = S.getData().tracks;
    expect(t.file).toBe('Other/01.mp3');
    expect(t.id).toBe(id);
    expect(S.getData().bookmarks.map(m => [m.part === t.id, m.note])).toEqual([[true, 'the bridge']]);
    expect(S.getData().progress.map(p => [p.part === t.id, p.at])).toEqual([[true, 30]]);
  });

  test('a place that failed to save, retried after its book folder was renamed, no longer blocks anything', async () => {
    const { S, I } = open();
    putFile('Book/01.mp3', {}, 200);
    await I.scan();
    const b = S.getBooks()[0];
    phone().db.fail = true;
    expect(() => S.saveProgress(b, b.parts[0].id, 30)).toThrow();
    phone().db.fail = false;
    renameFile('Book/01.mp3', 'Novel/01.mp3');
    await I.scan();
    expect(S.getBooks()[0].key).not.toBe(b.key);
    S.retryUnsaved();
    expect(S.placeUnsaved()).toBe(false);
    expect(stored().map(p => p.at)).toEqual([30]);
  });
});
