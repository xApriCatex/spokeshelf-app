// The library as plain data: audio files (parts), and the books, chapters and progress made from them. The database
// (db.native.ts) stores parts, progress and bookmarks; books are worked out from the parts, so they can never drift.

/** A chapter inside one file: its name and where it starts, in seconds from the start of that file. */
export type Chapter = { title: string; start: number };

/** One audio file in the books folder. A book is one or more of these. */
export type Track = {
  id: string;
  /** Path inside the app's books folder, e.g. "The Hobbit/01 Chapter 1.mp3". The file is the truth; this row indexes it. */
  file: string;
  size: number;
  title: string;
  artist: string | null;
  albumArtist: string | null;
  album: string | null;
  trackNo: number | null;
  discNo: number | null;
  year: number | null;
  genre: string | null;
  /** Seconds; null until known. */
  duration: number | null;
  /** Cached cover image path inside the app, or null. */
  art: string | null;
  playable: boolean;
  addedAt: number;
  /** The file's last-changed time when its tags were read (a tag edit can keep the same size). Null if unknown. */
  mtime?: number | null;
  /** False when the file couldn't be opened to read its tags; the next scan tries again. */
  tagsOk?: boolean;
  /** Chapters stored in the file itself (m4b, m4a and mp3 chapter lists), in order. Null or missing: none. */
  chapters?: Chapter[] | null;
  /**
   * A fingerprint of the recording's own bytes, taken from the middle of the file (a tag edit that keeps the size leaves
   * it alone). Two files of the same size with different prints are different recordings. Null if it couldn't be read.
   */
  print?: string | null;
};

/** Where the listener is in a book: the part (file) and the second in it. Found again by the part, so a renamed folder keeps it. */
export type Progress = { id: string; part: string; at: number; updatedAt: number; startedAt: number; finished: boolean };

/** A saved place with an optional note. */
/** `editedAt`: when the note was last changed (missing: never), so a restore keeps whichever note is newer. */
export type Bookmark = { id: string; part: string; at: number; note: string; createdAt: number; editedAt?: number };

export const UNKNOWN_AUTHOR = 'Unknown author';

