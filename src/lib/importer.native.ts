// Brings books in and keeps the library matched to the books folder.
// - Import: the Files app picker (iCloud Drive, On My iPhone, other apps' folders) copies the files into Spokeshelf's
//   folder; several files picked together become one book folder.
// - Finder / the Files app: files or whole book folders dropped straight in are found on the next scan (launch, return
//   to the app, or a change seen by the folder watcher).
// - "Open in Spokeshelf" from another app: iOS puts the file in Documents/Inbox; it is moved into the books folder.
// The scan only reads tags for new or changed files, so a library of thousands opens in a moment.
import { useSyncExternalStore } from 'react';
import { requireOptionalNativeModule } from 'expo';
import { AppState } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';

import { extOf, freeName, kindOf, safeName, whyNot } from './formats';
import { type Book, bookKeyOf, sortKey, type Track } from './library';
import { limited } from './limited';
import { newId } from './model';
import { covers, dirUri, shelf } from './paths.native';
import { placePending, STILL_MOVING } from './player.native';
import { bookFolder, coverName, freshen, PRINT_BYTES, printOf, printStart, reconcile, replacedRecording, sameRecording, wanted, type Found } from './scan';
import { loadProblem, trackIndexUnreadable } from './db';
import { applyScan, forgetDeletedParts, getBook, getBooks, getData, libraryUnreadable, READ_FAILED, savingBlocked, setFlash } from './store';
import { isStoryBook, STORY } from './story';
import { storyFile } from './story-file';
import { readTags } from './tags';
import { waitForFile } from './file-wait';
import { AppError, errorWords } from './error-words';
import { holding } from './stay';

// ---- progress the screens can show ("Adding files: 120 of 400") ----
/** `checked`: the first look at the folder since launch has finished, so a file missing now is really gone. */
type Progress = { busy: boolean; done: number; total: number; error: string | null; checked: boolean };
let progress: Progress = { busy: false, done: 0, total: 0, error: null, checked: false };
const listeners = new Set<() => void>();
function setProgress(p: Partial<Progress>) {
  progress = { ...progress, ...p };
  listeners.forEach(l => l());
}
export const useScanProgress = () => useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l); }; }, () => progress, () => progress);

/** Every file under the books folder, with its path inside it. Folders the app keeps out of view are skipped. */
function listAll(dir: Directory, prefix = '', out: { found: Found; file: File }[] = []) {
  for (const item of dir.list()) {
    const path = prefix + item.name;
    if (item instanceof Directory) {
      if (!item.name.startsWith('.') && !(prefix === '' && item.name.toLowerCase() === 'inbox')) listAll(item, path + '/', out);
    } else if (wanted(path)) {
      out.push({ found: { file: path.normalize('NFC'), size: item.size ?? 0, mtime: item.modificationTime ?? null }, file: item });
    }
  }
  return out;
}

/**
 * Writes a cover once per distinct picture; returns its name, or null if it couldn't be saved (the book still plays).
 * Written under a temporary name and renamed when complete, so a full phone or a closed app cannot leave half a picture
 * under the real name (tidyCovers removes any temporary leftovers, as no file uses them).
 */
async function saveCover(cover: { data: Uint8Array; ext: 'jpg' | 'png' } | null): Promise<string | null> {
  if (!cover) return null;
  let tmp: File | null = null;
  try {
    const dir = covers();
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const name = coverName(cover.data, cover.ext);
    const f = new File(dir, name);
    if (f.exists) return name;
    tmp = new File(dir, `tmp-${newId()}-${name}`);
    await tmp.write(cover.data);
    await tmp.move(f);
    return name;
  } catch (e) {
    console.warn('cover', e);
    try { if (tmp?.exists) tmp.delete(); } catch { /* tidyCovers gets it */ }
    return null;
  }
}

/** True when the file can be opened now. Unopenable is not the same as tags that can't be read. */
function opens(file: File): boolean {
  try { file.open().close(); return true; } catch { return false; }
}

