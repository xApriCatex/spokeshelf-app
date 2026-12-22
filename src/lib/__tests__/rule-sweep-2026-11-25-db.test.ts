/* eslint-disable import/first, @typescript-eslint/no-require-imports -- jest.mock must run before the imports, and a test reopens the app with require() */
// The checklist rule sweep of 2026-11-25 (APP-CHECKLIST 43bx, 43cu, 43db): the app's own db.native.ts against real
// SQLite (Node's, test-support/fake-expo-sqlite.js). These confirm rules the code already met, so they keep holding.
// The SQLite stand-in here cuts every string it is given at a NUL character, as some native bindings do (43db).
jest.mock('expo-file-system', () => jest.requireActual('../../../test-support/native-fakes').fsModule());
jest.mock('expo-sqlite', () => {
  const real = jest.requireActual('../../../test-support/fake-expo-sqlite');
  const cut = (p: unknown[]): unknown[] => p.map(v => (Array.isArray(v) ? cut(v) : typeof v === 'string' && v.includes('\u0000') ? v.slice(0, v.indexOf('\u0000')) : v));
  return {
    ...real,
    openDatabaseSync: (...a: unknown[]) => {
      const h = real.openDatabaseSync(...a);
      return { ...h, runSync: (sql: string, ...p: unknown[]) => h.runSync(sql, ...cut(p)) };
    },
  };
});

import type { Bookmark, Track } from '../library';

type Db = typeof import('../db.native');
const open = (): Db => { jest.resetModules(); return require('../db.native') as Db; };
const fake = () => require('expo-sqlite').__fake as { reset(): void; raw(f: string): { exec(s: string): void; prepare(s: string): { get(): unknown; run(...a: unknown[]): unknown }; close(): void } };

const track = (id: string, file: string): Track => ({
  id, file, size: 10, title: `T ${id}`, artist: null, albumArtist: null, album: 'A', trackNo: null, discNo: null, year: null, genre: null,
  duration: 600, art: null, playable: true, addedAt: 1,
});
const mark = (id: string, part: string, note: string): Bookmark => ({ id, part, at: 5, note, createdAt: 1 });

beforeEach(() => { jest.resetModules(); fake().reset(); });

test('43bx: a change that fails at its last write leaves every table as it was', () => {
  let db = open();
  db.putTracks([track('a', 'A.mp3')]);
  expect(() => db.batch(() => {
    db.putTracks([track('b', 'B.mp3')]);
    db.putProgress({ id: 'p', part: 'b', at: 3, updatedAt: 2, startedAt: 1, finished: false });
    db.putBookmark(mark('m', 'b', 'x'));
    db.putTracks([{ ...track('c', 'C.mp3'), title: null as unknown as string }]); // refused by the table, as a full disk would be
  })).toThrow();
  db = open();
  const d = db.loadAll();
  expect(d.tracks.map(t => t.id)).toEqual(['a']);
  expect(d.progress).toEqual([]);
  expect(d.bookmarks).toEqual([]);
});

test('43cu: a version 1 library is upgraded once, rows kept, and opening it again changes nothing', () => {
  const raw = fake().raw('spokeshelf.db');
  raw.exec(`CREATE TABLE track (id TEXT PRIMARY KEY NOT NULL, file TEXT NOT NULL UNIQUE, size INTEGER NOT NULL, title TEXT NOT NULL,
     artist TEXT, album_artist TEXT, album TEXT, track_no INTEGER, disc_no INTEGER, year INTEGER, genre TEXT, duration REAL,
     art TEXT, playable INTEGER NOT NULL, added_at INTEGER NOT NULL, mtime INTEGER, tags_ok INTEGER NOT NULL DEFAULT 1,
     chapters TEXT);
   CREATE TABLE progress (id TEXT PRIMARY KEY NOT NULL, json TEXT NOT NULL);
   CREATE TABLE bookmark (id TEXT PRIMARY KEY NOT NULL, json TEXT NOT NULL);
   CREATE TABLE setting (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
   PRAGMA user_version = 1;`);
  raw.prepare(`INSERT INTO track (id, file, size, title, album, duration, playable, added_at) VALUES ('a', 'A.mp3', 10, 'Old', 'A', 600, 1, 1)`).run();
  raw.close();
  expect(open().loadAll().tracks.map(t => t.title)).toEqual(['Old']);
  expect(open().loadAll().tracks.map(t => t.title)).toEqual(['Old']);
  const after = fake().raw('spokeshelf.db');
  expect(after.prepare('PRAGMA user_version').get()).toEqual({ user_version: 3 });
  after.close();
});

