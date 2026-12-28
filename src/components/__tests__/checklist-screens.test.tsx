import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';

import BookScreen from '../../app/book/[key]';
import Bookmarks from '../../app/(tabs)/bookmarks';
import Library from '../../app/(tabs)/index';
import NotFound from '../../app/+not-found';
import Root from '../../app/_layout';
import Now from '../../app/now';
import Privacy from '../../app/privacy';
import Pro from '../../app/pro';
import Settings from '../../app/settings';
import { Notices } from '../notices';
import { books, type Book } from '../../lib/library';
import { blank as mockBlank } from '../../lib/model';

const mockNotice = { readFailed: false, indexUnreadable: false, saveFailed: false, placeFailed: false, problem: 0, flash: null };
const mockScan = { busy: false, checked: true };
const mockPrice = { pro: false, price: null as string | null, product: 'loading', error: null, status: 'free', busy: false };
let mockRoute: ReactElement | null = null;
let mockBooks: Book[] = [];
const mockPlayer = { key: null as string | null, time: 0, playing: false, failed: false, sleepAt: null };
const mockSkipBy = jest.fn();
const mockSetSetting = jest.fn();
let mockLivePro = false;
const mockBook = () => books([{
  file: 'book.mp3', id: 'audio', size: 200, title: 'A book', artist: null, album: null, albumArtist: null, trackNo: null,
  discNo: null, year: null, genre: null, duration: 100, art: null, playable: true, addedAt: 1,
}]);
jest.mock('expo-router', () => ({ usePathname: () => '/',
  DefaultTheme: { colors: {} }, DarkTheme: { colors: {} },
  ThemeProvider: ({ children }: { children: ReactElement }) => children,
  Stack: Object.assign(() => mockRoute, { Screen: () => null }), useLocalSearchParams: () => ({ key: 'book' }),
  router: { back: jest.fn(), replace: jest.fn(), push: jest.fn() }, useFocusEffect: jest.fn(),
}));
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('@/lib/importer', () => ({
  useScanProgress: () => mockScan, scan: jest.fn(async () => 'ok'), watchFolder: () => () => {}, tidyCovers: () => {},
}));
jest.mock('@/lib/pro', () => ({
  ...jest.requireActual('@/lib/pro-common'), usePro: () => mockPrice, isPro: () => mockLivePro,
  loadPrice: jest.fn(), buy: jest.fn(), startPro: jest.fn(),
}));
jest.mock('@/lib/store', () => ({
  useNotices: () => mockNotice, useBooks: () => mockBooks, getBooks: () => mockBooks, useData: () => mockBlank(),
  skipLengths: (_settings?: unknown, pro = mockLivePro) => ({ back: pro ? 60 : 15, forward: pro ? 90 : 30 }),
  ownSpeedOn: () => false, setSetting: (...args: unknown[]) => mockSetSetting(...args),
  retrySaving: jest.fn(() => true),
}));
jest.mock('@/lib/player', () => ({ useNow: () => mockPlayer, startPlayer: jest.fn(), skipBy: (...args: unknown[]) => mockSkipBy(...args) }));
jest.mock('@/lib/share', () => ({ sweepShares: jest.fn() }));
jest.mock('@/components/books', () => {
  const { createElement } = jest.requireActual('react');
  const { Pressable } = jest.requireActual('react-native');
  return {
    IconButton: ({ label, onPress }: { label: string; onPress: () => void }) =>
      createElement(Pressable, { accessibilityLabel: label, accessibilityRole: 'button', onPress }),
    BookRow: () => null, MiniPlayer: () => null, Art: () => null, useSt: () => ({}),
  };
});

beforeEach(() => {
  Object.assign(mockNotice, { readFailed: false, indexUnreadable: false, saveFailed: false, placeFailed: false });
  Object.assign(mockScan, { busy: false, checked: true });
  Object.assign(mockPrice, { price: null, product: 'loading', pro: false });
  Object.assign(mockPlayer, { key: null, failed: false });
  mockBooks = [];
  mockLivePro = false;
  mockSkipBy.mockClear();
  mockSetSetting.mockClear();
});

test.each([
  ['empty library', Library], ['empty bookmarks', Bookmarks], ['missing book', BookScreen],
  ['settings', Settings], ['privacy', Privacy], ['paywall', Pro], ['unknown link', NotFound],
] as const)('the root shows each blocked saving state over %s', async (_name, Route) => {
  mockRoute = <Route />;
  const tree = await render(<Root />);
  for (const [state, text] of [
    ['readFailed', /couldn't open your library/], ['indexUnreadable', /couldn't read part/],
    ['saveFailed', /Couldn't save your library/], ['placeFailed', /Couldn't save your library/],
  ] as const) {
    mockNotice[state] = true;
    await tree.rerender(<Root />);
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    mockNotice[state] = false;
  }
});

test('the player sheet shows the saving warning even with nothing playing', async () => {
  mockNotice.placeFailed = true;
  await render(<Now />);
  expect(screen.getByText(/Nothing is playing/)).toBeTruthy();
  expect(screen.getByText(/Couldn't save/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
});

test.each([false, true])('the player sheet shows the library warning while a book is open (playback failed = %s)', async failed => {
  mockBooks = mockBook();
  Object.assign(mockPlayer, { key: mockBooks[0].key, failed });
  mockNotice.readFailed = true;
  await render(<Now />);
  expect(screen.getByText(/couldn't open your library/)).toBeTruthy();
});

test('a refund takes effect before old skip buttons redraw', async () => {
  mockBooks = mockBook();
  mockPlayer.key = mockBooks[0].key;
  mockPrice.pro = mockLivePro = true;
  await render(<Now />);
  mockLivePro = false;
  await fireEvent.press(screen.getByRole('button', { name: 'Back 60 seconds' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Forward 90 seconds' }));
  expect(mockSkipBy.mock.calls).toEqual([[-15], [30]]);
});

test('a purchase takes effect before old settings buttons redraw', async () => {
  await render(<Settings />);
  mockLivePro = true;
  await fireEvent.press(screen.getByText('Moss · Pro'));
  expect(mockSetSetting).toHaveBeenCalledWith('theme', 'moss');
  await fireEvent.press(screen.getAllByText('90 sec · Pro')[0]);
  expect(mockSetSetting).toHaveBeenCalledWith('skipBack', 90);
});

test('a failed save has priority over the unread library warning', async () => {
  mockNotice.readFailed = true;
  mockNotice.saveFailed = true;
  await render(<Notices />);
  expect(screen.getByText(/Couldn't save/)).toBeTruthy();
  expect(screen.queryByText(/couldn't open your library/)).toBeNull();
});

test('a missing book waits for the scan before offering a way back', async () => {
  mockScan.busy = true;
  const tree = await render(<BookScreen />);
  expect(screen.queryByText(/no longer in your library/)).toBeNull();
  expect(screen.getByText(/Looking for/)).toBeTruthy();
  mockScan.busy = false;
  await tree.rerender(<BookScreen />);
  expect(screen.getByRole('button', { name: 'Go to Library' })).toBeTruthy();
});

test.each(['loading', 'failed'])('a %s price never draws a buy button', async product => {
  mockPrice.product = product;
  await render(<Pro />);
  expect(screen.queryByRole('button', { name: /Get Pro/ })).toBeNull();
});
