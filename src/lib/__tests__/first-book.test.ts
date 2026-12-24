/* eslint-disable import/first, @typescript-eslint/no-require-imports -- jest.mock must run before the imports, and a test reopens the app with require() */
// The first book onto the shelf, by import or by the story that comes with the app, on the phone's own code over the
// in-memory phone (test-support/native-fakes.ts), which reports the app's own copies as folder changes as iOS does.
import { readFileSync } from 'fs';
import { join } from 'path';

jest.mock('expo-file-system', () => jest.requireActual('../../../test-support/native-fakes').fsModule());
jest.mock('expo-audio', () => jest.requireActual('../../../test-support/native-fakes').audioModule());
jest.mock('react-native', () => jest.requireActual('../../../test-support/native-fakes').reactNativeModule());
jest.mock('expo', () => ({ requireOptionalNativeModule: () => null }));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn(async () => undefined) }));
jest.mock('expo-document-picker', () => ({}));
jest.mock('../db', () => jest.requireActual('../../../test-support/native-fakes').dbModule());
jest.mock('../pro', () => jest.requireActual('../../../test-support/native-fakes').proModule());
const mockTagMs = { each: 0 };
jest.mock('../tags', () => ({ readTags: async (h: { __bytes?: Uint8Array }, name: string) => {
  if (mockTagMs.each) await new Promise(r => setTimeout(r, mockTagMs.each));
  return jest.requireActual('../../../test-support/native-fakes').fakeReadTags(h, name);
} }));

import { appGoes, DOCS, phone, putFile, putOutside, releaseWrites, resetPhone, ROOT } from '../../../test-support/native-fakes';
import { isStoryBook, onlyStory, STORY } from '../story';

jest.setTimeout(20_000); // the first test loads the whole app for the first time: over 5 s on a busy PC
const STORY_BYTES = new Uint8Array(readFileSync(join(__dirname, '../../../assets/story/the-open-window.m4a')));
const IN_APP = `${ROOT}/Spokeshelf.app/the-open-window.m4a`;
const files = () => [...phone().files.keys()].filter(f => f.startsWith(`${DOCS}/`)).map(f => f.slice(DOCS.length + 1));

/** Opens the app (again) on the same phone, watching its folder as the real one does. */
function open() {
  jest.resetModules();
  phone().appState = [];
  phone().players = [];
  phone().watchers.clear();
  const app = {
    S: require('../store') as typeof import('../store'),
    I: require('../importer.native') as typeof import('../importer.native'),
    P: require('../player.native') as typeof import('../player.native'),
  };
  app.I.watchFolder();
  return app;
}
/** Runs the phone's clock on until `work` is done, and returns what it came to. */
async function done<T>(work: Promise<T>): Promise<T> {
  let over = false;
  const end = work.finally(() => { over = true; });
  end.catch(() => undefined);
  for (let i = 0; !over && i < 600; i++) await jest.advanceTimersByTimeAsync(50);
  if (!over) throw new Error('never finished');
  return end;
}

