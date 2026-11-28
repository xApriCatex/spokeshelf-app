// The checklist rule sweep of 2026-11-25 (APP-CHECKLIST 43bz): a restore checks every part of the file before
// changing anything, and says what it changed. Each test failed on the code before the fix and passes after.
import { makeBackup, restoreBackup } from '../backup';
import type { Bookmark, Track } from '../library';

const t = (id: string, file: string): Track => ({
  id, file, size: 1, title: `T ${file}`, artist: null, albumArtist: null, album: 'A', trackNo: null, discNo: null, year: null, genre: null,
  duration: 600, art: null, playable: true, addedAt: 1,
});
const mark = (id: string, part: string, note: string, p: Partial<Bookmark> = {}): Bookmark => ({ id, part, at: 100, note, createdAt: 1, ...p });
const here = { tracks: [t('a1', 'Dune/1.mp3')], progress: [], bookmarks: [mark('m1', 'a1', 'old note')] };
const edit = (f: (b: Record<string, unknown> & { parts: Record<string, unknown>[] }) => void) => {
  const b = JSON.parse(makeBackup(here, 123));
  f(b);
  return JSON.stringify(b);
};

describe('restore checks the whole file first (43bz)', () => {
  test('a part with a blank file name is damage', () => {
    expect(() => restoreBackup(edit(b => { b.parts[0].file = ''; }), here)).toThrow(/damaged/);
  });

  test('a file missing the section the writer always adds (when it was saved) is damage', () => {
    expect(() => restoreBackup(edit(b => { delete b.savedAt; }), here)).toThrow(/damaged/);
  });

  test('an untouched backup still restores', () => {
    expect(() => restoreBackup(makeBackup(here, 123), here)).not.toThrow();
  });
});

describe('a restore says what it changed (43bz)', () => {
  test('a bookmark note brought back from a newer edit is counted', () => {
    const newer = makeBackup({ ...here, bookmarks: [mark('m1', 'a1', 'new note', { editedAt: 50 })] }, 123);
    const r = restoreBackup(newer, here);
    expect(r.next.bookmarks[0].note).toBe('new note');
    expect(r.notesUpdated).toBe(1);
    expect(restoreBackup(newer, { ...here, ...r.next }).notesUpdated).toBe(0);
  });
});