test('43db: a note or setting with a NUL character in it comes back whole', () => {
  let db = open();
  db.putTracks([track('a', 'A.mp3')]);
  db.putBookmark(mark('m', 'a', 'before\u0000after'));
  db.putSetting('lastBook', 'x\u0000y');
  db = open();
  const d = db.loadAll();
  expect(d.bookmarks[0].note).toBe('before\u0000after');
  expect(db.loadProblem()).toBe(0);
});

test('a damaged index row leaves healthy rows visible and blocks updates to the index only', () => {
  let db = open();
  db.putTracks([track('a', 'A.mp3'), track('b', 'B.mp3')]);
  const raw = fake().raw('spokeshelf.db');
  raw.exec("UPDATE track SET chapters = '[' WHERE id = 'a'");
  raw.close();
  db = open();
  expect(db.loadAll().tracks.map(t => t.id)).toEqual(['a', 'b']);
  expect(() => db.putTracks([track('new', 'A.mp3')])).toThrow(/index/);
  db.putSetting('speed', 1.5);
  expect(db.loadAll().settings.speed).toBe(1.5);
  const check = fake().raw('spokeshelf.db');
  expect(check.prepare("SELECT chapters FROM track WHERE id = 'a'").get()).toEqual({ chapters: '[' });
  check.close();
});

test('the archive and its bookmark survive a restart and another recording at the same path', () => {
  const old = track('old', 'A.mp3');
  const db = open();
  db.putTracks([old]);
  db.putBookmark(mark('m', old.id, 'private'));
  db.batch(() => {
    db.hideTracks([old]);
    db.putTracks([track('new', 'A.mp3')]);
  });
  const reopened = open().loadAll();
  expect(reopened.tracks.map(t => t.id)).toEqual(['new']);
  expect(reopened.missing?.map(t => t.id)).toEqual(['old']);
  expect(reopened.bookmarks).toEqual([mark('m', old.id, 'private')]);
});

test('43hn and 43hs: repeated damage survives replacement and missing rows count until replaced', () => {
  const db = open();
  db.putTracks([track('a', 'A.mp3')]);
  const raw = fake().raw('spokeshelf.db');
  for (const broken of ['{', '[']) {
    raw.prepare('INSERT OR REPLACE INTO bookmark VALUES (?, ?)').run('m', broken);
    db.loadAll();
    db.replaceAll({ progress: [], bookmarks: [] });
    expect(open().backupMissing()).toBe(1);
    db.putBookmark(mark('m', 'a', 'new'));
    expect(open().backupMissing()).toBe(0);
  }
  expect(raw.prepare("SELECT count(*) AS n FROM unreadable WHERE original IN ('{','[')").get()).toEqual({ n: 2 });
  raw.close();
});

test('43hn: a full phone that refuses the copy still opens the books, and nothing replaces the damaged row until it is copied', () => {
  let db = open();
  db.putTracks([track('a', 'A.mp3')]);
  const raw = fake().raw('spokeshelf.db');
  raw.prepare('INSERT OR REPLACE INTO bookmark VALUES (?, ?)').run('m', '{');
  raw.prepare('INSERT OR REPLACE INTO setting VALUES (?, ?)').run('theme', '{');
  raw.exec("CREATE TABLE IF NOT EXISTS unreadable (name INTEGER PRIMARY KEY, source TEXT, item TEXT, original TEXT, missing INTEGER DEFAULT 1)");
  raw.exec("CREATE TRIGGER full BEFORE INSERT ON unreadable BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  db = open();
  expect(db.loadAll().tracks.map(t => t.id)).toEqual(['a']);
  expect(db.backupMissing()).toBe(1);
  expect(() => db.putBookmark(mark('m', 'a', 'new'))).toThrow();
  expect(() => db.putSetting('theme', 'dark')).toThrow();
  expect(() => db.replaceAll({ progress: [], bookmarks: [] })).toThrow();
  expect(raw.prepare("SELECT json FROM bookmark WHERE id = 'm'").get()).toEqual({ json: '{' });
  raw.exec('DROP TRIGGER full'); // room again
  // A restore that fails half way is undone, copy and all: the original is still owed at the next try.
  raw.exec("CREATE TRIGGER stop BEFORE INSERT ON bookmark WHEN NEW.id = 'z' BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  expect(() => db.replaceAll({ progress: [], bookmarks: [mark('m', 'a', 'new'), mark('z', 'a', 'new')] })).toThrow();
  expect(raw.prepare("SELECT json FROM bookmark WHERE id = 'm'").get()).toEqual({ json: '{' });
  raw.exec('DROP TRIGGER stop');
  db.putBookmark(mark('m', 'a', 'new'));
  db.putSetting('theme', 'dark');
  expect(db.backupMissing()).toBe(0);
  expect(raw.prepare("SELECT count(*) AS n FROM unreadable WHERE original = '{'").get()).toEqual({ n: 2 });
  warn.mockRestore();
  raw.close();
});
