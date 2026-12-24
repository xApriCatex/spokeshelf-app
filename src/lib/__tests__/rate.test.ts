/* eslint-disable @typescript-eslint/no-require-imports -- each test opens the app afresh with require() */
// What counts as "listened to" for the rating prompt (43fx), in the phone player itself over the in-memory phone
// (test-support/native-fakes.ts). When the prompt then comes up is in rate-moment.test.tsx.
import { readFileSync } from 'fs';
import { join } from 'path';

import { appGoes, flush, phone, putFile, resetPhone, type FakePlayer } from '../../../test-support/native-fakes';
import { blank, checkData, cleanSettings } from '../model';

jest.mock('expo-file-system', () => jest.requireActual('../../../test-support/native-fakes').fsModule());
jest.mock('expo-audio', () => jest.requireActual('../../../test-support/native-fakes').audioModule());
jest.mock('react-native', () => jest.requireActual('../../../test-support/native-fakes').reactNativeModule());
jest.mock('expo', () => ({ requireOptionalNativeModule: () => null }));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn(async () => undefined) }));
jest.mock('expo-document-picker', () => ({}));
jest.mock('../db', () => jest.requireActual('../../../test-support/native-fakes').dbModule());
jest.mock('../pro', () => jest.requireActual('../../../test-support/native-fakes').proModule());
jest.mock('../tags', () => ({ readTags: (h: { __bytes?: Uint8Array }, name: string) => jest.requireActual('../../../test-support/native-fakes').fakeReadTags(h, name) }));

const player = (): FakePlayer => phone().players[phone().players.length - 1];
const STORY_BYTES = new Uint8Array(readFileSync(join(__dirname, '../../../assets/story/the-open-window.m4a')));
const mockAsked = { n: 0 };
jest.mock('expo-store-review', () => ({ isAvailableAsync: async () => true, requestReview: async () => { mockAsked.n++; } }));

/** Whether stopping now, on a calm screen, would bring the prompt up. It asks for real, so a due ask is used up. */
async function asks(): Promise<boolean> {
  const R = require('../rate') as typeof import('../rate');
  const before = mockAsked.n;
  const end = R.askNow(blank, () => true, () => true);
  await jest.advanceTimersByTimeAsync(1600);
  await end;
  return mockAsked.n > before;
}

/** The app opened with one book of these file lengths, playing from its start. */
async function playing(...files: number[]) {
  jest.resetModules();
  const S = require('../store') as typeof import('../store');
  const I = require('../importer.native') as typeof import('../importer.native');
  const P = require('../player.native') as typeof import('../player.native');
  files.forEach((d, i) => putFile(`Book/0${i + 1}.mp3`, { title: `Part ${i + 1}`, album: 'Book', duration: d }));
  await I.scan();
  const b = S.getBooks()[0];
  P.openBook(b.key, { play: true });
  player().loaded(files[0]);
  await flush();
  return { S, P, b };
}
/** Plays on, reported twice a second as the phone does. */
function hear(from: number, to: number) {
  for (let t = from; t <= to; t += 0.5) player().emit({ playing: true, currentTime: t });
}

beforeEach(() => {
  resetPhone();
  jest.useFakeTimers({ now: new Date(2026, 10, 24, 12, 0) });
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { appGoes('active'); jest.useRealTimers(); jest.restoreAllMocks(); });

test('five minutes heard earn it, also across a pause; less does not', async () => {
  await playing(3600);
  hear(0, 200);
  player().emit({ playing: false, currentTime: 200 });
  hear(200, 299);
  expect(await asks()).toBe(false);
  hear(299, 302);
  expect(await asks()).toBe(true);
});

test('a menu or question on the screen holds it back, however it was opened; closed, it is due again', async () => {
  await playing(3600);
  hear(0, 301);
  const { noteOpen } = require('../rate') as typeof import('../rate');
  const menu = noteOpen(), question = noteOpen();
  menu();
  menu(); // told twice: counts once
  expect(await asks()).toBe(false);
  question();
  expect(await asks()).toBe(true);
});

test('jumps are not listening: skipping through a book earns nothing', async () => {
  const { P } = await playing(3600);
  for (let at = 0; at < 3000; at += 30) { P.skipBy(30); await flush(); player().emit({ playing: true, currentTime: at + 30 }); }
  for (let at = 3000; at < 3500; at += 15) player().emit({ playing: true, currentTime: at }); // the lock screen's skip
  expect(await asks()).toBe(false);
});

test('a book skipped to its last seconds, or ticked off by hand, was not listened to', async () => {
  const { S, P, b } = await playing(3600);
  P.skipBy(3590);
  await flush();
  hear(3590, 3599.5);
  player().emit({ playing: false, currentTime: 3600, didJustFinish: true });
  expect(S.getData().progress[0].finished).toBe(true);
  P.setFinished(b, true);
  expect(await asks()).toBe(false);
});

test('a book with a file this iPhone can not play is not yet a success, however long the rest of it played', async () => {
  putFile('Book/02.wma', { title: 'Part 2', album: 'Book', duration: 60, playable: false });
  const { b } = await playing(3600);
  expect(b.parts.map(p => p.playable)).toEqual([true, false]);
  hear(0, 900);
  expect(await asks()).toBe(false);
});

test('the story that comes with the app earns nothing: it proves the player, not their own book', async () => {
  phone().files.set('file:///phone/Spokeshelf.app/the-open-window.m4a', { bytes: STORY_BYTES, mtime: 1 });
  jest.resetModules();
  const I = require('../importer.native') as typeof import('../importer.native');
  const P = require('../player.native') as typeof import('../player.native');
  const adding = I.addStory();
  await jest.advanceTimersByTimeAsync(5000);
  P.openBook(await adding, { play: true });
  player().loaded(452);
  await flush();
  hear(0, 440);
  expect(await asks()).toBe(false);
});

test('a full phone: the book plays on, and what was heard still counts', async () => {
  await playing(3600);
  phone().db.fail = true;
  expect(() => hear(0, 310)).not.toThrow();
  phone().db.fail = false;
  expect(await asks()).toBe(true);
});

test('how many asks are used survives a restart; a damaged number is left out without calling the library damaged', () => {
  expect(cleanSettings({ rateAsked: 1 })).toMatchObject({ rateAsked: 1 });
  for (const bad of ['1', -1, 1.5, null]) expect('rateAsked' in cleanSettings({ rateAsked: bad })).toBe(false);
  expect(checkData({ settings: { rateAsked: 'x' } }).bad).toBe(0);
});
