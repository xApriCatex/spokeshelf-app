/* eslint-disable import/first -- jest.mock must run before the imports */
// The way back after a jump (audit of 28 Dec 2026), on the iPhone's own player against the in-memory phone.
jest.mock('expo-file-system', () => jest.requireActual('../../../test-support/native-fakes').fsModule());
jest.mock('expo-audio', () => jest.requireActual('../../../test-support/native-fakes').audioModule());
jest.mock('react-native', () => jest.requireActual('../../../test-support/native-fakes').reactNativeModule());
jest.mock('expo', () => ({ requireOptionalNativeModule: () => null }));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn(async () => undefined) }));
jest.mock('expo-document-picker', () => ({}));
jest.mock('../db', () => jest.requireActual('../../../test-support/native-fakes').dbModule());
jest.mock('../pro', () => jest.requireActual('../../../test-support/native-fakes').proModule());
jest.mock('../player', () => jest.requireActual('../player.native'));
jest.mock('../tags', () => ({ readTags: (h: { __bytes?: Uint8Array }, name: string) => jest.requireActual('../../../test-support/native-fakes').fakeReadTags(h, name) }));

import { flush, phone, putFile, resetPhone, type FakePlayer } from '../../../test-support/native-fakes';

import { scan } from '../importer.native';
import * as P from '../player.native';
import { getBooks } from '../store';
import { getNote, goBack, jump, KEPT_MS, ONE_SEARCH_MS, wayBack } from '../way-back';

const player = (): FakePlayer => phone().players[phone().players.length - 1];
const loaded = async () => { player().loaded(3000); await flush(); };
/** What the player page offers now. */
const offered = () => wayBack(getNote(), getBooks()[0], P.getNow().time);

beforeAll(async () => {
  resetPhone();
  jest.useFakeTimers();
  for (let i = 1; i <= 4; i++) putFile(`Dune/0${i}.mp3`, { title: `Dune ${i}`, album: 'Dune', trackNo: i, duration: 3000 });
  await scan();
});
afterAll(() => { jest.useRealTimers(); });

test('a chapter tapped by mistake can be taken back to the second, still playing', async () => {
  const b = getBooks()[0];
  P.openBook(b.key, { part: b.parts[1].id, at: 1234, play: true });
  await loaded();
  player().emit({ playing: true, currentTime: 1234 });
  expect(offered()).toBeNull(); // opening a book is not a jump
  jump(b, P.nextChapter);
  await loaded();
  expect(P.getNow().part).toBe(b.parts[2].id);
  expect(offered()).toBeCloseTo(4234, 0);
  jump(b, P.nextChapter); // still looking: the way back stays where the search began
  await loaded();
  expect(offered()).toBeCloseTo(4234, 0);
  goBack();
  await loaded();
  expect(P.getNow().part).toBe(b.parts[1].id);
  expect(P.getNow().time).toBeCloseTo(4234, 0);
  expect(offered()).toBeNull();
});

test('a jump long after the last one leaves from the new place; an old way back is no longer offered', async () => {
  const b = getBooks()[0];
  jump(b, () => P.seek(100)); await loaded();
  expect(offered()).toBeCloseTo(4234, 0);
  jest.advanceTimersByTime(ONE_SEARCH_MS + 1);
  jump(b, () => P.seek(9100)); await loaded();
  expect(offered()).toBeCloseTo(100, 0);
  jest.advanceTimersByTime(KEPT_MS + 1);
  expect(offered()).toBeNull();
});

test('a small move, or a jump that goes nowhere, neither takes the place of the way back nor becomes one by listening on', async () => {
  const b = getBooks()[0];
  jest.advanceTimersByTime(KEPT_MS);
  jump(b, () => P.seek(500)); await loaded();
  jest.advanceTimersByTime(ONE_SEARCH_MS + 1);
  jump(b, () => P.seek(9500)); await loaded();
  expect(offered()).toBeCloseTo(500, 0);
  jest.advanceTimersByTime(ONE_SEARCH_MS + 1);
  jump(b, P.nextChapter); await loaded(); // the last chapter: there is no next one
  expect(offered()).toBeCloseTo(500, 0);
  goBack(); await loaded();
  jest.advanceTimersByTime(ONE_SEARCH_MS + 1);
  jump(b, () => P.seek(510)); await loaded();
  expect(wayBack(getNote(), b, 900)).toBeNull();
  jump(b, () => P.seek(545)); await loaded(); // small drags that add up to a real move
  jump(b, () => P.seek(580)); await loaded();
  expect(offered()).toBeCloseTo(500, 0);
});

test('nothing is offered for a short move, another book, a file that is gone, or a jump that failed', () => {
  const b = getBooks()[0], n = { key: b.key, part: b.parts[0].id, at: 500, jumped: 0 };
  expect(wayBack(n, b, 530, 1)).toBeNull();
  expect(wayBack(n, b, 800, 1)).toBe(500);
  expect(wayBack({ ...n, key: 'other' }, b, 800, 1)).toBeNull();
  expect(wayBack({ ...n, part: 'gone' }, b, 800, 1)).toBeNull();
  const was = getNote();
  expect(() => jump(b, () => { throw new Error('no'); })).toThrow('no');
  expect(getNote()).toBe(was);
});