async function readRow(file: File, path: string, base: Partial<Track>): Promise<Track> {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const playable = kindOf(name) === 'playable';
  let handle: ReturnType<File['open']> | null = null;
  let tags;
  let tagsOk = true;
  let print: string | null = null;
  try {
    handle = file.open();
    tags = await readTags(handle, name);
    if (tags.readFailed) tagsOk = false;
    print = await printFrom(handle, file.size ?? 0);
  } catch {
    tagsOk = false; // couldn't open the file just now (still copying, iCloud not downloaded): the next scan tries again
    tags = await readTags({ offset: 0, size: 0, readBytes: async () => new Uint8Array() }, name); // name only
  } finally {
    try { handle?.close(); } catch { /* already closed */ }
  }
  return {
    id: newId(), addedAt: Date.now(),
    ...base,
    file: path, size: file.size ?? 0, mtime: file.modificationTime ?? null, tagsOk,
    title: tags.title, artist: tags.artist, albumArtist: tags.albumArtist, album: tags.album, trackNo: tags.trackNo,
    discNo: tags.discNo, year: tags.year, genre: tags.genre, duration: tags.duration ?? base.duration ?? null, art: await saveCover(tags.cover), playable,
    chapters: tags.chapters.length ? tags.chapters : null, print,
  } as Track;
}

/** The recording's fingerprint (scan.ts printOf) from an open file. Null if those bytes couldn't be read. */
async function printFrom(handle: ReturnType<File['open']>, size: number): Promise<string | null> {
  try {
    handle.offset = printStart(size);
    return printOf(await handle.readBytes(Math.min(PRINT_BYTES, size)));
  } catch (e) { console.warn('print', e); return null; }
}

/**
 * The file at this path right now, read again (tags and print) and compared with the row the listener saw: true only
 * when it is surely the same recording. Used right before a delete, so it errs towards keeping the file.
 */
async function stillTheSame(f: File, t: Track): Promise<boolean | null> {
  if (!isFileOf(f, t)) return false;
  let handle: ReturnType<File['open']> | null = null;
  try {
    handle = f.open();
    const tags = await readTags(handle, f.name);
    if (tags.readFailed) return null;
    const print = await printFrom(handle, f.size ?? 0);
    if (!print) return null;
    if (t.print && print !== t.print) return false;
    const now = { file: t.file, title: tags.title, artist: tags.artist, albumArtist: tags.albumArtist, album: tags.album, duration: tags.duration ?? null };
    return sameRecording(now, t);
  } catch (e) { console.warn('delete check', e); return null; }
  finally { try { handle?.close(); } catch { /* already closed */ } }
}

/** Moves anything iOS left in Documents/Inbox ("Open in Spokeshelf") into the books folder. */
async function emptyInbox(): Promise<number> {
  const inbox = new Directory(shelf(), 'Inbox');
  if (!inbox.exists) return 0;
  let moved = 0;
  const taken = shelf().list().map(i => i.name);
  for (const item of inbox.list()) {
    if (!(item instanceof File)) continue;
    const kind = kindOf(item.name);
    if (kind === 'not-audio' || kind === 'protected') {
      if (kind === 'protected') setFlash(`${item.name}: ${whyNot(item.name)}`);
      if (!savingBlocked()) { try { item.delete(); } catch { /* leave it */ } }
      continue;
    }
    const name = freeName(safeName(item.name), taken);
    try { await item.move(new File(shelf(), name)); taken.push(name); moved++; } catch (e) { console.warn('inbox', e); }
  }
  return moved;
}

/** How a scan went: done, couldn't look in the folder, or refused because the saved library couldn't be read. */
export type ScanOutcome = 'ok' | 'failed' | 'unreadable';
/**
 * How putting files in the folder ended. 'later': the look was only cut short, by leaving the app or by a folder that went on
 * changing, and the next one comes by itself (watchFolder). 'failed': the folder or the library refused, and nothing comes
 * by itself that would go any better.
 */
export type Settled = ScanOutcome | 'later';

let running: Promise<ScanOutcome> | null = null;
let again = false;
let againFresh = false;
let folderVersion = 0;
let foreground = true;

/**
 * Matches the library to the folder. Safe to call often: calls during a scan fold into one more scan after it.
 * `fresh` re-reads every file's tags (Settings > Rebuild library), keeping each book's place and bookmarks.
 */
export function scan(fresh = false): Promise<ScanOutcome> {
  if (running) {
    again = true;
    againFresh ||= fresh;
    return running;
  }
  running = holding(async () => {
    let outcome: ScanOutcome;
    do {
      again = false;
      outcome = await scanOnce(fresh);
      fresh = againFresh;
      againFresh = false;
    } while (again);
    return outcome;
  }).finally(() => { running = null; setProgress({ checked: true, busy: false }); });
  return running;
}

