// Phone storage: SQLite in Library/Application Support (not Documents, so the Files app shows only the books).
// Nothing leaves the phone.
import * as SQLite from 'expo-sqlite';

import type { Bookmark, Progress, Track } from './library';
import { checkData, isBookmark, isProgress, isTrack, type Data } from './model';
import { dirUri, support } from './paths.native';
import { AppError } from './error-words';

// Opened on the first read, not when this file loads: an open or upgrade that fails reaches the store's guarded read,
// which shows "couldn't open your library" and refuses saves, instead of crashing the app at launch.
let handle: SQLite.SQLiteDatabase | null = null;
function open(): SQLite.SQLiteDatabase {
  if (handle) return handle;
  const d = SQLite.openDatabaseSync('spokeshelf.db', undefined, dirUri(support()));
  const v = d.getFirstSync<{ user_version: number }>('PRAGMA user_version')?.user_version ?? 0;
  for (let i = v; i < MIGRATIONS.length; i++) {
    d.withTransactionSync(() => {
      d.execSync(MIGRATIONS[i]);
      d.execSync(`PRAGMA user_version = ${i + 1}`);
    });
  }
  handle = d; // kept only once fully upgraded, so Try again opens and upgrades afresh
  return d;
}

// Each step runs once, in order; never edit an old step, add a new one.
const MIGRATIONS = [
  `CREATE TABLE track (id TEXT PRIMARY KEY NOT NULL, file TEXT NOT NULL UNIQUE, size INTEGER NOT NULL, title TEXT NOT NULL,
     artist TEXT, album_artist TEXT, album TEXT, track_no INTEGER, disc_no INTEGER, year INTEGER, genre TEXT, duration REAL,
     art TEXT, playable INTEGER NOT NULL, added_at INTEGER NOT NULL, mtime INTEGER, tags_ok INTEGER NOT NULL DEFAULT 1,
     chapters TEXT);
   CREATE TABLE progress (id TEXT PRIMARY KEY NOT NULL, json TEXT NOT NULL);
   CREATE TABLE bookmark (id TEXT PRIMARY KEY NOT NULL, json TEXT NOT NULL);
   CREATE TABLE setting (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);`,
  `ALTER TABLE track ADD COLUMN print TEXT;`,
  `CREATE TABLE missing_track (id TEXT PRIMARY KEY NOT NULL, json TEXT NOT NULL);`,
];

// [field on Track, column]
const TRACK_COLS: [keyof Track, string][] = [
  ['id', 'id'], ['file', 'file'], ['size', 'size'], ['title', 'title'], ['artist', 'artist'], ['albumArtist', 'album_artist'],
  ['album', 'album'], ['trackNo', 'track_no'], ['discNo', 'disc_no'], ['year', 'year'], ['genre', 'genre'],
  ['duration', 'duration'], ['art', 'art'], ['playable', 'playable'], ['addedAt', 'added_at'], ['mtime', 'mtime'],
  ['tagsOk', 'tags_ok'], ['chapters', 'chapters'], ['print', 'print'],
];
const PUT_TRACK = `INSERT OR REPLACE INTO track (${TRACK_COLS.map(c => c[1]).join(', ')}) VALUES (${TRACK_COLS.map(() => '?').join(', ')})`;

let unparsed = 0;
function trackFrom(r: Record<string, unknown>): unknown {
  const t: Record<string, unknown> = {};
  for (const [k, c] of TRACK_COLS) t[k] = r[c];
  t.playable = r.playable === 1 || r.playable === true;
  t.tagsOk = r.tags_ok !== 0 && r.tags_ok !== false;
  t.mtime = r.mtime ?? null;
  t.print = r.print ?? null;
  // Damaged chapter text loses only the chapters (the file still plays as one chapter), and is counted.
  try { t.chapters = typeof r.chapters === 'string' ? JSON.parse(r.chapters) : null; } catch { t.chapters = null; unparsed++; }
  return t;
}
const trackRow = (t: Track) => TRACK_COLS.map(([k]) =>
  (k === 'playable' ? (t.playable ? 1 : 0) : k === 'tagsOk' ? (t.tagsOk === false ? 0 : 1)
    : k === 'chapters' ? (t.chapters?.length ? JSON.stringify(t.chapters) : null) : (t[k] ?? null))) as SQLite.SQLiteBindValue[];

