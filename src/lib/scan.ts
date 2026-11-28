// Matches the files the library knows against the files actually in the books folder. Pure: the importer lists the
// folder, this decides what changed, the importer then reads tags only for new or changed files. A file moved or
// renamed in the Files app or Finder keeps its id, so the place in the book and its bookmarks stay with it.
import { freeName, guessFromName, kindOf } from './formats';
import { sortKey, type Track } from './library';

export type Found = { file: string; size: number; mtime?: number | null };
export type Known = { id: string; file: string; size: number; mtime?: number | null };

/** Same file? A tag edit can keep the size, so the last-changed time counts too when both are known. */
const unchanged = (k: Known, f: Found) => k.size === f.size && (k.mtime == null || f.mtime == null || k.mtime === f.mtime);

export type ScanResult = {
  /** Same path, same size and date: nothing to do. */
  same: Known[];
  /** Same path, different size or date: the file was replaced or retagged, read its tags again. */
  changed: { known: Known; found: Found }[];
  /** Moved or renamed: keep the row, update its path (and size). */
  moved: { known: Known; found: Found }[];
  /** Renamed by the size alone: kept as the same file only once its tags agree, since an unrelated file can share a size. */
  maybe: { known: Known; found: Found }[];
  /** New files: read tags and add. */
  added: Found[];
  /** Gone from the folder: remove from the library (its bookmarks go with it). */
  gone: Known[];
};

const base = (p: string) => p.slice(p.lastIndexOf('/') + 1).normalize('NFC').toLowerCase();
const key = (p: string) => p.normalize('NFC').toLowerCase();

