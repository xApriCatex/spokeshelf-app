/* eslint-disable import/first, @typescript-eslint/no-require-imports -- reopen against the same fake phone */
jest.mock('expo-file-system', () => jest.requireActual('../../../test-support/native-fakes').fsModule());
jest.mock('expo-audio', () => jest.requireActual('../../../test-support/native-fakes').audioModule());
jest.mock('react-native', () => jest.requireActual('../../../test-support/native-fakes').reactNativeModule());
jest.mock('expo', () => ({ requireOptionalNativeModule: () => null }));
jest.mock('../db', () => jest.requireActual('../../../test-support/native-fakes').dbModule());
jest.mock('../pro', () => jest.requireActual('../../../test-support/native-fakes').proModule());
const mockTags = jest.fn();
jest.mock('../tags', () => ({ readTags: (...args: unknown[]) => mockTags(...args) }));

import { appGoes, DOCS, fakeReadTags, flush, hasFile, phone, putFile, renameFile, resetPhone } from '../../../test-support/native-fakes';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { makeBackup } from '../backup';

function open() {
  jest.resetModules();
  return {
    S: require('../store') as typeof import('../store'),
    I: require('../importer.native') as typeof import('../importer.native'),
    P: require('../player.native') as typeof import('../player.native'),
  };
}
function holdTags() {
  let release!: () => void;
  const held = new Promise<void>(r => { release = r; });
  mockTags.mockImplementationOnce(async (...args: Parameters<typeof fakeReadTags>) => {
    const tags = await fakeReadTags(...args);
    await held;
    return tags;
  });
  return release;
}

