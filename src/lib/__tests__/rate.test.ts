/* eslint-disable @typescript-eslint/no-require-imports -- each test opens the app afresh with require() */
// What counts as "listened to" for the rating prompt (43fx), in the phone player itself over the in-memory phone
// (test-support/native-fakes.ts). When the prompt then comes up is in rate-moment.test.tsx.
import { appGoes, flush, phone, putFile, resetPhone, type FakePlayer } from '../../../test-support/native-fakes';
import { checkData, cleanSettings } from '../model';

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
const saved = () => phone().db.settings as { listened?: boolean; rateAsked?: number };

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

test('five minutes heard are written down, also across a pause; less is not', async () => {
  await playing(3600);
  hear(0, 200);
  player().emit({ playing: false, currentTime: 200 });
  hear(200, 299);
  expect(saved().listened).toBeUndefined();
  hear(299, 302);
  expect(saved()).toMatchObject({ listened: true, rateAsked: 0 });
});

test('jumps are not listening: skipping through a book writes nothing down', async () => {
  const { P } = await playing(3600);
  for (let at = 0; at < 3000; at += 30) { P.skipBy(30); await flush(); player().emit({ playing: true, currentTime: at + 30 }); }
  for (let at = 3000; at < 3500; at += 15) player().emit({ playing: true, currentTime: at }); // the lock screen's skip
  expect(saved().listened).toBeUndefined();
});

test('a short book heard to its end counts; the older version\'s asks are written down from the books before it', async () => {
  const { S } = await playing(60);
  hear(0, 59);
  player().emit({ playing: false, currentTime: 60, didJustFinish: true });
  expect(S.getData().progress[0].finished).toBe(true);
  expect(saved()).toMatchObject({ listened: true, rateAsked: 0 });
});

test('a book ticked off by hand is not listening, and does not look like an ask the older version made', async () => {
  const { P, b } = await playing(3600);
  P.setFinished(b, true);
  expect(saved()).toEqual(expect.objectContaining({ rateAsked: 0 }));
  expect(saved().listened).toBeUndefined();
});

test('a full phone: the book plays on, and the five minutes are written down once there is room', async () => {
  await playing(3600);
  phone().db.fail = true;
  expect(() => hear(0, 310)).not.toThrow();
  expect(saved().listened).toBeUndefined();
  phone().db.fail = false;
  hear(310, 620);
  expect(saved().listened).toBe(true);
});

test('both marks survive a restart; damaged ones are left out without calling the library damaged', () => {
  expect(cleanSettings({ listened: true, rateAsked: 1 })).toMatchObject({ listened: true, rateAsked: 1 });
  for (const bad of ['1', -1, 1.5, null]) expect('rateAsked' in cleanSettings({ rateAsked: bad })).toBe(false);
  expect('listened' in cleanSettings({ listened: 'yes' })).toBe(false);
  expect(checkData({ settings: { rateAsked: 'x', listened: 0 } }).bad).toBe(0);
});
