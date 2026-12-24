// When Apple's rating prompt comes up (43fx, 41r), on the real Library: as someone stops a book of theirs after five
// minutes or more. Never on opening the app, never while a book plays, never after something went wrong or was refused,
// never twice for one moment, and never later: a moment not used is gone, and the next five minutes earn a new one.
/* eslint-disable @typescript-eslint/no-require-imports -- a fake's own parts are loaded inside it */
import { act, render } from '@testing-library/react-native';
import { ActionSheetIOS, Alert, AppState } from 'react-native';

import Library from '../../app/(tabs)/index';
import { failed } from '../../components/attempt';
import { ask, confirm, menu, notify } from '../../components/confirm';
import { RatingMoment } from '../../components/rating-moment';
import type { Progress } from '../library';
import { blank } from '../model';
import { MOMENT_MS, noteHeard, noteTrouble } from '../rate';
import * as store from '../store';
import { STORY } from '../story';

jest.setTimeout(20_000); // the first test draws the whole screen for the first time: over 5 s on a busy PC
const mockAsked = { n: 0, breaks: false };
const mockFocus = { on: true, set: new Set<() => void>() };
const mockDb = { refuse: false };
/** What the player and the reading-in of files say, as the screens hear it. */
const mockSays = { failed: false, playing: false, busy: false, error: null as string | null, set: new Set<() => void>() };
jest.mock('expo-store-review', () => ({ isAvailableAsync: async () => true, requestReview: async () => { if (mockAsked.breaks) throw new Error('no window'); mockAsked.n++; } }));
jest.mock('../db', () => {
  const write = () => { if (mockDb.refuse) throw new Error('database or disk is full'); };
  return { loadAll: () => jest.requireActual('../model').blank(), loadProblem: () => 0, trackIndexUnreadable: () => false, checkWritable: write,
    putSetting: write, putProgress: write, delProgress: write, replaceAll: write, batch: (f: () => void) => { write(); f(); } };
});
// useFocusEffect as the phone runs it: the effect runs while the screen is showing, and is undone when it is left.
jest.mock('expo-router', () => ({
  router: { push: () => {} },
  useFocusEffect: (run: () => undefined | (() => void)) => {
    const R = require('react');
    const [on, setOn] = R.useState(mockFocus.on);
    R.useEffect(() => { const l = () => setOn(mockFocus.on); mockFocus.set.add(l); return () => { mockFocus.set.delete(l); }; }, []);
    R.useEffect(() => (on ? run() : undefined), [on, run]);
  },
}));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('../../components/books', () => ({ BookRow: () => null, IconButton: () => null, runImport: () => {}, playStory: () => {}, useSt: () => ({}) }));
const mockHear = (l: () => void) => { mockSays.set.add(l); return () => { mockSays.set.delete(l); }; };
jest.mock('../importer', () => ({ useScanProgress: () => {
  const { busy, error } = JSON.parse(require('react').useSyncExternalStore(mockHear, () => JSON.stringify(mockSays)));
  return { busy, error, done: 0, total: 0, checked: true };
} }));
jest.mock('../player', () => ({ getNow: () => mockSays, useNow: () => JSON.parse(require('react').useSyncExternalStore(mockHear, () => JSON.stringify(mockSays))) }));
jest.mock('../pro', () => ({ ...jest.requireActual('../pro-common'), isPro: () => false, usePro: () => ({ pro: false }) }));

let foreground = 'active';
Object.defineProperty(AppState, 'currentState', { get: () => foreground, configurable: true });
let toApp: ((s: string) => void)[] = [];

const later = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const show = (on: boolean) => act(async () => { mockFocus.on = on; mockFocus.set.forEach(l => l()); });
const goTo = (state: string) => act(async () => { foreground = state; toApp.forEach(f => f(state)); });
const comeBack = () => goTo('active');
const say = (x: Partial<typeof mockSays>) => act(async () => { Object.assign(mockSays, x); mockSays.set.forEach(l => l()); });
const used = () => store.getData().settings.rateAsked;
/** Minutes of a book just heard, as player.native.ts reports them (twice a second). */
const listen = (minutes: number) => act(async () => { for (let i = 0; i < minutes * 120; i++) noteHeard(0.5); });
const done = (i: number): Progress => ({ id: `p${i}`, book: `b${i}`, part: `t${i}`, file: `${i}.mp3`, size: 1, at: 0, finished: true, updatedAt: i }) as unknown as Progress;

