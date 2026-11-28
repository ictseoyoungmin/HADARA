import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { canonicalOperationalJson } from './operational-domain';
import { assertOperationalIdentity, identityFromMeta, openOperationalConnection, readOperationalMeta } from './sqlite-operational-reader';
import { assertOperationalPath, OperationalStoreError, operationalSqliteError } from './sqlite-operational-runtime';
import { openOperationalSqliteStore } from './sqlite-operational-store';
import { operationalImmutableTriggers, OPERATIONAL_STORE_META_SCHEMA_V3, OPERATIONAL_TRANSFER_IMPORTS_SCHEMA } from './sqlite-operational-schema';
import { captureOperationalTransferSnapshot, type OperationalTransferSnapshot } from './sqlite-operational-transfer';
import type { OperationalOpenOptions, OperationalStoreIdentity, OperationalStoreInspection } from './sqlite-operational-types';
import { identityText } from './sqlite-operational-validation';
import { assertSealedSqliteHeader, configureSqlite, pragmaNumber, sha256, sqliteDriver, syncOperationalDirectory } from './sqlite-runtime';
import { SQLITE_STORE_APPLICATION_ID } from './sqlite-schema';

export const OPERATIONAL_RECOVERY_LIMITS = { databaseBytes: 256 * 1024 * 1024, manifestBytes: 64 * 1024 } as const;
export const OPERATIONAL_BACKUP_DATABASE = 'store.sqlite3';
export const OPERATIONAL_BACKUP_MANIFEST = 'manifest.json';
type DirectorySync = ReturnType<typeof syncOperationalDirectory> | 'failed';
type Selection = Pick<OperationalOpenOptions, 'expectedProjectId' | 'expectedStoreId' | 'expectedGeneration'>;

export interface OperationalBackupManifest {
  schemaVersion: 'hadara.store.backup.manifest.v1';
  completeness: 'restorable';
  visibility: 'including-private';
  createdAt: string;
  origin: OperationalStoreIdentity;
  snapshot: { file: 'store.sqlite3'; sha256: string; byteLength: number; logicalDigest: string; commitSequence: number; counts: OperationalStoreInspection['counts'] };
  verification: { verifier: 'hadara.s5.recovery.v1'; integrity: 'ok'; foreignKeys: 'ok'; objects: 'verified' };
  sourceCompleteness: { checkout: false; dependencies: false; toolchain: false };
}

export interface OperationalBackupResult {
  kind: 'backup';
  manifest: OperationalBackupManifest;
  manifestDigest: string;
  complete: true;
  directorySync: DirectorySync;
}

export interface OperationalRestoreResult {
  kind: 'restore';
  store: OperationalStoreIdentity;
  origin: OperationalStoreIdentity;
  sourceManifestDigest: string;
  sourceSnapshotDigest: string;
  restoredSnapshotDigest: string;
  database: { sha256: string; byteLength: number };
  counts: OperationalStoreInspection['counts'];
  interruptedAttempts: number;
  runtimeAuthority: 'not-transferred';
  generationChanged: true;
  complete: true;
  directorySync: DirectorySync;
}

export class OperationalRecoveryPublicationError extends OperationalStoreError {
  constructor(readonly result: OperationalBackupResult | OperationalRestoreResult) {
    super('RECOVERY_PUBLISHED_WITH_WARNING', 'The complete recovery output was published, but final synchronization or temporary-file cleanup failed. The returned completion identity remains valid; this is not a rollback.');
  }
}

