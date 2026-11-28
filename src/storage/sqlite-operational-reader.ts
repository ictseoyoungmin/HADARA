import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { ValidationSubjectSnapshot } from '../evidence/validation-attempt';
import { redactSecrets } from '../core/redaction';
import type { CapsuleLifecycleStatus, CapsuleSummary } from './capsule-domain';
import type { CapsuleListSnapshot, CapsuleReadSnapshot, OperationalCapsuleCapabilities } from './capsule-store';
import { canonicalOperationalJson, operationalDigest, operationalRevisionDigest, type OperationalAttemptState, type OperationalCapsuleContent, type OperationalCloseInput, type OperationalEvidenceRecord } from './operational-domain';
import { assertOperationalCloseEvaluation, assertOperationalContent, assertOperationalEvidenceRecord, evaluateOperationalProofApplicability } from './operational-policy';
import { assertOperationalHeader, configureOperationalSqlite, OperationalStoreError, operationalSqliteError } from './sqlite-operational-runtime';
import type { OperationalAuthoredRevision, OperationalCapsuleReadSnapshot, OperationalCapsuleSnapshot, OperationalCloseProof, OperationalMutationReceipt, OperationalOpenOptions, OperationalStoreIdentity, OperationalStoreInspection, OperationalStoreView, OperationalValidationIntent } from './sqlite-operational-types';
import { legacyMetadata, readHistoricalCapsule, readHistoricalSummary, validateStoredLegacyHistory } from './sqlite-operational-history';
import { pragmaNumber, sha256, sqliteDriver } from './sqlite-runtime';
import { SQLITE_STORE_APPLICATION_ID, SQLITE_STORE_BUSY_TIMEOUT_MS } from './sqlite-schema';

export interface OperationalTaskState {
  taskId: string;
  alias: string;
  revision: number;
  digest: string;
  lifecycle: CapsuleLifecycleStatus;
  content: OperationalCapsuleContent;
  stateVersion: number;
  evidenceFrontier: number;
}

export interface OperationalMetaRow {
  project_id: string; store_id: string; generation: string; schema_version: number;
  min_reader_version: number; min_writer_version: number; mode: string; created_at: string;
  commit_sequence: number; next_alias: number;
}

export function openOperationalConnection(dbPath: string, options: OperationalOpenOptions): {
  db: DatabaseSync; identity: OperationalStoreIdentity; sqliteVersion: string; readOnly: boolean;
} {
  const connection = openOperationalIdentityConnection(dbPath, options);
  try {
    // Even constructor validation must see a single snapshot of the retained
    // corpus. Actual read/write transactions revalidate their own current view.
    connection.db.exec('BEGIN');
    if (connection.identity.schemaVersion === 4) validateStoredLegacyHistory(connection.db, connection.identity.projectId);
    connection.db.exec('COMMIT');
    return connection;
  } catch (error) {
    connection.db.close();
    throw operationalSqliteError(error);
  }
}

/** Authority selection checks identity; it does not certify or expose task data. */
export function readOperationalStoreIdentity(dbPath: string, options: Pick<OperationalOpenOptions, 'expectedProjectId' | 'expectedStoreId' | 'expectedGeneration'>): OperationalStoreIdentity {
  const connection = openOperationalIdentityConnection(dbPath, { ...options, readOnly: true });
  try { return connection.identity; } finally { connection.db.close(); }
}

function openOperationalIdentityConnection(dbPath: string, options: OperationalOpenOptions): {
  db: DatabaseSync; identity: OperationalStoreIdentity; sqliteVersion: string; readOnly: boolean;
} {
  const resolved = path.resolve(dbPath);
  assertOperationalHeader(resolved);
  const readOnly = options.readOnly !== false;
  let db: DatabaseSync | undefined;
  try {
    const { DatabaseSync } = sqliteDriver({ operational: true });
    db = new DatabaseSync(resolved, { readOnly, enableForeignKeyConstraints: true });
    const version = configureOperationalSqlite(db, readOnly);
    if (pragmaNumber(db, 'application_id') !== SQLITE_STORE_APPLICATION_ID || ![2, 3, 4].includes(pragmaNumber(db, 'user_version'))) throw new OperationalStoreError('STORE_VERSION_UNSUPPORTED', 'The database header and operational schema do not agree.');
    const meta = readOperationalMeta(db);
    if (pragmaNumber(db, 'user_version') !== meta.schema_version) throw new OperationalStoreError('STORE_VERSION_UNSUPPORTED', 'The database header and operational schema do not agree.');
    assertOperationalIdentity(meta, options);
    if (db.prepare('PRAGMA quick_check').all().some((row) => Object.values(row)[0] !== 'ok') || db.prepare('PRAGMA foreign_key_check').all().length > 0) throw new OperationalStoreError('STORE_CORRUPT', 'The operational database failed structural integrity checks.');
    return { db, identity: identityFromMeta(meta), sqliteVersion: version, readOnly };
  } catch (error) {
    db?.close();
    throw operationalSqliteError(error);
  }
}

