// Phone storage: SQLite in Library/Application Support (not Documents, so the Files app shows only the books).
// Nothing leaves the phone.
import * as SQLite from 'expo-sqlite';

import type { Bookmark, Progress, Track } from './library';
import { checkData, type Data } from './model';
import { dirUri, support } from './paths.native';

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
  depth++;
  try { d.withTransactionSync(f); } finally { depth--; }
}
export const batch = tx;

let problem = 0;
/** How many stored rows couldn't be read when the app started (0 when all is well). */
export const loadProblem = () => problem;

const jsonRows = (d: SQLite.SQLiteDatabase, table: 'progress' | 'bookmark') =>
  d.getAllSync<{ json: string }>(`SELECT json FROM ${table}`).map(r => { try { return JSON.parse(r.json); } catch { return null; } });

export function loadAll(): Data {
  const d = open();
  unparsed = 0;
  const settings: Record<string, unknown> = {};
  for (const r of d.getAllSync<{ key: string; value: string }>('SELECT * FROM setting')) {
    try { settings[r.key] = JSON.parse(r.value); } catch { unparsed++; }
  }
  const { data, bad } = checkData({
    tracks: d.getAllSync<Record<string, unknown>>('SELECT * FROM track').map(trackFrom),
    progress: jsonRows(d, 'progress'), bookmarks: jsonRows(d, 'bookmark'), settings,
  });
  problem = bad + unparsed;
  return data;
}

/** Adds or updates many files in one go (a scan of hundreds of files is one write, not hundreds). */
export function putTracks(ts: readonly Track[]) {
  if (!ts.length) return;
  const d = open();
  tx(() => { for (const t of ts) d.runSync(PUT_TRACK, trackRow(t)); });
}

export function delTracks(ids: readonly string[]) {
  if (!ids.length) return;
  const d = open();
  tx(() => { for (const id of ids) d.runSync('DELETE FROM track WHERE id = ?', id); });
}

export const putProgress = (p: Progress) => open().runSync('INSERT OR REPLACE INTO progress (id, json) VALUES (?, ?)', p.id, JSON.stringify(p));
export const delProgress = (ids: readonly string[]) => { if (ids.length) tx(() => ids.forEach(id => open().runSync('DELETE FROM progress WHERE id = ?', id))); };
export const putBookmark = (m: Bookmark) => open().runSync('INSERT OR REPLACE INTO bookmark (id, json) VALUES (?, ?)', m.id, JSON.stringify(m));
export const delBookmarks = (ids: readonly string[]) => { if (ids.length) tx(() => ids.forEach(id => open().runSync('DELETE FROM bookmark WHERE id = ?', id))); };

export function putSetting(key: string, value: unknown) {
  open().runSync('INSERT OR REPLACE INTO setting (key, value) VALUES (?, ?)', key, JSON.stringify(value));
}

/** Replaces progress and bookmarks in one step (restoring a library backup). */
export function replaceAll(next: Pick<Data, 'progress' | 'bookmarks'>) {
  const d = open();
  tx(() => {
    d.runSync('DELETE FROM progress');
    d.runSync('DELETE FROM bookmark');
    next.progress.forEach(putProgress);
    next.bookmarks.forEach(putBookmark);
  });
}
