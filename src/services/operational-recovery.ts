import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { redactSecrets } from '../core/redaction';
import { OperationalDomainError } from '../storage/operational-domain';
import { assertNoSymlinkComponents } from '../storage/legacy-import-capture';
import { createOperationalBackupSnapshot, inspectOperationalBackupSnapshot, restoreOperationalBackupSnapshot,
  OperationalRecoveryPublicationError, type OperationalBackupManifest, type OperationalBackupResult, type OperationalRestoreResult } from '../storage/sqlite-operational-recovery';
import { OperationalStoreError } from '../storage/sqlite-operational-runtime';
import { SqliteStoreError, syncOperationalDirectory } from '../storage/sqlite-runtime';
import { assertPrivateOperationalPathIgnored } from './operational-private-path';
import { assertOperationalProjectIdentity, OperationalInputError, prepareOperationalStoreDirectory, resolveOperationalTarget } from './operational-store-input';
import { operationalStoreAuthority, resolveSelectedOperationalStore } from './operational-store-selection';

type RecoveryCommand = 'store.backup' | 'store.backup-inspect' | 'store.restore';
export interface OperationalRecoveryReport {
  schemaVersion: 'hadara.store.backup.v1' | 'hadara.store.backup_inspect.v1' | 'hadara.store.restore.v1';
  command: RecoveryCommand;
  ok: boolean;
  authority: 'development-only' | 'project';
  activationChanged: false;
  domainWrites: boolean;
  sourceDomainWrites: false;
  readEffects: 'none' | 'sqlite-wal-coordination';
  dbPath?: string;
  backupPath: string;
  backup?: OperationalBackupResult;
  verified?: { manifest: OperationalBackupManifest; manifestDigest: string; complete: true };
  restore?: OperationalRestoreResult;
  issues: Array<{ severity: 'error' | 'warning'; code: string; message: string }>;
}

export function createOperationalBackupReport(projectRoot: string,
  options: { dbPath: string; projectId: string; output: string; includePrivate: boolean; workspaceId?: string }): OperationalRecoveryReport {
  const report = baseReport('store.backup', options.output, options.dbPath);
  try {
    if (options.includePrivate !== true) throw new OperationalInputError('BACKUP_PRIVATE_SCOPE_REQUIRED', 'A complete recovery snapshot includes private content. Explicitly select private-inclusive backup scope; use a filtered exchange report for sharing.');
    const selected = resolveSelectedOperationalStore(projectRoot, options.dbPath, { expectedProjectId: options.projectId, readOnly: true, workspaceId: options.workspaceId });
    const output = resolveOperationalBackupPath(projectRoot, options.output);
    prepareBackupDirectory(projectRoot, options.output);
    report.readEffects = 'sqlite-wal-coordination';
    report.backup = createOperationalBackupSnapshot(selected.dbPath, output, selected.options);
    report.ok = true;
  } catch (error) { addError(report, error); }
  return report;
}

export function inspectOperationalBackupReport(projectRoot: string, options: { backup: string; projectId: string }): OperationalRecoveryReport {
  const report = baseReport('store.backup-inspect', options.backup);
  try {
    assertOperationalProjectIdentity(projectRoot, options.projectId);
    const input = inspectOperationalBackupSnapshot(resolveOperationalBackupPath(projectRoot, options.backup), { expectedProjectId: options.projectId });
    report.verified = { manifest: input.manifest, manifestDigest: input.manifestDigest, complete: true };
    report.ok = true;
  } catch (error) { addError(report, error); }
  return report;
}