// One transaction for a whole change (a scan's files, progress and bookmarks together), so a failure or the app being
// closed halfway cannot leave files deleted while a bookmark still points at them. Steps inside share it.
let depth = 0;
function tx(f: () => void) {
  if (depth) { f(); return; }
  const d = open();
  let saved = false;
  depth++;
  try { d.withTransactionSync(f); saved = true; } finally {
    depth--;
    if (saved && replaced.length) uncopied = uncopied.filter(r => !replaced.some(x => x.table === r.table && (x.id === undefined || x.id === r.id)));
    replaced = [];
  }
}
export const batch = tx;

let problem = 0;
let indexProblem = 0;
/** How many stored rows couldn't be read when the app started (0 when all is well). */
export const loadProblem = () => problem;
export const trackIndexUnreadable = () => indexProblem > 0;

function requireTrackIndex() {
  if (trackIndexUnreadable()) throw new AppError("Couldn't read the saved file index.");
}

// Preserve the original bytes inside SQLite, even if the bridge truncates damaged text.
type Source = 'progress' | 'bookmark' | 'setting' | 'missing_track';
function preserve(d: SQLite.SQLiteDatabase, table: Source, id: string) {
  const [key, value] = table === 'setting' ? ['key', 'value'] : ['id', 'json'];
  d.execSync(`CREATE TABLE IF NOT EXISTS unreadable (
    name INTEGER PRIMARY KEY, source TEXT, item TEXT, original TEXT, missing INTEGER DEFAULT 1)`);
  d.runSync(`INSERT INTO unreadable (source, item, original)
    SELECT ?, ${key}, ${value} FROM ${table} WHERE ${key} = ? AND NOT EXISTS
    (SELECT 1 FROM unreadable WHERE source = ? AND item = ? AND original = ${table}.${value} AND missing = 1)`,
    table, id, table, id);
}

// A full phone can refuse the copy. The books still open: the damaged row stays where it is, and is copied before anything replaces it.
let uncopied: { table: Source; id: string }[] = [];
// Copied and replaced by the change now running: no longer owed only once that whole change is saved (a failed one is undone, copy and all).
let replaced: { table: Source; id?: string }[] = [];
function keep(d: SQLite.SQLiteDatabase, table: Source, id: string) {
  try { preserve(d, table, id); } catch (e) { console.warn('keeping a damaged row', e); uncopied.push({ table, id }); }
}
function keepFirst(table: Source, id?: string) {
  if (replaced.some(r => r.table === table && (r.id === undefined || r.id === id))) return;
  for (const r of uncopied) if (r.table === table && (id === undefined || r.id === id)) preserve(open(), table, r.id);
  replaced.push({ table, id });
}

function hasRescue(d: SQLite.SQLiteDatabase) {
  return !!d.getFirstSync("SELECT 1 FROM sqlite_master WHERE type='table' AND name='unreadable'");
}

export function backupMissing() {
  const d = open();
  const lost = new Set(uncopied.filter(r => r.table === 'progress' || r.table === 'bookmark').map(r => `${r.table} ${r.id}`));
  if (hasRescue(d)) for (const r of d.getAllSync<{ source: string; item: string }>(`SELECT DISTINCT source, item FROM unreadable
    WHERE missing = 1 AND source IN ('progress','bookmark')`)) lost.add(`${r.source} ${r.item}`);
  return lost.size;
}

function jsonRows(d: SQLite.SQLiteDatabase, table: Exclude<Source, 'setting'>) {
  const valid = table === 'progress' ? isProgress : table === 'bookmark' ? isBookmark : isTrack;
  return d.getAllSync<{ id: string; json: string }>(`SELECT id, json FROM ${table}`).map(r => {
    let row;
    try { row = JSON.parse(r.json); } catch { /* preserved below */ }
    if (valid(row) && row.id === r.id) return row;
    keep(d, table, r.id);
    return null;
  });
}