export function readOperationalMeta(db: DatabaseSync): OperationalMetaRow {
  const meta = db.prepare('SELECT * FROM store_meta WHERE singleton = 1').get() as unknown as OperationalMetaRow | undefined;
  if (!meta || meta.mode !== 'development-only') throw new OperationalStoreError('STORE_MODE_UNSUPPORTED', 'This database is not an explicitly initialized development store.');
  if (![2, 3, 4].includes(meta.schema_version) || meta.min_reader_version !== meta.schema_version || meta.min_writer_version !== meta.schema_version) throw new OperationalStoreError('STORE_VERSION_UNSUPPORTED', 'The operational reader or writer version is unsupported; no migration is attempted.');
  return meta;
}

export function assertOperationalIdentity(meta: OperationalMetaRow, options: OperationalOpenOptions): void {
  if (typeof options.expectedProjectId !== 'string' || options.expectedProjectId !== meta.project_id) throw new OperationalStoreError('STORE_PROJECT_MISMATCH', 'The store does not match the explicitly requested project identity.');
  if (options.expectedStoreId !== undefined && options.expectedStoreId !== meta.store_id) throw new OperationalStoreError('STORE_IDENTITY_MISMATCH', 'The store identity does not match the requested binding.');
  if (options.expectedGeneration !== undefined && options.expectedGeneration !== meta.generation) throw new OperationalStoreError('STORE_GENERATION_MISMATCH', 'The store generation does not match the requested binding.');
}

export function identityFromMeta(meta: OperationalMetaRow): OperationalStoreIdentity {
  return { projectId: meta.project_id, storeId: meta.store_id, generation: meta.generation, schemaVersion: meta.schema_version as 2 | 3 | 4, minReaderVersion: meta.min_reader_version as 2 | 3 | 4, minWriterVersion: meta.min_writer_version as 2 | 3 | 4, createdAt: meta.created_at };
}

/** Availability is derived; immutable payload hashes bind references and expected bytes. */
export function operationalEvidencePayloadDigest(record: Omit<OperationalEvidenceRecord, 'payloadDigest'>): string {
  return operationalDigest({ ...record, artifacts: record.artifacts.map(({ availability: _availability, ...reference }) => reference) });
}

export class OperationalSqliteReader {
  readonly identity: OperationalStoreIdentity;
  readonly capabilities: OperationalCapsuleCapabilities;
  protected readonly db: DatabaseSync;
  protected readonly readOnly: boolean;
  protected readonly assertWriteAuthority?: () => void;
  protected readonly acquireWriteAuthority?: () => () => void;
  private readonly sqliteVersion: string;
  private closed = false;

  constructor(dbPath: string, options: OperationalOpenOptions) {
    const connection = openOperationalConnection(dbPath, options);
    this.db = connection.db;
    this.identity = Object.freeze(connection.identity);
    this.readOnly = connection.readOnly;
    this.assertWriteAuthority = options.assertWriteAuthority;
    this.acquireWriteAuthority = options.acquireWriteAuthority;
    this.sqliteVersion = connection.sqliteVersion;
    this.capabilities = Object.freeze({
      backend: 'sqlite-operational', physicalCapsules: false, atomicSnapshots: true,
      contentRevision: 'immutable-revision', compareAndSwap: !this.readOnly, databaseTransactions: true,
      guardedLegacyClose: false, guardedOperationalClose: !this.readOnly, deliveryObservations: false,
      reportVersions: ['hadara.store.development.v1'] as const
    });
  }

  close(): void {
    if (this.closed) return;
    this.db.close();
    this.closed = true;
  }