export function restoreOperationalBackupReport(projectRoot: string,
  options: { backup: string; projectId: string; dbPath: string; actorId: string; workspaceId: string }): OperationalRecoveryReport {
  const report = baseReport('store.restore', options.backup, options.dbPath);
  try {
    assertOperationalProjectIdentity(projectRoot, options.projectId);
    const source = resolveOperationalBackupPath(projectRoot, options.backup);
    const target = resolveOperationalTarget(projectRoot, options.dbPath);
    // Verify the immutable input before creating destination metadata or private paths.
    inspectOperationalBackupSnapshot(source, { expectedProjectId: options.projectId });
    prepareOperationalStoreDirectory(projectRoot, options.dbPath);
    report.restore = restoreOperationalBackupSnapshot(source, target, { expectedProjectId: options.projectId, actorId: options.actorId, workspaceId: options.workspaceId });
    report.domainWrites = true;
    report.ok = true;
  } catch (error) { addError(report, error); }
  return report;
}

export function resolveOperationalBackupPath(projectRoot: string, relative: string): string {
  if (typeof relative !== 'string' || !/^\.hadara\/backups\/[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(relative)
    || redactSecrets(relative) !== relative) throw new OperationalInputError('BACKUP_PATH_INVALID', 'Select a safe named directory directly inside .hadara/backups/.');
  const absolute = path.resolve(projectRoot, relative);
  assertSafe(absolute);
  return absolute;
}

export function prepareBackupDirectory(projectRoot: string, selected: string): void {
  const directory = path.resolve(projectRoot, '.hadara/backups');
  assertSafe(directory);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  assertSafe(directory);
  const ignore = path.join(directory, '.gitignore');
  const expected = '# Private durable HADARA recovery snapshots; this directory is not cache.\n*\n';
  assertSafe(ignore);
  if (!fs.existsSync(ignore)) {
    const temporary = path.join(directory, `.gitignore-${crypto.randomUUID()}.tmp`);
    try {
      const descriptor = fs.openSync(temporary, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), 0o600);
      try { fs.writeFileSync(descriptor, expected); fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
      try { fs.linkSync(temporary, ignore); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      syncOperationalDirectory(directory);
    } finally { try { fs.unlinkSync(temporary); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; } }
  }
  assertSafe(ignore);
  const stat = fs.lstatSync(ignore);
  if (!stat.isFile() || stat.size > 1024 || fs.readFileSync(ignore, 'utf8') !== expected) throw new OperationalInputError('BACKUP_IGNORE_CONFLICT', 'The backup namespace has a different ignore policy. It was preserved and private data was not published.');
  assertPrivateOperationalPathIgnored(projectRoot, [`${selected}/manifest.json`, `${selected}/store.sqlite3`]);
}

function baseReport(command: RecoveryCommand, backup: string, dbPath?: string): OperationalRecoveryReport {
  const versions = { 'store.backup': 'hadara.store.backup.v1', 'store.backup-inspect': 'hadara.store.backup_inspect.v1', 'store.restore': 'hadara.store.restore.v1' } as const;
  return { schemaVersion: versions[command], command, ok: false, authority: operationalStoreAuthority(dbPath), activationChanged: false,
    domainWrites: false, sourceDomainWrites: false, readEffects: 'none', backupPath: typeof backup === 'string' ? redactSecrets(backup) : '',
    ...(typeof dbPath === 'string' ? { dbPath: redactSecrets(dbPath) } : {}), issues: [] };
}
function addError(report: OperationalRecoveryReport, error: unknown): void {
  if (error instanceof OperationalRecoveryPublicationError) {
    if (error.result.kind === 'backup') report.backup = error.result;
    else { report.restore = error.result; report.domainWrites = true; }
  }
  const known = error instanceof OperationalInputError || error instanceof OperationalStoreError || error instanceof OperationalDomainError || error instanceof SqliteStoreError;
  report.ok = false;
  report.issues.push({ severity: 'error', code: known ? error.code : 'RECOVERY_OPERATION_FAILED',
    message: known ? redactSecrets(error.message).slice(0, 2048) : 'The recovery operation could not finish. Existing stores and recovery inputs were not replaced.' });
}
function assertSafe(absolute: string): void {
  try { assertNoSymlinkComponents(absolute); }
  catch { throw new OperationalInputError('BACKUP_PATH_UNSAFE', 'Recovery paths cannot traverse symbolic links.'); }
}
