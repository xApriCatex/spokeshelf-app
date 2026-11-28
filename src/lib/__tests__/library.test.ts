import { bookKeyOf, books, bookTime, chapterAt, fmtLength, fmtTime, fractionOf, partAt, progressFor, searchBooks, shelfOf, sleepMinutesLeft, type Progress, type Track } from '../library';
import { bookFolderName } from '../scan';

const t = (id: string, file: string, p: Partial<Track> = {}): Track => ({
  id, file, size: 1, title: id, artist: null, albumArtist: null, album: null, trackNo: null, discNo: null, year: null, genre: null,
  duration: 600, art: null, playable: true, addedAt: 1, ...p,
});
const prog = (part: string, at: number, p: Partial<Progress> = {}): Progress => ({ id: 'p', part, at, updatedAt: 1, startedAt: 1, finished: false, ...p });

describe('which book a file belongs to', () => {
  test('a folder is one book; CD and Part sub-folders join the folder above; a loose file is its own book', () => {
    expect(bookKeyOf('Dune/01.mp3')).toBe('Dune');
    expect(bookKeyOf('Dune/CD 1/01.mp3')).toBe('Dune');
    expect(bookKeyOf('Dune/Disc_2/01.mp3')).toBe('Dune');
    expect(bookKeyOf('Herbert/Dune/Part 03/01.mp3')).toBe('Herbert/Dune');
    expect(bookKeyOf('Dune.m4b')).toBe('Dune.m4b');
    expect(bookKeyOf('Part 1/01.mp3')).toBe('Part 1'); // a piece folder at the top is still a book
  });

  test('parts play in disc, then track, then natural file order (2 before 10)', () => {
    const [b] = books([t('c', 'B/10.mp3'), t('a', 'B/2.mp3'), t('b', 'B/3.mp3')]);
    expect(b.parts.map(p => p.id)).toEqual(['a', 'b', 'c']);
    expect(b.offsets).toEqual([0, 600, 1200]);
    expect(b.seconds).toBe(1800);
    // Disc folders with no tags go by folder; disc tags win over folder names; track tags win within a disc.
    const [d] = books([t('d', 'D/CD 2/01.mp3'), t('a', 'D/CD 1/01.mp3'), t('c', 'D/CD 10/01.mp3')]);
    expect(d.parts.map(p => p.id)).toEqual(['a', 'd', 'c']);
    const [e] = books([t('x', 'E/a.mp3', { discNo: 2, trackNo: 1 }), t('y', 'E/b.mp3', { discNo: 1, trackNo: 9 }), t('z', 'E/c.mp3', { discNo: 1, trackNo: 2 })]);
    expect(e.parts.map(p => p.id)).toEqual(['z', 'y', 'x']);
  });

  test('title: the shared album tag, else the folder; author from the tags, else unknown', () => {
    const [a] = books([t('1', 'x/1.mp3', { album: 'Real Title', artist: 'Ann' }), t('2', 'x/2.mp3', { album: 'Real Title' })]);
    expect(a.title).toBe('Real Title');
    expect(a.author).toBe('Ann');
    const [b] = books([t('1', 'Folder Name/1.mp3', { album: 'One' }), t('2', 'Folder Name/2.mp3', { album: 'Two' })]);
    expect(b.title).toBe('Folder Name');
    expect(b.author).toBe('Unknown author');
  });

  test('chapters: an m4b’s own chapters, else one per file; each ends where the next starts', () => {
    const [m] = books([t('m', 'Book.m4b', { duration: 300, album: 'Book', chapters: [{ title: 'One', start: 0 }, { title: 'Two', start: 100 }, { title: 'Bad', start: 999 }] })]);
    expect(m.chapters.map(c => [c.title, c.start, c.end])).toEqual([['One', 0, 100], ['Two', 100, 300]]);
    const [f] = books([t('a', 'B/01.mp3', { title: 'Opening' }), t('b', 'B/02.mp3', { title: '' })]);
    expect(f.chapters.map(c => [c.title, c.start, c.end])).toEqual([['Opening', 0, 600], ['02', 600, 1200]]);
  });

  test('a book none of whose files can play is marked unplayable', () => {
    expect(books([t('a', 'B/1.ogg', { playable: false })])[0].playable).toBe(false);
    expect(books([t('a', 'B/1.ogg', { playable: false }), t('b', 'B/2.mp3')])[0].playable).toBe(true);
  });
});