/** Sort key: case and accents ignored, a leading "The " or "A " skipped, numbers in natural order (2 before 10). */
export function sortKey(s: string | null | undefined): string {
  return (s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/^(the|a|an)\s+/, '');
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
export const byKey = (a: string | null | undefined, b: string | null | undefined) => collator.compare(sortKey(a), sortKey(b));

export const authorOf = (t: Track) => t.albumArtist || t.artist || UNKNOWN_AUTHOR;
const baseName = (path: string) => { const n = path.split('/').pop() ?? path; const i = n.lastIndexOf('.'); return i > 0 ? n.slice(0, i) : n; };

/** "CD 1", "Disc 2", "Part 03": a folder that is one piece of a book, not a book of its own. */
const PIECE = /^(cd|disc|disk|part|vol(ume)?)[\s._-]*\d+$/i;

/**
 * Which book a file belongs to: the folder it is in (or the folder above, for "Book/CD 1/..." layouts), or the file
 * itself when it is loose in the top folder (one m4b is one book).
 */
export function bookKeyOf(file: string): string {
  const segs = file.split('/');
  if (segs.length === 1) return file;
  segs.pop();
  while (segs.length > 1 && PIECE.test(segs[segs.length - 1])) segs.pop();
  return segs.join('/');
}

/**
 * The disc a file is on: its disc tag, or failing that the number of the "CD 2" / "Disc 2" folder it sits in, so a
 * book whose files carry track numbers but no disc tags still plays CD 1 through before CD 2. Null when neither says.
 */
export function discOf(t: Pick<Track, 'file' | 'discNo'>): number | null {
  if (t.discNo !== null) return t.discNo;
  const segs = t.file.split('/').slice(0, -1);
  for (let i = segs.length - 1; i >= 0; i--) {
    if (!PIECE.test(segs[i])) break;
    const m = /\d+$/.exec(segs[i]);
    if (m) return Number(m[0]);
  }
  return null;
}

/** Reading order of a book's files: disc, then track number, then the file's own path (01, 02, ... 10). */
export function partOrder(ts: readonly Track[]): Track[] {
  return ts.slice().sort((a, b) => (discOf(a) ?? 1) - (discOf(b) ?? 1) || (a.trackNo ?? 1e6) - (b.trackNo ?? 1e6) || collator.compare(a.file, b.file));
}

/** A chapter of a whole book: where it starts and ends in book seconds, and which part it is in. */
export type BookChapter = { title: string; start: number; end: number; part: number; partStart: number };

export type Book = {
  key: string;
  title: string;
  author: string;
  art: string | null;
  parts: Track[];
  /** Book seconds where each part starts (unknown lengths count as 0 until the file is read). */
  offsets: number[];
  seconds: number;
  addedAt: number;
  chapters: BookChapter[];
  /** False when no part of it can be played on iPhone. */
  playable: boolean;
};

/** Where the book's files are, for Book info: "Top level" only for a single file lying loose in the books folder. */
export const bookFolderLabel = (b: Pick<Book, 'key' | 'parts'>) =>
  !b.key.includes('/') && b.parts.length === 1 && b.parts[0].file === b.key ? 'Top level' : b.key;

function makeBook(key: string, ts: readonly Track[]): Book {
  const parts = partOrder(ts);
  const loose = !key.includes('/') && parts.length === 1 && parts[0].file === key;
  const albums = new Set(parts.map(p => p.album));
  const shared = albums.size === 1 ? parts[0].album : null;
  const folder = key.split('/').pop() ?? key;
  const title = loose ? (parts[0].album ?? parts[0].title) : (shared ?? folder);
  const offsets: number[] = [];
  let t = 0;
  for (const p of parts) { offsets.push(t); t += p.duration ?? 0; }
  const chapters: BookChapter[] = [];
  parts.forEach((p, i) => {
    const own = (p.chapters ?? []).filter(c => c.start >= 0 && (p.duration === null || c.start < p.duration));
    if (own.length) for (const c of own) chapters.push({ title: c.title, start: offsets[i] + c.start, end: 0, part: i, partStart: c.start });
    else chapters.push({ title: parts.length === 1 ? title : (p.title || baseName(p.file)), start: offsets[i], end: 0, part: i, partStart: 0 });
  });
  chapters.forEach((c, i) => { c.end = i + 1 < chapters.length ? chapters[i + 1].start : t; });
  return {
    key, title, parts, offsets, seconds: t, chapters,
    author: parts.map(p => p.albumArtist || p.artist).find(Boolean) ?? UNKNOWN_AUTHOR,
    art: parts.map(p => p.art).find(Boolean) ?? null,
    addedAt: Math.min(...parts.map(p => p.addedAt)),
    playable: parts.some(p => p.playable),
  };
}

/** Every book in the library, by title. */
export function books(ts: readonly Track[]): Book[] {
  const groups = new Map<string, Track[]>();
  for (const t of ts) { const k = bookKeyOf(t.file); const g = groups.get(k); if (g) g.push(t); else groups.set(k, [t]); }
  return [...groups].map(([k, g]) => makeBook(k, g)).sort((a, b) => byKey(a.title, b.title) || byKey(a.author, b.author) || a.key.localeCompare(b.key));
}

export const bookOfPart = (bs: readonly Book[], partId: string) => bs.find(b => b.parts.some(p => p.id === partId));

/** Book seconds for a second inside one part. */
export function bookTime(b: Book, partId: string, at: number): number {
  const i = b.parts.findIndex(p => p.id === partId);
  return i < 0 ? 0 : b.offsets[i] + at;
}

/** The part and the second in it for a place in the whole book (clamped to the book). */
export function partAt(b: Book, sec: number): { part: number; at: number } {
  const s = Math.max(0, Math.min(sec, b.seconds));
  let i = 0;
  while (i + 1 < b.parts.length && b.offsets[i + 1] <= s && (b.parts[i].duration ?? 0) > 0) i++;
  return { part: i, at: s - b.offsets[i] };
}

/** The chapter playing at a place in the book (the last one that has started). */
export function chapterAt(b: Book, sec: number): number {
  let i = 0;
  for (let j = 0; j < b.chapters.length; j++) if (b.chapters[j].start <= sec + 0.25) i = j;
  return i;
}

/** The progress row for a book: any row whose part is in it, the latest if a book somehow has two. */
export function progressFor(b: Book, ps: readonly Progress[]): Progress | null {
  const ids = new Set(b.parts.map(p => p.id));
  let best: Progress | null = null;
  for (const p of ps) if (ids.has(p.part) && (!best || p.updatedAt > best.updatedAt)) best = p;
  return best;
}

export const bookmarksFor = (b: Book, ms: readonly Bookmark[]) => {
  const ids = new Set(b.parts.map(p => p.id));
  return ms.filter(m => ids.has(m.part)).sort((x, y) => bookTime(b, x.part, x.at) - bookTime(b, y.part, y.at));
};

/** Book key of every part, for the one-pass groupings below. */
const partBook = (bs: readonly Book[]) => { const m = new Map<string, Book>(); for (const b of bs) for (const p of b.parts) m.set(p.id, b); return m; };

/** Every book's progress row in one pass (the latest when a book has two), so a long history stays fast (40k). */
export function progressByBook(bs: readonly Book[], ps: readonly Progress[]): Map<string, Progress> {
  const of = partBook(bs);
  const out = new Map<string, Progress>();
  for (const p of ps) { const b = of.get(p.part); if (!b) continue; const was = out.get(b.key); if (!was || p.updatedAt > was.updatedAt) out.set(b.key, p); }
  return out;
}

/** Every book's bookmarks in one pass, each list in book order. */
export function bookmarksByBook(bs: readonly Book[], ms: readonly Bookmark[]): Map<string, Bookmark[]> {
  const of = partBook(bs);
  const out = new Map<string, Bookmark[]>();
  for (const m of ms) { const b = of.get(m.part); if (!b) continue; const l = out.get(b.key); if (l) l.push(m); else out.set(b.key, [m]); }
  const keyed = new Map(bs.map(b => [b.key, b]));
  for (const [k, l] of out) { const b = keyed.get(k)!; l.sort((x, y) => bookTime(b, x.part, x.at) - bookTime(b, y.part, y.at)); }
  return out;
}

export type Shelf = 'listening' | 'new' | 'finished';
export function shelfOf(b: Book, p: Progress | null): Shelf {
  if (!p) return 'new';
  if (p.finished) return 'finished';
  return 'listening';
}

/** How far through, 0 to 1 (finished is 1). */
export function fractionOf(b: Book, p: Progress | null): number {
  if (!p) return 0;
  if (p.finished) return 1;
  return b.seconds > 0 ? Math.max(0, Math.min(1, bookTime(b, p.part, p.at) / b.seconds)) : 0;
}

/** Every word typed must appear in the title or author (any order, accents and case ignored). */
export function searchBooks(bs: readonly Book[], q: string): Book[] {
  const words = sortKey(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return bs.filter(b => {
    const hay = [b.title, b.author, ...b.parts.map(p => p.artist)].map(x => sortKey(x)).join(' ');
    return words.every(w => hay.includes(w));
  });
}

export function fmtTime(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec) || sec < 0) return '–:––';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

/** "48 min", "15 hr 2 min", "under a minute". */
export function fmtLength(seconds: number): string {
  const min = Math.round(seconds / 60);
  if (seconds > 0 && min < 1) return 'under a minute';
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} hr${min % 60 ? ` ${min % 60} min` : ''}`;
}

/** The sleep timer's whole minutes left, to the nearest minute and never under 1. The screen's clock only ticks every
 * few seconds, so rounding up made a timer just set to 5 minutes read "6 min left" until the next tick (robot run
 * 46108953691); to the nearest minute it reads 5. */
export function sleepMinutesLeft(sleepAt: number, now: number): number {
  return Math.max(1, Math.round((sleepAt - now) / 60_000));
}