/**
 * The scan after this app itself put files in (or took them out of) the folder. The phone reports that as a change to
 * the folder about a tenth of a second later (expo-file-system's FileSystemWatcher.swift), which stops a scan already
 * running: a first import then said to go and look in Settings, though the book was coming. So it looks again until the
 * folder has kept still for one whole scan.
 */
async function scanSettled(): Promise<Settled> {
  for (let tries = 1; ; tries++) {
    const version = folderVersion;
    const outcome = await scan();
    if (outcome !== 'failed') return outcome;
    if (!foreground) return 'later'; // left the app: coming back scans by itself
    if (folderVersion === version) return 'failed'; // nothing changed: the folder or the library really refused
    if (tries >= 20) return 'later';
    await new Promise(r => setTimeout(r, 250));
  }
}

const BATCH = 25;

async function scanOnce(fresh: boolean): Promise<ScanOutcome> {
  // Never on the strength of an empty stand-in: every file would look new and lose its place and bookmarks.
  if (libraryUnreadable() || trackIndexUnreadable()) return 'unreadable';
  const version = folderVersion;
  const current = () => foreground && folderVersion === version;
  if (!current()) return 'failed';
  try { await emptyInbox(); } catch (e) { console.warn('inbox', e); }
  if (!current()) return 'failed';
  let files: { found: Found; file: File }[];
  try {
    files = listAll(shelf());
  } catch (e) {
    console.warn('scan list', e);
    setProgress({ error: "Couldn't look in Spokeshelf's folder just now. Your books are still there; try again in a moment." });
    return 'failed'; // a folder that can't be listed is not an empty folder
  }
  const byPath = new Map(files.map(f => [f.found.file, f]));
  const tracks = getData().tracks;
  const r = reconcile(tracks, files.map(f => f.found));
  const old = new Map(tracks.map(t => [t.id, t]));
  const stillListed = (row: Track) => {
    const entry = byPath.get(row.file);
    return !!entry && isFileOf(entry.file, row) && row.size === entry.found.size && row.mtime === entry.found.mtime;
  };
  const claimed = new Set<string>();
  const recover = (row: Track): Track => {
    const matches = (getData().missing ?? []).filter(t => !claimed.has(t.id) && t.size === row.size && (
      t.print && row.print ? t.print === row.print
        : t.file === row.file && t.mtime != null && t.mtime === row.mtime && sameRecording(t, row)
    ));
    const match = matches.find(t => t.file === row.file) ?? (matches.length === 1 && !byPath.has(matches[0].file) ? matches[0] : undefined);
    if (!match) return row;
    claimed.add(match.id);
    return { ...row, ...keep(match), duration: row.duration ?? match.duration };
  };

  // Moved (same name and size, new folder): kept as the same file unless its tags, once read, say it is another
  // recording, so a different book that happens to share a file name never inherits a place (43m).
  const put: Track[] = [];
  for (const m of r.moved) {
    const was = old.get(m.known.id)!;
    const file = byPath.get(m.found.file)?.file;
    let row: Track | null = null;
    try { row = file ? await readRow(file, m.found.file, keep(was)) : null; } catch (e) { console.warn('move check', e); }
    if (!current()) return 'failed';
    // A moved file that cannot be opened just now (still copying, iCloud not downloaded) is decided at the next scan,
    // never given a new id: that would leave its place and bookmarks behind for good (Codex 1.0.1).
    if (file && !opens(file)) continue;
    if (!row || row.tagsOk === false) { r.gone.push(m.known); r.added.push(m.found); }
    else if (sameRecording(row, was)) put.push(row);
    else { r.gone.push(m.known); r.added.push(m.found); }
  }
  // A rename matched only by size counts as the same file once its tags agree; otherwise the old file is gone and this
  // one is new, so an unrelated file never inherits someone else's place or bookmarks.
  for (const m of r.maybe) {
    const was = old.get(m.known.id)!;
    const file = byPath.get(m.found.file)?.file;
    let row: Track | null = null;
    try { row = file ? await readRow(file, m.found.file, keep(was)) : null; } catch (e) { console.warn('rename check', e); }
    if (!current()) return 'failed';
    if (row?.tagsOk !== false && row && sameRecording(row, was)) put.push(row);
    else { r.gone.push(m.known); r.added.push(m.found); }
  }
  const toRead: { path: string; base: Partial<Track> }[] = [
    ...r.added.map(f => ({ path: f.file, base: {} })),
    ...r.changed.map(c => ({ path: c.found.file, base: keep(old.get(c.known.id)!) })),
    // Every file on Rebuild; otherwise only those whose tags couldn't be read last time.
    ...r.same.filter(k => fresh || old.get(k.id)!.tagsOk === false).map(k => ({ path: k.file, base: keep(old.get(k.id)!) })),
  ];
  const reread = new Set(toRead.map(x => x.base.id).filter((id): id is string => !!id));
  const changedIds = new Set(r.changed.map(c => c.known.id));
  try {
    if (put.some(row => !stillListed(row))) return 'failed';
    // A listing made before tag reads can be stale even if the watcher hasn't fired yet.
    const present = put.length || r.maybe.length || r.moved.length ? new Set(listAll(shelf()).map(f => f.found.file)) : new Set(byPath.keys());
    applyScan(put, r.gone.filter(k => !present.has(k.file)).map(k => k.id));
  } catch (e) {
    console.warn('scan save', e);
    setProgress({ busy: false, error: errorWords(e, 'Some files could not be added. Try again.') });
    return 'failed';
  }
  if (!toRead.length) { setProgress({ busy: false, error: null }); return 'ok'; }

  setProgress({ busy: true, done: 0, total: toRead.length, error: null });
  let batch: Track[] = [];
  try {
    for (let i = 0; i < toRead.length; i++) {
      const { path, base } = toRead[i];
      const file = (byPath.get(path) ?? byPath.get(old.get(base.id ?? '')?.file ?? ''))?.file;
      let row = file ? await readRow(file, path, base) : null;
      if (!current()) { setProgress({ busy: false }); return 'failed'; }
      if (row && !stillListed(row)) continue;
      // Same path, but another recording (another length, or tags that share nothing with the old file's): the file
      // was replaced by a different one, so it starts fresh and the old file's place and bookmarks go with the old
      // file (43m). A tag edit keeps the length and some of the tags.
      const was = base.id ? old.get(base.id) : undefined;
      if (row && was && changedIds.has(was.id) && replacedRecording(was, row)) {
        row = recover({ ...row, id: newId(), addedAt: Date.now(), duration: row.duration === was.duration ? null : row.duration });
        if (getData().tracks.includes(was)) applyScan([row], [was.id]);
        row = null;
      }
      if (row) batch.push(base.id ? row : recover(row));
      if (batch.length >= BATCH || i === toRead.length - 1) {
        applyScan(freshen(batch.filter(stillListed), getData().tracks, reread), []); // the library fills in as it goes
        batch = [];
        setProgress({ done: i + 1 });
      }
    }
    setProgress({ busy: false });
    return 'ok';
  } catch (e) {
    console.warn('scan', e);
    setProgress({ busy: false, error: errorWords(e, 'Some files could not be added. Try again.') });
    return 'failed';
  }
}

