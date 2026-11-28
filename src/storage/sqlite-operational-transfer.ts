import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { TextDecoder } from 'node:util';
import type { ValidationSubjectSnapshot } from '../evidence/validation-attempt';
import type { CapsuleLifecycleStatus } from './capsule-domain';
import { canonicalOperationalJson, operationalCheckDigest, operationalDigest, operationalRevisionDigest,
  type OperationalAttemptState, type OperationalCapsuleContent, type OperationalEvidenceRecord } from './operational-domain';
import { assertOperationalCloseEvaluation, assertOperationalContent, assertOperationalEvidenceRecord,
  canResolveOperationalEvidence, evaluateOperationalProofApplicability, qualifiesCheck } from './operational-policy';
import { assertOperationalIdentity, identityFromMeta, operationalEvidencePayloadDigest, readOperationalMeta } from './sqlite-operational-reader';
import { OperationalStoreError } from './sqlite-operational-runtime';
import { operationalImmutableTriggers, operationalSchema } from './sqlite-operational-schema';
import { OPERATIONAL_HISTORY_COLUMNS, OPERATIONAL_HISTORY_TABLES, projectHistoricalCapsule, validateStoredLegacyHistory } from './sqlite-operational-history';
import type { HistoricalCapsuleSnapshot, ImportedHistoryMetadata, OperationalCapsuleSnapshot, OperationalMutationReceipt, OperationalStoreIdentity, OperationalStoreInspection } from './sqlite-operational-types';
import type { SqliteLegacyImportInput, SqliteUnresolvedImportRef } from './sqlite-import-types';
import { identityText } from './sqlite-operational-validation';
import { sha256, sqliteDriver } from './sqlite-runtime';
import { validateOperationalImportRow } from './operational-transfer-receipt';

/** One bounded transfer is deliberately smaller than a general database dump. */
export const OPERATIONAL_TRANSFER_LIMITS = { rows: 100_000, bytes: 64 * 1024 * 1024, tasks: 1_000, objectBytes: 1024 * 1024 } as const;
export const OPERATIONAL_TRANSFER_COLUMNS = {
  tasks: ['task_id', 'current_revision', 'state_version', 'evidence_frontier'],
  task_aliases: ['alias', 'task_id'],
  capsule_revisions: ['task_id', 'revision', 'digest', 'title', 'lifecycle', 'content_json', 'recorded_at', 'operation_id'],
  evidence_records: ['sequence', 'evidence_id', 'task_id', 'payload_digest', 'record_json', 'operation_id'],
  evidence_objects_refs: ['evidence_id', 'ordinal', 'sha256', 'visibility', 'artifact_type'],
  evidence_relations: ['source_id', 'target_id', 'kind'],
  validation_intents: ['attempt_id', 'task_id', 'revision', 'check_id', 'check_label', 'definition_digest', 'argv_hash', 'timeout_ms', 'source_policy', 'started_at', 'actor_id', 'workspace_id', 'operation_id'],
  validation_results: ['attempt_id', 'evidence_id', 'operation_id'],
  validation_interruptions: ['attempt_id', 'evidence_id', 'operation_id'],
  close_proofs: ['proof_id', 'task_id', 'final_revision', 'basis_digest', 'recorded_at', 'evaluation_digest', 'evaluation_json', 'operation_id'],
  operations: ['request_key', 'operation_id', 'request_digest', 'actor_id', 'workspace_id', 'run_id', 'generation', 'commit_sequence', 'receipt_digest', 'receipt_json'],
  audit_events: ['sequence', 'operation_id', 'task_id', 'kind', 'actor_id', 'workspace_id', 'request_digest', 'recorded_at'],
  transfer_imports: ['request_key', 'import_id', 'destination_generation', 'bundle_digest', 'request_digest', 'actor_id', 'workspace_id', 'imported_at', 'receipt_digest', 'receipt_json'],
  ...OPERATIONAL_HISTORY_COLUMNS
} as const;
export type OperationalTransferTable = keyof typeof OPERATIONAL_TRANSFER_COLUMNS;
export type OperationalTransferRow = Record<string, string | number | null>;
export type OperationalTransferTables = Record<OperationalTransferTable, OperationalTransferRow[]>;
export interface OperationalTransferObject { sha256: string; byteLength: number; bytes: Uint8Array }
export interface OperationalTransferData {
  schemaVersion: 'hadara.store.transfer.snapshot.v1';
  identity: OperationalStoreIdentity;
  commitSequence: number;
  nextAlias: number;
  tables: OperationalTransferTables;
  objects: OperationalTransferObject[];
}
export interface OperationalTransferSnapshot extends OperationalTransferData {
  counts: OperationalStoreInspection['counts'];
  logicalDigest: string;
}

const tableNames = Object.keys(OPERATIONAL_TRANSFER_COLUMNS) as OperationalTransferTable[];
const revisionKinds = new Set(['capsule.create', 'capsule.adopt-legacy', 'capsule.resolve-legacy', 'capsule.update', 'capsule.handoff', 'capsule.transition', 'capsule.reopen', 'capsule.close']);
const receiptKinds = new Set([...revisionKinds, 'evidence.append', 'validation.begin', 'validation.result', 'validation.interrupt']);
const expectedSchemas = new Map<number, string>();

