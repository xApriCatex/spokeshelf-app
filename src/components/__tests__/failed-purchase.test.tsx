// A purchase that fails ends the rating moment (41r): the real Pro page and the real purchase code (pro.native.ts) over a
// stand-in for Apple's store, then back to the real Library, all within the two minutes in which it would have asked.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { createContext, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { phone } from '../../../test-support/native-fakes';
import Library from '../../app/(tabs)/index';
import Pro from '../../app/pro';
import { blank } from '../../lib/model';
import { _state, BUY_MS, startPro } from '../../lib/pro.native';
import { BUY_FAILED, NO_STORE } from '../../lib/pro-common';
import { MOMENT_MS, noteHeard, noteTrouble } from '../../lib/rate';
import * as store from '../../lib/store';

jest.setTimeout(20_000); // the first test draws the whole screen for the first time: over 5 s on a busy PC
const mockAsked = { n: 0 };
const mockAt = { screen: 'library', set: new Set<() => void>() };
const mockScreen = createContext('library');
jest.mock('expo-store-review', () => ({ isAvailableAsync: async () => true, requestReview: async () => { mockAsked.n++; } }));
jest.mock('expo-file-system', () => jest.requireActual('../../../test-support/native-fakes').fsModule());
jest.mock('expo-secure-store', () => jest.requireActual('../../../test-support/native-fakes').secureStoreModule());
jest.mock('expo-iap', () => jest.requireActual('../../../test-support/native-fakes').iapModule());
// Two screens, one in front at a time: an effect runs while its own screen is in front, as on the phone.
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useFocusEffect: (run: () => undefined | (() => void)) => {
    const R = jest.requireActual<typeof import('react')>('react');
    const mine = R.useContext(mockScreen);
    const [on, setOn] = R.useState(mockAt.screen === mine);
    R.useEffect(() => { const l = () => setOn(mockAt.screen === mine); mockAt.set.add(l); return () => { mockAt.set.delete(l); }; }, [mine]);
    R.useEffect(() => (on ? run() : undefined), [on, run]);
  },
}));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('../../lib/db', () => {
  const ok = () => {};
  return { loadAll: () => jest.requireActual('../../lib/model').blank(), loadProblem: () => 0, trackIndexUnreadable: () => false,
    putSetting: ok, putProgress: ok, batch: (f: () => void) => f() };
});
jest.mock('../../components/books', () => ({ BookRow: () => null, IconButton: () => null, runImport: () => {}, playStory: () => {}, useSt: () => ({}) }));
jest.mock('../../lib/importer', () => ({ useScanProgress: () => ({ busy: false, error: null, done: 0, total: 0, checked: true }) }));
jest.mock('../../lib/player', () => { const now = { failed: false, playing: false }; return { getNow: () => now, useNow: () => now }; });
jest.mock('../../lib/pro', () => jest.requireActual('../../lib/pro.native'));

const later = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const goTo = async (name: 'library' | 'pro') => { await act(async () => { mockAt.screen = name; mockAt.set.forEach(l => l()); }); await later(100); };
const On = ({ name, children }: { name: string; children: ReactNode }) => <mockScreen.Provider value={name}>{children}</mockScreen.Provider>;
const listen = (minutes: number) => act(async () => { for (let i = 0; i < minutes * 120; i++) noteHeard(0.5); });

/** Six minutes of a book heard and paused, then the Pro page and its button. */
async function buys(answer: { code: string; message: string } | 'no answer') {
  phone().iap.buying = answer;
  await render(<><On name="library"><Library /></On><On name="pro"><Pro /></On></>);
  await act(async () => { void startPro(); });
  await later(100);
  await goTo('pro');
  await listen(6);
  await fireEvent.press(screen.getByRole('button', { name: 'Get Pro for £2.99' }));
  await later(100);
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  Object.defineProperty(AppState, 'currentState', { get: () => 'active', configurable: true });
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockAsked.n = 0; mockAt.screen = 'library'; mockAt.set.clear();
  noteTrouble();
  Object.assign(store.getData(), blank());
});
afterEach(() => { jest.useRealTimers(); });

test.each([
  ['Apple refused it', { code: 'purchase-error', message: 'SKErrorDomain 0' }, BUY_FAILED],
  ['the connection dropped', { code: 'network-error', message: 'NSURLErrorDomain -1005' }, NO_STORE],
])('a purchase that failed (%s): said on the Pro page, and no rating asked back on the Library until five more minutes', async (_, answer, words) => {
  await buys(answer);
  expect(screen.getByText(words)).toBeTruthy();
  await goTo('library');
  await later(10_000);
  expect(mockAsked.n).toBe(0);
  await goTo('pro');
  await listen(5); // it went well again; the failure is still written on the Pro page
  await goTo('library');
  await later(2000);
  expect(mockAsked.n).toBe(1);
});

test('a purchase Apple never answered: nothing while it runs, nor once it is given up on', async () => {
  await buys('no answer');
  expect(_state().busy).toBe(true);
  await goTo('library'); // walked away from it
  await later(10_000);
  expect(mockAsked.n).toBe(0);
  await later(BUY_MS - 10_000);
  expect(_state().busy).toBe(false);
  expect(BUY_MS + 5000).toBeLessThan(MOMENT_MS); // the moment itself has not passed yet
  await later(5000);
  expect(mockAsked.n).toBe(0);
});

test('Cancel in Apple\'s sheet is a change of mind, not a failure: the moment stays', async () => {
  await buys({ code: 'user-cancelled', message: 'cancelled' });
  expect(_state()).toMatchObject({ busy: false, error: null });
  await goTo('library');
  await later(2000);
  expect(mockAsked.n).toBe(1);
});
