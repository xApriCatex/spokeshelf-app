// Speed on a big library (checklist 40k / 42g): grouping files into books and a search keystroke stay quick at
// 20,000 files (2,000 books of 10 parts). Left out of mutation runs (stryker.strict.conf.json), whose instrumented code is slower.
import { books, searchBooks, type Track } from '../library';

const N = 20_000;
const tracks: Track[] = Array.from({ length: N }, (_, i) => ({
  id: `t${i}`, file: `Author ${Math.floor(i / 10) % 400}/Book ${Math.floor(i / 10)}/${String(i % 10).padStart(2, '0')}.mp3`, size: 1,
  title: `Part ${i % 10} élan`, artist: `Author ${Math.floor(i / 10) % 400}`, albumArtist: null, album: `Book ${Math.floor(i / 10)}`,
  trackNo: i % 10, discNo: 1, year: null, genre: 'Audiobook', duration: 1800, art: null, playable: true, addedAt: i,
}));

const time = (f: () => void) => { const t = performance.now(); f(); return performance.now() - t; };

describe('big library', () => {
  test('20,000 files group into 2,000 books quickly', () => {
    const bs = books(tracks);
    expect(bs).toHaveLength(2000);
    expect(bs[0].parts).toHaveLength(10);
    const ms = Math.min(...[0, 1, 2].map(() => time(() => books(tracks))));
    expect(ms).toBeLessThan(400);
  });

  test('a typed search over 2,000 books answers inside a frame budget', () => {
    const bs = books(tracks);
    searchBooks(bs, 'warm');
    const ms = Math.min(...[0, 1, 2].map(() => time(() => searchBooks(bs, 'author 39 book'))));
    expect(searchBooks(bs, 'author 39 book').length).toBeGreaterThan(0);
    expect(ms).toBeLessThan(60);
  });
});