function corrupt(message: string): never { throw new OperationalStoreError('STORE_TRANSFER_INVALID', message); }
function limit(): never { throw new OperationalStoreError('STORE_TRANSFER_LIMIT', 'The transfer exceeds its bounded row, task, object or 64 MiB payload limit.'); }
function positive(value: unknown): value is number { return Number.isSafeInteger(value) && Number(value) > 0; }
function nonnegative(value: unknown): value is number { return Number.isSafeInteger(value) && Number(value) >= 0; }
function hash(value: unknown): value is string { return typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value); }
function timestamp(value: unknown): value is string { return typeof value === 'string' && value.length <= 64 && Number.isFinite(Date.parse(value)); }
function object(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function exact(value: Record<string, unknown>, allowed: readonly string[]): boolean { return Object.keys(value).length === allowed.length && allowed.every((key) => Object.hasOwn(value, key)); }
function grouped<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const result = new Map<string, T[]>();
  for (const row of rows) { const id = key(row); const entries = result.get(id); if (entries) entries.push(row); else result.set(id, [row]); }
  return result;
}
function canonicalParse(text: string): unknown {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return corrupt('Stored JSON is not valid JSON.'); }
  if (canonicalOperationalJson(value) !== text) corrupt('Stored JSON is not its canonical immutable representation.');
  return value;
}

/** Supplied SQLite files never get to introduce executable schema or relaxed constraints. */
export function assertOperationalTransferSchema(db: DatabaseSync): void {
  const schema = (connection: DatabaseSync) => canonicalOperationalJson(connection.prepare("SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all());
  const version = Number(db.prepare('SELECT schema_version FROM store_meta WHERE singleton=1').get()?.schema_version);
  if (version !== 2 && version !== 3 && version !== 4) corrupt('The transfer schema version is unsupported.');
  if (!expectedSchemas.has(version)) {
    const memory = new (sqliteDriver({ operational: true }).DatabaseSync)(':memory:');
    try { memory.exec(operationalSchema(version) + operationalImmutableTriggers(version)); expectedSchemas.set(version, schema(memory)); }
    finally { memory.close(); }
  }
  if (schema(db) !== expectedSchemas.get(version)) corrupt('The store schema differs from the known operational tables, indexes and immutable triggers.');
}

/** Caller owns the consistent read transaction, or passes an already sealed database. */
export function captureOperationalTransferSnapshot(db: DatabaseSync, identity: OperationalStoreIdentity): OperationalTransferSnapshot {
  assertOperationalTransferSchema(db);
  if (db.prepare('PRAGMA integrity_check').all().some((row) => Object.values(row)[0] !== 'ok') || db.prepare('PRAGMA foreign_key_check').all().length) corrupt('The transfer source failed database integrity or foreign-key checks.');
  const meta = readOperationalMeta(db);
  assertOperationalIdentity(meta, { expectedProjectId: identity.projectId, expectedStoreId: identity.storeId, expectedGeneration: identity.generation });
  if (canonicalOperationalJson(identityFromMeta(meta)) !== canonicalOperationalJson(identity)) corrupt('The selected identity does not match all source compatibility metadata.');
  let rows = 0;
  let bytes = 0;
  const tables = {} as OperationalTransferTables;
  for (const table of tableNames) {
    if (table === 'transfer_imports' && identity.schemaVersion === 2 || identity.schemaVersion < 4 && isHistoryTable(table)) { tables[table] = []; continue; }
    const count = Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n);
    rows += count;
    if (!nonnegative(count) || rows > OPERATIONAL_TRANSFER_LIMITS.rows || (table === 'tasks' && count > OPERATIONAL_TRANSFER_LIMITS.tasks)) limit();
    bytes += Number(db.prepare(`SELECT COALESCE(SUM(${OPERATIONAL_TRANSFER_COLUMNS[table].map((column) => `COALESCE(length(CAST(${column} AS BLOB)),0)`).join('+')}),0) AS n FROM ${table}`).get()?.n);
    if (!nonnegative(bytes) || bytes > OPERATIONAL_TRANSFER_LIMITS.bytes) limit();
    tables[table] = db.prepare(`SELECT ${OPERATIONAL_TRANSFER_COLUMNS[table].join(',')} FROM ${table} ORDER BY ${OPERATIONAL_TRANSFER_COLUMNS[table].join(',')}`).all() as OperationalTransferRow[];
  }
  const objectStats = db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(byte_length),0) AS bytes FROM evidence_objects').get()!;
  if (Number(objectStats.n) + rows > OPERATIONAL_TRANSFER_LIMITS.rows || Number(objectStats.bytes) > OPERATIONAL_TRANSFER_LIMITS.bytes) limit();
  const objects = db.prepare('SELECT sha256, byte_length, bytes, storage_kind FROM evidence_objects ORDER BY sha256').all().map((row) => {
    if (!(row.bytes instanceof Uint8Array) || row.storage_kind !== 'inline-utf8') return corrupt('Only complete inline UTF-8 evidence objects are transferable.');
    return { sha256: String(row.sha256), byteLength: Number(row.byte_length), bytes: new Uint8Array(row.bytes) };
  });
  return validateOperationalTransferData({ schemaVersion: 'hadara.store.transfer.snapshot.v1', identity, commitSequence: meta.commit_sequence, nextAlias: meta.next_alias, tables, objects });
}