describe('places in a book', () => {
  const [b] = books([t('a', 'B/1.mp3'), t('b', 'B/2.mp3'), t('c', 'B/3.mp3')]);
  test('book time and part time convert both ways, clamped to the book', () => {
    expect(bookTime(b, 'b', 30)).toBe(630);
    expect(partAt(b, 630)).toEqual({ part: 1, at: 30 });
    expect(partAt(b, 1200)).toEqual({ part: 2, at: 0 });
    expect(partAt(b, -5)).toEqual({ part: 0, at: 0 });
    expect(partAt(b, 99999)).toEqual({ part: 2, at: 600 });
    expect(bookTime(b, 'gone', 30)).toBe(0);
  });
  test('the chapter playing is the last one started (a hair before counts)', () => {
    expect(chapterAt(b, 0)).toBe(0);
    expect(chapterAt(b, 599.9)).toBe(1);
    expect(chapterAt(b, 1500)).toBe(2);
  });
  test('shelf and fraction from progress', () => {
    expect(shelfOf(b, null)).toBe('new');
    expect(shelfOf(b, prog('b', 0))).toBe('listening');
    expect(shelfOf(b, prog('b', 0, { finished: true }))).toBe('finished');
    expect(fractionOf(b, prog('b', 300))).toBeCloseTo(0.5);
    expect(fractionOf(b, prog('a', 0, { finished: true }))).toBe(1);
  });
  test('the newest progress row on any part of the book is its place', () => {
    expect(progressFor(b, [prog('a', 1, { updatedAt: 5 }), prog('c', 2, { updatedAt: 9 }), prog('zzz', 3, { updatedAt: 99 })])?.part).toBe('c');
    expect(progressFor(b, [prog('zzz', 3)])).toBeNull();
  });
});

describe('search and times', () => {
  const bs = books([t('a', 'Dune/1.mp3', { album: 'Dune', artist: 'Frank Herbert' }), t('b', 'Emma/1.mp3', { album: 'Émma', artist: 'Jane Austen' })]);
  test('every word must match title or author, accents and case ignored', () => {
    expect(searchBooks(bs, 'herbert dune').map(b => b.title)).toEqual(['Dune']);
    expect(searchBooks(bs, 'emma AUSTEN').map(b => b.title)).toEqual(['Émma']);
    expect(searchBooks(bs, 'dune austen')).toEqual([]);
    expect(searchBooks(bs, '   ')).toEqual([]);
  });
  test('times read naturally', () => {
    expect(fmtTime(65)).toBe('1:05');
    expect(fmtTime(3725)).toBe('1:02:05');
    expect(fmtTime(null)).toBe('–:––');
    expect(fmtLength(20)).toBe('under a minute');
    expect(fmtLength(48 * 60)).toBe('48 min');
    expect(fmtLength(15 * 3600 + 120)).toBe('15 hr 2 min');
    expect(fmtLength(7200)).toBe('2 hr');
  });
});

describe('folder name for imported files', () => {
  test('the shared start of the names, without the part number', () => {
    expect(bookFolderName(['Dune - Part 01.mp3', 'Dune - Part 02.mp3'], [])).toBe('Dune');
    expect(bookFolderName(['The Hobbit 01.mp3', 'The Hobbit 02.mp3', 'The Hobbit 10.mp3'], [])).toBe('The Hobbit');
    expect(bookFolderName(['Moby Dick.m4b'], [])).toBe('Moby Dick');
  });
  test('names with nothing shared fall back to the first; unsafe characters are replaced; taken names get a number', () => {
    expect(bookFolderName(['01.mp3', '02.mp3'], [])).toBe('01');
    expect(bookFolderName(['a:b?.mp3'], [])).toBe('a_b_');
    expect(bookFolderName(['Dune 1.mp3', 'Dune 2.mp3'], ['dune'])).toBe('Dune 2');
    expect(bookFolderName(['Inbox.mp3'], [])).toBe('Inbox 2');
    expect(bookFolderName([], [])).toBe('Book');
  });
});

describe('the sleep timer minutes shown', () => {
  test('a timer just set to 5 minutes reads 5 even when the screen clock is 15 s behind (it read 6)', () => {
    const set = 1_000_000;
    expect(sleepMinutesLeft(set + 5 * 60_000, set)).toBe(5);
    expect(sleepMinutesLeft(set + 5 * 60_000, set - 15_000)).toBe(5);
    expect(sleepMinutesLeft(set + 60 * 60_000, set - 15_000)).toBe(60);
  });
  test('counts down and never shows 0 while the timer still runs', () => {
    expect(sleepMinutesLeft(10 * 60_000, 6 * 60_000)).toBe(4);
    expect(sleepMinutesLeft(60_000, 40_000)).toBe(1);
    expect(sleepMinutesLeft(60_000, 60_000)).toBe(1);
  });
});