/** The app as just opened, on the Library, on a phone that holds these settings and this many finished books. */
async function open(more: Partial<ReturnType<typeof blank>['settings']> = {}, finished = 0) {
  store.retrySaving();
  noteTrouble(); // nothing heard yet, as in an app just opened
  Object.assign(store.getData(), { ...blank(), progress: Array.from({ length: finished }, (_, i) => done(i)), settings: { ...blank().settings, ...more } });
  await render(<Library />);
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  toApp = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, f: (s: string) => void) => { toApp.push(f); return { remove: () => { toApp = toApp.filter(x => x !== f); } }; }) as never);
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockAsked.n = 0; mockAsked.breaks = false; foreground = 'active'; mockFocus.on = true; mockFocus.set.clear(); mockDb.refuse = false;
  Object.assign(mockSays, { failed: false, playing: false, busy: false, error: null }); mockSays.set.clear();
});
afterEach(() => { jest.useRealTimers(); });

test('four minutes ask nothing; after five it asks once, back on the Library; more listening never does', async () => {
  await open();
  await listen(4);
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(0);
  await listen(1);
  await later(5000);
  expect(mockAsked.n).toBe(0); // the phone is still in a pocket
  await comeBack();
  await later(1000);
  expect(mockAsked.n).toBe(0);
  await later(1000);
  expect(mockAsked.n).toBe(1);
  expect(used()).toBe(1);
  await listen(600);
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(1);
});

test('listened to last night, the app closed by the phone since: nothing the next morning, and nothing was written down', async () => {
  await open();
  await listen(60);
  expect(store.getData().settings).toEqual({ ...blank().settings, rateAsked: 0 });
  const get = store.getData, mark = jest.fn(() => true);
  let asking: Promise<void> | undefined;
  jest.isolateModules(() => { asking = (require('../rate') as typeof import('../rate')).askNow(get, mark, () => true); }); // the app started afresh
  await later(5000);
  await asking;
  expect([mockAsked.n, mark.mock.calls.length]).toEqual([0, 0]);
});

test.each([0, 1, 2, 5, 40])('opened after the update from the live version with %s finished books: nothing is asked', async finished => {
  await open({}, finished);
  await later(60_000);
  await goTo('background');
  await comeBack();
  await later(60_000);
  expect(mockAsked.n).toBe(0);
});

test('left with nothing playing before it came up: gone, not kept for later; the next five minutes earn it again', async () => {
  await open();
  await say({ playing: true });
  await listen(6);
  await say({ playing: false }); // stopped, and gone at once
  await later(300);
  await goTo('inactive');
  await goTo('background');
  await later(3 * 3_600_000);
  await comeBack();
  await later(10_000);
  expect([mockAsked.n, used()]).toEqual([0, 0]);
  await listen(4);
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(0);
  await listen(1);
  await comeBack();
  await later(5000);
  expect([mockAsked.n, used()]).toEqual([1, 1]);
});

test('left with nothing playing and back within seconds: still gone, whoever comes back is on something else', async () => {
  await open();
  await listen(6);
  await goTo('background');
  await later(3000);
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(0);
});

test('heard with the phone locked: asked on coming back soon after the last word', async () => {
  await open();
  await say({ playing: true });
  await goTo('background');
  await listen(30);
  await say({ playing: false }); // paused on the lock screen
  await later(20_000);
  expect(mockAsked.n).toBe(0);
  await comeBack();
  await later(2000);
  expect(mockAsked.n).toBe(1);
});

test('the book ended in a pocket, the phone picked up long after: the moment has gone, and is earned from the start', async () => {
  await open();
  await say({ playing: true });
  await goTo('background');
  await listen(30);
  await say({ playing: false }); // the sleep timer
  await later(MOMENT_MS + 1000);
  await comeBack();
  await later(5000);
  expect([mockAsked.n, used()]).toEqual([0, 0]);
  await listen(4); // not added to the thirty that went by
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(0);
});