/** What a re-read keeps from the old row: who it is (so its place and bookmarks stay) and when it came. */
const keep = (t: Track): Partial<Track> => ({ id: t.id, addedAt: t.addedAt, duration: t.duration }); // a learned length survives tags without one

/** Removes cover pictures no file uses any more. */
export function tidyCovers() {
  // Not while a scan runs: covers it has just saved belong to files it hasn't stored yet.
  if (savingBlocked() || placePending() || running) return;
  // Rule 43dh: a saved row that couldn't be read may be the one using a cover, so with any doubt nothing is deleted.
  if (loadProblem() > 0) { console.warn(`tidy covers skipped: ${loadProblem()} saved item(s) couldn't be read, so a cover in use can't be told apart`); return; }
  const used = new Set([...getData().tracks, ...(getData().missing ?? [])].map(t => t.art).filter(Boolean));
  try {
    const dir = covers();
    if (!dir.exists) return;
    // One stuck file must not stop the rest: each is tried on its own, and the next tidy tries it again.
    for (const item of dir.list()) if (item instanceof File && !used.has(item.name)) { try { item.delete(); } catch (e) { console.warn('tidy cover', item.name, e); } }
  } catch (e) { console.warn('tidy covers', e); }
}

/**
 * What the Files picker lets people choose, as MIME types: the only names Expo's iOS side reads (FilePickingUtils.swift). Every
 * file, on purpose: what a file counts as is said by the app it lies in (Google Drive, Dropbox), and a book it calls plain data
 * would be greyed out without a word. What Spokeshelf can't take or play is told with its reason after the choice (copyIn).
 * Until 1.1.1 this held Apple's type names ("public.audio"). None is a MIME type, so iOS dropped them all and Expo then offered
 * every file, by luck: asked of iOS 27.2 in robot run 51526080488 (e2e/picker_types.swift). "audio/*" with "video/mp4" would
 * cover every kind in PLAYABLE too, but only where a file is known by its ending.
 */