  readSnapshot(query: { kind: 'list' }): CapsuleListSnapshot;
  readSnapshot(query: { kind: 'task'; taskId: string; includePrivate?: boolean; currentSubject?: ValidationSubjectSnapshot }): OperationalCapsuleReadSnapshot;
  readSnapshot(query: { kind: 'list' } | { kind: 'task'; taskId: string; includePrivate?: boolean; currentSubject?: ValidationSubjectSnapshot }): CapsuleListSnapshot | OperationalCapsuleReadSnapshot {
    return this.readTransaction(() => query.kind === 'list'
      ? { ok: true, capsules: this.allSummaries().map((snapshot) => ({ snapshot })) }
      : this.taskSnapshot(query));
  }

  /** Historical authored state is immutable and can validate an edit after its first apply. */
  readAuthoredRevision(taskId: string, revision: number): OperationalAuthoredRevision {
    if (!Number.isSafeInteger(revision) || revision < 1) throw new OperationalStoreError('REVISION_INVALID', 'An authored revision must be a positive safe integer.');
    return this.readTransaction(() => {
      const task = this.taskState(taskId);
      const row = this.db.prepare('SELECT digest, lifecycle, content_json, title FROM capsule_revisions WHERE task_id = ? AND revision = ?').get(task.taskId, revision);
      if (!row) throw new OperationalStoreError('REVISION_NOT_FOUND', 'The requested authored revision is not present in this capsule.');
      const content: unknown = JSON.parse(String(row.content_json));
      assertOperationalContent(content);
      const lifecycle = row.lifecycle as CapsuleLifecycleStatus;
      if (content.title !== row.title || operationalRevisionDigest(content, lifecycle) !== row.digest) throw new OperationalStoreError('STORE_CORRUPT', 'An immutable authored revision does not match its digest.');
      return {
        identity: this.summary(task).identity,
        lifecycle: { owner: 'lifecycle-writer', recordedStatus: lifecycle, rawStatus: lifecycle },
        contentRevision: { kind: 'stored-revision', revision, digest: String(row.digest), scope: 'capsule-revision', persisted: true },
        content
      };
    });
  }

  /** Board metadata and selected task are observed under one SQLite read transaction. */
  readView(options: { taskId?: string; limit?: number; includePrivate?: boolean; currentSubject?: ValidationSubjectSnapshot } = {}): OperationalStoreView {
    return this.readTransaction(() => {
      const inspection = this.inspection({ limit: options.limit });
      if (options.taskId === undefined) return { inspection };
      const read = this.taskSnapshot({ ...options, taskId: options.taskId });
      if (!read.snapshot && !read.historical) throw new OperationalStoreError('TASK_NOT_FOUND', 'The requested task is not present in this development store.');
      return { inspection, ...(read.snapshot ? { snapshot: read.snapshot } : {}), ...(read.historical ? { historical: read.historical } : {}) };
    });
  }

  inspect(options: { taskId?: string; limit?: number } = {}): OperationalStoreInspection {
    return this.readTransaction(() => this.inspection(options));
  }

  private taskSnapshot(query: { taskId: string; includePrivate?: boolean; currentSubject?: ValidationSubjectSnapshot }): OperationalCapsuleReadSnapshot {
    let task: OperationalTaskState;
    try { task = this.taskState(query.taskId); } catch (error) {
      if (error instanceof OperationalStoreError && error.code === 'TASK_NOT_FOUND') {
        const historical = this.identity.schemaVersion === 4 ? readHistoricalCapsule(this.db, query.taskId, query.includePrivate) : undefined;
        if (historical) {
          const unresolved = historical.importedHistory.unresolvedReferences.filter((ref) => !ref.resolved).length;
          return { ok: unresolved === 0, taskId: historical.identity.id, historical, issues: unresolved ? [{ severity: 'error', code: 'IMPORT_NEEDS_RESOLUTION', message: `${unresolved} retained import references require explicit resolution after adoption.` }] : [] };
        }
        return { ok: false, taskId: query.taskId, issues: [{ severity: 'error', code: error.code, message: error.message }] };
      }
      throw error;
    }
    const evidence = this.evidenceForTask(task.taskId);
    const attempts = this.attemptsForTask(task.taskId);
    const proof = this.latestProof(task.taskId);
    const proofApplicability = !proof ? 'not-evaluated' : query.currentSubject
      ? evaluateOperationalProofApplicability(proof.evaluation, this.closeInput(task, query.currentSubject, evidence, attempts))
      : task.revision === proof.finalRevision ? 'not-evaluated' : 'stale';
    const visible = evidence.filter((record) => query.includePrivate === true || record.visibility !== 'private').map((record) => ({ ...record, artifacts: record.artifacts.filter((artifact) => query.includePrivate === true || artifact.visibility !== 'private') }));
    const importedHistory = this.identity.schemaVersion === 4 ? legacyMetadata(this.db, task.taskId, query.currentSubject ? this.closeInput(task, query.currentSubject, evidence, attempts) : undefined) : undefined;
    const historical = this.identity.schemaVersion === 4 ? readHistoricalCapsule(this.db, task.taskId, query.includePrivate) : undefined;
    return {
      ok: true, taskId: task.taskId,
      snapshot: {
        ...this.summary(task), contentRevision: { kind: 'stored-revision', revision: task.revision, digest: task.digest, scope: 'capsule-revision', persisted: true },
        content: task.content, evidenceFrontier: task.evidenceFrontier, evidence: visible,
        evidenceVisibility: query.includePrivate === true ? 'including-private' : 'public', attempts,
        ...(proof ? { proof } : {}), proofApplicability, ...(importedHistory ? { importedHistory } : {})
      }, ...(historical ? { historical } : {}), issues: []
    };
  }

