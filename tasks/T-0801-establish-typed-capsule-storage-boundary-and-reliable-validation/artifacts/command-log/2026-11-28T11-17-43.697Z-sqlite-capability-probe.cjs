'use strict';
// S1 qualification observation only. Creates no HADARA operational store.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync, backup } = require('node:sqlite');

async function main() {
  const parent = path.resolve('.hadara/local/s1');
  fs.mkdirSync(parent, { recursive: true });
  const scratch = fs.mkdtempSync(path.join(parent, 'sqlite-probe-'));
  const livePath = path.join(scratch, 'probe.sqlite3');
  const backupPath = path.join(scratch, 'snapshot.sqlite3');
  let live;
  let reader;
  let restored;
  try {
    assert.equal(typeof DatabaseSync, 'function');
    assert.equal(typeof backup, 'function');
    live = new DatabaseSync(livePath, { enableForeignKeyConstraints: true });
    const sqliteVersion = live.prepare('SELECT sqlite_version() AS version').get().version;
    assert.equal(live.prepare('PRAGMA journal_mode=WAL').get().journal_mode, 'wal');
    live.exec('PRAGMA synchronous=FULL; PRAGMA busy_timeout=1000;');
    live.exec('CREATE TABLE parent (id INTEGER PRIMARY KEY); CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parent(id));');
    live.prepare('INSERT INTO parent(id) VALUES (?)').run(1);
    live.prepare('INSERT INTO child(id, parent_id) VALUES (?, ?)').run(1, 1);
    assert.throws(() => live.prepare('INSERT INTO child(id, parent_id) VALUES (?, ?)').run(2, 999));
    reader = new DatabaseSync(livePath, { readOnly: true });
    assert.equal(reader.prepare('SELECT COUNT(*) AS n FROM child').get().n, 1);
    assert.throws(() => reader.exec('INSERT INTO parent(id) VALUES (2)'));
    reader.close(); reader = undefined;
    const backupPages = await backup(live, backupPath);
    restored = new DatabaseSync(backupPath, { readOnly: true });
    assert.equal(restored.prepare('SELECT COUNT(*) AS n FROM child').get().n, 1);
    assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(restored.prepare('PRAGMA foreign_key_check').all().length, 0);
    const report = {
      schemaVersion: 'hadara.s1.sqliteQualificationObservation.v1',
      purpose: 'S1 API/engine observation; not an operational DB or platform qualification',
      observedAt: new Date().toISOString(),
      runtime: { node: process.version, platform: process.platform, arch: process.arch, sqlite: sqliteVersion },
      effectivePragmas: {
        foreignKeys: live.prepare('PRAGMA foreign_keys').get().foreign_keys,
        journalMode: live.prepare('PRAGMA journal_mode').get().journal_mode,
        synchronous: live.prepare('PRAGMA synchronous').get().synchronous,
        busyTimeoutMs: live.prepare('PRAGMA busy_timeout').get().timeout
      },
      checks: { preparedStatement: 'passed', foreignKeyRejection: 'passed', readOnlyRead: 'passed', readOnlyWriteRejection: 'passed', backup: 'passed', backupRead: 'passed', integrity: 'passed', foreignKeyCheck: 'passed' },
      backupPages,
      limits: ['No contention or crash recovery exercised', 'No Windows, WSL or macOS qualification', 'No device durability claim', 'No HADARA schema/import/close transaction exercised', 'node:sqlite remains experimental in this observed Node runtime']
    };
    console.log(JSON.stringify(report, null, 2));
  } finally {
    for (const db of [restored, reader, live]) { if (db) db.close(); }
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
