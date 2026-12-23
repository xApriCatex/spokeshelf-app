// When the Library brings up Apple's rating prompt (43fx, 41r), on the real screen: nothing playing, after five minutes
// of a book were listened to. Never while a book plays, never after something went wrong, never twice, never once left.
/* eslint-disable @typescript-eslint/no-require-imports -- a fake's own parts are loaded inside it */
import { act, render } from '@testing-library/react-native';
import { AppState } from 'react-native';

import Library from '../../app/(tabs)/index';
import type { Progress } from '../library';
import { blank } from '../model';
import { noteHeard } from '../rate';
import * as store from '../store';

jest.setTimeout(20_000); // the first test draws the whole screen for the first time: over 5 s on a busy PC
const mockAsked = { n: 0 };
const mockFocus = { on: true, set: new Set<() => void>() };
const mockDb = { refuse: false };
/** What the player and the reading-in of files say, as the screens hear it. */
const mockSays = { failed: false, playing: false, busy: false, error: null as string | null, set: new Set<() => void>() };
jest.mock('expo-store-review', () => ({ isAvailableAsync: async () => true, requestReview: async () => { mockAsked.n++; } }));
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
jest.mock('../../components/books', () => ({ BookRow: () => null, IconButton: () => null, runImport: () => {}, useSt: () => ({}) }));
const mockHear = (l: () => void) => { mockSays.set.add(l); return () => { mockSays.set.delete(l); }; };
jest.mock('../importer', () => ({ useScanProgress: () => {
  const { busy, error } = JSON.parse(require('react').useSyncExternalStore(mockHear, () => JSON.stringify(mockSays)));
  return { busy, error, done: 0, total: 0, checked: true };
} }));
jest.mock('../player', () => ({ useNow: () => JSON.parse(require('react').useSyncExternalStore(mockHear, () => JSON.stringify(mockSays))) }));
jest.mock('../pro', () => ({ ...jest.requireActual('../pro-common'), isPro: () => false, usePro: () => ({ pro: false }) }));

let foreground = 'active';
Object.defineProperty(AppState, 'currentState', { get: () => foreground, configurable: true });
let toApp: ((s: string) => void)[] = [];

const later = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const show = (on: boolean) => act(async () => { mockFocus.on = on; mockFocus.set.forEach(l => l()); });
const comeBack = () => act(async () => { foreground = 'active'; toApp.forEach(f => f('active')); });
const say = (x: Partial<typeof mockSays>) => act(async () => { Object.assign(mockSays, x); mockSays.set.forEach(l => l()); });
const used = () => store.getData().settings.rateAsked;
/** Minutes of a book heard with the phone locked, as player.native.ts reports them (twice a second). */
const listen = (minutes: number) => act(async () => { for (let i = 0; i < minutes * 120; i++) noteHeard(0.5, store.getData, store.setSetting); });
const done = (i: number): Progress => ({ id: `p${i}`, book: `b${i}`, part: `t${i}`, file: `${i}.mp3`, size: 1, at: 0, finished: true, updatedAt: i }) as unknown as Progress;

/** The app as just opened, on the Library, on a phone that holds these settings and this many finished books. */
async function open(more: Partial<ReturnType<typeof blank>['settings']> = {}, finished = 0) {
  store.retrySaving();
  await listen(5); // what the test before left half heard is used up, and any trouble with it
  Object.assign(store.getData(), { ...blank(), progress: Array.from({ length: finished }, (_, i) => done(i)), settings: { ...blank().settings, ...more } });
  await render(<Library />);
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  toApp = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, f: (s: string) => void) => { toApp.push(f); return { remove: () => { toApp = toApp.filter(x => x !== f); } }; }) as never);
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockAsked.n = 0; foreground = 'active'; mockFocus.on = true; mockFocus.set.clear(); mockDb.refuse = false;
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

test('listened to last night, the app closed by the phone since: asked on the Library the next morning, once', async () => {
  await open({ listened: true, rateAsked: 0 });
  await later(2000);
  expect(mockAsked.n).toBe(1);
  await show(false);
  await show(true);
  await later(5000);
  expect(mockAsked.n).toBe(1);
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

test('the Library or the app left before it settled: nothing then, nothing marked; it comes the next time', async () => {
  await open();
  await listen(5);
  await comeBack();
  await later(500);
  await show(false);
  await later(5000);
  expect(mockAsked.n).toBe(0);
  await show(true);
  await later(500);
  foreground = 'background';
  await later(5000);
  expect(mockAsked.n).toBe(0);
  expect(used()).toBe(0);
  await comeBack();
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

test('a phone too full to keep the mark: nothing is asked', async () => {
  await open({ listened: true, rateAsked: 0 });
  mockDb.refuse = true;
  await later(5000);
  expect(mockAsked.n).toBe(0);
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
