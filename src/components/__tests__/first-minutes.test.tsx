// The first minutes on the real Library and player screens: an empty shelf always offers a way on, an import ends at the
// book, a refused file says why until it is read, and pausing in the player is the moment a rating is asked for.
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Alert, AppState, Linking } from 'react-native';

import Library from '../../app/(tabs)/index';
import Now from '../../app/now';
import { addStory, importFromFiles, type Imported } from '../../lib/importer';
import { type Track } from '../../lib/library';
import { blank } from '../../lib/model';
import { getNow, openBook } from '../../lib/player';
import { noteHeard, noteTrouble } from '../../lib/rate';
import * as store from '../../lib/store';
import { STORY } from '../../lib/story';

jest.setTimeout(20_000); // the first test draws the whole screen for the first time: over 5 s on a busy PC
const mockFocus = { on: true, set: new Set<() => void>() };
const mockAsked = { n: 0 };
jest.mock('expo-store-review', () => ({ isAvailableAsync: async () => true, requestReview: async () => { mockAsked.n++; } }));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn() },
  useFocusEffect: (run: () => undefined | (() => void)) => {
    const R = jest.requireActual<typeof import('react')>('react');
    const [on, setOn] = R.useState(mockFocus.on);
    R.useEffect(() => { const l = () => setOn(mockFocus.on); mockFocus.set.add(l); return () => { mockFocus.set.delete(l); }; }, []);
    R.useEffect(() => (on ? run() : undefined), [on, run]);
  },
}));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('../../lib/db', () => {
  const ok = () => {};
  return { loadAll: () => jest.requireActual('../../lib/model').blank(), loadProblem: () => 0, trackIndexUnreadable: () => false, checkWritable: ok, hideTracks: ok, putTracks: ok,
    putSetting: ok, putProgress: ok, delProgress: ok, replaceAll: ok, batch: (f: () => void) => f() };
});
jest.mock('../../lib/importer', () => ({
  useScanProgress: () => ({ busy: false, error: null, done: 0, total: 0, checked: true }), coverUri: () => null,
  importFromFiles: jest.fn(), addStory: jest.fn(), deleteBookFiles: jest.fn(),
}));
Object.defineProperty(AppState, 'currentState', { get: () => 'active', configurable: true });
const mockNow = { key: null as string | null, time: 0, duration: 0, playing: false, failed: false, sleepAt: null, set: new Set<() => void>() };
jest.mock('../../lib/player', () => ({
  getNow: () => mockNow, openBook: jest.fn(),
  useNow: () => JSON.parse(jest.requireActual<typeof import('react')>('react').useSyncExternalStore(
    l => { mockNow.set.add(l); return () => { mockNow.set.delete(l); }; }, () => JSON.stringify({ ...mockNow, set: 0 }))),
}));
jest.mock('../../lib/pro', () => ({ ...jest.requireActual('../../lib/pro-common'), isPro: () => false, usePro: () => ({ pro: false }) }));

const row = (file: string, more: Partial<Track> = {}): Track => ({ id: file, file, size: 1, title: file.replace(/\.\w+$/, ''), artist: 'Someone', albumArtist: null,
  album: null, trackNo: null, discNo: null, year: null, genre: null, duration: 600, art: null, playable: true, addedAt: 1, ...more });
const STORY_ROW = row(STORY.file, { title: STORY.title, artist: STORY.author, size: STORY.size, print: STORY.print });
const shelve = (...rows: Track[]) => store.applyScan(rows, []);
/** The words in the bar that says what just happened. */
const flash = async () => (await renderHook(() => store.useNotices())).result.current.flash?.text ?? '';
/** What the next import does: puts these files on the shelf, then says so. */
const picks = (rows: Track[], more: Partial<Imported> = {}) =>
  jest.mocked(importFromFiles).mockImplementation(async () => {
    shelve(...rows);
    return { added: rows.length, skipped: [], cantPlay: [], scanned: 'ok', books: rows.map(r => r.file), ...more };
  });
const press = (name: string | RegExp, role: 'button' | 'link' = 'button') => fireEvent.press(screen.getByRole(role, { name }));
const show = (on: boolean) => act(async () => { mockFocus.on = on; mockFocus.set.forEach(l => l()); });
let said: jest.SpyInstance; // each test's own: restoreMocks takes a spy off again
/** A message that stays until it is read was shown, in these words. */
const told = (title: string, words: unknown) => expect(said).toHaveBeenCalledWith(title, words, expect.anything(), expect.anything());

