// Rule 43ht: the phone's own error text never reaches the person; the app's own sentences do.
import { errorWords, purchaseWords, TRY_AGAIN } from '../error-words';

const coded = (message: string, code: unknown = 'ERR_INTERNAL') => Object.assign(new Error(message), { code });
let logged: jest.SpyInstance;
beforeEach(() => { logged = jest.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { logged.mockRestore(); });

describe('errorWords', () => {
  it.each([
    "Couldn't keep the photo: there may be no room left on this phone. Nothing was changed.",
    'You already have an income source called Null & Error 5 Ltd.',
    'Some songs could not be added. Try again.',
    'Which one is it?',
    'It says "not ours."',
  ])('shows the app\'s own sentence: %s', text => {
    expect(errorWords(new Error(text))).toBe(text);
    expect(logged).not.toHaveBeenCalled();
  });

  it.each([
    ['a phone module', coded("The operation couldn't be completed. (NSURLErrorDomain error -1004.)")],
    ['the same text without its code', new Error("The operation couldn't be completed. (NSURLErrorDomain error -1004.)")],
    ['a wrapped phone error', new Error("Calling the 'writeAsync' function has failed\n→ Caused by: No space left.")],
    ['a coded sentence', coded('The file is not writable.')],
    ['the database', new Error('SQLITE_BUSY: database is locked.')],
    ['a file error', new Error("ENOENT: no such file or directory, open 'x'.")],
    ['a path', new Error('Could not open file:///var/mobile/x.json.')],
    ['a slip in the code', new TypeError('undefined is not a function.')],
    ['a note between two files', new Error('no answer')],
    ['no message', new Error('')],
    ['nothing', undefined],
    ['null', null],
    ['a bare text', 'boom.'],
    ['an object', { message: 42 }],
  ])('never shows %s', (_, e) => {
    expect(errorWords(e)).toBe(TRY_AGAIN);
    expect(errorWords(e, 'Own words.')).toBe('Own words.');
    expect(logged).toHaveBeenCalled(); // the raw text is kept for us
  });
});

describe('purchaseWords', () => {
  const say = (e: unknown) => purchaseWords(e, 'no store', 'failed');
  it('tells a dropped connection from a purchase that failed', () => {
    expect(say({ code: 'network-error', message: 'x' })).toBe('no store');
    expect(say({ code: 'service-timeout' })).toBe('no store');
    expect(say({ code: 'purchase-error', message: "The operation couldn’t be completed. (NSURLErrorDomain error -1004.)" })).toBe('no store');
    expect(say({ code: 'purchase-error', message: 'The Internet connection appears to be offline.' })).toBe('no store');
    expect(say({ code: 'purchase-error', message: 'ASDErrorDomain 507' })).toBe('failed');
    expect(say({ code: 'transaction-validation-failed', message: 'JWS' })).toBe('failed');
    expect(say(undefined)).toBe('failed');
  });
});