/** Files the library should list: audio only, no hidden files, nothing in the Inbox the system drops "Open in" files into. */
export function wanted(file: string): boolean {
  if (file.split('/').some(part => part.startsWith('.'))) return false;
  if (/^inbox\//i.test(file)) return false;
  return kindOf(file) !== 'not-audio';
}

export function reconcile(known: readonly Known[], found: readonly Found[]): ScanResult {
  const files = found.filter(f => wanted(f.file));
  const byPath = new Map<string, Known>();
  for (const k of known) byPath.set(key(k.file), k);

  const out: ScanResult = { same: [], changed: [], moved: [], maybe: [], added: [], gone: [] };
  const matched = new Set<string>();
  let fresh: Found[] = [];
  for (const f of files) {
    const k = byPath.get(key(f.file));
    if (k && !matched.has(k.id)) {
      matched.add(k.id);
      if (unchanged(k, f)) out.same.push(k);
      else out.changed.push({ known: k, found: f });
    } else fresh.push(f);
  }
  let lost = known.filter(k => !matched.has(k.id));

  // 1) Moved to another folder: same file name and size.
  // 2) Renamed: the only lost file and the only new file of that exact size.
  // A match needs exactly one candidate on each side: two equally likely files give the history to neither, never to
  // whichever the folder happens to list first.
  const pair = (keyOf: (x: Found | Known) => string | null, into: ScanResult['moved']) => {
    const count = (xs: readonly (Found | Known)[]) => {
      const m = new Map<string, number>();
      for (const x of xs) { const k = keyOf(x); if (k !== null) m.set(k, (m.get(k) ?? 0) + 1); }
      return m;
    };
    const nLost = count(lost), nFresh = count(fresh);
    const lostBy = new Map<string, Known>();
    for (const k of lost) { const kk = keyOf(k); if (kk !== null) lostBy.set(kk, k); }
    const left: Found[] = [];
    const used = new Set<Known>();
    for (const f of fresh) {
      const k = keyOf(f);
      const hit = k !== null && nLost.get(k) === 1 && nFresh.get(k) === 1 ? lostBy.get(k) : undefined;
      if (hit) { into.push({ known: hit, found: f }); used.add(hit); } else left.push(f);
    }
    lost = lost.filter(k => !used.has(k));
    fresh = left;
  };
  pair(x => `${x.size}|${base(x.file)}`, out.moved);
  pair(x => (x.size > 0 ? String(x.size) : null), out.maybe);

  out.added = fresh;
  out.gone = lost;
  return out;
}

/**
 * Rows just read from files, matched against the library as it is now, because a delete or another scan can
 * change it while tags are being read: when it was added comes from the latest row; a re-read file that has since left the library
 * is dropped; a new file the library already lists by now (a restored backup) is dropped. The next scan sorts out the rest.
 */
export function freshen(rows: readonly Track[], current: readonly Track[], reread: ReadonlySet<string>): Track[] {
  const byId = new Map(current.map(t => [t.id, t]));
  const files = new Set(current.map(t => key(t.file)));
  const out: Track[] = [];
  for (const r of rows) {
    const cur = byId.get(r.id);
    if (cur) out.push({ ...r, addedAt: cur.addedAt });
    else if (!reread.has(r.id) && !files.has(key(r.file))) out.push(r);
  }
  return out;
}

/** The path of a file inside the books folder ("The Hobbit/01.mp3") from the two file:// addresses. Null if outside it. */
export function relPath(rootUri: string, fileUri: string): string | null {
  const dec = (u: string) => { try { return decodeURIComponent(u); } catch { return u; } };
  const root = dec(rootUri).replace(/\/+$/, '') + '/';
  const f = dec(fileUri);
  return f.startsWith(root) && f.length > root.length ? f.slice(root.length).replace(/\/+$/, '').normalize('NFC') : null;
}

/** How many bytes from the middle of a file make its print. */
export const PRINT_BYTES = 16384;
/** Where the print's bytes start in a file of this size: centred, or the whole file when it is smaller. */
export const printStart = (size: number) => Math.max(0, Math.floor(size / 2) - PRINT_BYTES / 2);
/** A recording's fingerprint from the bytes at printStart(size). Compared only between files of the same size. */
export const printOf = (bytes: Uint8Array) => coverName(bytes, 'jpg').slice(0, -4);

/** A cover's file name from its bytes, so the 20 parts of one book share one picture on disk. */
export function coverName(bytes: Uint8Array, ext: 'jpg' | 'png'): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ bytes.length;
  for (let i = 0; i < bytes.length; i++) {
    h1 = Math.imul(h1 ^ bytes[i], 16777619);
    h2 = Math.imul(h2 ^ bytes[i], 2246822519);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}${bytes.length.toString(36)}.${ext}`;
}

/**
 * The tags a file really carries: its title, album and author, each null when unknown. A title or author worked out
 * from the file name is not a tag: a renamed untagged file would otherwise look like another recording (and lose its
 * place and bookmarks), just because its name changed.
 */
export function realTags(t: Pick<Track, 'file' | 'title' | 'artist' | 'albumArtist' | 'album'>) {
  const g = guessFromName(t.file);
  const own = (v: string | null | undefined, guess: string | null) => { const k = sortKey(v ?? null); return k && k !== sortKey(guess) ? k : null; };
  return { title: own(t.title, g.title), album: own(t.album, null), author: own(t.albumArtist, null) ?? own(t.artist, g.artist) };
}

type Rec = Pick<Track, 'file' | 'title' | 'artist' | 'albumArtist' | 'album' | 'duration'> & { size?: number; print?: string | null };
const FIELDS = ['title', 'album', 'author'] as const;
const lengthsDiffer = (a: Rec, b: Rec) => a.duration != null && b.duration != null && Math.abs(a.duration - b.duration) > 2; // unknown is not different
/** Same size and both prints known: the bytes themselves answer. Null when they can't. */
const printsSay = (a: Rec, b: Rec): boolean | null => (a.size != null && a.size === b.size && a.print && b.print ? a.print === b.print : null);

/**
 * The same recording, for a file found under another name: the same bytes when that can be told (same size, both
 * prints known), and every tag both copies carry agrees, and so does the length. An untagged file of the same size
 * with other bytes is another recording, so it never inherits someone else's place or notes.
 */
export function sameRecording(a: Rec, b: Rec): boolean {
  if (lengthsDiffer(a, b) || printsSay(a, b) === false) return false;
  const x = realTags(a), y = realTags(b);
  return FIELDS.every(f => x[f] === null || y[f] === null || x[f] === y[f]);
}

/**
 * The file at a path was swapped for another recording (not just retagged): its length differs; or it has the same
 * size and other bytes; or, when the bytes can't say, it carries two or more tags and not one agrees with the old
 * file's. A tag edit (a title corrected, even the only tag; the album unchanged) keeps the file and its history.
 * Untagged or one-tag files of the same length but different sizes can't be told apart and count as the same.
 */
export function replacedRecording(was: Rec, now: Rec): boolean {
  if (lengthsDiffer(was, now)) return true;
  const bytes = printsSay(was, now);
  if (bytes !== null) return !bytes;
  const x = realTags(was), y = realTags(now);
  const both = FIELDS.filter(f => x[f] !== null && y[f] !== null);
  return both.length > 1 && both.every(f => x[f] !== y[f]);
}

/** An album name as a folder name: no slashes or characters the Files app refuses, never hidden, never empty. */
export const safeFolder = (s: string) => Array.from(s.normalize('NFC').replace(/[\u0000-\u001f<>:"|?*/\\]/g, '_').replace(/^[.\s]+/, '').trim() || 'Book').slice(0, 120).join('');

/**
 * The top-level folder a book of picked files goes into: its album name, else what the file names share. Never a name
 * already in the top folder, and never "Inbox", which iOS keeps for "Open in" files and the scan never reads.
 */
export function bookFolder(album: string | null, names: readonly string[], taken: readonly string[]): string {
  return album ? freeName(safeFolder(album), [...taken, 'Inbox']) : bookFolderName(names, taken);
}

/**
 * The folder several picked files go into, as one book: what their names share ("Dune - 01.mp3", "Dune - 02.mp3" give
 * "Dune"), else the first file's name. Never one of the names already in the top folder (case ignored).
 */
export function bookFolderName(names: readonly string[], taken: readonly string[]): string {
  const stems = names.map(n => n.replace(/\.[^.]*$/, '').normalize('NFC'));
  let pre = stems[0] ?? '';
  for (const s of stems) while (pre && !s.startsWith(pre)) pre = pre.slice(0, -1);
  pre = pre.replace(/[\s._\-–—([]*((part|chapter|ch|cd|disc|track)[\s._-]*)?\d*$/i, '').trim();
  let base = (pre.length >= 2 ? pre : stems[0] ?? '').replace(/[\u0000-\u001f<>:"|?*/]/g, '_').replace(/^[.\s]+/, '').trim();
  base = Array.from(base || 'Book').slice(0, 120).join('');
  const used = new Set(taken.map(t => t.toLowerCase()));
  if (!used.has(base.toLowerCase()) && base.toLowerCase() !== 'inbox') return base;
  for (let n = 2; ; n++) if (!used.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}
