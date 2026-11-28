import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { SQLITE_STORE_BUSY_TIMEOUT_MS } from './sqlite-schema';

export type SqliteStoreErrorCode =
  | 'STORE_MISSING' | 'STORE_CORRUPT' | 'STORE_VERSION_UNSUPPORTED'
  | 'STORE_PROJECT_MISMATCH' | 'STORE_IDENTITY_MISMATCH' | 'STORE_GENERATION_MISMATCH'
  | 'STORE_RUNTIME_UNSUPPORTED' | 'STORE_MODE_UNSUPPORTED' | 'STORE_PATH_UNSAFE'
  | 'STORE_IMPORT_CONFLICT' | 'STORE_IMPORT_INVALID' | 'STORE_IMPORT_FAILED'
  | 'STORE_PUBLISHED_WITH_WARNING'
  | 'STORE_INCOMPLETE';

export class SqliteStoreError extends Error {
  constructor(readonly code: SqliteStoreErrorCode, message: string) {
    super(message);
    this.name = 'SqliteStoreError';
  }
}

/** Loading file-mode services must not load an experimental or absent driver. */
export function sqliteDriver(options: { operational?: boolean } = {}): typeof import('node:sqlite') {
  if (process.platform !== 'linux' && !(options.operational === true && process.platform === 'win32')) {
    throw new SqliteStoreError('STORE_RUNTIME_UNSUPPORTED', options.operational
      ? 'Native operational stores require the Linux or Windows local-filesystem profile.'
      : 'S2 SQLite staging is currently qualified only on Linux.');
  }
  try {
    const driver = require('node:sqlite') as typeof import('node:sqlite');
    if (typeof driver.DatabaseSync !== 'function' || typeof driver.backup !== 'function') throw new Error('Required API absent');
    return driver;
  } catch {
    throw new SqliteStoreError('STORE_RUNTIME_UNSUPPORTED', 'This runtime does not provide the required node:sqlite APIs. File mode remains available.');
  }
}

/** Windows cannot flush a parent directory through Node's fs API; callers must report this limit. */
export function syncOperationalDirectory(directory: string): 'synced' | 'not-supported' {
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new SqliteStoreError('STORE_PATH_UNSAFE', 'Directory synchronization requires a real directory.');
  if (process.platform === 'win32') return 'not-supported';
  if (process.platform !== 'linux') throw new SqliteStoreError('STORE_RUNTIME_UNSUPPORTED', 'Directory synchronization is unqualified on this platform.');
  const descriptor = fs.openSync(directory, fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY ?? 0) | (fs.constants.O_NOFOLLOW ?? 0));
  try { fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
  return 'synced';
}

export function sqliteVersion(db: DatabaseSync): string {
  const version = String(db.prepare('SELECT sqlite_version() AS version').get()?.version ?? '');
  const [major, minor, patch] = version.split('.').map(Number);
  const fixed = major > 3 || (major === 3 && (minor > 51 || (minor === 51 && patch >= 3) || (minor === 50 && patch >= 7) || (minor === 44 && patch >= 6)));
  if (!fixed) throw new SqliteStoreError('STORE_RUNTIME_UNSUPPORTED', `SQLite ${version || 'unknown'} is not a qualified WAL-reset-fixed engine.`);
  return version;
}

export function pragmaNumber(db: DatabaseSync, pragma: string): number {
  return Number(Object.values(db.prepare(`PRAGMA ${pragma}`).get() ?? {})[0]);
}

export function configureSqlite(db: DatabaseSync, mode: 'import' | 'read'): string {
  const version = sqliteVersion(db);
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA busy_timeout=${SQLITE_STORE_BUSY_TIMEOUT_MS};`);
  if (mode === 'import') db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
  else db.exec('PRAGMA query_only=ON;');
  const journal = String(Object.values(db.prepare('PRAGMA journal_mode').get() ?? {})[0]);
  if (pragmaNumber(db, 'foreign_keys') !== 1 || pragmaNumber(db, 'busy_timeout') !== SQLITE_STORE_BUSY_TIMEOUT_MS ||
    (mode === 'import' && (journal !== 'wal' || pragmaNumber(db, 'synchronous') !== 2)) ||
    (mode === 'read' && (journal !== 'delete' || pragmaNumber(db, 'query_only') !== 1))) {
    throw new SqliteStoreError('STORE_RUNTIME_UNSUPPORTED', 'Required SQLite connection settings were not effective.');
  }
  return version;
}

export function assertSqlitePath(dbPath: string, options: { missingAllowed?: boolean } = {}): void {
  const resolved = path.resolve(dbPath);
  let current = resolved;
  while (true) {
    let stat: fs.Stats | undefined;
    try { stat = fs.lstatSync(current); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new SqliteStoreError('STORE_PATH_UNSAFE', 'The store path cannot be inspected safely.');
    }
    if (stat?.isSymbolicLink()) throw new SqliteStoreError('STORE_PATH_UNSAFE', 'Store paths and their ancestors must not be symbolic links.');
    if (stat && current !== resolved && !stat.isDirectory()) throw new SqliteStoreError('STORE_PATH_UNSAFE', 'A store path ancestor is not a directory.');
    if (stat && current === resolved && !stat.isFile()) throw new SqliteStoreError('STORE_PATH_UNSAFE', 'The store must be a regular file.');
    if (!stat && current === resolved && !options.missingAllowed) throw new SqliteStoreError('STORE_MISSING', 'The requested store does not exist. Reads never create it.');
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  for (const suffix of ['-wal', '-shm', '-journal']) {
    try {
      fs.lstatSync(`${resolved}${suffix}`);
      throw new SqliteStoreError('STORE_MODE_UNSUPPORTED', 'Live SQLite sidecars are not supported by sealed staging inspection or publication.');
    } catch (error) {
      if (error instanceof SqliteStoreError) throw error;
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new SqliteStoreError('STORE_PATH_UNSAFE', 'A store sidecar cannot be inspected safely.');
    }
  }
}

/** Checking the on-disk journal header before open prevents read-only WAL sidecar creation. */
export function assertSealedSqliteHeader(dbPath: string): void {
  assertSqlitePath(dbPath);
  const fd = fs.openSync(dbPath, 'r');
  try {
    const header = Buffer.alloc(100);
    const read = fs.readSync(fd, header, 0, header.length, 0);
    if (read < 100) throw new SqliteStoreError('STORE_INCOMPLETE', 'The store has no complete SQLite header.');
    if (header.subarray(0, 16).toString('binary') !== 'SQLite format 3\0') throw new SqliteStoreError('STORE_CORRUPT', 'The store header is not a SQLite database.');
    if (header[18] !== 1 || header[19] !== 1) throw new SqliteStoreError('STORE_MODE_UNSUPPORTED', 'Only closed, checkpointed S2 staging stores can be inspected without filesystem writes.');
  } finally { fs.closeSync(fd); }
}

export function sha256(bytes: string | Uint8Array): string {
  return `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
}

/** Encodings, when supplied, belong to immutable JSON checked in this operation. */
export function canonicalJson(value: unknown, encodings?: WeakMap<object, string>): string {
  if (value !== null && typeof value === 'object') {
    const encoded = encodings?.get(value);
    if (encoded !== undefined) return encoded;
  }
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item, encodings)).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item, encodings)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
