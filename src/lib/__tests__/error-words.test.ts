// Rule 43ht: the phone's own error text never reaches the person; the app's own sentences do.
import { ALREADY_BOUGHT, AppError, errorWords, purchaseWords, TRY_AGAIN } from '../error-words';

const coded = (message: string, code: unknown = 'ERR_INTERNAL') => Object.assign(new Error(message), { code });
let logged: jest.SpyInstance;
beforeEach(() => { logged = jest.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { logged.mockRestore(); });

describe('errorWords', () => {
  it.each([
    "Couldn't keep the photo: there may be no room left on this phone. Nothing was changed.",
    'You already have one called MyDomain.', // a person's own words may look like an error code
    'You already have one called SQLITE_BUSY: Null & Error -5 Ltd.',
  ])('shows the app\'s own sentence: %s', text => {
    const e = new AppError(text);
    expect(e).toBeInstanceOf(Error);
    expect(errorWords(e)).toBe(text);
    expect(logged).not.toHaveBeenCalled();
  });

  it.each([
    ['a phone module', coded("The operation couldn't be completed. (NSURLErrorDomain error -1004.)")],
    ['a plain sentence that is not ours', new Error('The file is not writable.')],
    ['a wrapped phone error', new Error("Calling the 'writeAsync' function has failed\n→ Caused by: No space left.")],
    ['the database', new Error('SQLITE_BUSY: database is locked.')],
    ['a slip in the code', new TypeError('undefined is not a function.')],
    ['a note between two files', new Error('no answer')],
    ['an empty sentence', new AppError('')],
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
  it('tells a dropped connection and a purchase already made from one that failed', () => {
    expect(say({ code: 'network-error', message: 'x' })).toBe('no store');
    expect(say({ code: 'service-timeout' })).toBe('no store');
    expect(say({ code: 'purchase-error', message: 'The operation couldn’t be completed. (NSURLErrorDomain error -1004.)' })).toBe('no store');
    expect(say({ code: 'purchase-error', message: 'The Internet connection appears to be offline.' })).toBe('no store');
    expect(say({ code: 'already-owned', message: 'Item already owned' })).toBe(ALREADY_BOUGHT);
    expect(say({ code: 'purchase-error', message: 'ASDErrorDomain 507' })).toBe('failed');
    expect(say({ code: 'transaction-validation-failed', message: 'JWS' })).toBe('failed');
    expect(say(undefined)).toBe('failed');
  });
});
