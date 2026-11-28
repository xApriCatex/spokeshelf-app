/* eslint-disable import/first -- jest.mock must run before the imports */
// The QA sweep of 2026-11-24 (reports/qa-sweep-2026-11-24-spokeshelf.md): one test per finding that needs no phone.
// Each failed on the code before the fixes and passes after.
jest.mock('../db', () => jest.requireActual('../../../test-support/native-fakes').dbModule());
jest.mock('../pro', () => jest.requireActual('../../../test-support/native-fakes').proModule());

import { backupName, makeBackup, restoreBackup } from '../backup';
import { bookFolderLabel, books, type Bookmark, type Track } from '../library';
import { DEFAULT_SETTINGS, needsPro, ownSpeedActive, themeInUse } from '../model';
import { bookFolder, reconcile, replacedRecording, sameRecording, type Known } from '../scan';
import { DARK, LIGHT, THEMES } from '../../theme';

const t = (id: string, file: string, p: Partial<Track> = {}): Track => ({
  id, file, size: 1, title: file, artist: null, albumArtist: null, album: null, trackNo: null, discNo: null, year: null, genre: null,
  duration: null, art: null, playable: true, addedAt: 1, ...p,
});
const K = (id: string, file: string, size: number): Known => ({ id, file, size });

describe('which file is which (scan)', () => {
  test('C2: an untagged recording renamed in Files is still the same recording', () => {
    // The title guessed from "Walk.mp3" is not a tag; "Stroll.mp3" guessing another title must not split them.
    expect(sameRecording(t('n', 'Stroll.mp3', { title: 'Stroll', size: 500 }), t('o', 'Walk.mp3', { title: 'Walk', size: 500 }))).toBe(true);
    // Real tags that disagree still tell two recordings apart.
    expect(sameRecording(t('n', 'B.mp3', { title: 'Emma' }), t('o', 'A.mp3', { title: 'Dune' }))).toBe(false);
    expect(sameRecording(t('n', 'B.mp3', { title: 'Dune', duration: 100 }), t('o', 'A.mp3', { title: 'Dune', duration: 900 }))).toBe(false);
  });

  test('H3: a file replaced at the same path by another recording of the same length is told apart by its tags', () => {
    const was = t('o', 'Book/01.mp3', { title: 'Chapter One', album: 'Dune', duration: 180 });
    expect(replacedRecording(was, t('n', 'Book/01.mp3', { title: 'Overture', album: 'Emma', duration: 180 }))).toBe(true);
    // A tag edit (title corrected, album the same) keeps the file and its history.
    expect(replacedRecording(was, t('n', 'Book/01.mp3', { title: 'Chapter 1', album: 'Dune', duration: 180 }))).toBe(false);
    expect(replacedRecording(was, t('n', 'Book/01.mp3', { title: 'Chapter One', album: 'Dune', duration: 400 }))).toBe(true);
  });

  test('H4: two equally good homes for a moved file give its history to neither, whatever the listing order', () => {
    const known = [K('1', 'Old/01.mp3', 77)];
    for (const found of [[{ file: 'X/01.mp3', size: 77 }, { file: 'Y/01.mp3', size: 77 }], [{ file: 'Y/01.mp3', size: 77 }, { file: 'X/01.mp3', size: 77 }]]) {
      const r = reconcile(known, found);
      expect(r.moved).toEqual([]);
      expect(r.maybe).toEqual([]);
      expect(r.gone.map(k => k.id)).toEqual(['1']);
      expect(r.added.map(f => f.file).sort()).toEqual(['X/01.mp3', 'Y/01.mp3']);
    }
    // One clear home is still a move.
    expect(reconcile(known, [{ file: 'X/01.mp3', size: 77 }]).moved).toHaveLength(1);
  });

  test('H10: an album called "Inbox" never gets the Inbox folder that iOS keeps for itself', () => {
    expect(bookFolder('Inbox', ['01.mp3', '02.mp3'], []).toLowerCase()).not.toBe('inbox');
    expect(bookFolder('inbox', ['01.mp3'], ['Dune'])).toMatch(/^inbox \d+$/i);
    expect(bookFolder('Dune', ['01.mp3'], [])).toBe('Dune');
  });
});

