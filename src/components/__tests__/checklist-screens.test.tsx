import { render, screen } from '@testing-library/react-native';

import BookScreen from '../../app/book/[key]';
import Now from '../../app/now';
import Pro from '../../app/pro';
import { Notices } from '../notices';

const mockNotice = { readFailed: false, saveFailed: false, placeFailed: false, problem: 0, flash: null };
const mockScan = { busy: false, checked: true };
const mockPrice = { pro: false, price: null as string | null, product: 'loading', error: null, status: 'free', busy: false };
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null }, useLocalSearchParams: () => ({ key: 'book' }),
  router: { back: jest.fn(), replace: jest.fn() }, useFocusEffect: jest.fn(),
}));
jest.mock('@/lib/importer', () => ({ useScanProgress: () => mockScan, scan: jest.fn() }));
jest.mock('@/lib/pro', () => ({
  ...jest.requireActual('@/lib/pro-common'), usePro: () => mockPrice, loadPrice: jest.fn(), buy: jest.fn(),
}));
jest.mock('@/lib/store', () => ({
  useNotices: () => mockNotice, useBooks: () => [], useData: () => ({ settings: { theme: 'paper' } }),
  retrySaving: jest.fn(() => true),
}));
jest.mock('@/lib/player', () => ({ useNow: () => ({ key: null }) }));
jest.mock('@/components/books', () => ({ IconButton: () => null }));

beforeEach(() => {
  Object.assign(mockNotice, { readFailed: false, saveFailed: false, placeFailed: false });
  Object.assign(mockScan, { busy: false, checked: true });
  Object.assign(mockPrice, { price: null, product: 'loading' });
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