/** Validate transport data as data; no SQL or schema text is accepted from a bundle. */
export function validateOperationalTransferData(input: OperationalTransferData): OperationalTransferSnapshot {
  if (!object(input) || input.schemaVersion !== 'hadara.store.transfer.snapshot.v1' || !object(input.identity)
    || !exact(input.identity as unknown as Record<string, unknown>, ['projectId', 'storeId', 'generation', 'schemaVersion', 'minReaderVersion', 'minWriterVersion', 'createdAt'])
    || ![input.identity.projectId, input.identity.storeId, input.identity.generation].every(identityText)
    || ![2, 3, 4].includes(input.identity.schemaVersion) || input.identity.minReaderVersion !== input.identity.schemaVersion || input.identity.minWriterVersion !== input.identity.schemaVersion
    || !timestamp(input.identity.createdAt) || !nonnegative(input.commitSequence) || !positive(input.nextAlias) || input.nextAlias > 10000
    || !object(input.tables) || !exact(input.tables, tableNames) || !Array.isArray(input.objects)) corrupt('The transfer identity, compatibility or table inventory is malformed.');
  let rowCount = input.objects.length;
  let byteCount = 0;
  for (const table of tableNames) {
    const rows = input.tables[table];
    if (!Array.isArray(rows)) corrupt('Every declared transfer table must have an explicit row array.');
    rowCount += rows.length;
    if (rowCount > OPERATIONAL_TRANSFER_LIMITS.rows) limit();
    for (const row of rows) {
      if (!object(row) || !exact(row, OPERATIONAL_TRANSFER_COLUMNS[table]) || Object.values(row).some((value) => value !== null && typeof value !== 'string' && (typeof value !== 'number' || !Number.isSafeInteger(value)))) corrupt('A transfer row has unknown, missing or unsupported values.');
      byteCount += Buffer.byteLength(canonicalOperationalJson(row));
    }
  }
  if (new Set([...input.tables.tasks, ...input.tables.legacy_capsules].map((row) => row.task_id)).size > OPERATIONAL_TRANSFER_LIMITS.tasks) limit();
  const objects = new Map<string, OperationalTransferObject>();
  for (const material of input.objects) {
    if (!object(material) || !exact(material as unknown as Record<string, unknown>, ['sha256', 'byteLength', 'bytes']) || !hash(material.sha256) || !nonnegative(material.byteLength)
      || material.byteLength > OPERATIONAL_TRANSFER_LIMITS.objectBytes || !(material.bytes instanceof Uint8Array) || material.bytes.byteLength !== material.byteLength
      || sha256(material.bytes) !== material.sha256 || objects.has(material.sha256)) corrupt('An evidence object has invalid identity, bytes, length or a duplicate entry.');
    try { new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(material.bytes); }
    catch { corrupt('An evidence object is not supported UTF-8 text.'); }
    byteCount += material.byteLength; objects.set(material.sha256, material);
  }
  if (byteCount > OPERATIONAL_TRANSFER_LIMITS.bytes) limit();
  const memory = new (sqliteDriver({ operational: true }).DatabaseSync)(':memory:', { enableForeignKeyConstraints: true });
  try {
    memory.exec(operationalSchema(input.identity.schemaVersion));
    memory.exec('BEGIN; PRAGMA defer_foreign_keys=ON;');
    try {
      memory.prepare('INSERT INTO store_meta VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(input.identity.projectId, input.identity.storeId, input.identity.generation,
        input.identity.schemaVersion, input.identity.minReaderVersion, input.identity.minWriterVersion, 'development-only', input.identity.createdAt, input.commitSequence, input.nextAlias);
      for (const table of tableNames) {
        if (table === 'transfer_imports' && input.identity.schemaVersion === 2) { if (input.tables[table].length) corrupt('Schema 2 cannot contain destination import observations.'); continue; }
        if (input.identity.schemaVersion < 4 && isHistoryTable(table)) { if (input.tables[table].length) corrupt('Older schemas cannot contain imported legacy history.'); continue; }
        const columns = OPERATIONAL_TRANSFER_COLUMNS[table];
        const statement = memory.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`);
        for (const row of input.tables[table]) statement.run(...columns.map((key) => row[key] as SQLInputValue));
      }
      for (const material of input.objects) memory.prepare('INSERT INTO evidence_objects VALUES (?, ?, ?, ?)').run(material.sha256, material.byteLength, material.bytes, 'inline-utf8');
      memory.exec('COMMIT');
    } catch { try { memory.exec('ROLLBACK'); } catch { /* Preserve the original validation failure. */ } corrupt('Transfer rows violate their typed columns, identities, uniqueness or foreign-key closure.'); }
    validateFacts(input, memory, objects);
  } finally { memory.close(); }
  const t = input.tables;
  const terminal = new Set([...t.validation_results, ...t.validation_interruptions].map((row) => row.attempt_id));
  const counts: OperationalStoreInspection['counts'] = { tasks: new Set([...t.tasks, ...t.legacy_capsules].map((row) => row.task_id)).size, revisions: t.capsule_revisions.length + t.legacy_capsules.length, evidence: t.evidence_records.length + t.legacy_evidence.length,
    objects: objects.size, attempts: t.validation_intents.length, pendingAttempts: t.validation_intents.filter((row) => !terminal.has(row.attempt_id)).length,
    proofs: t.close_proofs.length, operations: t.operations.length, auditEvents: t.audit_events.length };
  const data = { schemaVersion: input.schemaVersion, identity: { ...input.identity }, commitSequence: input.commitSequence, nextAlias: input.nextAlias,
    tables: Object.fromEntries(tableNames.map((table) => [table, [...t[table]].sort((a, b) => canonicalOperationalJson(a) < canonicalOperationalJson(b) ? -1 : canonicalOperationalJson(a) > canonicalOperationalJson(b) ? 1 : 0)])) as OperationalTransferTables,
    objects: [...objects.values()].sort((a, b) => a.sha256 < b.sha256 ? -1 : a.sha256 > b.sha256 ? 1 : 0) };
  const digestTables = Object.fromEntries(Object.entries(data.tables).filter(([name]) => input.identity.schemaVersion >= 4 || !isHistoryTable(name)));
  return { ...data, counts, logicalDigest: operationalDigest({ ...data, tables: digestTables, objects: data.objects.map(({ sha256, byteLength }) => ({ sha256, byteLength })) }) };
}

function validateFacts(input: OperationalTransferData, db: DatabaseSync, objects: Map<string, OperationalTransferObject>): void {
  const t = input.tables;
  if (input.identity.schemaVersion === 4) validateStoredLegacyHistory(db, input.identity.projectId);
  for (const row of t.operations) validateReceipt(input, row, db);
  const evidence = new Map<string, OperationalEvidenceRecord>();
  const evidenceRowsById = new Map(t.evidence_records.map((row) => [String(row.evidence_id), row]));
  const refsByEvidence = grouped(t.evidence_objects_refs, (row) => String(row.evidence_id));
  const relationsBySource = grouped(t.evidence_relations, (row) => String(row.source_id));
  const revisionsByTask = grouped(t.capsule_revisions, (row) => String(row.task_id));
  const intentsByTask = grouped(t.validation_intents, (row) => String(row.task_id));
  const intentsById = new Map(t.validation_intents.map((row) => [String(row.attempt_id), row]));
  const operationsById = new Map(t.operations.map((row) => [row.operation_id, row]));
  const receiptsById = new Map(t.operations.map((row) => [row.operation_id, canonicalParse(String(row.receipt_json)) as OperationalMutationReceipt]));
  const resultsByEvidence = new Map(t.validation_results.map((row) => [row.evidence_id, row]));
  const resultsByAttempt = new Map(t.validation_results.map((row) => [String(row.attempt_id), row]));
  const interruptionsByAttempt = new Map(t.validation_interruptions.map((row) => [String(row.attempt_id), row]));
  const attemptsByTask = new Map([...intentsByTask].map(([taskId, rows]) => [taskId, attemptsFromRows(rows, taskId, resultsByAttempt, interruptionsByAttempt)]));
  for (const row of t.evidence_records) {
    const parsed = canonicalParse(String(row.record_json)); assertOperationalEvidenceRecord(parsed);
    const { payloadDigest, ...facts } = parsed;
    if (parsed.id !== row.evidence_id || parsed.taskId !== row.task_id || parsed.sequence !== row.sequence || payloadDigest !== row.payload_digest || operationalEvidencePayloadDigest(facts) !== payloadDigest) corrupt('An evidence payload does not match its immutable row identity and digest.');
    const refs = (refsByEvidence.get(parsed.id) ?? []).sort((a, b) => Number(a.ordinal) - Number(b.ordinal));
    if (refs.length !== parsed.artifacts.length) corrupt('Evidence object reference closure is incomplete.');
    refs.forEach((ref, index) => {
      const expected = parsed.artifacts[index]; const material = objects.get(String(ref.sha256));
      if (!material || ref.ordinal !== index + 1 || expected.reference !== `${parsed.id}:artifact:${index + 1}` || expected.sha256 !== ref.sha256
        || expected.byteLength !== material.byteLength || expected.visibility !== ref.visibility || expected.artifactType !== ref.artifact_type) corrupt('An object link disagrees with its original evidence reference.');
      expected.availability = 'verified';
    });
    for (const kind of ['resolves', 'supersedes'] as const) {
      const actual = (relationsBySource.get(parsed.id) ?? []).filter((ref) => ref.kind === kind).map((ref) => ref.target_id).sort();
      if (canonicalOperationalJson(actual) !== canonicalOperationalJson([...parsed[kind]].sort())) corrupt('Evidence relation rows disagree with their immutable payload.');
    }
    evidence.set(parsed.id, parsed);
  }
  const evidenceByTask = grouped([...evidence.values()], (record) => record.taskId);
  if (new Set(t.evidence_objects_refs.map((row) => row.sha256)).size !== objects.size) corrupt('A transfer includes unreferenced object bytes.');
  const contents = new Map<string, OperationalCapsuleContent>();
  const taskIds = new Set(t.tasks.map((row) => String(row.task_id)));
  const aliases = new Map(t.task_aliases.map((row) => [String(row.alias), String(row.task_id)]));
  if (aliases.size !== taskIds.size || [...aliases.keys()].some((alias) => !/^T-\d{4}$/.test(alias)) || input.nextAlias <= Math.max(0, ...[...aliases.keys(), ...t.legacy_capsules.map((row) => String(row.alias))].map((alias) => Number(alias.slice(2))))) corrupt('Task aliases or their allocation frontier are invalid.');
  for (const row of t.legacy_capsules) { taskIds.add(String(row.task_id)); aliases.set(String(row.alias), String(row.task_id)); }
  for (const row of t.capsule_revisions) {
    const parsed = canonicalParse(String(row.content_json)); assertOperationalContent(parsed);
    if (parsed.title !== row.title || !timestamp(row.recorded_at) || operationalRevisionDigest(parsed, row.lifecycle as CapsuleLifecycleStatus) !== row.digest) corrupt('An authored revision does not match its original content digest.');
    const refs = [...parsed.acceptance.flatMap((item) => item.evidenceRefs), ...parsed.validationChecks.flatMap((item) => item.evidenceRefs),
      ...parsed.risks.flatMap((item) => item.evidenceRefs), ...parsed.handoff.flatMap((item) => item.resolutionRefs)];
    if (refs.some((ref) => evidence.get(ref)?.taskId !== row.task_id)) corrupt('Authored evidence references do not close over this capsule.');
    const decisions = new Set((parsed.decisions ?? []).map((item) => item.id)); const risks = new Set(parsed.risks.map((item) => item.id));
    if ([...parsed.acceptance.flatMap((item) => item.decisionRefs), ...parsed.risks.flatMap((item) => item.decisionRefs)].some((ref) => !decisions.has(ref))
      || parsed.acceptance.some((item) => item.riskRefs.some((ref) => !risks.has(ref)))
      || parsed.acceptance.some((item) => item.followUpRefs.some((ref) => !taskIds.has(ref) && !aliases.has(ref)))) corrupt('Authored decision, risk or follow-up closure is incomplete.');
    contents.set(`${row.task_id}@${row.revision}`, parsed);
  }
  for (const task of t.tasks) {
    const revisions = (revisionsByTask.get(String(task.task_id)) ?? []).sort((a, b) => Number(a.revision) - Number(b.revision));
    const adopted = t.legacy_capsules.some((row) => row.task_id === task.task_id);
    const first = adopted ? 2 : 1;
    if (revisions.length !== Number(task.current_revision) - first + 1 || revisions.some((row, index) => row.revision !== index + first)) corrupt('A capsule revision chain is incomplete or its current pointer diverges.');
    const records = evidenceByTask.get(String(task.task_id)) ?? [];
    if (task.evidence_frontier !== Math.max(0, ...records.map((record) => record.sequence))
      || task.state_version !== Number(task.current_revision) + records.length + (intentsByTask.get(String(task.task_id)) ?? []).length) corrupt('The task state or evidence frontier does not match its recorded history.');
  }
  for (const intent of t.validation_intents) {
    const content = contents.get(`${intent.task_id}@${intent.revision}`)!;
    const check = content.validationChecks.find((item) => item.id === intent.check_id);
    if (!check || check.label !== intent.check_label || check.argvHash !== intent.argv_hash || operationalCheckDigest(check) !== intent.definition_digest
      || !timestamp(intent.started_at) || !identityText(intent.actor_id) || !identityText(intent.workspace_id) || !positive(intent.timeout_ms) || Number(intent.timeout_ms) > 86_400_000) corrupt('A validation intent differs from its historical check definition.');
    const operation = operationsById.get(intent.operation_id)!; const receipt = receiptsById.get(intent.operation_id)!;
    if (receipt.commandKind !== 'validation.begin' || receipt.attemptId !== intent.attempt_id || receipt.taskId !== intent.task_id || receipt.revision !== intent.revision
      || receipt.committedAt !== intent.started_at || operation.actor_id !== intent.actor_id || operation.workspace_id !== intent.workspace_id) corrupt('A validation intent lacks its exact begin operation and actor/workspace provenance.');
  }
  for (const table of ['validation_results', 'validation_interruptions'] as const) for (const row of t[table]) {
    const record = evidence.get(String(row.evidence_id))!; const intent = intentsById.get(String(row.attempt_id))!;
    const receipt = receiptsById.get(row.operation_id)!;
    if (receipt.commandKind !== (table === 'validation_results' ? 'validation.result' : 'validation.interrupt') || receipt.attemptId !== row.attempt_id
      || receipt.evidenceId !== row.evidence_id || receipt.taskId !== intent.task_id) corrupt('A validation observation is not owned by the matching result or interruption operation.');
    if (record.taskId !== intent.task_id || record.attemptId !== intent.attempt_id || record.checkId !== intent.check_id || record.definitionDigest !== intent.definition_digest) corrupt('A validation observation does not belong to its durable intent.');
    if (table === 'validation_results') {
      if (record.provenance !== 'executed' || record.validation?.argvHash !== intent.argv_hash || record.validation.check !== intent.check_label
        || record.validation.subject.before.policy !== intent.source_policy || Date.parse(record.validation.observedAt) < Date.parse(String(intent.started_at))) corrupt('An executed result lacks matching historical execution provenance.');
    } else if (record.provenance !== 'asserted' || record.outcome !== 'unknown' || record.validation) corrupt('An interruption record cannot claim execution success.');
  }
  for (const record of evidence.values()) {
    const attempts = attemptsByTask.get(record.taskId) ?? [];
    const owner = evidenceRowsById.get(record.id)!;
    const receipt = receiptsById.get(owner.operation_id)!;
    if (record.recordedAt !== receipt.committedAt || !['evidence.append', 'validation.result', 'validation.interrupt'].includes(receipt.commandKind)
      || (receipt.commandKind === 'evidence.append' && record.provenance !== 'asserted')
      || (record.provenance === 'executed' && receipt.commandKind !== 'validation.result')) corrupt('An evidence observation is inconsistent with its recorded owner operation or provenance.');
    if (receipt.commandKind === 'evidence.append') {
      if (record.validation) {
        const check = contents.get(`${record.taskId}@${receipt.revision}`)!.validationChecks.find((item) => item.id === record.checkId);
        if (!check || record.definitionDigest !== operationalCheckDigest(check) || record.validation.argvHash !== check.argvHash || record.validation.check !== check.label
          || record.validation.provenance.executor !== 'direct-result' || record.validation.observedAt !== receipt.committedAt || record.validation.completedAt !== receipt.committedAt
          || intentsById.has(record.attemptId!)) corrupt('An asserted check observation must retain direct-result metadata without borrowing execution intent authority.');
      } else if (record.attemptId !== undefined || record.checkId !== undefined) corrupt('An ordinary asserted note cannot acquire an execution or check identity without the matching assertion metadata.');
    }
    if (record.provenance === 'executed' && resultsByEvidence.get(record.id)?.attempt_id !== record.attemptId) corrupt('Executed evidence lacks a durable result binding.');
    if ([...record.resolves, ...record.supersedes].some((ref) => !evidence.has(ref) || !canResolveOperationalEvidence(record, evidence.get(ref)!, attempts))) corrupt('An evidence relation does not preserve source, append order or execution provenance.');
  }
  for (const row of t.close_proofs) {
    const evaluation = canonicalParse(String(row.evaluation_json));
    assertOperationalCloseEvaluation(evaluation, { projectId: input.identity.projectId, taskId: String(row.task_id), evidence: evidenceByTask.get(String(row.task_id)) ?? [] });
    const revision = (revisionsByTask.get(String(row.task_id)) ?? []).find((item) => item.revision === row.final_revision);
    if (!evaluation.ok || evaluation.finalRevision !== row.final_revision || revision?.lifecycle !== 'Done' || evaluation.finalRevisionDigest !== revision.digest
      || evaluation.basisDigest !== row.basis_digest || operationalDigest(evaluation) !== row.evaluation_digest || !timestamp(row.recorded_at)) corrupt('A close proof does not agree with its original completed revision.');
    const receipt = receiptsById.get(row.operation_id)!;
    if (receipt.commandKind !== 'capsule.close' || receipt.proofId !== row.proof_id || receipt.taskId !== row.task_id || receipt.revision !== row.final_revision
      || receipt.committedAt !== row.recorded_at) corrupt('A close proof lacks its exact close operation provenance.');
  }
  if (t.audit_events.length !== t.operations.length || input.commitSequence < Math.max(0, ...t.operations.map((row) => Number(row.commit_sequence)))) corrupt('Operation and audit closure or the commit frontier is incomplete.');
  for (const row of t.transfer_imports) {
    const receipt = validateOperationalImportRow(row, input.identity);
    for (const task of receipt.tasks) {
      const historical = input.identity.schemaVersion === 4 && task.revision === 1 ? db.prepare('SELECT task_id, digest FROM legacy_capsules WHERE alias=?').get(task.alias) : undefined;
      if (historical ? historical.task_id !== task.taskId || historical.digest !== task.revisionDigest : db.prepare('SELECT task_id FROM task_aliases WHERE alias=?').get(task.alias)?.task_id !== task.taskId
        || db.prepare('SELECT digest FROM capsule_revisions WHERE task_id=? AND revision=?').get(task.taskId, task.revision)?.digest !== task.revisionDigest) corrupt('A destination import observation lacks its preserved task and revision facts.');
    }
  }
  for (const row of t.capsule_revisions) {
    const receipt = receiptsById.get(row.operation_id)!;
    if (!revisionKinds.has(receipt.commandKind) || receipt.taskId !== row.task_id || receipt.revision !== row.revision || receipt.revisionDigest !== row.digest
      || receipt.committedAt !== row.recorded_at || (row.revision === 1) !== (receipt.commandKind === 'capsule.create')
      || (row.revision === 2 && t.legacy_capsules.some((item) => item.task_id === row.task_id)) !== (receipt.commandKind === 'capsule.adopt-legacy')) corrupt('An authored revision does not belong to its recorded operation.');
  }
  for (const row of t.legacy_capsules) {
    const nativeAlias = t.task_aliases.find((item) => item.alias === row.alias || item.task_id === row.task_id);
    if (nativeAlias && (nativeAlias.alias !== row.alias || nativeAlias.task_id !== row.task_id)) corrupt('A native alias conflicts with retained historical identity.');
  }
  for (const row of t.legacy_resolutions) {
    const unresolved = t.legacy_unresolved.find((item) => item.reference_id === row.reference_id);
    const receipt = receiptsById.get(row.operation_id);
    const refs = canonicalParse(String(row.evidence_json));
    if (!unresolved || unresolved.task_id !== null && unresolved.task_id !== row.task_id || !receipt || receipt.commandKind !== 'capsule.resolve-legacy'
      || receipt.taskId !== row.task_id || receipt.revision !== row.revision || typeof row.reason !== 'string' || !row.reason.trim() || Buffer.byteLength(row.reason) > 65536
      || !Array.isArray(refs) || !refs.length || new Set(refs).size !== refs.length || refs.some((id) => typeof id !== 'string' || evidence.get(id)?.taskId !== row.task_id
        || evidence.get(id)?.provenance !== 'executed' || evidence.get(id)?.outcome !== 'passed' || evidence.get(id)!.sequence > Number(t.tasks.find((task) => task.task_id === row.task_id)?.evidence_frontier))) corrupt('An imported-reference resolution lacks its native revision, operation or successful execution evidence.');
    const content = contents.get(`${row.task_id}@${row.revision}`)!;
    for (const id of refs as string[]) {
      const record = evidence.get(id)!;
      const check = content.validationChecks.find((item) => item.id === record.checkId);
      const evidenceOwner = receiptsById.get(evidenceRowsById.get(id)!.operation_id)!;
      if (!check || evidenceOwner.commitSequence >= receipt.commitSequence || !record.validation || !qualifiesCheck(record, check, {
        projectId: input.identity.projectId, taskId: String(row.task_id), currentRevision: Number(row.revision), lifecycle: 'In Progress', content,
        evidenceFrontier: record.sequence, evidence: evidenceByTask.get(String(row.task_id)) ?? [], attempts: attemptsByTask.get(String(row.task_id)) ?? [],
        knownTaskIds: [...taskIds], currentSubject: record.validation.subject.after
      }, () => undefined)) corrupt('A legacy resolution is not bound to earlier executed evidence for its authored check definition.');
    }
  }
  for (const receipt of receiptsById.values()) if (receipt.commandKind === 'capsule.resolve-legacy' && !t.legacy_resolutions.some((row) => row.operation_id === receipt.operationId)) corrupt('A legacy-resolution operation has no retained resolution facts.');
}

function isHistoryTable(name: string): boolean { return (OPERATIONAL_HISTORY_TABLES as readonly string[]).includes(name); }

export function transferTaskReferences(input: OperationalTransferData): Array<{ taskId: string; alias: string; revision: number; revisionDigest: string; evidenceFrontier: number }> {
  const native = input.tables.tasks.map((task) => {
    const alias = input.tables.task_aliases.find((row) => row.task_id === task.task_id)!;
    const revision = input.tables.capsule_revisions.find((row) => row.task_id === task.task_id && row.revision === task.current_revision)!;
    return { taskId: String(task.task_id), alias: String(alias.alias), revision: Number(task.current_revision), revisionDigest: String(revision.digest), evidenceFrontier: Number(task.evidence_frontier) };
  });
  for (const task of input.tables.legacy_capsules) if (!native.some((row) => row.taskId === task.task_id)) native.push({ taskId: String(task.task_id), alias: String(task.alias), revision: 1, revisionDigest: String(task.digest), evidenceFrontier: 0 });
  return native.sort((a, b) => a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0);
}

export function transferHistoricalCapsuleSnapshot(input: OperationalTransferData, taskId: string, includePrivate = false): HistoricalCapsuleSnapshot | undefined {
  const row = input.tables.legacy_capsules.find((item) => item.task_id === taskId || item.alias === taskId);
  if (!row) return undefined;
  const metadata = JSON.parse(String(input.tables.legacy_runs[0].metadata_json)).input as SqliteLegacyImportInput;
  const importedHistory: ImportedHistoryMetadata = { importId: metadata.importId, parserVersion: metadata.parserVersion, importedAt: metadata.importedAt, historicalProof: 'not-reverified',
    unresolvedReferences: input.tables.legacy_unresolved.filter((ref) => ref.task_id === row.task_id || ref.task_id === null).map((ref) => ({ ...(JSON.parse(String(ref.record_json)) as SqliteUnresolvedImportRef),
      id: String(ref.reference_id), resolved: input.tables.legacy_resolutions.some((resolution) => resolution.reference_id === ref.reference_id && resolution.task_id === row.task_id) })) };
  const records = input.tables.legacy_evidence.filter((item) => item.task_id === row.task_id).map((item) => JSON.parse(String(item.record_json)) as SqliteLegacyImportInput['evidence'][number]);
  const recordIds = new Set(records.map((item) => item.recordId));
  const refs = input.tables.legacy_artifact_refs.filter((item) => recordIds.has(String(item.record_id))).map((item) => JSON.parse(String(item.record_json)) as SqliteLegacyImportInput['artifactRefs'][number]);
  return projectHistoricalCapsule(JSON.parse(String(row.record_json)), String(row.digest), records, refs, importedHistory, includePrivate);
}

function validateReceipt(input: OperationalTransferData, row: OperationalTransferRow, db: DatabaseSync): void {
  const value = canonicalParse(String(row.receipt_json));
  const fields = ['schemaVersion', 'operationId', 'requestKey', 'requestDigest', 'commandKind', 'projectId', 'storeId', 'generation', 'commitSequence', 'committedAt', 'taskId', 'alias', 'revision', 'revisionDigest', 'evidenceId', 'evidenceSequence', 'attemptId', 'proofId'];
  if (!object(value) || Object.keys(value).some((key) => !fields.includes(key)) || value.schemaVersion !== 'hadara.store.operation.v1' || !receiptKinds.has(String(value.commandKind))
    || !['operationId', 'requestKey', 'projectId', 'storeId', 'generation', 'taskId'].every((key) => identityText(value[key]))
    || !hash(value.requestDigest) || !hash(value.revisionDigest) || !/^T-\d{4}$/.test(String(value.alias)) || !positive(value.revision) || !positive(value.commitSequence)
    || !timestamp(value.committedAt) || ['evidenceId', 'attemptId', 'proofId'].some((key) => value[key] !== undefined && !identityText(value[key]))
    || (value.evidenceId === undefined) !== (value.evidenceSequence === undefined) || (value.evidenceSequence !== undefined && !positive(value.evidenceSequence))) corrupt('An operation receipt is malformed.');
  const receipt = value as unknown as OperationalMutationReceipt;
  // Old generations are immutable provenance after a restore. Writer replay checks remain separate.
  if (receipt.projectId !== input.identity.projectId || receipt.storeId !== input.identity.storeId || receipt.operationId !== row.operation_id || receipt.requestKey !== row.request_key
    || receipt.requestDigest !== row.request_digest || receipt.generation !== row.generation || receipt.commitSequence !== row.commit_sequence || operationalDigest(receipt) !== row.receipt_digest
    || !identityText(row.actor_id) || !identityText(row.workspace_id) || (row.run_id !== null && !identityText(row.run_id))) corrupt('An operation receipt differs from its original origin, identity or digest.');
  const audit = db.prepare('SELECT * FROM audit_events WHERE operation_id=?').get(receipt.operationId)!;
  const revision = db.prepare('SELECT digest FROM capsule_revisions WHERE task_id=? AND revision=?').get(receipt.taskId, receipt.revision);
  if (!audit || audit.sequence !== receipt.commitSequence || audit.task_id !== receipt.taskId || audit.kind !== receipt.commandKind || audit.actor_id !== row.actor_id
    || audit.workspace_id !== row.workspace_id || audit.request_digest !== receipt.requestDigest || audit.recorded_at !== receipt.committedAt || revision?.digest !== receipt.revisionDigest
    || db.prepare('SELECT task_id FROM task_aliases WHERE alias=?').get(receipt.alias)?.task_id !== receipt.taskId) corrupt('An operation receipt is missing its exact audit, alias or revision facts.');
  const expectsEvidence = ['evidence.append', 'validation.interrupt', 'validation.result'].includes(receipt.commandKind);
  const expectsAttempt = ['validation.begin', 'validation.interrupt', 'validation.result'].includes(receipt.commandKind);
  if ((receipt.evidenceId !== undefined) !== expectsEvidence || (receipt.attemptId !== undefined) !== expectsAttempt || (receipt.proofId !== undefined) !== (receipt.commandKind === 'capsule.close')) corrupt('An operation receipt carries the wrong result facts.');
  if (receipt.evidenceId) {
    const record = db.prepare('SELECT task_id, sequence, operation_id FROM evidence_records WHERE evidence_id=?').get(receipt.evidenceId);
    if (!record || record.task_id !== receipt.taskId || record.sequence !== receipt.evidenceSequence || record.operation_id !== receipt.operationId) corrupt('An evidence receipt is not bound to its recorded observation.');
  }
  if (receipt.attemptId) {
    const intent = db.prepare('SELECT task_id, operation_id FROM validation_intents WHERE attempt_id=?').get(receipt.attemptId);
    if (!intent || intent.task_id !== receipt.taskId || (receipt.commandKind === 'validation.begin' && intent.operation_id !== receipt.operationId)) corrupt('A validation receipt lacks its original intent.');
    if (receipt.commandKind !== 'validation.begin') {
      const table = receipt.commandKind === 'validation.result' ? 'validation_results' : 'validation_interruptions';
      const result = db.prepare(`SELECT evidence_id, operation_id FROM ${table} WHERE attempt_id=?`).get(receipt.attemptId);
      if (!result || result.evidence_id !== receipt.evidenceId || result.operation_id !== receipt.operationId) corrupt('A validation receipt lacks its exact result binding.');
    }
  }
  if (receipt.proofId) {
    const proof = db.prepare('SELECT task_id, final_revision FROM close_proofs WHERE proof_id=?').get(receipt.proofId);
    if (!proof || proof.task_id !== receipt.taskId || proof.final_revision !== receipt.revision) corrupt('A close receipt does not identify its exact proof.');
  }
}

export function transferAttempts(input: OperationalTransferData, taskId: string): OperationalAttemptState[] {
  return attemptsFromRows(input.tables.validation_intents.filter((row) => row.task_id === taskId), taskId,
    new Map(input.tables.validation_results.map((row) => [String(row.attempt_id), row])), new Map(input.tables.validation_interruptions.map((row) => [String(row.attempt_id), row])));
}

function attemptsFromRows(rows: OperationalTransferRow[], taskId: string, results: Map<string, OperationalTransferRow>, interruptions: Map<string, OperationalTransferRow>): OperationalAttemptState[] {
  return rows.map((row) => {
    const result = results.get(String(row.attempt_id));
    const interruption = interruptions.get(String(row.attempt_id));
    return { id: String(row.attempt_id), taskId, checkId: String(row.check_id), definitionDigest: String(row.definition_digest), argvHash: String(row.argv_hash),
      state: result ? 'completed' : interruption ? 'interrupted' : 'pending',
      ...(result || interruption ? { evidenceId: String((result ?? interruption)!.evidence_id) } : {}),
      ...(interruption ? { interruptionEvidenceId: String(interruption.evidence_id) } : {}) };
  });
}

/** A validated raw snapshot can be reviewed against a separately captured source subject. */
export function transferCapsuleSnapshot(input: OperationalTransferSnapshot, taskId: string, currentSubject?: ValidationSubjectSnapshot): OperationalCapsuleSnapshot {
  const alias = input.tables.task_aliases.find((row) => row.task_id === taskId || row.alias === taskId);
  if (!alias) throw new OperationalStoreError('TASK_NOT_FOUND', 'The requested capsule is not included in this transfer.');
  const task = input.tables.tasks.find((row) => row.task_id === alias.task_id)!;
  const revision = input.tables.capsule_revisions.find((row) => row.task_id === task.task_id && row.revision === task.current_revision)!;
  const content = JSON.parse(String(revision.content_json)) as OperationalCapsuleContent;
  const evidence = input.tables.evidence_records.filter((row) => row.task_id === task.task_id).map((row) => JSON.parse(String(row.record_json)) as OperationalEvidenceRecord).sort((a, b) => a.sequence - b.sequence);
  evidence.forEach((record) => record.artifacts.forEach((artifact) => { artifact.availability = 'verified'; }));
  const attempts = transferAttempts(input, String(task.task_id));
  const row = input.tables.close_proofs.filter((item) => item.task_id === task.task_id).sort((a, b) => Number(b.final_revision) - Number(a.final_revision))[0];
  const proof = row ? { id: String(row.proof_id), taskId: String(task.task_id), finalRevision: Number(row.final_revision), recordedAt: String(row.recorded_at), verdict: 'closed-valid' as const, evaluation: JSON.parse(String(row.evaluation_json)) } : undefined;
  const importedHistory = transferHistoricalCapsuleSnapshot(input, String(task.task_id), true)?.importedHistory;
  const closeInput = currentSubject ? { projectId: input.identity.projectId, taskId: String(task.task_id),
    currentRevision: Number(task.current_revision), lifecycle: revision.lifecycle as CapsuleLifecycleStatus, content, evidenceFrontier: Number(task.evidence_frontier), evidence, attempts, currentSubject,
    knownTaskIds: [...new Set([...input.tables.task_aliases, ...input.tables.legacy_capsules].flatMap((item) => [String(item.task_id), String(item.alias)]))], currentTaskAliases: [String(alias.alias)], unresolvedReferences: 0 } : undefined;
  if (importedHistory && closeInput) {
    for (const ref of importedHistory.unresolvedReferences) {
      const resolution = input.tables.legacy_resolutions.filter((item) => item.reference_id === ref.id && item.task_id === task.task_id).sort((a, b) => Number(b.revision) - Number(a.revision))[0];
      const ids = resolution ? JSON.parse(String(resolution.evidence_json)) as string[] : [];
      ref.resolved = Boolean(resolution) && ids.length > 0 && ids.every((id) => {
        const record = evidence.find((item) => item.id === id); const check = content.validationChecks.find((item) => item.id === record?.checkId);
        return record?.provenance === 'executed' && !!check && qualifiesCheck(record, check, closeInput, () => undefined);
      });
    }
    closeInput.unresolvedReferences = importedHistory.unresolvedReferences.filter((ref) => !ref.resolved).length;
  }
  const applicability = !proof ? 'not-evaluated' : closeInput ? evaluateOperationalProofApplicability(proof.evaluation, closeInput) : proof.finalRevision === task.current_revision ? 'not-evaluated' : 'stale';
  return { identity: { id: String(task.task_id), alias: String(alias.alias), kind: 'permanent' }, title: content.title,
    lifecycle: { owner: 'lifecycle-writer', recordedStatus: revision.lifecycle as CapsuleLifecycleStatus, rawStatus: String(revision.lifecycle) },
    contentRevision: { kind: 'stored-revision', revision: Number(task.current_revision), digest: String(revision.digest), scope: 'capsule-revision', persisted: true },
    content, evidenceFrontier: Number(task.evidence_frontier), evidence, evidenceVisibility: 'including-private', attempts,
    ...(proof ? { proof } : {}), proofApplicability: applicability, ...(importedHistory ? { importedHistory } : {}) };
}