/** VACUUM INTO reads an explicit live source through a read-only file connection. */
export function createOperationalBackupSnapshot(sourcePath: string, outputDirectory: string, selection: Selection): OperationalBackupResult {
  assertDirectoryPath(outputDirectory, true);
  if (fs.existsSync(outputDirectory)) throw new OperationalStoreError('BACKUP_TARGET_EXISTS', 'The selected backup target already exists. Existing complete or interrupted backups are never overwritten.');
  fs.mkdirSync(path.dirname(outputDirectory), { recursive: true, mode: 0o700 });
  assertDirectoryPath(path.dirname(outputDirectory));
  const staging = fs.mkdtempSync(path.join(path.dirname(outputDirectory), '.hadara-backup-'));
  const database = path.join(staging, OPERATIONAL_BACKUP_DATABASE);
  let source: DatabaseSync | undefined;
  let published: OperationalBackupResult | undefined;
  let destinationCreated = false;
  try {
    const opened = openOperationalConnection(sourcePath, { ...selection, readOnly: true }); source = opened.db;
    if (pragmaNumber(source, 'page_size') * pragmaNumber(source, 'page_count') > OPERATIONAL_RECOVERY_LIMITS.databaseBytes) {
      throw new OperationalStoreError('BACKUP_LIMIT', 'The database exceeds the 256 MiB recovery snapshot limit.');
    }
    // query_only also blocks writing a distinct VACUUM target. Turning it off does
    // not grant writes to the read-only source file descriptor.
    source.exec('PRAGMA query_only=OFF');
    source.prepare('VACUUM main INTO ?').run(database);
    source.close(); source = undefined;
    fs.chmodSync(database, 0o600);
    const verified = inspectSealedOperationalSnapshot(database, selection);
    const manifest: OperationalBackupManifest = {
      schemaVersion: 'hadara.store.backup.manifest.v1', completeness: 'restorable', visibility: 'including-private', createdAt: new Date().toISOString(),
      origin: verified.snapshot.identity,
      snapshot: { file: OPERATIONAL_BACKUP_DATABASE, ...verified.database, logicalDigest: verified.snapshot.logicalDigest,
        commitSequence: verified.snapshot.commitSequence, counts: verified.snapshot.counts },
      verification: { verifier: 'hadara.s5.recovery.v1', integrity: 'ok', foreignKeys: 'ok', objects: 'verified' },
      sourceCompleteness: { checkout: false, dependencies: false, toolchain: false }
    };
    const text = manifestText(manifest);
    const stagedManifest = path.join(staging, OPERATIONAL_BACKUP_MANIFEST);
    writeExclusive(stagedManifest, Buffer.from(text));
    synchronizeFile(database);
    syncOperationalDirectory(staging);
    assertDirectoryPath(outputDirectory, true);
    try { fs.mkdirSync(outputDirectory, { mode: 0o700 }); destinationCreated = true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new OperationalStoreError('BACKUP_TARGET_EXISTS', 'Another backup creator reserved this target. Its data was preserved.'); throw error; }
    // A reserved directory without its completion manifest is explicitly incomplete.
    // Linking the manifest last publishes only a fully written, verified snapshot.
    fs.linkSync(database, path.join(outputDirectory, OPERATIONAL_BACKUP_DATABASE));
    const firstSync = syncOperationalDirectory(outputDirectory);
    fs.linkSync(stagedManifest, path.join(outputDirectory, OPERATIONAL_BACKUP_MANIFEST));
    published = { kind: 'backup', manifest, manifestDigest: sha256(text), complete: true, directorySync: 'failed' };
    published.directorySync = combineSync(firstSync, syncOperationalDirectory(outputDirectory), syncOperationalDirectory(path.dirname(outputDirectory)));
    return published;
  } catch (error) {
    if (published) throw new OperationalRecoveryPublicationError(published);
    if (destinationCreated) removeOwnedPartialDirectory(outputDirectory, staging);
    throw recoveryError(error);
  } finally {
    let failed = false;
    try { source?.close(); } catch { failed = true; }
    try { fs.rmSync(staging, { recursive: true }); } catch { failed = true; }
    if (failed && published) throw new OperationalRecoveryPublicationError(published);
  }
}