test.each([['on, as the phone slept', 3_600_000], ['back, by hand or by a time zone', -3_600_000]])('a clock that moved %s ends the moment too', async (_, by) => {
  await open();
  await say({ playing: true });
  await goTo('background');
  await listen(6);
  await say({ playing: false });
  jest.setSystemTime(Date.now() + by); // the app's own steady clock stood still meanwhile
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(0);
});

type Buttons = { text?: string; onPress?: (v?: string) => void }[];
/** Opens one of the app's menus or questions; what it returns closes it, as the person would. */
const OPENS: [string, () => () => void][] = [
  ['a menu', () => {
    const sheet = jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation(() => {});
    menu('Sleep timer', [{ label: 'In 5 minutes', run: () => {} }]);
    return () => sheet.mock.calls[0][1](1); // Cancel, or a tap beside it
  }],
  ['a question', () => { const box = jest.spyOn(Alert, 'alert').mockImplementation(() => {}); void confirm('Delete?', 'x', 'Delete'); return () => (box.mock.calls[0][2] as Buttons)[0].onPress!(); }],
  ['a message', () => { const box = jest.spyOn(Alert, 'alert').mockImplementation(() => {}); notify('Emma', 'By Jane Austen'); return () => (box.mock.calls[0][2] as Buttons)[0].onPress!(); }],
  ['a note being written', () => { const box = jest.spyOn(Alert, 'prompt').mockImplementation(() => {}); void ask('Add a note', 'x', 'Save'); return () => (box.mock.calls[0][2] as Buttons)[1].onPress!('Good bit'); }],
];

test.each(OPENS)('%s opened while it waits: nothing lands on top of it; it comes once that is closed', async (_, opens) => {
  await open();
  await listen(6);
  await comeBack();
  await later(1000);
  let close = () => {};
  await act(async () => { close = opens(); });
  await later(30_000);
  await comeBack(); // a call came in and went again
  await later(5000);
  expect([mockAsked.n, used()]).toEqual([0, 0]);
  await act(async () => close());
  await later(1000);
  expect(mockAsked.n).toBe(0);
  await later(1000);
  expect(mockAsked.n).toBe(1);
});

test.each(OPENS)('%s opened first, then the sleep timer stops the book under it: nothing until it is closed', async (_, opens) => {
  await open();
  await say({ playing: true });
  await listen(6);
  let close = () => {};
  await act(async () => { close = opens(); });
  await say({ playing: false });
  await later(60_000);
  expect([mockAsked.n, used()]).toEqual([0, 0]);
  await act(async () => close());
  await later(2000);
  expect([mockAsked.n, used()]).toEqual([1, 1]);
});

test('one question straight after another (a menu, then "Delete?"): both must be closed', async () => {
  await open();
  await listen(6);
  let closeBox = () => {};
  const sheet = jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation(() => {});
  await act(async () => { menu('Emma', [{ label: 'Delete from iPhone…', run: () => { closeBox = OPENS[1][1](); } }]); });
  await act(async () => { sheet.mock.calls[0][1](0); });
  await comeBack();
  await later(10_000);
  expect(mockAsked.n).toBe(0);
  await act(async () => { closeBox(); closeBox(); }); // told twice: counts once
  await later(2000);
  expect(mockAsked.n).toBe(1);
});

test('something refused as it waits (an import, a purchase, a save): nothing then, nor on coming back, until earned again', async () => {
  await open();
  await listen(6);
  await comeBack();
  await later(1000);
  const said = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await act(async () => { failed("Couldn't import", 'The iPhone is full.'); });
  expect(said).toHaveBeenCalledWith("Couldn't import", 'The iPhone is full.', expect.anything(), expect.anything());
  await act(async () => { (said.mock.calls[0][2] as Buttons)[0].onPress!(); }); // read, and closed
  await later(5000);
  await comeBack();
  await later(5000);
  expect([mockAsked.n, used()]).toEqual([0, 0]);
  await listen(5);
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(1);
});

test('two screens that both think they are in front ask once between them', async () => {
  await open();
  await render(<><RatingMoment /><RatingMoment /></>);
  await listen(6);
  await comeBack();
  await later(5000);
  expect([mockAsked.n, used()]).toEqual([1, 1]);
});

