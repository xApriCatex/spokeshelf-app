// Rule 43hx: the app comes back in another time zone. Its JavaScript starts afresh, once, and never under something half done.
/* eslint-disable @typescript-eslint/no-require-imports -- a fresh start of the app per test, which only require() inside isolateModules gives */
import { readFileSync } from 'fs';
import { join } from 'path';

const mockZone = { is: 'Europe/London' };
const mockReload = jest.fn();
let mockApp: ((s: string) => void)[] = [];
jest.mock('../zone', () => ({ zone: () => mockZone.is }));
jest.mock('expo', () => ({ reloadAppAsync: (why: string) => mockReload(why) }));
const mockIs = { state: 'active', keyboard: false };
jest.mock('react-native', () => ({
  AppState: { get currentState() { return mockIs.state; }, addEventListener: (_: string, f: (s: string) => void) => { mockApp.push(f); return { remove() {} }; } },
  Keyboard: { isVisible: () => mockIs.keyboard },
}));

let calm: () => boolean | Promise<boolean>;
function open(page = '/') {
  mockApp = [];
  let m!: typeof import('../zone-watch') & typeof import('../stay');
  jest.isolateModules(() => { m = { ...require('../zone-watch'), ...require('../stay') }; });
  m.watchZone(() => calm());
  m.onPage(page);
  return m;
}
const back = async (ms = 5000) => { mockApp.forEach(f => f('active')); await jest.advanceTimersByTimeAsync(ms); };
beforeEach(() => { jest.useFakeTimers(); calm = () => true; mockIs.state = 'active'; mockIs.keyboard = false; mockZone.is = 'Europe/London'; mockReload.mockReset().mockResolvedValue(undefined); jest.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { jest.useRealTimers(); });

test('the same time zone: nothing; another one: once, on the way back', async () => {
  open();
  await back(); await back();
  mockZone.is = 'America/New_York';
  mockApp.forEach(f => f('background')); await jest.advanceTimersByTimeAsync(5000);
  expect(mockReload).not.toHaveBeenCalled();
  await back(); await back();
  expect(mockReload).toHaveBeenCalledTimes(1);
});
test('iOS tells of it a moment after the app is back', async () => {
  open();
  await back(200);
  mockZone.is = 'Asia/Tokyo';
  await jest.advanceTimersByTimeAsync(5000);
  expect(mockReload).toHaveBeenCalledTimes(1);
});
test('not from a page someone is in the middle of, nor while something is unsaved, being typed or running', async () => {
  const m = open('/settings');
  mockZone.is = 'Asia/Tokyo';
  await back();
  m.onPage('/');
  calm = async () => false; await back();
  calm = () => { throw new Error('no'); }; await back();
  calm = async () => { m.onPage('/settings'); return true; }; await back(); // a page opened while the saving was waited for
  calm = () => true; mockIs.keyboard = true; m.onPage('/'); await back(); mockIs.keyboard = false;
  let done!: () => void;
  const run = m.holding(() => new Promise<void>(r => { done = r; }));
  await back();
  expect(mockReload).not.toHaveBeenCalled();
  done(); await run; await jest.advanceTimersByTimeAsync(5000); // over: no need to leave the app again
  expect(mockReload).toHaveBeenCalledTimes(1);
});
test('back from a flight in the middle of something: as soon as the first page is in front again, and not from the background', async () => {
  const m = open('/settings');
  mockZone.is = 'Asia/Tokyo';
  await back();
  mockIs.state = 'background'; m.onPage('/'); await jest.advanceTimersByTimeAsync(5000);
  expect(mockReload).not.toHaveBeenCalled();
  mockIs.state = 'active'; m.onPage('/'); await jest.advanceTimersByTimeAsync(5000);
  expect(mockReload).toHaveBeenCalledTimes(1);
});
test('held back by something unsaved or an Undo on offer: once that is over, without leaving the app', async () => {
  open(); calm = () => false; mockZone.is = 'Asia/Tokyo';
  await back(); await back();
  expect(mockReload).not.toHaveBeenCalled();
  calm = () => true; await jest.advanceTimersByTimeAsync(10_000);
  expect(mockReload).toHaveBeenCalledTimes(1);
});
test('a phone that does not say where it is, at the start or later, is left alone', async () => {
  mockZone.is = ''; open();
  mockZone.is = 'Asia/Tokyo'; await back();
  open(); mockZone.is = ''; await back();
  expect(mockReload).not.toHaveBeenCalled();
});
test('it failed: logged, and tried again', async () => {
  mockReload.mockRejectedValue(new Error('no'));
  open(); mockZone.is = 'Asia/Tokyo';
  await back();
  expect(console.warn).toHaveBeenCalled();
  expect(mockReload.mock.calls.length).toBeGreaterThan(1);
});
test('the root layout starts it and says which page is in front', () => {
  const s = readFileSync(join(__dirname, '../../app/_layout.tsx'), 'utf8');
  expect(s).toMatch(/useEffect\(\(\) => watchZone\(/);
  expect(s).toMatch(/useEffect\(\(\) => \{ onPage\(path\); \}, \[path\]\)/);
});