export const PICK_TYPES = ['*/*'];

/**
 * The Files app picker. Picked files are copied into Spokeshelf's own folder (the original stays where it was), then
 * scanned. Returns how many were added and, in plain words, any that weren't and why.
 */
let importing: Promise<unknown> = Promise.resolve();
let clearedStaging = false;
export const importFromFiles = () => holding(takeFromFiles);
async function takeFromFiles(): Promise<Imported> {
  const picked = await pickAudio();
  if (!picked?.length) return nothingAdded();
  // One import at a time: they share the hidden folder and the names they pick, so a second waits for the first.
  const run = importing.then(async (): Promise<Imported> => {
    const result = await waitForFile(async (cancelled, finish) => {
      try { return await copyIn(picked, cancelled, finish); }
      finally { discardCopies(picked); }
    });
    return result ?? nothingAdded();
  });
  importing = run.catch(() => undefined);
  return run;
}

/**
 * `books`: the books on the shelf now that these files are in, by key (empty while the shelf couldn't take them yet).
 * `cantPlay`: files taken in though the iPhone can't play their kind, each with the reason.
 */
export type Imported = { added: number; skipped: string[]; cantPlay: string[]; scanned: Settled; books: string[] };
const nothingAdded = (): Imported => ({ added: 0, skipped: [], cantPlay: [], scanned: 'ok', books: [] });

export const PICKER_FAILED = "The Files app couldn't open just now. Nothing was imported. Try again in a moment.";
type NativePicker = { pickFileAsync?: (o: object) => Promise<{ uri: string } | { uri: string }[]> };

/**
 * The Files picker, asked directly: Expo's File.pickFileAsync turns every failure into "cancelled", so a picker that
 * never opened would look like the listener changed their mind. Null only when they really cancelled.
 */
// Rule 43ce: one picker at a time. A second tap while it is open does nothing; every outcome lets the next one open.
function discardCopies(files: File[]) {
  const roots = [dirUri(Paths.cache), dirUri(Paths.document.parentDirectory) + '/tmp'];
  for (const f of files) {
    try {
      if (roots.some(root => f.uri.startsWith(root + '/')) && f.exists) f.delete();
    } catch { /* iOS also clears its temporary files */ }
  }
}
export async function pickAudio(native: NativePicker | null = requireOptionalNativeModule<NativePicker>('FileSystem')): Promise<File[] | null> {
  return waitForFile(async cancelled => {
    const files = await pickOnce(native);
    if (!cancelled()) return files;
    if (files) discardCopies(files);
    return null;
  });
}

async function pickOnce(native: NativePicker | null): Promise<File[] | null> {
  if (!native?.pickFileAsync) {
    const r = await File.pickFileAsync({ multipleFiles: true, mimeTypes: PICK_TYPES });
    return r.canceled || !r.result ? null : (Array.isArray(r.result) ? r.result : [r.result]);
  }
  try {
    const r = await native.pickFileAsync({ multipleFiles: true, mimeTypes: PICK_TYPES });
    const list = Array.isArray(r) ? r : r ? [r] : [];
    return list.length ? list.map(x => new File(x.uri)) : null;
  } catch (e) {
    const err = e as { code?: string; message?: string };
    if (err?.code === 'ERR_FILE_PICKING_CANCELLED' || /cancel/i.test(err?.message ?? '')) return null; // raw-ok: read, not shown
    console.warn('picker', e);
    throw new AppError(PICKER_FAILED);
  }
}

/** Picked files sorted into books: `folder` is the album name the book's folder takes, or null for a loose file. */
type Pile = { files: File[]; album: string | null; loose: boolean };

/**
 * Several picked files sorted into books (41y): files sharing an album tag are one book (two m4b volumes of one book
 * included); a file whose album no other file shares is a book on its own. Untagged files are one book, unless each
 * is a whole book already (every one an m4b, or every one with chapters of its own): then each is loose.
 */