test('the phone could not put it up: it does not count as asked, and comes after the next five minutes, not at once', async () => {
  await open();
  mockAsked.breaks = true;
  await listen(6);
  await comeBack();
  await later(5000);
  expect([mockAsked.n, used()]).toEqual([0, 0]);
  mockAsked.breaks = false;
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(0);
  await listen(5);
  await comeBack();
  await later(5000);
  expect([mockAsked.n, used()]).toEqual([1, 1]);
});

test('never while a book is playing; it comes when it is paused', async () => {
  await open();
  await say({ playing: true });
  await listen(6);
  await comeBack();
  await later(60_000);
  expect(mockAsked.n).toBe(0);
  await say({ playing: false });
  await later(1000);
  await say({ playing: true }); // played on before it settled
  await later(5000);
  expect(mockAsked.n).toBe(0);
  await say({ playing: false });
  await later(2000);
  expect(mockAsked.n).toBe(1);
});

test('someone the older version asked at the first finished book is asked again only at the fifth', async () => {
  await open({}, 1);
  expect(used()).toBe(1);
  await listen(5);
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(0);
  await act(async () => { store.getData().progress.push(done(1), done(2), done(3), done(4)); });
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(1);
  expect(used()).toBe(2);
});

test.each(['tracks', 'missing'] as const)('the story that comes with the app, finished, is not one of the five (its file in the library\'s %s)', async where => {
  await open({ rateAsked: 1 }, 4);
  await act(async () => {
    Object.assign(store.getData(), { [where]: [{ id: 't4', file: STORY.file, size: STORY.size, print: STORY.print }] });
    store.getData().progress.push(done(4)); // the story, part t4
  });
  await listen(5);
  await comeBack();
  await later(5000);
  expect([mockAsked.n, used()]).toEqual([0, 1]);
  await act(async () => { store.getData().progress.push(done(5)); }); // a fifth book of their own
  await comeBack();
  await later(5000);
  expect([mockAsked.n, used()]).toEqual([1, 2]);
});

test('asked by the older version, then that book started again or marked not finished: still not asked again', async () => {
  await open({}, 1);
  await act(async () => { store.getData().progress.pop(); });
  await listen(5);
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(0);
});

test('books ticked off by hand before any listening do not use the first ask up', async () => {
  await open();
  await act(async () => { store.getData().progress.push(done(1)); });
  await listen(5);
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(1);
});

test('the Library left for another screen before it settled: nothing there, nothing marked; it comes on coming back', async () => {
  await open();
  await listen(5);
  await comeBack();
  await later(500);
  await show(false);
  await later(5000);
  expect(mockAsked.n).toBe(0);
  expect(used()).toBe(0);
  await show(true);
  await later(2000);
  expect(mockAsked.n).toBe(1);
});

test.each<[string, () => unknown, () => unknown]>([
  ['a file would not load', () => say({ failed: true }), () => say({ failed: false })],
  ['the book folder could not be read', () => say({ error: 'x' }), () => say({ error: null })],
  ['a save was refused', () => act(async () => { mockDb.refuse = true; try { store.setSetting('speed', 1.5); } catch { /* refused */ } }), () => act(async () => { mockDb.refuse = false; store.retrySaving(); })],
])('after something went wrong (%s) nothing is asked, even once put right, until a book has played well again', async (_, breaks, mends) => {
  await open();
  await listen(5);
  await breaks();
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(0);
  await mends();
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(0);
  await listen(5);
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(1);
});

test('a phone too full to keep the mark: nothing is asked, nothing is remembered as asked, and the next success asks', async () => {
  await open();
  await listen(6);
  mockDb.refuse = true;
  await comeBack();
  await later(5000);
  expect([mockAsked.n, used()]).toEqual([0, 0]);
  await act(async () => { mockDb.refuse = false; store.retrySaving(); });
  await listen(5);
  await comeBack();
  await later(5000);
  expect([mockAsked.n, used()]).toEqual([1, 1]);
});

test('while files are being read in it waits', async () => {
  await open({ rateAsked: 0 });
  await say({ busy: true });
  await listen(5);
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(0);
  await say({ busy: false });
  await later(2000);
  expect(mockAsked.n).toBe(1);
});
