import { render, screen } from '@testing-library/react-native';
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
import { blank as mockBlank } from '../../lib/model';

const mockNotice = { readFailed: false, indexUnreadable: false, saveFailed: false, placeFailed: false, problem: 0, flash: null };
const mockScan = { busy: false, checked: true };
const mockPrice = { pro: false, price: null as string | null, product: 'loading', error: null, status: 'free', busy: false };
let mockRoute: ReactElement | null = null;
jest.mock('expo-router', () => ({
  DefaultTheme: { colors: {} }, DarkTheme: { colors: {} },
  ThemeProvider: ({ children }: { children: ReactElement }) => children,
  Stack: Object.assign(() => mockRoute, { Screen: () => null }), useLocalSearchParams: () => ({ key: 'book' }),
  router: { back: jest.fn(), replace: jest.fn() }, useFocusEffect: jest.fn(),
}));
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('@/lib/importer', () => ({
  useScanProgress: () => mockScan, scan: jest.fn(async () => 'ok'), watchFolder: () => () => {}, tidyCovers: () => {},
}));
jest.mock('@/lib/pro', () => ({
  ...jest.requireActual('@/lib/pro-common'), usePro: () => mockPrice, loadPrice: jest.fn(), buy: jest.fn(), startPro: jest.fn(),
}));
jest.mock('@/lib/store', () => ({
  useNotices: () => mockNotice, useBooks: () => [], getBooks: () => [], useData: () => mockBlank(),
  retrySaving: jest.fn(() => true),
}));
jest.mock('@/lib/player', () => ({ useNow: () => ({ key: null }), startPlayer: jest.fn() }));
jest.mock('@/lib/share', () => ({ sweepShares: jest.fn() }));
jest.mock('@/components/books', () => ({
  IconButton: () => null, BookRow: () => null, MiniPlayer: () => null, useSt: () => ({}),
}));

beforeEach(() => {
  Object.assign(mockNotice, { readFailed: false, indexUnreadable: false, saveFailed: false, placeFailed: false });
  Object.assign(mockScan, { busy: false, checked: true });
  Object.assign(mockPrice, { price: null, product: 'loading' });
});

test.each([
  ['empty library', <Library />], ['empty bookmarks', <Bookmarks />], ['missing book', <BookScreen />],
  ['settings', <Settings />], ['privacy', <Privacy />], ['paywall', <Pro />], ['unknown link', <NotFound />],
])('the root shows each blocked saving state over %s', async (_name, route) => {
  mockRoute = route;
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
