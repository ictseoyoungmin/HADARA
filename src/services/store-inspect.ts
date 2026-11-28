import { redactSecrets } from '../core/redaction';
import { resolveLegacyImportTarget } from '../storage/legacy-import-capture';
import { openSqliteCapsuleReader } from '../storage/sqlite-reader';
import type { SqliteStoreInspection } from '../storage/sqlite-import-types';

export interface StoreInspectOptions {
  dbPath: string;
  projectId?: string;
  taskId?: string;
  limit?: number;
}

export interface StoreInspectReport {
  schemaVersion: 'hadara.store.inspect.v1';
  command: 'store.inspect';
  mode: 'read-only';
  ok: boolean;
  writes: [];
  activationChanged: false;
  projection: 'public-redacted-metadata';
  store: SqliteStoreInspection | null;
  issues: Array<{ severity: 'error'; code: string; message: string }>;
}

export function createStoreInspectReport(projectRoot: string, options: StoreInspectOptions): StoreInspectReport {
  const report: StoreInspectReport = {
    schemaVersion: 'hadara.store.inspect.v1', command: 'store.inspect', mode: 'read-only',
    ok: false, writes: [], activationChanged: false, projection: 'public-redacted-metadata', store: null, issues: []
  };
  let reader: ReturnType<typeof openSqliteCapsuleReader> | undefined;
  try {
    if (options.limit !== undefined && (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 100)) {
      throw Object.assign(new Error('Inspection limit must be an integer from 1 to 100.'), { code: 'STORE_INSPECTION_LIMIT_INVALID' });
    }
    const dbPath = resolveLegacyImportTarget(projectRoot, options.dbPath);
    reader = openSqliteCapsuleReader(dbPath, { expectedProjectId: options.projectId });
    const inspection = reader.inspect({ taskId: options.taskId, limit: options.limit ?? 20 });
    if (options.taskId !== undefined && inspection.taskCount === 0) {
      throw Object.assign(new Error('The requested task is not present in the staging database.'), { code: 'STORE_TASK_NOT_FOUND' });
    }
    // This surface deliberately exports only the typed metadata allowlist. Source
    // documents, private locators, artifact bytes, and evidence payloads stay local.
    report.store = publicInspection(inspection);
    report.ok = true;
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      && /^(?:STORE|IMPORT)_[A-Z_]+$/.test(error.code) ? error.code : 'STORE_INSPECTION_FAILED';
    report.issues.push({ severity: 'error', code, message: safeErrorMessage(code) });
  } finally {
    reader?.close();
  }
  return report;
}

function publicInspection(value: SqliteStoreInspection): SqliteStoreInspection {
  const text = (input: string) => redactSecrets(input).slice(0, 512);
  return {
    stage: value.stage, authority: value.authority, schemaVersion: value.schemaVersion,
    minReaderVersion: value.minReaderVersion, minWriterVersion: value.minWriterVersion,
    commitSequence: value.commitSequence,
    receipt: {
      schemaVersion: value.receipt.schemaVersion,
      projectId: text(value.receipt.projectId), storeId: text(value.receipt.storeId), generation: text(value.receipt.generation),
      importId: text(value.receipt.importId), inventoryDigest: value.receipt.inventoryDigest, payloadDigest: value.receipt.payloadDigest,
      parserVersion: text(value.receipt.parserVersion), importedAt: value.receipt.importedAt,
      counts: { ...value.receipt.counts }
    },
    runtime: {
      driver: value.runtime.driver, nodeVersion: text(value.runtime.nodeVersion), sqliteVersion: text(value.runtime.sqliteVersion),
      platform: text(value.runtime.platform), foreignKeys: value.runtime.foreignKeys, journalMode: value.runtime.journalMode,
      queryOnly: value.runtime.queryOnly, busyTimeoutMs: value.runtime.busyTimeoutMs
    },
    counts: { ...value.counts }, artifactAvailability: { ...value.artifactAvailability },
    historicalProof: value.historicalProof, taskCount: value.taskCount, truncated: value.truncated,
    tasks: value.tasks.map((task) => ({
      identity: { id: text(task.identity.id), alias: text(task.identity.alias), kind: task.identity.kind },
      title: text(task.title), lifecycle: { owner: task.lifecycle.owner, recordedStatus: task.lifecycle.recordedStatus, rawStatus: text(task.lifecycle.rawStatus) },
      contentRevision: { ...task.contentRevision }, evidenceCount: task.evidenceCount,
      unresolvedReferenceCount: task.unresolvedReferenceCount, migrationState: task.migrationState
    }))
  };
}

function safeErrorMessage(code: string): string {
  const messages: Record<string, string> = {
    STORE_MISSING: 'The staging database does not exist; inspection created no store.',
    STORE_CORRUPT: 'The staging database failed its format, integrity, or record checks.',
    STORE_VERSION_UNSUPPORTED: 'The staging database requires an unsupported schema or reader/writer version.',
    STORE_PROJECT_MISMATCH: 'The requested project identity does not match the staging database.',
    STORE_TASK_NOT_FOUND: 'The requested task is not present in the staging database.',
    STORE_MODE_UNSUPPORTED: 'Only completed sealed S2 staging files without live SQLite sidecars can be inspected.',
    STORE_PATH_UNSAFE: 'Store inspection requires a regular file inside a safe project-owned path.',
    STORE_INCOMPLETE: 'The staging database is incomplete and cannot be treated as an empty or successful import.',
    STORE_RUNTIME_UNSUPPORTED: 'This runtime is not qualified for the staging SQLite capability.',
    IMPORT_TARGET_INVALID: 'Use .hadara/store/staging/<name>.sqlite3 inside the current project.',
    IMPORT_SYMLINK_REJECTED: 'Store inspection does not follow symbolic-link path components.',
    STORE_INSPECTION_LIMIT_INVALID: 'Inspection limit must be an integer from 1 to 100.'
  };
  return messages[code] ?? 'The requested staging inspection could not be completed. No store was created or migrated.';
}
