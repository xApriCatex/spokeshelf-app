import { readFileSync } from 'fs';
import { join } from 'path';
import { memoryHandle, readTags, type ByteHandle } from '../tags';

const fx = (name: string) => new Uint8Array(readFileSync(join(__dirname, 'fixtures', name)));

/** A handle that hands back at most 7 bytes per read, like a slow file: proves the reader loops and seeks correctly. */
function choppy(bytes: Uint8Array): ByteHandle & { reads: number } {
  const inner = memoryHandle(bytes);
  const h = {
    reads: 0,
    get offset() { return inner.offset; },
    set offset(v: number | null) { inner.offset = v; },
    size: bytes.length,
    async readBytes(n: number) { h.reads++; return inner.readBytes(Math.min(7, n)); },
  };
  return h;
}

describe('readTags on real files', () => {
  test('MP3 with ID3v2.3 tags and a front cover', async () => {
    const t = await readTags(memoryHandle(fx('tagged.mp3')), 'tagged.mp3');
    expect(t).toMatchObject({
      title: 'Blue Hour', artist: 'The Lanterns', albumArtist: 'The Lanterns', album: 'Night Ferry',
      trackNo: 3, discNo: 1, year: 2019, genre: 'Indie', fromName: false,
    });
    expect(t.cover?.ext).toBe('png');
    expect(Array.from(t.cover!.data.slice(1, 4), c => String.fromCharCode(c)).join('')).toBe('PNG');
    expect(t.duration).toBeGreaterThan(1.5);
    expect(t.duration).toBeLessThan(2.5);
  });

  test('M4A (iTunes atoms) keeps accented text exactly', async () => {
    const t = await readTags(memoryHandle(fx('tagged.m4a')), 'tagged.m4a');
    expect(t).toMatchObject({ title: 'Ünder Glass', artist: 'Mara Ví', album: 'Coast', trackNo: 7, year: 2021, fromName: false });
    expect(t.cover?.ext).toBe('png');
    expect(t.duration).toBeGreaterThan(1.5);
  });

  test('FLAC (Vorbis comments)', async () => {
    const t = await readTags(memoryHandle(fx('tagged.flac')), 'tagged.flac');
    expect(t).toMatchObject({ title: 'Low Tide', artist: 'Kestrel', album: 'Shoreline', trackNo: 2, discNo: 1, year: 2015, cover: null });
    expect(t.duration).toBeCloseTo(2, 1);
  });

  test('a WAV with no tags is named from its file name', async () => {
    const t = await readTags(memoryHandle(fx('04 - Paper Moon.wav')), '04 - Paper Moon.wav');
    expect(t).toMatchObject({ title: 'Paper Moon', trackNo: 4, artist: null, fromName: true });
    expect(t.duration).toBeCloseTo(1, 1);
  });

  test('a read that fails part way is marked, so the next scan tries the file again', async () => {
    for (const name of ['tagged.m4a', 'tagged.mp3', 'tagged.flac']) for (const failAt of [1, 2, 3, 4]) {
      const inner = memoryHandle(fx(name));
      let reads = 0;
      const h: ByteHandle = {
        get offset() { return inner.offset; }, set offset(v) { inner.offset = v; }, size: inner.size,
        async readBytes(n) { if (++reads === failAt) throw new Error('I/O'); return inner.readBytes(n); },
      };
      const t = await readTags(h, name);
      if (reads >= failAt) expect([name, failAt, t.readFailed]).toEqual([name, failAt, true]);
    }
  });

  test('a file that is not audio never throws and still gets a name', async () => {
    const t = await readTags(memoryHandle(fx('broken.mp3')), 'Artist Name - Some Song.mp3');
    expect(t).toMatchObject({ title: 'Some Song', artist: 'Artist Name', fromName: true, cover: null, duration: null });
  });

  test('an empty file never throws', async () => {
    const t = await readTags(memoryHandle(new Uint8Array(0)), '01 Intro.m4a');
    expect(t).toMatchObject({ title: 'Intro', trackNo: 1, fromName: true });
  });

  test('short reads from the phone are stitched together (same result as one big read)', async () => {
    for (const name of ['tagged.mp3', 'tagged.m4a', 'tagged.flac']) {
      const h = choppy(fx(name));
      const slow = await readTags(h, name);
      const fast = await readTags(memoryHandle(fx(name)), name);
      expect(h.reads).toBeGreaterThan(3);
      expect({ ...slow, cover: slow.cover?.data.length }).toEqual({ ...fast, cover: fast.cover?.data.length });
    }
  });

  test('a big file is not read whole: only the tag area and a little audio', async () => {
    // a real tagged MP3 followed by 5 MB of more audio frames' worth of bytes
    const head = fx('tagged.mp3');
    const big = new Uint8Array(head.length + 5_000_000);
    big.set(head);
    let read = 0;
    const inner = memoryHandle(big);
    const h: ByteHandle = {
      get offset() { return inner.offset; }, set offset(v) { inner.offset = v; }, size: big.length,
      async readBytes(n) { const b = await inner.readBytes(n); read += b.length; return b; },
    };
    const t = await readTags(h, 'x.mp3');
    expect(t.title).toBe('Blue Hour');
    expect(read).toBeLessThan(1_000_000);
  });
});
