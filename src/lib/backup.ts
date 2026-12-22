// Library backup (free to save and to restore): where you are in every book and every bookmark, in one small file,
// for a new phone or a reinstall. The audio files themselves are not in it: they are yours in the Files app and get
// copied over as files. Restoring merges, so restoring the same backup twice changes nothing the second time.
import { bookKeyOf, type Bookmark, type Progress, sortKey, type Track } from './library';
import { type Data, isBookmark, isProgress, newId } from './model';
import { replacedRecording } from './scan';
import { AppError } from './error-words';

export const BACKUP_KIND = 'spokeshelf-library';

/** A file of a book, as the backup names it: its place in the books folder, and its tags as a fallback. */
type Part = { file: string; title: string; album: string | null; duration: number | null; size?: number; print?: string | null };
type Backup = {
  kind: typeof BACKUP_KIND; version: 1; savedAt: number; parts: Part[];
  progress: (Omit<Progress, 'id' | 'part'> & { part: number })[];
  /** Each bookmark keeps its id, so two marks at the same second with the same note both come back, and once only. */
  bookmarks: (Omit<Bookmark, 'id' | 'part'> & { part: number; id?: string })[];
};

/** The backup's file name, by the listener's own calendar day (not London's or UTC's). */
export const backupName = (d = new Date()) =>
  `spokeshelf-library-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;

/** A file is found again by its place in the books folder, or failing that by its title, album and length. */
const looseKey = (p: { title: string; album: string | null; duration: number | null }) =>
  `${sortKey(p.title)}|${sortKey(p.album)}|${Math.round(p.duration ?? -1)}`;

export function backupCheck(d: Pick<Data, 'tracks' | 'missing' | 'progress' | 'bookmarks'>, damaged: number) {
  const ids = new Set([...(d.missing ?? []), ...d.tracks].map(t => t.id));
  let missing = damaged, readable = 0;
  for (const row of [...d.progress, ...d.bookmarks]) {
    if (ids.has(row.part)) readable++;
    else missing++;
  }
  if (!readable) throw new AppError(missing ? 'None of the saved places and bookmarks could be read, so there is nothing to back up.' : 'There are no places or bookmarks to save yet.');
  return { missing, readable };
}

export function makeBackup(d: Pick<Data, 'tracks' | 'missing' | 'progress' | 'bookmarks'>, now = Date.now()): string {
  const parts: Part[] = [];
  const at = new Map<string, number>();
  const byId = new Map([...(d.missing ?? []), ...d.tracks].map(t => [t.id, t]));
  const ref = (id: string): number | null => {
    const t = byId.get(id);
    if (!t) return null;
    let i = at.get(id);
    if (i === undefined) { i = parts.length; at.set(id, i); parts.push({ file: t.file, title: t.title, album: t.album, duration: t.duration, size: t.size, print: t.print ?? null }); }
    return i;
  };
  const progress: Backup['progress'] = [];
  for (const p of d.progress) { const i = ref(p.part); if (i !== null) progress.push({ part: i, at: p.at, updatedAt: p.updatedAt, startedAt: p.startedAt, finished: p.finished }); }
  const bookmarks: Backup['bookmarks'] = [];
  for (const m of d.bookmarks) { const i = ref(m.part); if (i !== null) bookmarks.push({ id: m.id, part: i, at: m.at, note: m.note, createdAt: m.createdAt, ...(m.editedAt === undefined ? {} : { editedAt: m.editedAt }) }); }
  const backup: Backup = { kind: BACKUP_KIND, version: 1, savedAt: now, parts, progress, bookmarks };
  return JSON.stringify(backup);
}

export type Restored = { next: Pick<Data, 'progress' | 'bookmarks'>; found: number; notFound: number; placesRestored: number; bookmarksAdded: number; notesUpdated: number };

const NOT_A_BACKUP = "This file isn't a Spokeshelf library backup. Choose the file Spokeshelf saved, named like spokeshelf-library-2026-11-23.json.";

function parse(text: string): Backup {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new AppError(NOT_A_BACKUP); }
  const b = raw as Partial<Backup>;
  if (!b || typeof b !== 'object' || b.kind !== BACKUP_KIND) throw new AppError(NOT_A_BACKUP);
  if (b.version !== 1) throw new AppError('This backup was made by a newer Spokeshelf. Update Spokeshelf from the App Store, then restore it again.');
  if (!Array.isArray(b.parts) || !Array.isArray(b.progress) || !Array.isArray(b.bookmarks)) throw new AppError(NOT_A_BACKUP);
  // Checked whole before anything merges: a damaged file is refused, never half restored.
  const n = b.parts.length;
  const okRef = (i: unknown) => typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < n;
  const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x) && x >= 0;
  // Every section the writer always adds must be there (savedAt since the first version), and every part names its file.
  const badHead = typeof b.savedAt === 'number' && Number.isFinite(b.savedAt) ? 0 : 1;
  const badParts = badHead + b.parts.filter(p => !p || typeof p !== 'object' || typeof p.file !== 'string' || !p.file.trim() || typeof p.title !== 'string'
    || !(p.album === null || typeof p.album === 'string') || !(p.duration === null || num(p.duration))
    || !(p.size === undefined || num(p.size)) || !(p.print == null || typeof p.print === 'string')).length;
  const badRows = b.progress.filter(p => !p || !okRef(p.part) || !isProgress({ ...p, id: 'x', part: 'x' })).length
    + b.bookmarks.filter(m => !m || !okRef(m.part) || !(m.id === undefined || (typeof m.id === 'string' && m.id.length > 0)) || !isBookmark({ ...m, id: 'x', part: 'x' })).length;
  if (badParts || badRows) throw new AppError(`This backup is damaged: ${badParts + badRows} ${badParts + badRows === 1 ? 'entry' : 'entries'} in it can't be read. Nothing was changed.`);
  return b as Backup;
}

