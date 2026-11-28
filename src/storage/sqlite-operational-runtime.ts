import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { pragmaNumber, SqliteStoreError, sqliteVersion } from './sqlite-runtime';
import { SQLITE_STORE_APPLICATION_ID, SQLITE_STORE_BUSY_TIMEOUT_MS } from './sqlite-schema';
import type { OperationalMutationReceipt, OperationalStoreIdentity } from './sqlite-operational-types';

export class OperationalStoreError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'OperationalStoreError'; }
}

export class OperationalPublicationError extends OperationalStoreError {
  readonly published = true;
  constructor(readonly identity: OperationalStoreIdentity) {
    super('STORE_PUBLISHED_WITH_WARNING', 'The development store was published, but temporary cleanup or directory synchronization failed. Its identity is preserved for inspection.');
    this.name = 'OperationalPublicationError';
  }
}

export class OperationalCommitError extends OperationalStoreError {
  readonly committed = true;
  constructor(readonly receipt: OperationalMutationReceipt) {
    super('STORE_COMMITTED_WITH_WARNING', 'The operation committed, but its completion could not be reported. Retry the same request to recover its immutable receipt.');
    this.name = 'OperationalCommitError';
  }
}

/** The caller has explicitly selected this DB; no binding discovery or fallback is performed. */
export function assertOperationalPath(dbPath: string, missingAllowed = false): void {
  const resolved = path.resolve(dbPath);
  let current = resolved;
  let missing = false;
  while (true) {
    try {
      const stat = fs.lstatSync(current);
      if (stat.isSymbolicLink() || (current === resolved ? !stat.isFile() : !stat.isDirectory())) throw new OperationalStoreError('STORE_PATH_UNSAFE', 'Store paths and their ancestors must be regular files or directories without symbolic links.');
    } catch (error) {
      if (error instanceof OperationalStoreError) throw error;
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new OperationalStoreError('STORE_PATH_UNSAFE', 'The store path cannot be inspected safely.');
      if (current === resolved) missing = true;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  if (missing && !missingAllowed) throw new OperationalStoreError('STORE_MISSING', 'The requested development store does not exist. Reads and writes never initialize a missing store.');
  for (const suffix of ['-wal', '-shm', '-journal']) {
    try {
      const stat = fs.lstatSync(`${resolved}${suffix}`);
      if (stat.isSymbolicLink() || !stat.isFile()) throw new OperationalStoreError('STORE_PATH_UNSAFE', 'SQLite sidecars must not be symbolic links or non-regular files.');
      if (missing || suffix === '-journal') throw new OperationalStoreError('STORE_MODE_UNSUPPORTED', 'Unexpected SQLite sidecars prevent opening this development store.');
    } catch (error) {
      if (error instanceof OperationalStoreError) throw error;
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new OperationalStoreError('STORE_PATH_UNSAFE', 'A SQLite sidecar could not be inspected safely.');
    }
  }
}

/** Reject S2 and unknown schemas before a write-mode SQLite connection can touch them. */
export function assertOperationalHeader(dbPath: string): void {
  assertOperationalPath(dbPath);
  const fd = fs.openSync(dbPath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const header = Buffer.alloc(100);
    if (fs.readSync(fd, header, 0, header.length, 0) !== header.length || header.subarray(0, 16).toString('binary') !== 'SQLite format 3\0') throw new OperationalStoreError('STORE_CORRUPT', 'The requested store has no complete SQLite database header.');
    if (header.readUInt32BE(68) !== SQLITE_STORE_APPLICATION_ID) throw new OperationalStoreError('STORE_CORRUPT', 'The database is not an identified HADARA store.');
    if (![2, 3, 4].includes(header.readUInt32BE(60))) throw new OperationalStoreError('STORE_VERSION_UNSUPPORTED', 'Only supported operational schemas are accepted. Sealed S2 stores are never converted or opened as writers.');
    if (header[18] !== 2 || header[19] !== 2) throw new OperationalStoreError('STORE_MODE_UNSUPPORTED', 'An operational store must already use WAL mode; opening it never migrates the journal format.');
  } finally { fs.closeSync(fd); }
}

export function configureOperationalSqlite(db: DatabaseSync, readOnly: boolean): string {
  const version = sqliteVersion(db);
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA busy_timeout=${SQLITE_STORE_BUSY_TIMEOUT_MS};${readOnly ? ' PRAGMA query_only=ON;' : ''}`);
  if (String(Object.values(db.prepare('PRAGMA journal_mode').get() ?? {})[0]) !== 'wal'
    || pragmaNumber(db, 'foreign_keys') !== 1 || pragmaNumber(db, 'synchronous') !== 2 || pragmaNumber(db, 'busy_timeout') !== SQLITE_STORE_BUSY_TIMEOUT_MS
    || (readOnly && pragmaNumber(db, 'query_only') !== 1)) throw new OperationalStoreError('STORE_RUNTIME_UNSUPPORTED', 'The required operational WAL/FULL/foreign-key/busy settings were not effective.');
  return version;
}

export function operationalSqliteError(error: unknown): Error {
  if (error instanceof OperationalStoreError || (error instanceof Error && error.name === 'OperationalDomainError')) return error;
  if (error instanceof SqliteStoreError) return new OperationalStoreError(error.code, error.message);
  const code = Number((error as { errcode?: number })?.errcode);
  if ((code & 0xff) === 5 || (code & 0xff) === 6) return new OperationalStoreError('STORE_BUSY', 'The store remained busy beyond its bounded wait. Retry the same request.');
  return new OperationalStoreError('STORE_OPERATION_FAILED', 'The SQLite operation failed. No partial domain mutation is acknowledged.');
}

/** Keep service authority errors typed without importing a service into storage. */
export function assertOperationalWriteAuthority(assertion?: () => void): void {
  try { assertion?.(); }
  catch (error) {
    if (error instanceof Error && error.name === 'OperationalInputError' && typeof (error as Error & { code?: unknown }).code === 'string') {
      throw new OperationalStoreError((error as Error & { code: string }).code, error.message);
    }
    throw operationalSqliteError(error);
  }
}

export function acquireOperationalWriteAuthority(acquisition?: () => () => void): (() => void) | undefined {
  let release: (() => void) | undefined;
  assertOperationalWriteAuthority(() => { release = acquisition?.(); });
  return release;
}