describe('the library backup', () => {
  const tracks = [t('a1', 'Dune/1.mp3', { title: 'Dune 1', duration: 600 })];
  const mark = (id: string, at: number, createdAt: number): Bookmark => ({ id, part: 'a1', at, note: 'same note', createdAt });

  test('C4: two bookmarks a moment apart with the same note both come back, and restoring twice adds neither twice', () => {
    const file = makeBackup({ tracks, progress: [], bookmarks: [mark('m1', 22.1, 100), mark('m2', 22.8, 200)] }, 1);
    let n = 0;
    const fresh = { tracks: [t('x1', 'Dune/1.mp3', { title: 'Dune 1', duration: 600 })], progress: [], bookmarks: [] };
    const r = restoreBackup(file, fresh, () => `new${++n}`);
    expect(r.bookmarksAdded).toBe(2);
    expect(r.next.bookmarks.map(m => m.at)).toEqual([22.1, 22.8]);
    const again = restoreBackup(file, { ...fresh, ...r.next }, () => `new${++n}`);
    expect(again.bookmarksAdded).toBe(0);
    expect(again.next.bookmarks).toHaveLength(2);
  });

  test('C4: an older backup without bookmark ids still restores without doubling, and keeps distinct marks', () => {
    const old = JSON.parse(makeBackup({ tracks, progress: [], bookmarks: [mark('m1', 22.1, 100), mark('m2', 22.8, 200)] }, 1));
    for (const b of old.bookmarks) delete b.id;
    const text = JSON.stringify(old);
    let n = 0;
    const fresh = { tracks, progress: [], bookmarks: [] };
    const r = restoreBackup(text, fresh, () => `new${++n}`);
    expect(r.bookmarksAdded).toBe(2);
    expect(restoreBackup(text, { ...fresh, ...r.next }, () => `new${++n}`).bookmarksAdded).toBe(0);
  });

  test('L1: the backup is named by the listener\'s own day, not by UTC', () => {
    // 00:30 on 25 November where the listener is, whatever the test machine's time zone.
    expect(backupName(new Date(2026, 10, 25, 0, 30))).toBe('spokeshelf-library-2026-11-25.json');
    expect(backupName(new Date(2026, 0, 5, 23, 59))).toBe('spokeshelf-library-2026-01-05.json');
  });
});

describe('what the screens say', () => {
  test('L2: one file inside a folder says that folder, only a loose file says "Top level"', () => {
    const [inFolder] = books([t('s', 'Shelf/Single.mp3', { title: 'Single' })]);
    expect(bookFolderLabel(inFolder)).toBe('Shelf');
    const [loose] = books([t('l', 'Loose.mp3', { title: 'Loose' })]);
    expect(bookFolderLabel(loose)).toBe('Top level');
  });

  test('L3: the free skip lengths never need Pro; the others and the paid themes do', () => {
    expect(needsPro('skipBack', DEFAULT_SETTINGS.skipBack)).toBeNull();
    expect(needsPro('skipForward', DEFAULT_SETTINGS.skipForward)).toBeNull();
    expect(needsPro('skipBack', 45)).toBe('skips');
    expect(needsPro('theme', 'paper')).toBeNull();
    expect(needsPro('theme', 'moss')).toBe('theme');
    expect(needsPro('speed', 1.5)).toBeNull();
  });

  test('M1: after a refund the theme in use (and so the chip ticked) is Paper', () => {
    expect(themeInUse({ theme: 'moss' }, false)).toBe('paper');
    expect(themeInUse({ theme: 'moss' }, true)).toBe('moss');
  });

  test('H11: "this book only" counts only with Pro, so the menu and the player agree after a refund', () => {
    const s = { ...DEFAULT_SETTINGS, bookSpeed: { p1: 1.5 } };
    expect(ownSpeedActive('p1', s, true)).toBe(true);
    expect(ownSpeedActive('p1', s, false)).toBe(false);
    expect(ownSpeedActive('p2', s, true)).toBe(false);
  });

  test('M3: the faint small text reads at 4.5:1 or better on the page, on cards and on a pressed row, in every theme', () => {
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    for (const [name, p] of Object.entries({ paper: LIGHT, dark: DARK, ...THEMES })) {
      expect([name, ratio(p.faint, p.bg) >= 4.5]).toEqual([name, true]);
      expect([name, ratio(p.faint, p.card) >= 4.5]).toEqual([name, true]);
      expect([name, 'pressed row', ratio(p.faint, p.cardHigh) >= 4.5]).toEqual([name, 'pressed row', true]); // re-read
    }
  });
});