beforeEach(() => {
  resetPhone();
  phone().files.set(IN_APP, { bytes: STORY_BYTES, mtime: 1 });
  jest.useFakeTimers({ now: new Date(2026, 11, 24, 12, 0) });
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockTagMs.each = 0;
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

describe('a first import', () => {
  const parts = (n: number) => Array.from({ length: n }, (_, i) => putOutside(`Emma/${i + 1}.mp3`, { title: `Chapter ${i + 1}`, album: 'Emma', artist: 'Jane Austen', duration: 600 }));

  test('of a book of many files ends with the whole book on the shelf, though iOS reports the copy half way through', async () => {
    mockTagMs.each = 40; // 12 files take half a second to read; the report comes after a tenth
    const { S, I } = open();
    phone().picked = parts(12);
    const r = await done(I.importFromFiles());
    expect(r).toEqual({ added: 12, skipped: [], cantPlay: [], scanned: 'ok', books: ['Emma'] });
    expect(S.getBooks().map(b => [b.title, b.parts.length])).toEqual([['Emma', 12]]);
  });

  test('names every book it brought in, and none for a file that was refused', async () => {
    const { S, I } = open();
    phone().picked = [putOutside('Emma.m4b', { title: 'Emma', duration: 600 }), putOutside('Persuasion.m4b', { title: 'Persuasion', duration: 600 }), putOutside('Dune.aax', {})];
    const r = await done(I.importFromFiles());
    expect([...r.books].sort()).toEqual(['Emma.m4b', 'Persuasion.m4b']);
    expect(r.books.every(k => S.getBook(k))).toBe(true);
    expect(r.skipped).toEqual([expect.stringMatching(/Dune\.aax: .*Only the Audible app can play it/)]);
  });

  test('left for another app half way: says it is not on the shelf yet, and it is there on return', async () => {
    mockTagMs.each = 200;
    const { S, I } = open();
    phone().picked = parts(6);
    const run = I.importFromFiles();
    await jest.advanceTimersByTimeAsync(1500);
    appGoes('background');
    const r = await done(run);
    expect(r).toMatchObject({ added: 6, scanned: 'later' }); // coming back looks again by itself
    appGoes('active');
    await jest.advanceTimersByTimeAsync(5000);
    expect(S.getBooks().map(b => b.parts.length)).toEqual([6]);
  });

  test('into a folder that goes on changing: says it is coming, and it does come once the folder is still', async () => {
    mockTagMs.each = 400; // every look is cut short by the next change
    const { S, I } = open();
    phone().picked = parts(1);
    let n = 0;
    const others = setInterval(() => putOther(n++), 150);
    const putOther = (i: number) => { new (jest.requireMock('expo-file-system').File)(`${DOCS}/`, 'copying.tmp').create(); phone().watchers.get(DOCS)?.forEach(fn => fn()); return i; };
    const r = await done(I.importFromFiles());
    expect(r).toMatchObject({ added: 1, scanned: 'later', books: [] });
    clearInterval(others);
    await jest.advanceTimersByTimeAsync(5000); // nobody touches anything
    expect(S.getBooks()).toHaveLength(1);
  });

  test('copied, but the library cannot be saved: nothing is promised, nothing comes by itself, and the way to try again works', async () => {
    const { S, I } = open();
    phone().picked = parts(3);
    phone().db.fail = true;
    const r = await done(I.importFromFiles());
    expect(r).toMatchObject({ added: 3, scanned: 'failed', books: [] });
    expect(files().filter(f => f.startsWith('Emma/'))).toHaveLength(3); // as the message says: they are copied
    await jest.advanceTimersByTimeAsync(10_000);
    phone().db.fail = false;
    await jest.advanceTimersByTimeAsync(60_000);
    expect(S.getBooks()).toEqual([]);
    expect(await done(I.scan(true))).toBe('ok'); // Settings, Check the books folder again
    expect(S.getBooks().map(b => b.parts.length)).toEqual([3]);
  });

  test('of kinds the iPhone cannot play: taken in, each with the reason; other files are refused with theirs', async () => {
    const { I } = open();
    phone().picked = [putOutside('Emma.m4b', { title: 'Emma', duration: 600 }), putOutside('Old.wma', { title: 'Old', duration: 60 }), putOutside('film.m4v', {})];
    const r = await done(I.importFromFiles());
    expect(r).toMatchObject({ added: 2, scanned: 'ok', skipped: ['film.m4v: not a kind of file Spokeshelf plays'] });
    expect(r.cantPlay).toEqual([expect.stringMatching(/^Old\.wma: WMA files can't be played on iPhone\. Convert it/)]);
  });
});

describe('the story that comes with the app', () => {
  test('goes on the shelf whole, once, however often it is asked for', async () => {
    const { S, I } = open();
    const [a, b] = await done(Promise.all([I.addStory(), I.addStory()]));
    const c = await done(I.addStory());
    expect([b, c]).toEqual([a, a]);
    expect(files()).toEqual([STORY.file]);
    expect(phone().files.get(`${DOCS}/${STORY.file}`)!.bytes).toEqual(STORY_BYTES);
    expect(S.getBooks()).toHaveLength(1);
    expect(isStoryBook(S.getBooks()[0])).toBe(true);
    expect(onlyStory(S.getBooks())).toBe(true);
  });

  test('is still known as the story under another name, and is not added a second time', async () => {
    const { S, I } = open();
    phone().files.set(`${DOCS}/Saki.m4a`, { bytes: STORY_BYTES, mtime: 5 });
    await done(I.addStory());
    expect(files()).toEqual(['Saki.m4a']);
    expect(onlyStory(S.getBooks())).toBe(true);
  });

  test('never takes the place of a file with the same name', async () => {
    const { S, I } = open();
    putFile(STORY.file, { title: 'My own reading', duration: 60 });
    await done(I.addStory());
    expect(files().sort()).toEqual(['The Open Window 2.m4a', STORY.file]);
    expect(S.getBooks()).toHaveLength(2);
    expect(onlyStory(S.getBooks())).toBe(false);
  });

  test('a full phone: says so, leaves nothing behind, and works once there is room', async () => {
    const { S, I } = open();
    phone().failWrites = '.incoming';
    await expect(done(I.addStory())).rejects.toThrow(I.STORY_FAILED);
    expect(files()).toEqual([]);
    expect(S.getBooks()).toEqual([]);
    phone().failWrites = null;
    await done(I.addStory());
    expect(onlyStory(S.getBooks())).toBe(true);
  });

  test('a copy that never ends is given up on, and its late end puts nothing on the shelf', async () => {
    const { S, I } = open();
    phone().holdWrites = '.incoming';
    await expect(done(I.addStory())).rejects.toThrow(I.STORY_FAILED);
    releaseWrites();
    await jest.advanceTimersByTimeAsync(3000);
    expect(files()).toEqual([]);
    expect(S.getBooks()).toEqual([]);
  });

  test('copied, but the library could not be saved: more taps never make a second copy, and the first one is used', async () => {
    const { S, I } = open();
    phone().db.fail = true;
    for (let tap = 0; tap < 3; tap++) {
      await expect(done(I.addStory())).rejects.toThrow(I.STORY_WAITING);
      expect(files()).toEqual([STORY.file]);
      await jest.advanceTimersByTimeAsync(5000);
    }
    phone().db.fail = false;
    const key = await done(I.addStory());
    expect(files()).toEqual([STORY.file]);
    expect(S.getBooks().map(b => b.key)).toEqual([key]);
    expect(onlyStory(S.getBooks())).toBe(true);
  });

  test('copied under another name, or unreadable just now: still found, still one copy', async () => {
    const { S, I } = open();
    phone().db.fail = true;
    phone().files.set(`${DOCS}/Mine/Saki.m4a`, { bytes: STORY_BYTES, mtime: 5 });
    phone().dirs.add(`${DOCS}/Mine`);
    await expect(done(I.addStory())).rejects.toThrow(I.STORY_WAITING);
    phone().failOpens = 'Saki.m4a';
    await expect(done(I.addStory())).rejects.toThrow(I.STORY_WAITING);
    phone().db.fail = false;
    await expect(done(I.addStory())).rejects.toThrow(I.STORY_WAITING); // on the shelf, but not yet known as the story
    phone().failOpens = null;
    await done(I.addStory());
    expect(files()).toEqual(['Mine/Saki.m4a']);
    expect(S.getBooks()).toHaveLength(1);
  });

  test('another recording of the very same size is not the story: the story is still brought in', async () => {
    const { S, I } = open();
    phone().db.fail = true;
    putFile('Emma.m4a', { title: 'Emma', duration: 60 }, 1);
    const size = phone().files.get(`${DOCS}/Emma.m4a`)!.bytes.length;
    putFile('Emma.m4a', { title: 'Emma', duration: 60 }, 1 + STORY.size - size);
    await expect(done(I.addStory())).rejects.toThrow(I.STORY_WAITING);
    expect(files().sort()).toEqual(['Emma.m4a', STORY.file]);
    phone().db.fail = false;
    await done(I.addStory());
    expect(S.getBooks()).toHaveLength(2);
  });

  test('left for another app as it arrives: said to be coming, and it is there on return', async () => {
    mockTagMs.each = 500;
    const { S, I } = open();
    const adding = I.addStory();
    for (let i = 0; !files().includes(STORY.file) && i < 200; i++) await jest.advanceTimersByTimeAsync(10);
    appGoes('background');
    await expect(done(adding)).rejects.toThrow(I.STORY_COMING);
    appGoes('active');
    await jest.advanceTimersByTimeAsync(5000);
    expect(onlyStory(S.getBooks())).toBe(true);
  });

  test('the app closed half way through the copy: no half book, and the story can be asked for again', async () => {
    const first = open();
    phone().holdWrites = '.incoming';
    first.I.addStory().catch(() => undefined);
    await jest.advanceTimersByTimeAsync(500);
    phone().files.set(`${DOCS}/.incoming/left/${STORY.file}`, { bytes: STORY_BYTES.slice(0, 1000), mtime: 9 });
    phone().holdWrites = null;
    phone().heldWrites = []; // the app is gone, and its copy with it
    const { S, I } = open();
    await done(I.scan());
    expect(S.getBooks()).toEqual([]);
    await done(I.addStory());
    expect(S.getBooks()).toHaveLength(1);
    expect(isStoryBook(S.getBooks()[0])).toBe(true);
  });

  test('keeps its place when the app is closed while it plays, and can be deleted like any book', async () => {
    const one = open();
    one.P.openBook(await done(one.I.addStory()), { play: true });
    const player = phone().players[0];
    player.loaded(452);
    await jest.advanceTimersByTimeAsync(6000);
    player.emit({ playing: true, currentTime: 130 });
    await jest.advanceTimersByTimeAsync(50);
    const two = open(); // closed by the phone, no goodbye
    await done(two.I.scan());
    const book = two.S.getBooks()[0];
    expect(two.S.getData().progress).toEqual([expect.objectContaining({ part: book.parts[0].id, at: 130 })]);
    await done(two.I.addStory()); // asked for again: the same book, the same place
    expect(two.S.getData().progress).toEqual([expect.objectContaining({ part: book.parts[0].id, at: 130 })]);
    expect(await done(two.I.deleteBookFiles(book))).toBe('ok');
    expect(files()).toEqual([]);
    expect(two.S.getBooks()).toEqual([]);
    expect(two.S.getData().progress).toEqual([]);
  });

  test('a library that could not be read: nothing is copied, and it says why', async () => {
    phone().db.failRead = true;
    const { S, I } = open();
    await expect(done(I.addStory())).rejects.toThrow(S.READ_FAILED);
    expect(files()).toEqual([]);
  });
});