beforeEach(() => {
  jest.clearAllMocks();
  said = jest.spyOn(Alert, 'alert').mockImplementation((_title, _words, buttons) => buttons?.[0].onPress?.()); // read, and closed at once
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  noteTrouble();
  mockAsked.n = 0; mockFocus.on = true; mockFocus.set.clear();
  Object.assign(mockNow, { key: null, playing: false }); mockNow.set.clear();
  Object.assign(store.getData(), blank());
  store.setFlash('');
});

describe('a shelf with nothing on it', () => {
  test('offers three ways on, and says which books can never work here', async () => {
    const wrong = jest.spyOn(console, 'error');
    await render(<Library />);
    // A fragment here was given an onLayout it can't take: a red notice over the player in the preview.
    expect(wrong.mock.calls.filter(c => String(c[0]).includes('Invalid prop'))).toEqual([]);
    expect(screen.getByText('No books yet')).toBeTruthy();
    for (const b of ['Import from Files', 'Hear a short story']) expect(screen.getByRole('button', { name: b })).toBeTruthy();
    expect(screen.getByText(/The Open Window by Saki, 8 minutes/)).toBeTruthy();
    expect(screen.getByText(/Audible or Apple Books are copy-protected/)).toBeTruthy();
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await press('Open librivox.org', 'link');
    expect(open).toHaveBeenCalledWith('https://librivox.org');
    open.mockRejectedValue(new Error('no browser'));
    await press('Open librivox.org', 'link');
    await waitFor(() => told("Couldn't open Safari", expect.stringContaining('librivox.org')));
  });

  test('the story: one tap puts it on the shelf, plays it and opens the player; the button waits meanwhile', async () => {
    let finish: (key: string) => void = () => {};
    jest.mocked(addStory).mockImplementation(() => new Promise(r => { finish = r; }));
    await render(<Library />);
    await press('Hear a short story');
    await press('Opening the story…');
    expect(addStory).toHaveBeenCalledTimes(1);
    await act(async () => { shelve(STORY_ROW); finish(STORY.file); });
    expect(openBook).toHaveBeenCalledWith(STORY.file, { play: true });
    expect(router.push).toHaveBeenCalledWith('/now');
  });

  test('the story, but the listener has gone on to another screen: it is on the shelf and nothing starts by itself', async () => {
    let finish: (key: string) => void = () => {};
    jest.mocked(addStory).mockImplementation(() => new Promise(r => { finish = r; }));
    await render(<Library />);
    await press('Hear a short story');
    await show(false);
    await act(async () => { shelve(STORY_ROW); finish(STORY.file); });
    expect(openBook).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  test('the story on a full phone: says why, and the button can be pressed again', async () => {
    jest.mocked(addStory).mockRejectedValue(new Error('Your iPhone is full.'));
    await render(<Library />);
    await press('Hear a short story');
    told("Couldn't open the story", expect.any(String));
    expect(screen.getByRole('button', { name: 'Hear a short story' })).toBeTruthy();
  });
});

test('with only the story on the shelf the way to a book of their own stays; with one of their own it is gone', async () => {
  shelve(STORY_ROW);
  await render(<Library />);
  expect(screen.getByRole('button', { name: /^The Open Window, by Saki/ })).toBeTruthy();
  expect(screen.getByText('Now a book of your own')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Import from Files' })).toBeTruthy();
  expect(screen.queryByText('No books yet')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Hear a short story' })).toBeNull();
  await act(async () => shelve(row('Emma.m4b')));
  expect(screen.queryByText('Now a book of your own')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Import from Files' })).toBeNull();
});

describe('an import', () => {
  const EMMA = { pathname: '/book/[key]', params: { key: 'Emma.m4b' } };
  const run = async (from: string = 'Import from Files') => { await render(<Library />); await press(from); };

  test('of one book ends at that book, where Play is, from the empty shelf and from the plus alike', async () => {
    picks([row('Emma.m4b')]);
    await run();
    expect(router.push).toHaveBeenCalledWith(EMMA);
    expect(await flash()).toBe('Added Emma.');
    expect(said).not.toHaveBeenCalled();
  });
  test('from the plus button as well', async () => {
    shelve(row('Old.m4b'));
    picks([row('Emma.m4b')]);
    await run('Import books from Files');
    expect(router.push).toHaveBeenCalledWith(EMMA);
  });
  test('of several books stays on the shelf and says how many books, not files', async () => {
    picks([row('Emma.m4b'), row('Persuasion.m4b')]);
    await run();
    expect(router.push).not.toHaveBeenCalled();
    expect(await flash()).toBe('Added 2 books.');
  });
  test('never moves someone who has gone on to another screen', async () => {
    let finish = () => {};
    jest.mocked(importFromFiles).mockImplementation(() => new Promise(r => { finish = () => { shelve(row('Emma.m4b')); r({ added: 1, skipped: [], cantPlay: [], scanned: 'ok', books: ['Emma.m4b'] }); }; }));
    await run();
    await show(false);
    await act(async () => finish());
    expect(router.push).not.toHaveBeenCalled();
    expect(await flash()).toBe('Added Emma.');
  });
  test('refused: a message that stays says why, and names no more than four files', async () => {
    picks([], { skipped: ['Dune.aax: Only the Audible app can play it', 'b.x: no.', 'c.x: no', 'd.x: no', 'e.x: no', 'f.x: no'], books: [] });
    await run();
    told('Nothing was added', 'Dune.aax: Only the Audible app can play it.\n\nb.x: no.\n\nc.x: no.\n\nd.x: no.\n\nAnd 2 more.');
    expect(router.push).not.toHaveBeenCalled();
  });
  test('partly refused: the book is on the shelf, and the message about the rest is not covered by a new screen', async () => {
    picks([row('Emma.m4b')], { skipped: ['Dune.aax: Only the Audible app can play it.'] });
    await run();
    told("1 file wasn't added", 'Dune.aax: Only the Audible app can play it.');
    expect(router.push).not.toHaveBeenCalled();
  });
  test('cancelled says nothing', async () => {
    picks([]);
    await run();
    expect(said).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
    expect(await flash()).toBe('');
  });
  test('copied, and the shelf looks again by itself: says it will show in a moment, and claims no book', async () => {
    picks([row('Emma.m4b')], { scanned: 'later', books: [] });
    await run();
    expect(await flash()).toMatch(/^Added 1 file\. They will show in a moment\./);
    expect(said).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });
  test.each([[1, '1 file is copied', 'take it in'], [3, '3 files are copied', 'take them all in']])('copied (%s), and nothing comes by itself: no promise, but where the files are and how to try again', async (n, copied, all) => {
    picks(Array.from({ length: n }, (_, i) => row(`${i}.m4b`)), { scanned: 'failed', books: [], skipped: ['Dune.aax: no'] });
    await run();
    told('Not on your shelf yet', expect.stringMatching(new RegExp(`^${copied} into Spokeshelf's folder, but your library couldn't ${all}\\. To try again, open Settings and tap Check the books folder again\\.\n\nDune\\.aax: no\\.$`)));
    expect(said).toHaveBeenCalledTimes(1);
    expect(await flash()).toBe('');
    expect(router.push).not.toHaveBeenCalled();
  });
  test('of a kind the iPhone cannot play: added, and a message that stays says why', async () => {
    picks([row('Emma.ogg', { playable: false })], { cantPlay: ["Emma.ogg: OGG files can't be played on iPhone. Convert it first."] });
    await run();
    told("1 file can't be played", "Emma.ogg: OGG files can't be played on iPhone. Convert it first.");
    expect(router.push).not.toHaveBeenCalled();
  });
});

test('pausing their own book in the player after five minutes is the moment: asked there, once', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  try {
    shelve(row('Emma.m4b'));
    Object.assign(mockNow, { key: 'Emma.m4b', playing: true });
    await render(<Now />);
    expect(screen.getByText('Emma')).toBeTruthy();
    noteHeard(310);
    await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
    expect(mockAsked.n).toBe(0);
    await act(async () => { Object.assign(mockNow, { playing: false }); mockNow.set.forEach(l => l()); });
    expect(getNow().playing).toBe(false);
    await act(async () => { await jest.advanceTimersByTimeAsync(2000); });
    expect(mockAsked.n).toBe(1);
  } finally { jest.useRealTimers(); }
});