export function loadAll(): Data {
  const d = open();
  unparsed = 0;
  uncopied = [];
  const settings: Record<string, unknown> = {};
  for (const r of d.getAllSync<{ key: string; value: string }>('SELECT * FROM setting')) {
    try {
      settings[r.key] = JSON.parse(r.value);
      if (checkData({ settings: { [r.key]: settings[r.key] } }).bad) keep(d, 'setting', r.key);
    } catch { unparsed++; keep(d, 'setting', r.key); }
  }
  const settingsUnparsed = unparsed;
  const rows = d.getAllSync<Record<string, unknown>>('SELECT * FROM track').map(trackFrom);
  const { data, bad } = checkData({
    tracks: rows,
    progress: jsonRows(d, 'progress'), bookmarks: jsonRows(d, 'bookmark'), settings,
  });
  const archived = jsonRows(d, 'missing_track');
  const missing = archived.filter(isTrack);
  if (missing.length) data.missing = missing;
  indexProblem = rows.length - data.tracks.length + unparsed - settingsUnparsed + archived.length - missing.length;
  problem = bad + unparsed + archived.length - missing.length;
  return data;
}

/** Adds or updates many files in one go (a scan of hundreds of files is one write, not hundreds). */
export function putTracks(ts: readonly Track[]) {
  if (!ts.length) return;
  requireTrackIndex();
  const d = open();
  tx(() => {
    for (const t of ts) {
      d.runSync(PUT_TRACK, trackRow(t));
      d.runSync('DELETE FROM missing_track WHERE id = ?', t.id);
    }
  });
}

export function hideTracks(tracks: readonly Track[]) {
  if (!tracks.length) return;
  requireTrackIndex();
  const d = open();
  tx(() => {
    for (const t of tracks) d.runSync('INSERT OR REPLACE INTO missing_track (id, json) VALUES (?, ?)', t.id, JSON.stringify(t));
    delTracks(tracks.map(t => t.id));
  });
}

export function delTracks(ids: readonly string[]) {
  if (!ids.length) return;
  requireTrackIndex();
  const d = open();
  tx(() => { for (const id of ids) d.runSync('DELETE FROM track WHERE id = ?', id); });
}

function saveRow(table: 'progress' | 'bookmark', row: Progress | Bookmark) {
  const d = open();
  const owed = uncopied.some(r => r.table === table && r.id === row.id);
  const rescue = owed || hasRescue(d);
  const write = () => {
    if (owed) keepFirst(table, row.id);
    d.runSync(`INSERT OR REPLACE INTO ${table} (id, json) VALUES (?, ?)`, row.id, JSON.stringify(row));
    if (rescue) d.runSync('UPDATE unreadable SET missing = 0 WHERE source = ? AND item = ? AND missing = 1', table, row.id);
  };
  if (rescue) tx(write); else write();
}
export const putProgress = (p: Progress) => saveRow('progress', p);
export const delProgress = (ids: readonly string[]) => { if (ids.length) tx(() => ids.forEach(id => open().runSync('DELETE FROM progress WHERE id = ?', id))); };
export const putBookmark = (m: Bookmark) => saveRow('bookmark', m);
export const delBookmarks = (ids: readonly string[]) => { if (ids.length) tx(() => ids.forEach(id => open().runSync('DELETE FROM bookmark WHERE id = ?', id))); };

export function putSetting(key: string, value: unknown) {
  const write = () => { open().runSync('INSERT OR REPLACE INTO setting (key, value) VALUES (?, ?)', key, JSON.stringify(value)); };
  if (!uncopied.some(r => r.table === 'setting' && r.id === key)) return write();
  tx(() => { keepFirst('setting', key); write(); });
}

/** Replaces progress and bookmarks in one step (restoring a library backup). */
export function replaceAll(next: Pick<Data, 'progress' | 'bookmarks'>) {
  const d = open();
  tx(() => {
    keepFirst('progress');
    keepFirst('bookmark');
    d.runSync('DELETE FROM progress');
    d.runSync('DELETE FROM bookmark');
    next.progress.forEach(putProgress);
    next.bookmarks.forEach(putBookmark);
  });
}
