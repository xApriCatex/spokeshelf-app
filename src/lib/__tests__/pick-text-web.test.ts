// APP-CHECKLIST 43ce: the browser preview's backup picker ends on every outcome. Cancel is quiet; a file the browser
// cannot read is refused in plain words, never a picker that never answers.
/* eslint-disable @typescript-eslint/no-require-imports -- the browser version is loaded by file name (jest picks .native) */
const { pickText } = require('../share.ts') as typeof import('../share');

type Input = { type: string; accept: string; files: { text(): Promise<string> }[] | null; onchange?: () => void; oncancel?: () => void; click(): void };
let input: Input;
beforeEach(() => {
  input = { type: '', accept: '', files: null, click() {} };
  (globalThis as { document?: unknown }).document = { createElement: () => input };
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

test('Cancel ends the picker quietly', async () => {
  const p = pickText();
  input.oncancel?.();
  await expect(p).resolves.toBeNull();
});

test('a picked file gives its text', async () => {
  const p = pickText();
  input.files = [{ text: async () => '{"a":1}' }];
  input.onchange?.();
  await expect(p).resolves.toBe('{"a":1}');
});

test('a file that cannot be read is refused in plain words', async () => {
  const p = pickText();
  input.files = [{ text: () => Promise.reject(new Error('NotReadableError')) }];
  input.onchange?.();
  await expect(p).rejects.toThrow(/couldn't read that file/i);
});
