// Node's own SQLite stands in for the phone's (plain JavaScript, loaded by jest).
// A real SQLite file on disk behind the same calls expo-sqlite gives the app (rule 42b): the tests run the app's own
// db.native.ts against real SQL, so a migration, a write or a wipe that is wrong on the phone is wrong here too.
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Kept on the global object so a test that loads the app twice (old build, then new) still shares one phone.
const state = (globalThis.__spokeshelfFakeSqlite ??= { dir: fs.mkdtempSync(path.join(os.tmpdir(), 'spokeshelf-sqlite-')), open: [] });

const flat = params => (params.length === 1 && Array.isArray(params[0]) ? params[0] : params);

function openDatabaseSync(name) {
  const db = new DatabaseSync(path.join(state.dir, name));
  let depth = 0;
  const handle = {
    getFirstSync: (sql, ...p) => db.prepare(sql).get(...flat(p)) ?? null,
    getAllSync: (sql, ...p) => db.prepare(sql).all(...flat(p)),
    runSync: (sql, ...p) => {
      const r = db.prepare(sql).run(...flat(p));
      return { changes: Number(r.changes), lastInsertRowId: Number(r.lastInsertRowid) };
    },
    execSync: sql => { db.exec(sql); },
    withTransactionSync: fn => {
      if (depth > 0) return fn();
      depth++;
      db.exec('BEGIN');
      try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } finally { depth--; }
    },
    closeSync: () => db.close(),
  };
  state.open.push(handle);
  return handle;
}

module.exports = {
  openDatabaseSync,
  /** Test helpers, not part of expo-sqlite. */
  __fake: {
    get dir() { return state.dir; },
    /** A fresh empty folder, closing every database the last test opened. */
    reset() {
      for (const h of state.open.splice(0)) { try { h.closeSync(); } catch { /* already closed */ } }
      state.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spokeshelf-sqlite-'));
    },
    /** Every byte SQLite keeps for this database: the file, its journal and its write-ahead log. */
    bytes(name) {
      return ['', '-journal', '-wal', '-shm']
        .map(s => path.join(state.dir, name + s))
        .filter(f => fs.existsSync(f))
        .map(f => fs.readFileSync(f).toString('latin1'))
        .join('');
    },
    raw: file => new DatabaseSync(path.join(state.dir, file)),
  },
};
