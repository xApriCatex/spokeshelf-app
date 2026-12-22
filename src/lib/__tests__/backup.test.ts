import { makeBackup, restoreBackup } from '../backup';
import type { Bookmark, Progress, Track } from '../library';

const t = (id: string, file: string, p: Partial<Track> = {}): Track => ({
  id, file, size: 1, title: `T ${file}`, artist: null, albumArtist: null, album: 'A', trackNo: null, discNo: null, year: null, genre: null,
  duration: 600, art: null, playable: true, addedAt: 1, ...p,
});
const prog = (id: string, part: string, at: number, updatedAt: number, finished = false): Progress => ({ id, part, at, updatedAt, startedAt: 1, finished });
const mark = (id: string, part: string, at: number, note = ''): Bookmark => ({ id, part, at, note, createdAt: 1 });

let n = 0;
const ids = () => `new${++n}`;

describe('library backup', () => {
  const old = { tracks: [t('a1', 'Dune/1.mp3'), t('a2', 'Dune/2.mp3'), t('b1', 'Emma.m4b')], progress: [prog('p1', 'a2', 42, 10), prog('p2', 'b1', 0, 5, true)], bookmarks: [mark('m1', 'a1', 100, 'the spice')] };
  const file = makeBackup(old, 123);

  test('restoring onto a fresh phone with the same files (new ids) brings back places and bookmarks', () => {
    const fresh = { tracks: [t('x1', 'Dune/1.mp3'), t('x2', 'Dune/2.mp3'), t('y1', 'Emma.m4b')], progress: [], bookmarks: [] };
    const r = restoreBackup(file, fresh, ids);
    expect(r.placesRestored).toBe(2);
    expect(r.bookmarksAdded).toBe(1);
    expect(r.notFound).toBe(0);
    expect(r.next.progress.map(p => [p.part, p.at, p.finished])).toEqual([['x2', 42, false], ['y1', 0, true]]);
    expect(r.next.bookmarks[0]).toMatchObject({ part: 'x1', at: 100, note: 'the spice' });
    // Restoring the same file again changes nothing.
    const again = restoreBackup(file, { ...fresh, ...r.next }, ids);
    expect(again.placesRestored).toBe(0);
    expect(again.bookmarksAdded).toBe(0);
  });

  test('a moved file is found by title, album and length; a missing one is counted', () => {
    const r = restoreBackup(file, { tracks: [t('z', 'Moved/2.mp3', { title: 'T Dune/2.mp3' })], progress: [], bookmarks: [] }, ids);
    expect(r.next.progress.map(p => p.part)).toEqual(['z']);
    expect(r.notFound).toBe(2);
  });

  test('a newer place on this phone is kept over an older one in the backup', () => {
    const here = { tracks: old.tracks, progress: [prog('p9', 'a1', 7, 99)], bookmarks: [] };
    const r = restoreBackup(file, here, ids);
    expect(r.next.progress.find(p => p.id === 'p9')).toMatchObject({ part: 'a1', at: 7 });
  });

  test('other files and damaged backups are refused whole', () => {
    expect(() => restoreBackup('not json', old)).toThrow(/isn't a Spokeshelf library backup/);
    expect(() => restoreBackup(JSON.stringify({ kind: 'other' }), old)).toThrow(/isn't a Spokeshelf/);
    expect(() => restoreBackup(JSON.stringify({ ...JSON.parse(file), version: 2 }), old)).toThrow(/newer Spokeshelf/);
    const bad = JSON.parse(file); bad.progress[0].part = 99;
    expect(() => restoreBackup(JSON.stringify(bad), old)).toThrow(/damaged: 1 entry/);
  });
});

test('43hs: count orphans and damaged rows once and refuse an entirely unreadable backup', () => {
  const { backupCheck } = jest.requireActual('../backup');
  const orphan = { id: 'b', part: 'gone', at: 1, note: '', createdAt: 1 };
  const data = { tracks: [], bookmarks: [orphan], progress: [] };
  expect(() => backupCheck(data, 1)).toThrow(/could be read/);
  expect(() => backupCheck({ tracks: [], bookmarks: [], progress: [] }, 0)).toThrow(/to save yet/);
  expect(backupCheck({ ...data, tracks: [{ id: 'ok' }], progress: [{ part: 'ok' }] }, 1)).toEqual({ missing: 2, readable: 1 });
  expect(backupCheck({ ...data, tracks: [{ id: 'gone' }] }, 1)).toEqual({ missing: 1, readable: 1 });
});
