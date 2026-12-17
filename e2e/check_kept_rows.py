"""Upgrade run (APP-CHECKLIST 43ez, 43gp): every row the old version saved is still in the new version's database.

    python3 check_kept_rows.py <folder of databases before> <folder of databases after> [--ignore table,table]
    python3 check_kept_rows.py --selftest

Each SQLite database file (*.db, *.sqlite) in the first folder is opened read-only with the file of the same name in
the second. For every table of the old database (minus --ignore, for the app's own bookkeeping that a launch may
rewrite), every old row must be in the new table with the same value in every old column. The new version may add
tables, columns and rows; it may not drop, change or lose anything the person saved. A folder with no database, or
old databases with no rows at all, fails: nothing proves nothing. Exits 1 on the first difference.
Copied into each app's e2e/ by tools/add_upgrade_run.py; edit the copy in tools/e2e/ and copy again.
"""
import sqlite3
import sys
import tempfile
from pathlib import Path


def tables(path):
    con = sqlite3.connect('file:%s?mode=ro' % path, uri=True)
    try:
        names = [r[0] for r in con.execute(
            "select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name")]
        out = {}
        for n in names:
            cur = con.execute('select * from "%s"' % n)
            cols = [d[0] for d in cur.description]
            out[n] = (cols, [dict(zip(cols, r)) for r in cur.fetchall()])
        return out
    finally:
        con.close()


def compare(before_dir, after_dir, ignore=()):
    """Returns (problems, rows checked)."""
    olds = sorted(p for p in Path(before_dir).iterdir() if p.suffix in ('.db', '.sqlite'))
    if not olds:
        return ['no database saved before the update in %s' % before_dir], 0
    problems, checked = [], 0
    for old in olds:
        new = Path(after_dir) / old.name
        if not new.is_file():
            problems.append('%s: gone after the update' % old.name)
            continue
        a, b = tables(old), tables(new)
        for name, (cols, rows) in a.items():
            if name in ignore:
                continue
            if name not in b:
                if rows:
                    problems.append('%s: table %s with %d rows gone' % (old.name, name, len(rows)))
                continue
            new_rows = b[name][1]
            missing_cols = [c for c in cols if c not in b[name][0]]
            if missing_cols:
                problems.append('%s.%s: columns gone: %s' % (old.name, name, missing_cols))
                continue
            have = {tuple(r[c] for c in cols) for r in new_rows}
            for r in rows:
                checked += 1
                if tuple(r[c] for c in cols) not in have:
                    problems.append('%s.%s: row changed or gone: %r' % (old.name, name, r))
                    break
    if not problems and checked == 0:
        problems.append('the old databases hold no rows at all (nothing to prove)')
    return problems, checked


def selftest():
    with tempfile.TemporaryDirectory() as d:
        d = Path(d)

        def make(folder, rows, extra_col=False, extra_table=False, drop_table=False):
            f = d / folder
            f.mkdir()
            con = sqlite3.connect(f / 'app.db')
            con.execute('create table entry (id integer primary key, note text%s)' % (', added text' if extra_col else ''))
            if not drop_table:
                con.execute('create table tag (id integer primary key, name text)')
                con.execute("insert into tag values (1, 'red')")
            if extra_table:
                con.execute('create table entitlement (id integer, value text)')
            for r in rows:
                con.execute('insert into entry (id, note) values (?, ?)', r)
            con.commit()
            con.close()
            return f

        before = make('before', [(1, 'a'), (2, 'b')])
        cases = [
            (make('same', [(1, 'a'), (2, 'b')]), True),
            (make('more', [(1, 'a'), (2, 'b'), (3, 'c')], extra_col=True, extra_table=True), True),
            (make('changed', [(1, 'a'), (2, 'B')]), False),
            (make('lost', [(1, 'a')]), False),
            (make('notable', [(1, 'a'), (2, 'b')], drop_table=True), False),
        ]
        bad = [str(f.name) for f, ok in cases if (not compare(before, f)[0]) != ok]
        empty = d / 'empty'
        empty.mkdir()
        if not compare(empty, before)[0]:
            bad.append('empty before')
        ign, _ = compare(before, d / 'changed', ignore=('entry',))
        if ign:
            bad.append('ignore')
    if bad:
        print('check_kept_rows.py selftest FAILED on: %s' % bad)
        return 1
    print('check_kept_rows.py selftest: %d samples judged right' % (len(cases) + 2))
    return 0


def main(argv):
    if argv[1:] == ['--selftest']:
        return selftest()
    ignore = ()
    if '--ignore' in argv:
        i = argv.index('--ignore')
        ignore = tuple(t for t in argv[i + 1].split(',') if t)
        argv = argv[:i] + argv[i + 2:]
    problems, checked = compare(argv[1], argv[2], ignore)
    if problems:
        for p in problems:
            print('FAILED: %s' % p)
        return 1
    print('Upgrade: all %d rows the old version saved are unchanged in the new version%s (ok)'
          % (checked, ' (not compared: %s)' % ', '.join(ignore) if ignore else ''))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