/** A complete, sealed backup is verified before any destination database is opened. */
export function inspectOperationalBackupSnapshot(directory: string, selection: Selection): {
  manifest: OperationalBackupManifest; manifestDigest: string; snapshot: OperationalTransferSnapshot;
} {
  assertDirectoryPath(directory);
  const files = fs.readdirSync(directory).sort();
  if (canonicalOperationalJson(files) !== canonicalOperationalJson([OPERATIONAL_BACKUP_MANIFEST, OPERATIONAL_BACKUP_DATABASE])) {
    throw new OperationalStoreError('BACKUP_INCOMPLETE', 'A backup must contain exactly its completed manifest and sealed database. Interrupted outputs and unexpected files are not recovery inputs.');
  }
  const manifestPath = path.join(directory, OPERATIONAL_BACKUP_MANIFEST);
  const text = readManifestText(manifestPath);
  let manifest: OperationalBackupManifest;
  try { manifest = JSON.parse(text) as OperationalBackupManifest; }
  catch { throw new OperationalStoreError('BACKUP_MANIFEST_INVALID', 'The recovery manifest is not complete UTF-8 JSON.'); }
  assertManifest(manifest);
  if (text !== manifestText(manifest)) throw new OperationalStoreError('BACKUP_MANIFEST_INVALID', 'The immutable recovery manifest is not in its canonical representation.');
  const verified = inspectSealedOperationalSnapshot(path.join(directory, OPERATIONAL_BACKUP_DATABASE), selection);
  if (canonicalOperationalJson(verified.snapshot.identity) !== canonicalOperationalJson(manifest.origin)
    || verified.database.sha256 !== manifest.snapshot.sha256 || verified.database.byteLength !== manifest.snapshot.byteLength
    || verified.snapshot.logicalDigest !== manifest.snapshot.logicalDigest || verified.snapshot.commitSequence !== manifest.snapshot.commitSequence
    || canonicalOperationalJson(verified.snapshot.counts) !== canonicalOperationalJson(manifest.snapshot.counts)) {
    throw new OperationalStoreError('BACKUP_DIGEST_MISMATCH', 'The recovery manifest does not match the complete database, record inventory or object closure.');
  }
  if (readManifestText(manifestPath) !== text) throw new OperationalStoreError('BACKUP_INPUT_CHANGED', 'The backup manifest changed during verification.');
  return { manifest, manifestDigest: sha256(text), snapshot: verified.snapshot };
}

