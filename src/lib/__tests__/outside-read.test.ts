// Checks for the faults the outside read (Codex, 2026-11-23) found in the logic that runs without a phone.
import { makeBackup, restoreBackup } from '../backup';
import { bookmarksByBook, books, discOf, partOrder, progressByBook, type Bookmark, type Progress, type Track } from '../library';

const t = (id: string, file: string, p: Partial<Track> = {}): Track => ({
  id, file, size: 100, title: id, artist: null, albumArtist: null, album: null, trackNo: null, discNo: null, year: null, genre: null,
  duration: 600, art: null, playable: true, addedAt: 1, ...p,
});
const prog = (id: string, part: string, at: number, updatedAt = 10): Progress => ({ id, part, at, updatedAt, startedAt: 1, finished: false });
const mark = (id: string, part: string, at: number): Bookmark => ({ id, part, at, note: '', createdAt: 1 });
let n = 0;
const ids = () => `new${++n}`;

describe('multi-disc order (finding 1)', () => {
  test('track numbers without disc tags still play CD 1 through before CD 2', () => {
    const ts = [t('d2t1', 'B/CD 2/01.mp3', { trackNo: 1 }), t('d1t2', 'B/CD 1/02.mp3', { trackNo: 2 }),
      t('d2t2', 'B/CD 2/02.mp3', { trackNo: 2 }), t('d1t1', 'B/CD 1/01.mp3', { trackNo: 1 })];
    expect(partOrder(ts).map(x => x.id)).toEqual(['d1t1', 'd1t2', 'd2t1', 'd2t2']);
  });
  test('a disc tag wins over the folder; no tag and no disc folder is no disc', () => {
    expect(discOf({ file: 'B/CD 2/01.mp3', discNo: 1 })).toBe(1);
    expect(discOf({ file: 'B/Disc_3/01.mp3', discNo: null })).toBe(3);
    expect(discOf({ file: 'B/01.mp3', discNo: null })).toBeNull();
    expect(discOf({ file: 'B/CD 2/Extras/01.mp3', discNo: null })).toBeNull();
  });
});

describe('one-pass groupings (finding 19)', () => {
  const bs = books([t('a1', 'A/1.mp3'), t('a2', 'A/2.mp3'), t('b1', 'B.m4b')]);
  test('each book gets its latest place and its bookmarks in book order', () => {
    const places = progressByBook(bs, [prog('p1', 'a1', 5, 1), prog('p2', 'a2', 9, 7), prog('p3', 'b1', 3), prog('px', 'gone', 1)]);
    expect(places.get('A')?.id).toBe('p2');
    expect(places.get('B.m4b')?.id).toBe('p3');
    expect(places.size).toBe(2);
    const marks = bookmarksByBook(bs, [mark('m2', 'a2', 1), mark('m1', 'a1', 500), mark('mx', 'gone', 1)]);
    expect(marks.get('A')?.map(m => m.id)).toEqual(['m1', 'm2']);
    expect(marks.has('B.m4b')).toBe(false);
  });
  test('stays fast with a long history', () => {
    const many = Array.from({ length: 3000 }, (_, i) => t(`t${i}`, `Book ${i}/1.mp3`));
    const big = books(many);
    const ps = many.map((x, i) => prog(`p${i}`, x.id, 1));
    const ms = many.flatMap((x, i) => [mark(`m${i}a`, x.id, 1), mark(`m${i}b`, x.id, 2)]);
    const start = Date.now();
    progressByBook(big, ps);
    bookmarksByBook(big, ms);
    expect(Date.now() - start).toBeLessThan(500);
  });
});

describe('backup restore identity and validation (findings 2 and 16)', () => {
  const old = { tracks: [t('a1', 'Dune/01.mp3', { size: 111, duration: 600 })], progress: [prog('p1', 'a1', 42)], bookmarks: [mark('m1', 'a1', 100)] };
  const file = makeBackup(old, 1);

  test('the same path holding a different recording gets no place or bookmarks', () => {
    const swapped = { tracks: [t('x1', 'Dune/01.mp3', { size: 999, duration: 1800 })], progress: [], bookmarks: [] };
    const r = restoreBackup(file, swapped, ids);
    expect(r.placesRestored).toBe(0);
    expect(r.bookmarksAdded).toBe(0);
    expect(r.notFound).toBe(1);
  });
  test('the same path and recording matches', () => {
    const same = { tracks: [t('x1', 'Dune/01.mp3', { size: 111, duration: 600 })], progress: [], bookmarks: [] };
    expect(restoreBackup(file, same, ids).placesRestored).toBe(1);
  });
  test('a tag match shared by two files on the phone is a guess, so it is left unmatched', () => {
    const two = { tracks: [t('01', 'Other/01.mp3', { size: 111 }), t('01', 'Else/01.mp3', { size: 111 })], progress: [], bookmarks: [] };
    expect(restoreBackup(file, two, ids).notFound).toBe(1);
  });
  test('damaged part fields and places past the end of the file are refused whole', () => {
    const raw = JSON.parse(file);
    raw.parts[0].duration = { evil: true };
    expect(() => restoreBackup(JSON.stringify(raw), old, ids)).toThrow(/damaged/);
    const past = JSON.parse(file);
    past.progress[0].at = 5000;
    const phone = { tracks: [t('x1', 'Dune/01.mp3', { size: 111, duration: 600 })], progress: [], bookmarks: [] };
    expect(() => restoreBackup(JSON.stringify(past), phone, ids)).toThrow(/past the end/);
  });
  test('a place a little past a tag-estimated length (variable bit rate) still restores', () => {
    const vbr = JSON.parse(file);
    vbr.progress[0].at = 640;
    const phone = { tracks: [t('x1', 'Dune/01.mp3', { size: 111, duration: 600 })], progress: [], bookmarks: [] };
    expect(restoreBackup(JSON.stringify(vbr), phone, ids).placesRestored).toBe(1);
  });
  test('an older backup without sizes still restores by path and length', () => {
    const raw = JSON.parse(file);
    delete raw.parts[0].size;
    const phone = { tracks: [t('x1', 'Dune/01.mp3', { size: 5, duration: 601 })], progress: [], bookmarks: [] };
    expect(restoreBackup(JSON.stringify(raw), phone, ids).placesRestored).toBe(1);
  });
});
