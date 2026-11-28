// Reads a file's title, author, book name, numbers and cover from the file itself (ID3, MP4/iTunes, FLAC/Vorbis, RIFF,
// AIFF tags) with music-metadata. The file is read in small pieces through a "handle" that can jump around in it, so a
// 300 MB FLAC never has to sit in memory. On the phone the handle is expo-file-system's FileHandle (importer.native.ts);
// in tests it is a Buffer (tags.test.ts reads real sample files through the very same code).
import { parseFromTokenizer, selectCover } from 'music-metadata';
import { AbstractTokenizer, EndOfStreamError, type IReadChunkOptions } from 'strtok3';
import { guessFromName } from './formats';

/** What the tokenizer needs from an open file: a movable read position, its size and "read up to n bytes". */
export type ByteHandle = {
  offset: number | null;
  size: number | null;
  readBytes(length: number): Promise<Uint8Array>;
};

/** strtok3's random-access tokenizer over a ByteHandle (the same shape as its own Node FileTokenizer). */
export class HandleTokenizer extends AbstractTokenizer {
  fileInfo: { path?: string; size: number; mimeType?: string };

  constructor(private readonly handle: ByteHandle, path: string) {
    super({});
    this.fileInfo = { path, size: handle.size ?? 0 };
  }

  supportsRandomAccess(): boolean {
    return true;
  }

  setPosition(position: number): void {
    this.position = position;
  }

  async readBuffer(target: Uint8Array, options?: IReadChunkOptions): Promise<number> {
    const o = this.normalizeOptions(target, options);
    this.position = o.position;
    return this.readAt(target, o, true);
  }

  async peekBuffer(target: Uint8Array, options?: IReadChunkOptions): Promise<number> {
    return this.readAt(target, this.normalizeOptions(target, options), false);
  }

  private async readAt(target: Uint8Array, o: { length: number; position: number; mayBeLess?: boolean }, advance: boolean): Promise<number> {
    let got = 0;
    while (got < o.length) {
      this.handle.offset = o.position + got;
      const chunk = await this.handle.readBytes(o.length - got);
      if (!chunk.length) break;
      target.set(chunk, got);
      got += chunk.length;
      if (advance) this.position += chunk.length;
    }
    if (!o.mayBeLess && got < o.length) throw new EndOfStreamError();
    return got;
  }
}

export type Tags = {
  title: string;
  artist: string | null;
  albumArtist: string | null;
  album: string | null;
  trackNo: number | null;
  discNo: number | null;
  year: number | null;
  genre: string | null;
  duration: number | null;
  /** Chapters stored in the file (m4b and m4a chapter tracks, mp3 ID3 chapters), in seconds; empty when none. */
  chapters: { title: string; start: number }[];
  /** The front cover (or the first picture), still as bytes: the importer writes it to the cover cache. */
  cover: { data: Uint8Array; ext: 'jpg' | 'png' } | null;
  /** True when nothing came from tags and the name of the file was used instead. */
  fromName: boolean;
  /** The file's bytes couldn't be read (not yet downloaded, still copying): worth trying again later. */
  readFailed?: boolean;
};

const clean = (s: string | null | undefined): string | null => {
  const t = (s ?? '').replace(/\u0000/g, '').trim();
  return t ? t : null;
};
const pos = (n: number | null | undefined): number | null => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : null);

/** The file's chapters in seconds, in order, with a name for every one ("Chapter 3" when the file gives none). */
export function chaptersOf(raw: readonly { title?: string; start: number; timeScale?: number }[] | undefined): { title: string; start: number }[] {
  if (!raw?.length) return [];
  const out = raw
    .map(c => ({ title: clean(c.title) ?? '', start: c.start / (c.timeScale && c.timeScale > 0 ? c.timeScale : 1) }))
    .filter(c => Number.isFinite(c.start) && c.start >= 0)
    .sort((a, b) => a.start - b.start);
  // Two chapters at the same second are one: the second's name would never be reached.
  const dedup = out.filter((c, i) => i === 0 || c.start - out[i - 1].start >= 0.5);
  return dedup.map((c, i) => ({ title: c.title || `Chapter ${i + 1}`, start: Math.round(c.start * 1000) / 1000 }));
}

/** Tags for one file; never throws. A file the parser cannot read still gets a title from its name. */
export async function readTags(handle: ByteHandle, name: string): Promise<Tags> {
  const guess = guessFromName(name);
  const fallback: Tags = {
    title: guess.title, artist: guess.artist, albumArtist: null, album: null, trackNo: guess.trackNo, discNo: null,
    year: null, genre: null, duration: null, chapters: [], cover: null, fromName: true,
  };
  let readFailed = false;
  const watched: ByteHandle = {
    get offset() { return handle.offset; }, set offset(v) { handle.offset = v; }, size: handle.size,
    async readBytes(n) { try { return await handle.readBytes(n); } catch (e) { readFailed = true; throw e; } },
  };
  try {
    const meta = await parseFromTokenizer(new HandleTokenizer(watched, name), { duration: false, skipCovers: false, includeChapters: true });
    const c = meta.common;
    const pic = selectCover(c.picture);
    const fmt = (pic?.format ?? '').toLowerCase();
    const title = clean(c.title);
    const duration = meta.format.duration;
    return {
      title: title ?? guess.title,
      artist: clean(c.artist) ?? (c.artists?.length ? clean(c.artists.join(', ')) : null) ?? (title ? null : guess.artist),
      albumArtist: clean(c.albumartist) ?? (c.compilation ? 'Various artists' : null),
      album: clean(c.album),
      trackNo: pos(c.track?.no) ?? (title ? null : guess.trackNo),
      discNo: pos(c.disk?.no),
      year: pos(c.year),
      genre: clean(c.genre?.[0]),
      duration: typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? duration : null,
      chapters: chaptersOf(meta.format.chapters),
      cover: pic && pic.data?.length && (fmt.includes('png') || fmt.includes('jp')) ? { data: pic.data, ext: fmt.includes('png') ? 'png' : 'jpg' } : null,
      fromName: !title,
      // A read that failed part way can still parse (the parser skips what it could not read): try again next scan.
      ...(readFailed ? { readFailed } : {}),
    };
  } catch {
    return readFailed ? { ...fallback, readFailed } : fallback;
  }
}

/** A ByteHandle over bytes already in memory (tests, and the bundled sample tracks). */
export function memoryHandle(bytes: Uint8Array): ByteHandle {
  const h: ByteHandle = {
    offset: 0,
    size: bytes.length,
    async readBytes(length: number) {
      const at = h.offset ?? 0;
      const out = bytes.subarray(at, Math.min(bytes.length, at + length));
      h.offset = at + out.length;
      return out;
    },
  };
  return h;
}