/** Restore publishes a new independent generation; it never replaces a live destination. */
export function restoreOperationalBackupSnapshot(directory: string, destinationPath: string,
  options: Selection & { actorId: string; workspaceId: string; beforePublish?: (identity: OperationalStoreIdentity, checkpoint: { commitSequence: number; logicalDigest: string }) => void }): OperationalRestoreResult {
  if (!identityText(options.actorId) || !identityText(options.workspaceId)) throw new OperationalStoreError('STORE_CONTEXT_INVALID', 'Restoration requires explicit bounded actor and destination workspace identities.');
  assertOperationalPath(destinationPath, true);
  if (fs.existsSync(destinationPath)) throw new OperationalStoreError('STORE_ALREADY_EXISTS', 'Restore only creates a new destination. Existing stores must be retained and their writers remain untouched.');
  const input = inspectOperationalBackupSnapshot(directory, options);
  fs.mkdirSync(path.dirname(destinationPath), { recursive: true, mode: 0o700 });
  assertOperationalPath(destinationPath, true);
  const temporary = path.join(path.dirname(destinationPath), `.${path.basename(destinationPath)}.restore-${crypto.randomUUID()}.sqlite3`);
  let db: DatabaseSync | undefined;
  let published: OperationalRestoreResult | undefined;
  try {
    copyVerifiedSealedFile(path.join(directory, OPERATIONAL_BACKUP_DATABASE), temporary, input.manifest.snapshot);
    const { DatabaseSync } = sqliteDriver({ operational: true });
    db = new DatabaseSync(temporary, { enableForeignKeyConstraints: true });
    configureSqlite(db, 'import');
    const schemaVersion = input.manifest.origin.schemaVersion === 4 ? 4 : 3;
    const store: OperationalStoreIdentity = { ...input.manifest.origin, generation: crypto.randomUUID(), schemaVersion, minReaderVersion: schemaVersion, minWriterVersion: schemaVersion };
    // The schema was verified before this isolated copy was opened as a writer.
    // Only recovery owns generation rotation; the immutable guard is reinstated
    // inside the same transaction before any restored file can be published.
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const row of db.prepare("SELECT name FROM sqlite_schema WHERE type = 'trigger'").all()) db.exec(`DROP TRIGGER "${String(row.name).replaceAll('"', '""')}"`);
      db.exec('ALTER TABLE store_meta RENAME TO previous_store_meta');
      db.exec(schemaVersion === 3 ? OPERATIONAL_STORE_META_SCHEMA_V3 : OPERATIONAL_STORE_META_SCHEMA_V3.replace('schema_version = 3', 'schema_version = 4').replace('min_reader_version >= 3', 'min_reader_version >= 4').replace('min_writer_version >= 3', 'min_writer_version >= 4'));
      db.prepare('INSERT INTO store_meta VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(store.projectId, store.storeId, store.generation, schemaVersion, schemaVersion, schemaVersion,
        'development-only', store.createdAt, input.snapshot.commitSequence, input.snapshot.nextAlias);
      db.exec('DROP TABLE previous_store_meta');
      if (input.manifest.origin.schemaVersion === 2) db.exec(OPERATIONAL_TRANSFER_IMPORTS_SCHEMA);
      db.exec(operationalImmutableTriggers(schemaVersion));
      db.exec(`PRAGMA user_version=${schemaVersion}`);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    db.close(); db = undefined;
    const writer = openOperationalSqliteStore(temporary, { expectedProjectId: store.projectId, expectedStoreId: store.storeId, expectedGeneration: store.generation, readOnly: false });
    let interruptedAttempts = 0;
    try {
      const terminal = new Set([...input.snapshot.tables.validation_results, ...input.snapshot.tables.validation_interruptions].map((row) => row.attempt_id));
      for (const intent of input.snapshot.tables.validation_intents) {
        if (terminal.has(intent.attempt_id)) continue;
        const key = `restore:${crypto.randomUUID()}`;
        writer.mutate({ kind: 'validation.interrupt', taskId: String(intent.task_id), attemptId: String(intent.attempt_id),
          reason: 'Restored into a new store generation; inherited execution authority was not transferred.' },
        { projectId: store.projectId, storeId: store.storeId, storeGeneration: store.generation, actorId: options.actorId,
          workspaceId: options.workspaceId, operationId: key, requestKey: key });
        interruptedAttempts += 1;
      }
    } finally { writer.close(); }
    const connection = openOperationalConnection(temporary, { expectedProjectId: store.projectId, expectedStoreId: store.storeId, expectedGeneration: store.generation, readOnly: false });
    db = connection.db;
    const restored = captureOperationalTransferSnapshot(db, store);
    if (restored.counts.pendingAttempts !== 0) throw new OperationalStoreError('RESTORE_RUNTIME_AUTHORITY_INVALID', 'The restored store still contains pending execution authority. It was not published.');
    if (Number(db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()?.busy) !== 0) throw new OperationalStoreError('STORE_BUSY', 'The restored store could not finish its private checkpoint.');
    db.close(); db = undefined;
    synchronizeFile(temporary);
    const database = fileDigest(temporary, OPERATIONAL_RECOVERY_LIMITS.databaseBytes);
    assertOperationalPath(destinationPath, true);
    options.beforePublish?.(structuredClone(store), { commitSequence: restored.commitSequence, logicalDigest: restored.logicalDigest });
    try { fs.linkSync(temporary, destinationPath); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new OperationalStoreError('STORE_ALREADY_EXISTS', 'Another writer created the restore destination first. Its store was preserved.'); throw error; }
    published = { kind: 'restore', store, origin: input.manifest.origin, sourceManifestDigest: input.manifestDigest,
      sourceSnapshotDigest: input.snapshot.logicalDigest, restoredSnapshotDigest: restored.logicalDigest, database, counts: restored.counts,
      interruptedAttempts, runtimeAuthority: 'not-transferred', generationChanged: true, complete: true, directorySync: 'failed' };
    published.directorySync = syncOperationalDirectory(path.dirname(destinationPath));
    return published;
  } catch (error) {
    if (published) throw new OperationalRecoveryPublicationError(published);
    throw recoveryError(error);
  } finally {
    let failed = false;
    try { db?.close(); } catch { failed = true; }
    for (const candidate of [temporary, `${temporary}-wal`, `${temporary}-shm`, `${temporary}-journal`]) {
      try { fs.unlinkSync(candidate); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') failed = true; }
    }
    if (failed && published) throw new OperationalRecoveryPublicationError(published);
  }
}