beforeEach(() => {
  resetPhone();
  mockTags.mockReset().mockImplementation(fakeReadTags);
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

test('a missing recording hides without erasing its place and bookmark, even across a restart', async () => {
  let { S, I } = open();
  putFile('Two/01.mp3', { title: 'First', duration: 200 });
  putFile('Two/02.mp3', { title: 'Second', duration: 200 });
  await I.scan();
  const book = S.getBooks()[0];
  const part = book.parts[0];
  S.saveProgress(book, part.id, 45);
  const mark = S.addBookmark(part.id, 39);
  phone().files.delete(`${DOCS}/Two/01.mp3`);
  await I.scan();
  expect(S.getBooks()[0].parts.map(p => p.file)).toEqual(['Two/02.mp3']);
  expect(phone().db.bookmarks.get(mark.id)).toEqual(mark);
  expect(JSON.parse(makeBackup(S.getData())).bookmarks).toHaveLength(1);
  ({ S, I } = open());
  putFile('Two/01.mp3', { title: 'First', duration: 200 });
  await I.scan();
  expect(S.getBooks()[0].parts[0].id).toBe(part.id);
  expect(S.getData().progress).toEqual([expect.objectContaining({ part: part.id, at: 45 })]);
});

test('a different recording at the same path does not erase the choice for the older recording', async () => {
  const { S, I } = open();
  putFile('Book.mp3', { title: 'Original', duration: 200 });
  await I.scan();
  const part = S.getBooks()[0].parts[0];
  const mark = S.addBookmark(part.id, 39);
  putFile('Book.mp3', { title: 'Replacement', duration: 400 });
  await I.scan();
  expect(S.getBooks()[0].parts[0].id).not.toBe(part.id);
  expect(phone().db.bookmarks.get(mark.id)).toEqual(mark);
  putFile('Book.mp3', { title: 'Original', duration: 200 });
  await I.scan();
  expect(S.getBooks()[0].parts[0].id).toBe(part.id);
});

test('a background round trip invalidates tag results already out', async () => {
  const { S, I } = open();
  I.watchFolder();
  putFile('Book.mp3', { title: 'Before', duration: 200 });
  const path = `${DOCS}/Book.mp3`;
  const originalTime = phone().files.get(path)!.mtime;
  const release = holdTags();
  const scan = I.scan();
  await flush();
  appGoes('background');
  putFile('Book.mp3', { title: 'After!', duration: 400 });
  phone().files.get(path)!.mtime = originalTime; // a provider preserved size and time during the change
  appGoes('active');
  release();
  await scan;
  expect(S.getBooks()[0]?.title).toBe('After!');
});

test('a refused quiet save holds a destructive check until the place is saved', async () => {
  const { S, I } = open();
  putFile('Book.mp3', { title: 'Book', duration: 200 });
  await I.scan();
  const book = S.getBooks()[0];
  phone().db.fail = true;
  S.saveProgress(book, book.parts[0].id, 45, { quiet: true });
  phone().db.fail = false;
  await expect(I.deleteBookFiles(book)).rejects.toThrow(/save/i);
  expect(hasFile('Book.mp3')).toBe(true);
  S.retryUnsaved();
  expect(S.placeUnsaved()).toBe(false);
});

test('a destructive check already in flight is invalidated by leaving and returning', async () => {
  const { S, I } = open();
  I.watchFolder();
  putFile('Book.mp3', { title: 'Book', duration: 200 });
  await I.scan();
  const release = holdTags();
  const deleting = I.deleteBookFiles(S.getBooks()[0]);
  const check = expect(deleting).rejects.toThrow(/check/i);
  await flush(30);
  appGoes('background');
  appGoes('active');
  release();
  await check;
  expect(hasFile('Book.mp3')).toBe(true);
});

test('a delete only removes the files counted at confirmation', async () => {
  const { S, I } = open();
  putFile('Two/01.mp3', { title: 'First', duration: 200 });
  await I.scan();
  const displayed = S.getBooks()[0];
  putFile('Two/02.mp3', { title: 'Second', duration: 200 });
  await I.deleteBookFiles(displayed);
  expect(hasFile('Two/01.mp3')).toBe(false);
  expect(hasFile('Two/02.mp3')).toBe(true);
});

test('a failed recording check keeps the file and asks to try again', async () => {
  const { S, I } = open();
  putFile('Book.mp3', { title: 'Book', duration: 200 });
  await I.scan();
  mockTags.mockRejectedValueOnce(new Error('provider refused'));
  await expect(I.deleteBookFiles(S.getBooks()[0])).rejects.toThrow(/Try again/);
  expect(hasFile('Book.mp3')).toBe(true);
});

test('a file restored during tag reads stays visible when an older listing omitted it', async () => {
  const { S, I } = open();
  putFile('First.mp3', { title: 'First', duration: 200 }, 10);
  putFile('Moved.mp3', { title: 'Moved', duration: 300 });
  await I.scan();
  renameFile('Moved.mp3', 'Sub/Moved.mp3');
  const path = `${DOCS}/First.mp3`;
  const restored = phone().files.get(path)!;
  phone().files.delete(path);
  const release = holdTags();
  const scan = I.scan();
  await flush();
  phone().files.set(path, restored);
  release();
  await scan;
  expect(S.getData().tracks.map(t => t.file)).toEqual(expect.arrayContaining(['First.mp3', 'Sub/Moved.mp3']));
});

test('a newer recording identity at the same path cannot be deleted by the check already out', async () => {
  const { S, I } = open();
  putFile('Book.mp3', { title: 'Book', duration: 200 });
  await I.scan();
  const displayed = S.getBooks()[0];
  const release = holdTags();
  const deleting = I.deleteBookFiles(displayed);
  const check = expect(deleting).rejects.toThrow(/changed/);
  await flush(30);
  S.applyScan([{ ...displayed.parts[0], print: 'a-newer-print' }], []);
  release();
  await check;
  expect(hasFile('Book.mp3')).toBe(true);
});

test('the library has one state writer, including read recovery and quiet progress', () => {
  const src = readFileSync(join(__dirname, '../store.ts'), 'utf8');
  expect(src.match(/^\s*(?:let )?data(?:\.[a-z]+|: Data)?\s*=(?!=).+$/gm)?.map(line => line.trim())).toEqual([
    'let data: Data = firstRead();',
    'data = { ...data, ...next };',
  ]);
});

test('a jump still waiting on the audio engine holds a delete', async () => {
  const { S, I, P } = open();
  putFile('Book.mp3', { title: 'Book', duration: 200 });
  await I.scan();
  const book = S.getBooks()[0];
  await P.startPlayer();
  P.openBook(book.key);
  const native = phone().players[0];
  native.loaded(200);
  await flush();
  native.holdSeeks = true;
  P.seek(30);
  await expect(I.deleteBookFiles(book)).rejects.toThrow(/still moving/);
  expect(hasFile('Book.mp3')).toBe(true);
});

test('starting a book over cancels a queued older place only once the reset is saved', async () => {
  const { S, I } = open();
  putFile('Book.mp3', { title: 'Book', duration: 200 });
  await I.scan();
  const book = S.getBooks()[0];
  S.saveProgress(book, book.parts[0].id, 20);
  phone().db.fail = true;
  S.saveProgress(book, book.parts[0].id, 45, { quiet: true });
  expect(() => S.startAgain(book)).toThrow();
  expect(S.placeUnsaved()).toBe(true);
  phone().db.fail = false;
  S.startAgain(book);
  S.retryUnsaved();
  expect(S.getData().progress).toEqual([]);
});
