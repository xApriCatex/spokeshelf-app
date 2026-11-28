import type { Track } from '../library';
import { reconcile, sameRecording, wanted, type Known } from '../scan';

const K = (id: string, file: string, size: number): Known => ({ id, file, size });

describe('scan', () => {
  test('wanted skips hidden files, the Inbox and non-audio, keeps unplayable audio so it can say why', () => {
    expect(wanted('a.mp3')).toBe(true);
    expect(wanted('Rock/b.ogg')).toBe(true);
    expect(wanted('.DS_Store')).toBe(false);
    expect(wanted('Rock/._b.mp3')).toBe(false);
    expect(wanted('.Trash/c.mp3')).toBe(false);
    expect(wanted('Inbox/d.mp3')).toBe(false);
    expect(wanted('notes.txt')).toBe(false);
  });

  test('same, changed, added, gone', () => {
    const r = reconcile(
      [K('1', 'a.mp3', 10), K('2', 'b.mp3', 20), K('3', 'c.mp3', 30)],
      [{ file: 'a.mp3', size: 10 }, { file: 'b.mp3', size: 21 }, { file: 'd.mp3', size: 40 }, { file: 'cover.jpg', size: 5 }],
    );
    expect(r.same.map(k => k.id)).toEqual(['1']);
    expect(r.changed.map(c => c.known.id)).toEqual(['2']);
    expect(r.added.map(f => f.file)).toEqual(['d.mp3']);
    expect(r.gone.map(k => k.id)).toEqual(['3']);
  });

  test('a file moved to a folder keeps its row', () => {
    const r = reconcile([K('1', 'Song.mp3', 10)], [{ file: 'Rock/Song.mp3', size: 10 }]);
    expect(r.moved).toEqual([{ known: K('1', 'Song.mp3', 10), found: { file: 'Rock/Song.mp3', size: 10 } }]);
    expect(r.added).toEqual([]);
    expect(r.gone).toEqual([]);
  });

  test('a renamed file keeps its row when the size match is unique', () => {
    const r = reconcile([K('1', 'track01.mp3', 1234)], [{ file: 'Blue Hour.mp3', size: 1234 }]);
    expect(r.maybe.map(m => m.known.id)).toEqual(['1']);
  });

  test('a size-only rename counts as the same song only when the tags agree', () => {
    const t = (p: Partial<Track>): Track => ({ id: '1', file: 'a.mp3', size: 1, title: 'Blue Hour', artist: 'Ana', albumArtist: null, album: 'Sea',
      trackNo: null, discNo: null, year: null, genre: null, duration: 200, art: null, playable: true, addedAt: 1, ...p });
    expect(sameRecording(t({}), t({ file: 'b.mp3', title: 'blue hour ', duration: 201.5 }))).toBe(true);
    expect(sameRecording(t({}), t({ title: 'Other Song' }))).toBe(false);
    expect(sameRecording(t({}), t({ duration: 230 }))).toBe(false);
    // A length the tags lack is unknown, not different: a moved MP3 whose length was learned in play keeps its history.
    expect(sameRecording(t({}), t({ file: 'b.mp3', duration: null }))).toBe(true);
  });

  test('no guessing when two new files have the lost size', () => {
    const r = reconcile([K('1', 'x.mp3', 50)], [{ file: 'y.mp3', size: 50 }, { file: 'z.mp3', size: 50 }]);
    expect(r.moved).toEqual([]);
    expect(r.added).toHaveLength(2);
    expect(r.gone.map(k => k.id)).toEqual(['1']);
  });

  test('no guessing when two lost songs share the size', () => {
    const r = reconcile([K('1', 'x.mp3', 50), K('2', 'w.mp3', 50)], [{ file: 'y.mp3', size: 50 }]);
    expect(r.moved).toEqual([]);
    expect(r.gone).toHaveLength(2);
  });

  test('paths match ignoring case and accent spelling', () => {
    const r = reconcile([K('1', 'Café.mp3', 9)], [{ file: 'café.MP3', size: 9 }]);
    expect(r.same.map(k => k.id)).toEqual(['1']);
  });

  test('empty folder: everything gone; empty library: everything added', () => {
    expect(reconcile([K('1', 'a.mp3', 1)], []).gone).toHaveLength(1);
    expect(reconcile([], [{ file: 'a.mp3', size: 1 }]).added).toHaveLength(1);
  });
});

describe('relPath and coverName', () => {
  const { relPath, coverName } = jest.requireActual('../scan') as typeof import('../scan');
  test('paths inside the music folder, decoded', () => {
    const root = 'file:///var/mobile/Containers/Data/Application/X/Documents/';
    expect(relPath(root, root + 'Rock/My%20Song.mp3')).toBe('Rock/My Song.mp3');
    expect(relPath(root.slice(0, -1), root + 'a.mp3')).toBe('a.mp3');
    expect(relPath(root, root + 'Rock/')).toBe('Rock');
    expect(relPath(root, 'file:///elsewhere/a.mp3')).toBeNull();
    expect(relPath(root, root)).toBeNull();
    expect(relPath(root, root + '100%.mp3')).toBe('100%.mp3');
  });
  test('cover names: same bytes same name, different bytes different name', () => {
    const a = new Uint8Array([1, 2, 3]);
    expect(coverName(a, 'jpg')).toBe(coverName(new Uint8Array([1, 2, 3]), 'jpg'));
    expect(coverName(a, 'jpg')).not.toBe(coverName(new Uint8Array([1, 2, 4]), 'jpg'));
    expect(coverName(a, 'png')).toMatch(/^[0-9a-f]{16}[0-9a-z]+\.png$/);
  });
});