// Outside re-read of the fixes (reports/qa-sweep-2026-11-24-spokeshelf-reread.md).
describe('restore uses the same idea of "the same recording" as the scan', () => {
  test('a file at the same path, size and length but other bytes gets no place or bookmarks', () => {
    const was = t('a1', 'Dune/1.mp3', { title: 'Dune 1', duration: 600, size: 5000, print: 'aaaa' });
    const file = makeBackup({ tracks: [was], progress: [{ id: 'p', part: 'a1', at: 60, updatedAt: 5, startedAt: 1, finished: false }], bookmarks: [{ id: 'm1', part: 'a1', at: 60, note: 'n', createdAt: 2 }] }, 1);
    const other = t('x1', 'Dune/1.mp3', { title: 'Emma 1', album: 'Emma', duration: 600, size: 5000, print: 'bbbb' });
    const r = restoreBackup(file, { tracks: [other], progress: [], bookmarks: [] });
    expect(r.found).toBe(0);
    expect(r.next.bookmarks).toEqual([]);
    const same = t('y1', 'Dune/1.mp3', { title: 'Dune 1', duration: 600, size: 5000, print: 'aaaa' });
    expect(restoreBackup(file, { tracks: [same], progress: [], bookmarks: [] }).found).toBe(1);
  });

  test('replacedRecording: same size and other bytes is another recording; one corrected tag is not', () => {
    const was = t('o', 'B/01.mp3', { title: 'Firsst', duration: 90, size: 10, print: 'p1' });
    expect(replacedRecording(was, t('n', 'B/01.mp3', { title: 'Firsst', duration: 90, size: 10, print: 'p2' }))).toBe(true);
    expect(replacedRecording(was, t('n', 'B/01.mp3', { title: 'First', duration: 90, size: 10, print: 'p1' }))).toBe(false);
    expect(replacedRecording(was, t('n', 'B/01.mp3', { title: 'First', duration: 90, size: 11, print: 'p9' }))).toBe(false);
    expect(sameRecording(t('n', 'South.mp3', { size: 10, print: 'p2' }), t('o', 'North.mp3', { size: 10, print: 'p1' }))).toBe(false);
  });
});

// Outside re-read of the fixes (reports/qa-sweep-2026-11-24-spokeshelf-reread.md, problems 8 and 9).
describe('restoring bookmarks (re-read)', () => {
  const tracks = [t('a1', 'Dune/1.mp3', { title: 'Dune 1', duration: 600 })];
  test('8: a note edited since comes back edited, and an older backup does not undo a newer edit', () => {
    const here: Bookmark = { id: 'm1', part: 'a1', at: 60, note: 'old', createdAt: 2 };
    const edited: Bookmark = { ...here, note: 'new', editedAt: 50 };
    const newer = makeBackup({ tracks, progress: [], bookmarks: [edited] }, 100);
    expect(restoreBackup(newer, { tracks, progress: [], bookmarks: [here] }).next.bookmarks.map(m => m.note)).toEqual(['new']);
    const older = makeBackup({ tracks, progress: [], bookmarks: [here] }, 100);
    expect(restoreBackup(older, { tracks, progress: [], bookmarks: [edited] }).next.bookmarks.map(m => m.note)).toEqual(['new']);
  });

  test('9: an old backup without ids, then a new one, gives each bookmark once (near twins too)', () => {
    const marks: Bookmark[] = [{ id: 'm1', part: 'a1', at: 60, note: 'n', createdAt: 2 }, { id: 'm2', part: 'a1', at: 60, note: 'n', createdAt: 2 }];
    const fresh = makeBackup({ tracks, progress: [], bookmarks: marks }, 100);
    const parsed = JSON.parse(fresh);
    const old = JSON.stringify({ ...parsed, bookmarks: parsed.bookmarks.map((m: { id?: string }) => { const c = { ...m }; delete c.id; return c; }) });
    let ids = 0;
    const first = restoreBackup(old, { tracks, progress: [], bookmarks: [] }, () => `new${++ids}`);
    expect(first.next.bookmarks).toHaveLength(2);
    const second = restoreBackup(fresh, { tracks, progress: [], bookmarks: first.next.bookmarks });
    expect([second.next.bookmarks.length, second.bookmarksAdded]).toEqual([2, 0]);
  });
});