function inspectSealedOperationalSnapshot(filename: string, selection: Selection): { snapshot: OperationalTransferSnapshot; database: { sha256: string; byteLength: number } } {
  assertSealedSqliteHeader(filename);
  const before = fileDigest(filename, OPERATIONAL_RECOVERY_LIMITS.databaseBytes);
  const db = new (sqliteDriver({ operational: true }).DatabaseSync)(filename, { readOnly: true, enableForeignKeyConstraints: true });
  try {
    configureSqlite(db, 'read');
    if (pragmaNumber(db, 'application_id') !== SQLITE_STORE_APPLICATION_ID || ![2, 3, 4].includes(pragmaNumber(db, 'user_version'))) throw new OperationalStoreError('STORE_VERSION_UNSUPPORTED', 'The recovery snapshot is not a supported operational schema.');
    const meta = readOperationalMeta(db); assertOperationalIdentity(meta, selection);
    if (meta.schema_version !== pragmaNumber(db, 'user_version')) throw new OperationalStoreError('STORE_VERSION_UNSUPPORTED', 'The recovery snapshot header and metadata disagree.');
    db.exec('BEGIN');
    let snapshot: OperationalTransferSnapshot;
    try { snapshot = captureOperationalTransferSnapshot(db, identityFromMeta(meta)); db.exec('COMMIT'); }
    catch (error) { db.exec('ROLLBACK'); throw error; }
    const after = fileDigest(filename, OPERATIONAL_RECOVERY_LIMITS.databaseBytes);
    if (before.sha256 !== after.sha256 || before.byteLength !== after.byteLength) throw new OperationalStoreError('BACKUP_INPUT_CHANGED', 'The sealed recovery snapshot changed during verification.');
    return { snapshot, database: after };
  } finally { db.close(); }
}

function manifestText(manifest: OperationalBackupManifest): string { return JSON.stringify(JSON.parse(canonicalOperationalJson(manifest)), null, 2) + '\n'; }
function assertManifest(value: unknown): asserts value is OperationalBackupManifest {
  const object = (item: unknown): item is Record<string, unknown> => item !== null && typeof item === 'object' && !Array.isArray(item);
  const exact = (item: Record<string, unknown>, keys: string[]) => Object.keys(item).length === keys.length && keys.every((key) => Object.hasOwn(item, key));
  const hash = (item: unknown) => typeof item === 'string' && /^sha256:[a-f0-9]{64}$/.test(item);
  if (!object(value) || !exact(value, ['schemaVersion', 'completeness', 'visibility', 'createdAt', 'origin', 'snapshot', 'verification', 'sourceCompleteness'])
    || value.schemaVersion !== 'hadara.store.backup.manifest.v1' || value.completeness !== 'restorable' || value.visibility !== 'including-private'
    || typeof value.createdAt !== 'string' || value.createdAt.length > 64 || !Number.isFinite(Date.parse(value.createdAt))
    || !object(value.origin) || !object(value.snapshot) || !exact(value.snapshot, ['file', 'sha256', 'byteLength', 'logicalDigest', 'commitSequence', 'counts'])
    || value.snapshot.file !== OPERATIONAL_BACKUP_DATABASE || !hash(value.snapshot.sha256) || !hash(value.snapshot.logicalDigest)
    || !Number.isSafeInteger(value.snapshot.byteLength) || Number(value.snapshot.byteLength) < 100 || Number(value.snapshot.byteLength) > OPERATIONAL_RECOVERY_LIMITS.databaseBytes
    || !Number.isSafeInteger(value.snapshot.commitSequence) || Number(value.snapshot.commitSequence) < 0 || !object(value.snapshot.counts)
    || canonicalOperationalJson(value.verification) !== canonicalOperationalJson({ verifier: 'hadara.s5.recovery.v1', integrity: 'ok', foreignKeys: 'ok', objects: 'verified' })
    || canonicalOperationalJson(value.sourceCompleteness) !== canonicalOperationalJson({ checkout: false, dependencies: false, toolchain: false })) {
    throw new OperationalStoreError('BACKUP_MANIFEST_INVALID', 'The backup manifest has an unsupported version, scope, completeness or integrity declaration.');
  }
}

function assertDirectoryPath(directory: string, missingAllowed = false): void {
  for (let candidate = path.resolve(directory); ; candidate = path.dirname(candidate)) {
    try { const stat = fs.lstatSync(candidate); if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Unsafe directory'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || (candidate === path.resolve(directory) && !missingAllowed)) {
        throw new OperationalStoreError('BACKUP_PATH_UNSAFE', 'Recovery directories must be existing regular directories without symbolic-link components.');
      }
    }
    if (path.dirname(candidate) === candidate) break;
  }
}