async function sortIntoBooks(files: File[]): Promise<Pile[]> {
  if (files.length === 1) return [{ files, album: null, loose: true }];
  const tagged = new Map<string, { files: File[]; album: string }>();
  const untagged: { f: File; whole: boolean }[] = [];
  for (const f of files) {
    let handle: ReturnType<File['open']> | null = null;
    let album: string | null = null, chapters = 0;
    try { handle = f.open(); const t = await readTags(handle, f.name); album = t.album; chapters = t.chapters.length; }
    catch { /* unreadable here: treated as untagged */ } finally { try { handle?.close(); } catch { /* closed */ } }
    const k = album ? sortKey(album) : '';
    if (!k) { untagged.push({ f, whole: extOf(f.name) === 'm4b' || chapters > 1 }); continue; }
    const g = tagged.get(k);
    if (g) g.files.push(f); else tagged.set(k, { files: [f], album: album! });
  }
  const piles: Pile[] = [...tagged.values()].map(g => ({ files: g.files, album: g.album, loose: g.files.length === 1 }));
  if (untagged.length) {
    if (untagged.length === 1 || untagged.every(u => u.whole)) for (const u of untagged) piles.push({ files: [u.f], album: null, loose: true });
    else piles.push({ files: untagged.map(u => u.f), album: null, loose: false });
  }
  return piles;
}

async function copyIn(result: File[], cancelled = () => false, finish = () => {}): Promise<Imported> {
  const stopped = nothingAdded();
  // Each copy goes into a hidden folder the scan never reads and is moved into place only once complete, so a
  // half-copied file is never listed, and a copy that fails (a full phone) is reported, not counted.
  // A late copy must never write into, or remove, the next import's staging folder.
  const staging = new Directory(shelf(), '.incoming');
  if (!clearedStaging) {
    clearedStaging = true;
    try { if (staging.exists) staging.delete(); } catch { /* a previous session's unfinished copies */ }
  }
  const incoming = new Directory(staging, newId());
  const rootNames = shelf().list().map(i => i.name);
  const skipped: string[] = [], cantPlay: string[] = [];
  // Copy-protected files are refused before copying: no app but Audible or Apple Music can ever play them (6, 9).
  const audio = result.filter(f => {
    const k = kindOf(f.name);
    if (k === 'playable' || k === 'unplayable') return true;
    skipped.push(k === 'protected' ? `${f.name}: ${whyNot(f.name)}` : `${f.name}: not a kind of file Spokeshelf plays`);
    return false;
  });
  // Each book gets a folder of its own; a file that is a whole book on its own stays loose in the top folder.
  const piles = audio.length ? await sortIntoBooks(audio) : [];
  if (cancelled()) return stopped;
  incoming.create({ intermediates: true, idempotent: true });
  const copied: { part: File; name: string; folder: string | null }[] = [];
  let added = 0;
  const keys = new Set<string>();
  try {
    for (const [n, pile] of piles.entries()) {
      const folder = pile.loose ? null : bookFolder(pile.album, pile.files.map(f => f.name), rootNames);
      if (folder) rootNames.push(folder);
      const taken = folder ? [] : rootNames;
      const holding = new Directory(incoming, String(n)); // two books may share a file name ("01.mp3")
      holding.create({ intermediates: true, idempotent: true });
      for (const f of pile.files) {
        const name = freeName(safeName(f.name), taken);
        const part = new File(holding, name);
        try {
          await f.copy(part);
          if (cancelled()) return stopped;
          taken.push(name);
          copied.push({ part, name, folder });
        } catch (e) {
          if (cancelled()) return stopped;
          console.warn('import', e);
          try { if (part.exists) part.delete(); } catch { /* cleared at the next import */ }
          skipped.push(`${f.name}: couldn't be copied (the phone may be full)`);
        }
      }
    }
    finish(); // all external reads are complete; from here the files are committed to the shelf
    // Moved into place only once every copy is complete, so a book never shows up with half its parts.
    for (const { part, name, folder } of copied) {
      try {
        const dest = folder ? new Directory(shelf(), folder) : shelf();
        if (folder) dest.create({ intermediates: true, idempotent: true });
        await part.move(new File(dest, name)); added++;
        if (kindOf(name) === 'unplayable') cantPlay.push(`${name}: ${whyNot(name)}`);
        keys.add(bookKeyOf((folder ? `${folder}/${name}` : name).normalize('NFC')));
      } catch (e) {
        console.warn('import move', e);
        skipped.push(`${name}: couldn't be copied (the phone may be full)`);
      }
    }
  } finally {
    try { incoming.delete(); } catch { /* cleared at the next import */ }
  }
  const scanned = added ? await scanSettled() : 'ok';
  return { added, skipped, cantPlay, scanned, books: [...keys].filter(k => getBook(k)) };
}