  private inspection(options: { taskId?: string; limit?: number }): OperationalStoreInspection {
    const meta = readOperationalMeta(this.db);
    const limit = Math.min(100, Math.max(0, Math.floor(options.limit ?? 100)));
    const ids = options.taskId === undefined ? this.allSummaries().map((task) => task.identity.id) : [this.resolveAnyTaskId(options.taskId)];
    const count = (table: string) => Number(this.db.prepare(`SELECT COUNT(*) AS value FROM ${table}`).get()?.value);
    const counts = {
      tasks: count('tasks'), revisions: count('capsule_revisions'), evidence: count('evidence_records'), objects: count('evidence_objects'),
      attempts: count('validation_intents'), pendingAttempts: Number(this.db.prepare('SELECT COUNT(*) AS value FROM validation_intents i LEFT JOIN validation_results r ON r.attempt_id = i.attempt_id LEFT JOIN validation_interruptions x ON x.attempt_id = i.attempt_id WHERE r.attempt_id IS NULL AND x.attempt_id IS NULL').get()?.value),
      proofs: count('close_proofs'), operations: count('operations'), auditEvents: count('audit_events')
    };
    const historical = this.identity.schemaVersion === 4 ? this.db.prepare('SELECT task_id, alias FROM legacy_capsules WHERE task_id NOT IN (SELECT task_id FROM tasks)').all() : [];
    counts.tasks += historical.length;
    if (this.identity.schemaVersion === 4) { counts.revisions += count('legacy_capsules'); counts.evidence += count('legacy_evidence'); }
    const taskCount = options.taskId === undefined ? counts.tasks : ids.length;
    const tasks = ids.slice(0, limit).map((taskId) => {
      if (this.identity.schemaVersion === 4 && !this.db.prepare('SELECT 1 FROM tasks WHERE task_id=?').get(taskId)) {
        const capsule = readHistoricalSummary(this.db, taskId)!;
        return { identity: capsule.identity, title: redactSecrets(capsule.title), lifecycle: { ...capsule.lifecycle, rawStatus: redactSecrets(capsule.lifecycle.rawStatus) },
          contentRevision: capsule.contentRevision, evidenceFrontier: 0, historical: true as const };
      }
      const task = this.taskState(taskId);
      const proof = this.latestProof(taskId);
      return { ...this.summary(task), title: redactSecrets(task.content.title), contentRevision: { kind: 'stored-revision' as const, revision: task.revision, digest: task.digest, scope: 'capsule-revision' as const, persisted: true as const }, evidenceFrontier: task.evidenceFrontier, ...(proof ? { proofId: proof.id } : {}) };
    });
    tasks.sort((a, b) => a.identity.alias.localeCompare(b.identity.alias));
    return { authority: 'development-only', identity: { ...this.identity }, commitSequence: meta.commit_sequence, counts, taskCount, truncated: taskCount > tasks.length, tasks,
      runtime: { driver: 'node:sqlite', nodeVersion: process.versions.node, sqliteVersion: this.sqliteVersion, platform: process.platform as 'linux' | 'win32', journalMode: 'wal', foreignKeys: true, synchronous: 'full', busyTimeoutMs: SQLITE_STORE_BUSY_TIMEOUT_MS, readOnly: this.readOnly, readEffects: 'sqlite-wal-coordination' } };
  }