function fileDigest(filename: string, limit: number): { sha256: string; byteLength: number } {
  const before = fs.lstatSync(filename, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink() || before.size > BigInt(limit)) throw new OperationalStoreError('BACKUP_INPUT_INVALID', 'A recovery input must be a bounded regular file without symbolic links.');
  const fd = fs.openSync(filename, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const start = fs.fstatSync(fd, { bigint: true });
    if (start.ino !== before.ino || start.dev !== before.dev || start.size !== before.size) throw new OperationalStoreError('BACKUP_INPUT_CHANGED', 'A recovery input changed while it was opened.');
    const digest = crypto.createHash('sha256'); const buffer = Buffer.alloc(1024 * 1024); let size = 0;
    for (;;) { const count = fs.readSync(fd, buffer, 0, buffer.length, null); if (!count) break; size += count; if (size > limit) throw new OperationalStoreError('BACKUP_LIMIT', 'A recovery file exceeds the permitted size.'); digest.update(buffer.subarray(0, count)); }
    const after = fs.fstatSync(fd, { bigint: true });
    if (BigInt(size) !== start.size || start.size !== after.size || start.mtimeNs !== after.mtimeNs || start.ctimeNs !== after.ctimeNs) throw new OperationalStoreError('BACKUP_INPUT_CHANGED', 'A recovery input changed while its digest was read.');
    return { sha256: `sha256:${digest.digest('hex')}`, byteLength: size };
  } finally { fs.closeSync(fd); }
}

function readManifestText(filename: string): string {
  const expected = fileDigest(filename, OPERATIONAL_RECOVERY_LIMITS.manifestBytes);
  const fd = fs.openSync(filename, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const buffer = Buffer.alloc(OPERATIONAL_RECOVERY_LIMITS.manifestBytes + 1);
    let size = 0;
    while (size < buffer.length) {
      const count = fs.readSync(fd, buffer, size, buffer.length - size, null);
      if (count === 0) break;
      size += count;
    }
    const bytes = buffer.subarray(0, size);
    if (bytes.byteLength !== expected.byteLength || sha256(bytes) !== expected.sha256) throw new OperationalStoreError('BACKUP_INPUT_CHANGED', 'The manifest changed while it was read.');
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch (error) { throw recoveryError(error); }
  finally { fs.closeSync(fd); }
}

function writeExclusive(filename: string, bytes: Uint8Array): void {
  const fd = fs.openSync(filename, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function synchronizeFile(filename: string): void { const fd = fs.openSync(filename, fs.constants.O_RDWR | (fs.constants.O_NOFOLLOW ?? 0)); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
function copyVerifiedSealedFile(source: string, destination: string, expected: { sha256: string; byteLength: number }): void {
  const input = fs.openSync(source, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  let output: number | undefined;
  try {
    const stat = fs.fstatSync(input); if (!stat.isFile() || stat.size !== expected.byteLength) throw new OperationalStoreError('BACKUP_INPUT_CHANGED', 'The snapshot changed before restoration.');
    output = fs.openSync(destination, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), 0o600);
    const digest = crypto.createHash('sha256'); const buffer = Buffer.alloc(1024 * 1024); let total = 0;
    for (;;) {
      const count = fs.readSync(input, buffer, 0, buffer.length, null); if (!count) break;
      total += count; if (total > expected.byteLength) throw new OperationalStoreError('BACKUP_INPUT_CHANGED', 'The snapshot grew while restoration read it.');
      digest.update(buffer.subarray(0, count)); let written = 0;
      while (written < count) written += fs.writeSync(output, buffer, written, count - written);
    }
    if (total !== expected.byteLength || `sha256:${digest.digest('hex')}` !== expected.sha256) throw new OperationalStoreError('BACKUP_DIGEST_MISMATCH', 'The isolated restore copy does not match the verified snapshot.');
    fs.fsyncSync(output);
  } finally { fs.closeSync(input); if (output !== undefined) fs.closeSync(output); }
}
function removeOwnedPartialDirectory(destination: string, staging: string): void {
  for (const name of [OPERATIONAL_BACKUP_MANIFEST, OPERATIONAL_BACKUP_DATABASE]) {
    try {
      const owned = fs.lstatSync(path.join(staging, name)); const candidate = fs.lstatSync(path.join(destination, name));
      if (candidate.isFile() && candidate.ino === owned.ino && candidate.dev === owned.dev) fs.unlinkSync(path.join(destination, name));
    } catch { /* Preserve unexpected files and the primary failure. */ }
  }
  try { fs.rmdirSync(destination); } catch { /* Incomplete output remains visibly incomplete if cleanup cannot finish. */ }
}
function combineSync(...values: DirectorySync[]): DirectorySync { return values.includes('failed') ? 'failed' : values.includes('not-supported') ? 'not-supported' : 'synced'; }
function recoveryError(error: unknown): Error { return error instanceof OperationalStoreError ? error : operationalSqliteError(error); }