// ---- the short story that comes with the app (story.ts) ----
export const STORY_FAILED = "The story couldn't be put on your shelf. The phone may be full. Try again in a moment.";
export const STORY_COMING = "The story is in Spokeshelf's folder and will be on your shelf in a moment.";
export const STORY_WAITING = "The story is copied, but your library couldn't take it in just now. The phone may be full. Tap Hear a short story to try again.";
const STORY_MS = 20_000;
let storyRun: Promise<string> | null = null;

/** Puts the story in the books folder, once, and returns its book's key. Throws in plain words if it can't. */
export function addStory(): Promise<string> {
  return storyRun ??= holding(putStory).finally(() => { storyRun = null; });
}

/**
 * True when the story already lies in the books folder, under whatever name, also when the library couldn't take it in (a full
 * phone). A file of exactly its size that can't be read just now counts too: better none than a second copy.
 */
async function storyInFolder(): Promise<boolean> {
  for (const { found, file } of listAll(shelf())) {
    if (found.size !== STORY.size) continue;
    let handle: ReturnType<File['open']> | null = null;
    let print: string | null = null;
    try { handle = file.open(); print = await printFrom(handle, found.size); }
    catch (e) { console.warn('story check', e); } finally { try { handle?.close(); } catch { /* already closed */ } }
    if (print === null || print === STORY.print) return true;
  }
  return false;
}

async function putStory(): Promise<string> {
  if (libraryUnreadable() || trackIndexUnreadable()) throw new AppError(READ_FAILED);
  const shelved = () => getBooks().find(isStoryBook)?.key;
  await scanSettled(); // one already in the folder is used, never a second copy
  const there = shelved();
  if (there) return there;
  // In turn with imports: they share the hidden folder and the names they pick.
  const run = importing.then(() => limited(async gaveUp => {
    const incoming = new Directory(shelf(), '.incoming', newId());
    try {
      if (await storyInFolder()) return true;
      const source = new File(await storyFile());
      incoming.create({ intermediates: true, idempotent: true });
      const part = new File(incoming, STORY.file);
      await source.copy(part);
      if (gaveUp()) return false;
      if (part.size !== STORY.size) throw new Error('the story was not copied whole');
      await part.move(new File(shelf(), freeName(STORY.file, shelf().list().map(i => i.name))));
      return true;
    } catch (e) {
      console.warn('story', e);
      return false;
    } finally {
      try { if (incoming.exists) incoming.delete(); } catch { /* cleared at the next import */ }
    }
  }, false, STORY_MS));
  importing = run.catch(() => undefined);
  const copied = await run;
  const looked = copied ? await scanSettled() : null;
  const key = shelved();
  if (!key) throw new AppError(!copied ? STORY_FAILED : looked === 'later' ? STORY_COMING : STORY_WAITING);
  return key;
}

/**
 * A file opened in Spokeshelf from another app or the Files app ("Open in", "Share"). One already in Spokeshelf's
 * own folder (iOS's Documents/Inbox copy) is moved in by the scan; one opened where it lies is copied in like a picked
 * file, and the original stays where it was. Says in plain words how it went.
 */
export const importOpened = (uri: string) => holding(() => takeOpened(uri));
async function takeOpened(uri: string): Promise<void> {
  try {
    if (uri.startsWith(shelf().uri)) { await scan(); return; }
    const run = importing.then(() => copyIn([new File(uri)]));
    importing = run.catch(() => undefined);
    const r = await run;
    if (r.skipped.length) setFlash(r.skipped.join('\n'));
    else if (r.added) setFlash(r.scanned === 'ok' ? 'Book added.' : "Book copied in. It will show once Spokeshelf can read its folder again.");
  } catch (e) {
    console.warn('open in', e);
    setFlash("Couldn't bring that file in. Try Import in Spokeshelf, or copy it into Spokeshelf's folder in the Files app.");
  }
}

export const BOOK_CHANGED = 'This book changed while you were deciding (a file in it was replaced or moved), so nothing was deleted. Look at it again, then delete it if you still want to.';
export const CANT_CHECK = "Spokeshelf couldn't check this book's files just now, so nothing was deleted. Try again in a moment.";