  protected taskState(taskId: string): OperationalTaskState {
    const row = this.db.prepare(`SELECT t.task_id, t.current_revision, t.state_version, t.evidence_frontier, a.alias, r.digest, r.lifecycle, r.content_json, r.title
FROM tasks t JOIN task_aliases a ON a.task_id = t.task_id JOIN capsule_revisions r ON r.task_id = t.task_id AND r.revision = t.current_revision
WHERE t.task_id IN (SELECT task_id FROM task_aliases WHERE task_id = ? OR alias = ?)`).get(taskId, taskId);
    if (!row) throw new OperationalStoreError('TASK_NOT_FOUND', 'The requested task is not present in this development store.');
    const content: unknown = JSON.parse(String(row.content_json));
    assertOperationalContent(content);
    const lifecycle = row.lifecycle as CapsuleLifecycleStatus;
    if (content.title !== row.title || operationalRevisionDigest(content, lifecycle) !== row.digest) throw new OperationalStoreError('STORE_CORRUPT', 'An immutable capsule revision does not match its digest.');
    return { taskId: String(row.task_id), alias: String(row.alias), revision: Number(row.current_revision), digest: String(row.digest), lifecycle, content, stateVersion: Number(row.state_version), evidenceFrontier: Number(row.evidence_frontier) };
  }

  protected evidenceForTask(taskId: string): OperationalEvidenceRecord[] {
    const rows = this.db.prepare('SELECT sequence, evidence_id, task_id, payload_digest, record_json FROM evidence_records WHERE task_id = ? ORDER BY sequence').all(taskId);
    return rows.map((row) => {
      const parsed: unknown = JSON.parse(String(row.record_json));
      assertOperationalEvidenceRecord(parsed);
      const { payloadDigest, ...facts } = parsed;
      if (parsed.id !== row.evidence_id || parsed.taskId !== row.task_id || parsed.sequence !== row.sequence || payloadDigest !== row.payload_digest || operationalEvidencePayloadDigest(facts) !== payloadDigest) throw new OperationalStoreError('STORE_CORRUPT', 'An immutable evidence record does not match its identity or digest.');
      const refs = this.db.prepare(`SELECT r.ordinal, r.sha256, r.visibility, r.artifact_type, o.byte_length, o.bytes FROM evidence_objects_refs r JOIN evidence_objects o ON o.sha256 = r.sha256 WHERE r.evidence_id = ? ORDER BY r.ordinal`).all(parsed.id);
      if (refs.length !== parsed.artifacts.length) throw new OperationalStoreError('STORE_CORRUPT', 'Evidence object links do not match the immutable record.');
      parsed.artifacts = refs.map((ref, index) => {
        const expected = parsed.artifacts[index];
        if (ref.ordinal !== index + 1 || ref.sha256 !== expected.sha256 || ref.byte_length !== expected.byteLength || ref.visibility !== expected.visibility || ref.artifact_type !== expected.artifactType) throw new OperationalStoreError('STORE_CORRUPT', 'Evidence object metadata does not agree with its immutable reference.');
        const verified = ref.bytes instanceof Uint8Array && ref.bytes.byteLength === ref.byte_length && sha256(ref.bytes) === ref.sha256;
        return { ...expected, availability: verified ? 'verified' as const : 'corrupt' as const };
      });
      return parsed;
    });
  }

  protected attemptsForTask(taskId: string): OperationalAttemptState[] {
    return this.db.prepare(`SELECT i.attempt_id, i.task_id, i.check_id, i.definition_digest, i.argv_hash, r.evidence_id AS result_evidence, x.evidence_id AS interrupted_evidence
FROM validation_intents i LEFT JOIN validation_results r ON r.attempt_id = i.attempt_id LEFT JOIN validation_interruptions x ON x.attempt_id = i.attempt_id WHERE i.task_id = ? ORDER BY i.started_at, i.attempt_id`).all(taskId).map((row) => ({
      id: String(row.attempt_id), taskId: String(row.task_id), checkId: String(row.check_id), definitionDigest: String(row.definition_digest), argvHash: String(row.argv_hash),
      state: row.result_evidence ? 'completed' : row.interrupted_evidence ? 'interrupted' : 'pending',
      ...(row.result_evidence || row.interrupted_evidence ? { evidenceId: String(row.result_evidence ?? row.interrupted_evidence) } : {}),
      ...(row.interrupted_evidence ? { interruptionEvidenceId: String(row.interrupted_evidence) } : {})
    }));
  }