/**
 * Works out progress and bookmarks after restoring. Nothing is saved here; the caller saves `next` in one step.
 * A book's place comes from the backup only when the backup's is newer than this phone's.
 */
export function restoreBackup(text: string, d: Pick<Data, 'tracks' | 'progress' | 'bookmarks'>, makeId: () => string = newId): Restored {
  const b = parse(text);
  const byFile = new Map(d.tracks.map(t => [t.file, t]));
  // A tag match counts only when exactly one file on this phone has those tags: two parts both called "Chapter 1"
  // with the same length are a guess, and a guess puts a place in the wrong book (43m).
  const byLoose = new Map<string, Track | null>();
  for (const t of d.tracks) { const k = looseKey(t); byLoose.set(k, byLoose.has(k) ? null : t); }
  // Same path but a different recording (the file was swapped for another book) is not a match either: size and
  // length must agree wherever both sides know them, and it must not be another recording by the same rule the scan
  // uses (its bytes, else its tags).
  const same = (p: Part, t: Track) => (p.size === undefined || p.size === t.size)
    && (p.duration === null || t.duration === null || Math.abs(p.duration - t.duration) < 2)
    && !replacedRecording({ ...p, artist: null, albumArtist: null }, t);
  const match = b.parts.map(p => {
    const t = byFile.get(p.file);
    if (t) return same(p, t) ? t : undefined;
    const l = byLoose.get(looseKey(p));
    return l && (p.size === undefined || p.size === l.size) && !(p.print && l.print && p.size === l.size && p.print !== l.print) ? l : undefined;
  });
  // A place or bookmark past the end of its file is damage, not a place: refused before anything merges.
  // The allowance covers a length estimated from tags (variable bit rate MP3s), which can be a little short of the real one.
  const fits = (i: number, at: number) => { const t = match[i]; return !t || t.duration === null || at <= t.duration * 1.1 + 5; };
  const bad = b.progress.filter(p => !fits(p.part, p.at)).length + b.bookmarks.filter(m => !fits(m.part, m.at)).length;
  if (bad) throw new AppError(`This backup doesn't fit the files on this phone: ${bad} ${bad === 1 ? 'place is' : 'places are'} past the end of ${bad === 1 ? 'its file' : 'their files'}. Nothing was changed.`);
  const fileOf = new Map(d.tracks.map(t => [t.id, t.file]));

  const progress = d.progress.slice();
  let placesRestored = 0;
  for (const p of b.progress) {
    const t = match[p.part];
    if (!t) continue;
    // One place per book: any progress row on a file of the same book is that book's.
    const key = bookKeyOf(t.file);
    const i = progress.findIndex(x => { const f = fileOf.get(x.part); return f !== undefined && bookKeyOf(f) === key; });
    if (i >= 0 && progress[i].updatedAt >= p.updatedAt) continue;
    const row: Progress = { id: i >= 0 ? progress[i].id : makeId(), part: t.id, at: p.at, updatedAt: p.updatedAt, startedAt: p.startedAt, finished: p.finished };
    if (i >= 0) progress[i] = row; else progress.push(row);
    placesRestored++;
  }

  const bookmarks = d.bookmarks.slice();
  let bookmarksAdded = 0;
  let notesUpdated = 0;
  // The same bookmark is the same id. When the id isn't here (an older backup without ids, or a mark that came in
  // from one and got a new id), it is the same as a mark with everything else equal, each matched once only, never
  // one this backup names by its own id: so restoring old then new, or the same file twice, never doubles a mark.
  const named = new Set(b.bookmarks.map(m => m.id).filter((id): id is string => id !== undefined));
  const used = new Set<string>();
  const edited = (x: { createdAt: number; editedAt?: number }) => x.editedAt ?? x.createdAt;
  for (const m of b.bookmarks) {
    const t = match[m.part];
    if (!t) continue;
    const i = m.id === undefined ? -1 : bookmarks.findIndex(x => x.id === m.id);
    if (i >= 0) {
      used.add(bookmarks[i].id);
      // A note edited since the mark was saved here comes back as edited (the newer edit wins).
      if (bookmarks[i].note !== m.note && edited(m) > edited(bookmarks[i])) { bookmarks[i] = { ...bookmarks[i], note: m.note, editedAt: edited(m) }; notesUpdated++; }
      continue;
    }
    const twin = bookmarks.find(x => !used.has(x.id) && !named.has(x.id) && x.part === t.id && Math.abs(x.at - m.at) < 1
      && x.note === m.note && x.createdAt === m.createdAt);
    if (twin) { used.add(twin.id); continue; }
    const row: Bookmark = { id: m.id ?? makeId(), part: t.id, at: m.at, note: m.note, createdAt: m.createdAt, ...(m.editedAt === undefined ? {} : { editedAt: m.editedAt }) };
    used.add(row.id);
    bookmarks.push(row);
    bookmarksAdded++;
  }

  const found = new Set(match.filter(Boolean).map(t => t!.id)).size;
  return { next: { progress, bookmarks }, found, notFound: match.filter(t => !t).length, placesRestored, bookmarksAdded, notesUpdated };
}