/** The file on disk is still the very one the library row describes: same size and, when known, same last change. */
const isFileOf = (f: File, t: Track) => f.exists && (f.size ?? -1) === t.size && (t.mtime == null || f.modificationTime == null || f.modificationTime === t.mtime);

/**
 * Deletes a book's files from the phone (the user confirmed), and its folders once nothing else is left in them; the
 * scan then removes it everywhere. Only the files the user saw are deleted: the folder is checked first, and every
 * file is checked again right before it goes, so a book swapped in at the same path is never deleted in its place.
 * Throws in plain words if anything changed (nothing deleted) or a file couldn't be deleted.
 */
export const deleteBookFiles = (b: Book) => holding(() => deleteBookFilesNow(b));
async function deleteBookFilesNow(b: Book): Promise<Settled> {
  const version = folderVersion;
  const check = () => {
    if (!foreground || version !== folderVersion) throw new AppError(CANT_CHECK);
    if (libraryUnreadable()) throw new AppError(CANT_CHECK);
    if (savingBlocked()) throw new AppError("Spokeshelf couldn't save your library. Tap Try again before deleting.");
    if (placePending()) throw new AppError(STILL_MOVING);
  };
  check();
  const checked = await scan();
  if (checked !== 'ok') throw new AppError(CANT_CHECK);
  check();
  const now = new Map(getData().tracks.map(t => [t.id, t]));
  const same = b.parts.every(t => { const n = now.get(t.id); return !!n && n.file === t.file && n.size === t.size && (n.mtime ?? null) === (t.mtime ?? null); });
  if (!same) throw new AppError(BOOK_CHANGED);
  let failed = 0, changed = 0;
  const deleted: string[] = [];
  let interrupted: unknown = null;
  for (const t of b.parts) {
    const f = new File(shelf(), ...t.file.split('/'));
    let sameFile: boolean | null;
    try {
      sameFile = await stillTheSame(f, t);
      check();
      if (sameFile === null) throw new AppError(CANT_CHECK);
    } catch (e) { interrupted = e; break; }
    if (!sameFile || !isFileOf(f, t) || !getData().tracks.some(row => row.id === t.id && row.file === t.file
      && row.print === t.print && row.mtime === t.mtime)) {
      changed++;
      continue;
    }
    try {
      f.delete();
      deleted.push(t.id);
    } catch (e) { console.warn('delete', e); failed++; }
  }
  if (interrupted) {
    if (!deleted.length) throw interrupted;
    // A file already deleted will leave the next visible scan. Keep its saved choices if the check was interrupted.
    void scan();
    throw new AppError(`${deleted.length} of ${b.parts.length} files were deleted. Spokeshelf could not check the remaining files. Try again.`);
  }
  forgetDeletedParts(deleted);
  // The book's folder (and an emptied CD folder inside it) goes too, but only when empty: never a user's other files.
  const depth = b.key.split('/').length;
  for (const t of b.parts) {
    const dirs = t.file.split('/').slice(0, -1);
    for (let n = dirs.length; n >= depth && n > 0; n--) {
      try { const d = new Directory(shelf(), ...dirs.slice(0, n)); if (d.exists && !d.list().length) d.delete(); } catch { /* kept */ }
    }
  }
  const out = await scanSettled();
  if (changed) throw new AppError(`${changed === 1 ? 'One file' : `${changed} files`} of this book changed just now and ${changed === 1 ? 'was' : 'were'} kept. Look at the book again, then delete it if you still want to.`);
  if (failed) throw new AppError(`${failed === 1 ? 'One file' : `${failed} files`} of this book couldn't be deleted. Try again, or delete it in the Files app.`);
  return out;
}

/** Re-scans when anything in the books folder changes (Finder copying in a book, the Files app renaming). */
export function watchFolder(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  foreground = AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
  const app = AppState.addEventListener('change', state => {
    folderVersion++;
    foreground = state === 'active';
    if (foreground) void scan().catch(() => undefined);
  });
  try {
    const sub = shelf().watch(() => {
      folderVersion++;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { void scan(); }, 1500); // a copy of 300 files is many events; wait for it to settle
    });
    return () => { if (timer) clearTimeout(timer); sub.remove(); app.remove(); };
  } catch (e) {
    console.warn('watch', e);
    return () => app.remove();
  }
}

/** The address of a book's saved cover picture, for the screens. */
export const coverUri = (art: string | null): string | null => (art ? new File(covers(), art).uri : null);