  protected intent(attemptId: string): OperationalValidationIntent {
    const row = this.db.prepare(`SELECT i.*, o.run_id AS owner_run_id, r.evidence_id AS result_evidence, x.evidence_id AS interrupted_evidence FROM validation_intents i
JOIN operations o ON o.operation_id = i.operation_id LEFT JOIN validation_results r ON r.attempt_id = i.attempt_id LEFT JOIN validation_interruptions x ON x.attempt_id = i.attempt_id WHERE i.attempt_id = ?`).get(attemptId);
    if (!row) throw new OperationalStoreError('VALIDATION_ATTEMPT_NOT_FOUND', 'The validation intent is not present in this store.');
    return { id: String(row.attempt_id), taskId: String(row.task_id), revision: Number(row.revision), checkId: String(row.check_id), checkLabel: String(row.check_label), definitionDigest: String(row.definition_digest), argvHash: String(row.argv_hash), startedAt: String(row.started_at), actorId: String(row.actor_id), workspaceId: String(row.workspace_id), ...(row.owner_run_id !== null ? { runId: String(row.owner_run_id) } : {}), timeoutMs: Number(row.timeout_ms), sourcePolicy: 'hadara.validation.git-inputs.v2', state: row.result_evidence ? 'completed' : row.interrupted_evidence ? 'interrupted' : 'pending', ...(row.result_evidence || row.interrupted_evidence ? { evidenceId: String(row.result_evidence ?? row.interrupted_evidence) } : {}), ...(row.interrupted_evidence ? { interruptionEvidenceId: String(row.interrupted_evidence) } : {}) };
  }

  protected latestProof(taskId: string): OperationalCloseProof | undefined {
    const row = this.db.prepare('SELECT * FROM close_proofs WHERE task_id = ? ORDER BY final_revision DESC LIMIT 1').get(taskId);
    if (!row) return undefined;
    const evaluation = JSON.parse(String(row.evaluation_json));
    assertOperationalCloseEvaluation(evaluation, { projectId: this.identity.projectId, taskId, evidence: this.evidenceForTask(taskId) });
    if (operationalDigest(evaluation) !== row.evaluation_digest || evaluation.basisDigest !== row.basis_digest || evaluation.finalRevision !== row.final_revision || evaluation.ok !== true) throw new OperationalStoreError('STORE_CORRUPT', 'The stored close proof does not agree with its frozen basis.');
    return { id: String(row.proof_id), taskId: String(row.task_id), finalRevision: Number(row.final_revision), recordedAt: String(row.recorded_at), verdict: 'closed-valid', evaluation };
  }

  protected completedValidationReceipt(attemptId: string): OperationalMutationReceipt | undefined {
    const row = this.db.prepare('SELECT o.* FROM validation_results r JOIN operations o ON o.operation_id = r.operation_id WHERE r.attempt_id = ?').get(attemptId);
    return row ? this.operationReceipt(row) : undefined;
  }

  protected operationReceipt(row: Record<string, unknown>): OperationalMutationReceipt {
    const receipt = JSON.parse(String(row.receipt_json));
    const fail = () => { throw new OperationalStoreError('STORE_CORRUPT', 'The immutable operation receipt does not agree with its identity, digest or committed facts.'); };
    const fields = ['schemaVersion', 'operationId', 'requestKey', 'requestDigest', 'commandKind', 'projectId', 'storeId', 'generation', 'commitSequence', 'committedAt', 'taskId', 'alias', 'revision', 'revisionDigest', 'evidenceId', 'evidenceSequence', 'attemptId', 'proofId'];
    const kinds = ['capsule.create', 'capsule.adopt-legacy', 'capsule.resolve-legacy', 'capsule.update', 'capsule.handoff', 'capsule.transition', 'capsule.reopen', 'evidence.append', 'capsule.close', 'validation.interrupt', 'validation.begin', 'validation.result'];
    const hash = (value: unknown) => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);
    const id = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= 512 && Array.from(value).length <= 256
      && Buffer.from(value, 'utf8').toString('utf8') === value && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value) && redactSecrets(value) === value;
    if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) || Object.keys(receipt).some((key) => !fields.includes(key))
      || receipt.schemaVersion !== 'hadara.store.operation.v1' || !kinds.includes(receipt.commandKind)
      || !['operationId', 'requestKey', 'projectId', 'storeId', 'generation', 'taskId'].every((key) => id(receipt[key]))
      || !hash(receipt.requestDigest) || !hash(receipt.revisionDigest) || !/^T-\d{4}$/.test(receipt.alias)
      || !Number.isSafeInteger(receipt.revision) || receipt.revision < 1 || !Number.isSafeInteger(receipt.commitSequence) || receipt.commitSequence < 1
      || typeof receipt.committedAt !== 'string' || !Number.isFinite(Date.parse(receipt.committedAt))
      || ['evidenceId', 'attemptId', 'proofId'].some((key) => receipt[key] !== undefined && !id(receipt[key]))
      || (receipt.evidenceId === undefined) !== (receipt.evidenceSequence === undefined)
      || (receipt.evidenceSequence !== undefined && (!Number.isSafeInteger(receipt.evidenceSequence) || receipt.evidenceSequence < 1))) return fail();
    // A restore preserves earlier receipts as immutable provenance. Replay authority is
    // checked separately by the writer against the current store generation.
    if (receipt.projectId !== this.identity.projectId || receipt.storeId !== this.identity.storeId
      || receipt.operationId !== row.operation_id || receipt.requestKey !== row.request_key || receipt.requestDigest !== row.request_digest
      || receipt.commitSequence !== row.commit_sequence || receipt.generation !== row.generation || operationalDigest(receipt) !== row.receipt_digest) return fail();
    const expectsEvidence = ['evidence.append', 'validation.interrupt', 'validation.result'].includes(receipt.commandKind);
    const expectsAttempt = ['validation.begin', 'validation.interrupt', 'validation.result'].includes(receipt.commandKind);
    if ((receipt.evidenceId !== undefined) !== expectsEvidence || (receipt.attemptId !== undefined) !== expectsAttempt || (receipt.proofId !== undefined) !== (receipt.commandKind === 'capsule.close')) return fail();
    const audit = this.db.prepare('SELECT * FROM audit_events WHERE operation_id = ?').get(receipt.operationId);
    const revision = this.db.prepare('SELECT digest FROM capsule_revisions WHERE task_id = ? AND revision = ?').get(receipt.taskId, receipt.revision);
    if (!audit || audit.sequence !== receipt.commitSequence || audit.task_id !== receipt.taskId || audit.kind !== receipt.commandKind
      || audit.actor_id !== row.actor_id || audit.workspace_id !== row.workspace_id || audit.request_digest !== receipt.requestDigest || audit.recorded_at !== receipt.committedAt
      || revision?.digest !== receipt.revisionDigest || this.db.prepare('SELECT task_id FROM task_aliases WHERE alias = ?').get(receipt.alias)?.task_id !== receipt.taskId) return fail();
    if (receipt.evidenceId !== undefined) {
      const record = this.db.prepare('SELECT task_id, sequence, operation_id FROM evidence_records WHERE evidence_id = ?').get(receipt.evidenceId);
      if (!record || record.task_id !== receipt.taskId || record.sequence !== receipt.evidenceSequence || record.operation_id !== receipt.operationId) return fail();
    }
    if (receipt.attemptId !== undefined) {
      const intent = this.db.prepare('SELECT task_id, operation_id FROM validation_intents WHERE attempt_id = ?').get(receipt.attemptId);
      if (!intent || intent.task_id !== receipt.taskId || (receipt.commandKind === 'validation.begin' && intent.operation_id !== receipt.operationId)) return fail();
      if (receipt.commandKind !== 'validation.begin') {
        const table = receipt.commandKind === 'validation.result' ? 'validation_results' : 'validation_interruptions';
        const result = this.db.prepare(`SELECT evidence_id, operation_id FROM ${table} WHERE attempt_id = ?`).get(receipt.attemptId);
        if (!result || result.evidence_id !== receipt.evidenceId || result.operation_id !== receipt.operationId) return fail();
      }
    }
    if (receipt.proofId !== undefined) {
      const proof = this.db.prepare('SELECT task_id, final_revision FROM close_proofs WHERE proof_id = ?').get(receipt.proofId);
      if (!proof || proof.task_id !== receipt.taskId || proof.final_revision !== receipt.revision) return fail();
    }
    return receipt as OperationalMutationReceipt;
  }

  protected closeInput(task: OperationalTaskState, currentSubject: ValidationSubjectSnapshot, evidence = this.evidenceForTask(task.taskId), attempts = this.attemptsForTask(task.taskId)): OperationalCloseInput {
    const ids = this.db.prepare('SELECT t.task_id, a.alias FROM tasks t JOIN task_aliases a ON a.task_id = t.task_id').all();
    if (this.identity.schemaVersion === 4) ids.push(...this.db.prepare('SELECT task_id, alias FROM legacy_capsules').all());
    const input: OperationalCloseInput = { projectId: this.identity.projectId, taskId: task.taskId, currentRevision: task.revision, lifecycle: task.lifecycle, content: task.content, evidenceFrontier: task.evidenceFrontier, evidence, attempts, currentSubject, knownTaskIds: [...new Set(ids.flatMap((row) => [String(row.task_id), String(row.alias)]))], currentTaskAliases: [task.alias] };
    if (this.identity.schemaVersion === 4) input.unresolvedReferences = legacyMetadata(this.db, task.taskId, input)?.unresolvedReferences.filter((ref) => !ref.resolved).length ?? 0;
    return input;
  }

  protected resolveAnyTaskId(selector: string): string {
    const native = this.db.prepare('SELECT task_id FROM task_aliases WHERE task_id=? OR alias=?').get(selector, selector);
    if (native) return String(native.task_id);
    const historical = this.identity.schemaVersion === 4 ? this.db.prepare('SELECT task_id FROM legacy_capsules WHERE task_id=? OR alias=?').get(selector, selector) : undefined;
    if (historical) return String(historical.task_id);
    throw new OperationalStoreError('TASK_NOT_FOUND', 'The requested task is not present in this store.');
  }

  private allSummaries(): CapsuleSummary[] {
    const summaries = this.taskIds().map((id) => this.summary(this.taskState(id)));
    if (this.identity.schemaVersion === 4) for (const row of this.db.prepare('SELECT task_id, alias, record_json FROM legacy_capsules WHERE task_id NOT IN (SELECT task_id FROM tasks)').all()) {
      const capsule = JSON.parse(String(row.record_json)).snapshot as CapsuleSummary;
      summaries.push({ identity: { id: String(row.task_id), alias: String(row.alias), kind: 'permanent' }, title: capsule.title, lifecycle: capsule.lifecycle });
    }
    return summaries.sort((a, b) => a.identity.alias.localeCompare(b.identity.alias));
  }

  protected summary(task: OperationalTaskState): CapsuleSummary {
    return { identity: { id: task.taskId, alias: task.alias, kind: 'permanent' }, title: task.content.title, lifecycle: { owner: 'lifecycle-writer', recordedStatus: task.lifecycle, rawStatus: task.lifecycle } };
  }

  protected taskIds(limit?: number): string[] {
    return (limit === undefined ? this.db.prepare('SELECT task_id FROM task_aliases ORDER BY alias').all() : this.db.prepare('SELECT task_id FROM task_aliases ORDER BY alias LIMIT ?').all(limit)).map((row) => String(row.task_id));
  }

  protected readTransaction<T>(read: () => T): T {
    let started = false;
    try {
      this.db.exec('BEGIN'); started = true;
      this.assertTransactionIntegrity();
      const result = read();
      this.db.exec('COMMIT'); started = false;
      return result;
    } catch (error) {
      if (started) this.db.exec('ROLLBACK');
      throw operationalSqliteError(error);
    }
  }

  /** Never retain a successful check across SQLite transaction boundaries. */
  protected assertTransactionIntegrity(): void {
    const meta = readOperationalMeta(this.db);
    assertOperationalIdentity(meta, { expectedProjectId: this.identity.projectId, expectedStoreId: this.identity.storeId, expectedGeneration: this.identity.generation });
    if (canonicalOperationalJson(identityFromMeta(meta)) !== canonicalOperationalJson(this.identity)) throw new OperationalStoreError('STORE_IDENTITY_MISMATCH', 'The connection identity changed; reopen through the declared store binding.');
    if (meta.schema_version === 4) validateStoredLegacyHistory(this.db, meta.project_id);
  }
}
