import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { canonicalOperationalJson, operationalDigest } from './operational-domain';
import { operationalImportRequestKey, validateOperationalImportRow, type OperationalImportReceipt } from './operational-transfer-receipt';
import { assertOperationalIdentity, openOperationalConnection, readOperationalMeta } from './sqlite-operational-reader';
import { acquireOperationalWriteAuthority, assertOperationalWriteAuthority, operationalSqliteError, OperationalStoreError } from './sqlite-operational-runtime';
import { captureOperationalTransferSnapshot, OPERATIONAL_TRANSFER_COLUMNS, transferTaskReferences, validateOperationalTransferData,
  type OperationalTransferRow, type OperationalTransferSnapshot, type OperationalTransferTable, type OperationalTransferTables } from './sqlite-operational-transfer';
import type { OperationalMutationContext, OperationalOpenOptions } from './sqlite-operational-types';
import { OPERATIONAL_HISTORY_TABLES } from './sqlite-operational-history';

const tables = Object.keys(OPERATIONAL_TRANSFER_COLUMNS) as OperationalTransferTable[];
const keys: Record<OperationalTransferTable, string[]> = {
  tasks: ['task_id'], task_aliases: ['alias'], capsule_revisions: ['task_id', 'revision'], evidence_records: ['sequence'],
  evidence_objects_refs: ['evidence_id', 'ordinal'], evidence_relations: ['source_id', 'target_id', 'kind'],
  validation_intents: ['attempt_id'], validation_results: ['attempt_id'], validation_interruptions: ['attempt_id'], close_proofs: ['proof_id'],
  operations: ['request_key'], audit_events: ['sequence'], transfer_imports: ['request_key'],
  legacy_runs: ['singleton'], legacy_sources: ['source_key'], legacy_capsules: ['task_id'], legacy_evidence: ['record_id'],
  legacy_artifact_refs: ['record_id', 'ordinal'], legacy_relations: ['source_record_id', 'target_record_id', 'kind'],
  legacy_unresolved: ['reference_id'], legacy_resolutions: ['reference_id', 'task_id', 'revision']
};
const uniqueKeys: Partial<Record<OperationalTransferTable, string[][]>> = {
  task_aliases: [['task_id']], evidence_records: [['evidence_id']], validation_intents: [['operation_id']],
  validation_results: [['evidence_id'], ['operation_id']], validation_interruptions: [['evidence_id'], ['operation_id']],
  close_proofs: [['task_id', 'final_revision'], ['operation_id']], operations: [['operation_id'], ['commit_sequence']], audit_events: [['operation_id']], transfer_imports: [['import_id']],
  legacy_runs: [['import_id']], legacy_capsules: [['alias']]
};
const rowKey = (table: OperationalTransferTable, row: OperationalTransferRow) => canonicalOperationalJson(keys[table].map((key) => row[key]));
const equal = (a: unknown, b: unknown) => canonicalOperationalJson(a) === canonicalOperationalJson(b);

export function readOperationalTransfer(dbPath: string, options: OperationalOpenOptions): OperationalTransferSnapshot {
  const connection = openOperationalConnection(dbPath, { ...options, readOnly: true });
  try {
    connection.db.exec('BEGIN');
    try { const snapshot = captureOperationalTransferSnapshot(connection.db, connection.identity); connection.db.exec('COMMIT'); return snapshot; }
    catch (error) { connection.db.exec('ROLLBACK'); throw error; }
  } finally { connection.db.close(); }
}

/** The caller's explicit task scope is never expanded to carry unselected private history. */
export function selectOperationalTransfer(source: OperationalTransferSnapshot, selectors: string[]): OperationalTransferSnapshot {
  if (!Array.isArray(selectors) || selectors.length < 1 || selectors.length > 1000 || selectors.some((id) => typeof id !== 'string')) fail('STORE_BUNDLE_SCOPE_INVALID', 'Select between 1 and 1000 explicit capsule identities.');
  const taskIds = new Set(selectors.map((selector) => {
    const alias = [...source.tables.task_aliases, ...source.tables.legacy_capsules].find((row) => row.task_id === selector || row.alias === selector);
    if (!alias) fail('TASK_NOT_FOUND', 'A selected capsule does not exist in the source store.');
    return String(alias.task_id);
  }));
  if (taskIds.size !== selectors.length) fail('STORE_BUNDLE_SCOPE_INVALID', 'The capsule selection contains repeated identities or aliases.');
  if (source.tables.legacy_capsules.some((row) => taskIds.has(String(row.task_id))) && source.tables.legacy_capsules.some((row) => !taskIds.has(String(row.task_id)))) fail('STORE_BUNDLE_SCOPE_INCOMPLETE', 'The frozen legacy import has a shared raw inventory. Select all of its historical capsules explicitly to transfer that complete private provenance.');
  const selected = scopedTransferData(source, taskIds);
  try { return validateOperationalTransferData(selected); }
  catch (error) {
    if (error instanceof OperationalStoreError && error.code === 'STORE_TRANSFER_INVALID') fail('STORE_BUNDLE_SCOPE_INCOMPLETE', 'The explicit capsule scope lacks a required historical task or evidence reference. Select its complete reference closure.');
    throw error;
  }
}

function scopedTransferData(source: OperationalTransferSnapshot, taskIds: Set<string>) {
  const t = source.tables;
  const evidenceIds = new Set(t.evidence_records.filter((row) => taskIds.has(String(row.task_id))).map((row) => row.evidence_id));
  const attemptIds = new Set(t.validation_intents.filter((row) => taskIds.has(String(row.task_id))).map((row) => row.attempt_id));
  const audit = t.audit_events.filter((row) => taskIds.has(String(row.task_id)));
  const operationIds = new Set(audit.map((row) => row.operation_id));
  const refs = t.evidence_objects_refs.filter((row) => evidenceIds.has(row.evidence_id));
  const objectIds = new Set(refs.map((row) => row.sha256));
  const history = t.legacy_capsules.some((row) => taskIds.has(String(row.task_id)));
  const selected: OperationalTransferTables = {
    tasks: t.tasks.filter((row) => taskIds.has(String(row.task_id))), task_aliases: t.task_aliases.filter((row) => taskIds.has(String(row.task_id))),
    capsule_revisions: t.capsule_revisions.filter((row) => taskIds.has(String(row.task_id))), evidence_records: t.evidence_records.filter((row) => evidenceIds.has(row.evidence_id)),
    evidence_objects_refs: refs, evidence_relations: t.evidence_relations.filter((row) => evidenceIds.has(row.source_id)),
    validation_intents: t.validation_intents.filter((row) => attemptIds.has(row.attempt_id)), validation_results: t.validation_results.filter((row) => attemptIds.has(row.attempt_id)),
    validation_interruptions: t.validation_interruptions.filter((row) => attemptIds.has(row.attempt_id)), close_proofs: t.close_proofs.filter((row) => taskIds.has(String(row.task_id))),
    operations: t.operations.filter((row) => operationIds.has(row.operation_id)), audit_events: audit,
    // Destination observations are independent of original task facts and may describe other scopes.
    transfer_imports: [],
    legacy_runs: history ? t.legacy_runs : [], legacy_sources: history ? t.legacy_sources : [], legacy_capsules: history ? t.legacy_capsules : [],
    legacy_evidence: history ? t.legacy_evidence : [], legacy_artifact_refs: history ? t.legacy_artifact_refs : [], legacy_relations: history ? t.legacy_relations : [],
    legacy_unresolved: history ? t.legacy_unresolved : [], legacy_resolutions: history ? t.legacy_resolutions.filter((row) => taskIds.has(String(row.task_id))) : []
  };
  return { ...source, tables: selected, objects: source.objects.filter((object) => objectIds.has(object.sha256)) };
}

export interface OperationalImportInput {
  context: OperationalMutationContext;
  bundleDigest: string;
  expectedCommitSequence: number;
  requestDigest: string;
  snapshot: OperationalTransferSnapshot;
}
export interface OperationalImportResult { receipt: OperationalImportReceipt; replayed: boolean }
export class OperationalImportCommitError extends OperationalStoreError {
  readonly committed = true;
  constructor(readonly receipt: OperationalImportReceipt) { super('STORE_IMPORT_COMMITTED_WITH_WARNING', 'The import committed, but completion reporting failed. Retry the same request to recover its immutable destination receipt.'); }
}

/** Import is append-only data transfer, never execution or lease authority. */
export function importOperationalTransfer(dbPath: string, options: OperationalOpenOptions, input: OperationalImportInput): OperationalImportResult {
  const incoming = validateOperationalTransferData(input.snapshot);
  const connection = openOperationalConnection(dbPath, { ...options, expectedProjectId: input.context.projectId,
    expectedStoreId: input.context.storeId, expectedGeneration: input.context.storeGeneration, readOnly: false });
  const { db, identity } = connection;
  let receipt: OperationalImportReceipt | undefined;
  let committed = false;
  let transaction = false;
  let release: (() => void) | undefined;
  try {
    assertOperationalWriteAuthority(options.assertWriteAuthority);
    if (identity.schemaVersion < 3 || incoming.identity.schemaVersion > identity.schemaVersion) fail('STORE_IMPORT_VERSION_UNSUPPORTED', 'Imports require a compatible writable schema. Restore or explicitly migrate to a new destination before importing.');
    if (incoming.identity.projectId !== identity.projectId || incoming.identity.storeId !== identity.storeId || incoming.identity.createdAt !== identity.createdAt) fail('STORE_IMPORT_ORIGIN_CONFLICT', 'Exchange accepts the same permanent project/store lineage. Independent histories require an explicit future reconciliation policy.');
    release = acquireOperationalWriteAuthority(options.acquireWriteAuthority);
    db.exec('BEGIN IMMEDIATE'); transaction = true;
    assertOperationalWriteAuthority(options.assertWriteAuthority);
    assertOperationalIdentity(readOperationalMeta(db), { expectedProjectId: identity.projectId, expectedStoreId: identity.storeId, expectedGeneration: identity.generation });
    const requestKey = operationalImportRequestKey(identity.generation, input.context.requestKey);
    const oldReceipt = db.prepare('SELECT * FROM transfer_imports WHERE request_key=?').get(requestKey) as OperationalTransferRow | undefined;
    if (oldReceipt) {
      receipt = validateOperationalImportRow(oldReceipt, identity);
      if (receipt.requestDigest !== input.requestDigest || receipt.importId !== input.context.operationId || oldReceipt.actor_id !== input.context.actorId || oldReceipt.workspace_id !== input.context.workspaceId) fail('REQUEST_PAYLOAD_CONFLICT', 'This generation-scoped import request key already belongs to a different request.');
      assertOperationalWriteAuthority(options.assertWriteAuthority);
      db.exec('COMMIT'); transaction = false; committed = true;
      return { receipt, replayed: true };
    }
    if (db.prepare('SELECT import_id FROM transfer_imports WHERE import_id=?').get(input.context.operationId)) fail('STORE_IMPORT_ID_CONFLICT', 'The import event identity is already recorded.');
    const destination = captureOperationalTransferSnapshot(db, identity);
    if (destination.commitSequence !== input.expectedCommitSequence) fail('STORE_IMPORT_FRONTIER_CONFLICT', 'The destination changed after the expected domain commit sequence was selected.');
    if (incoming.counts.pendingAttempts) fail('STORE_IMPORT_PENDING_INTENTS', 'The selected bundle includes pending execution intents. Complete or explicitly interrupt them at the origin before exchange. Import never activates source runtime.');
    const merged = mergeCompatibleTransfer(destination, incoming);
    receipt = { schemaVersion: 'hadara.store.import.operation.v1', importId: input.context.operationId, requestKey: input.context.requestKey,
      requestDigest: input.requestDigest, projectId: identity.projectId, storeId: identity.storeId, destinationGeneration: identity.generation,
      originGeneration: incoming.identity.generation, bundleDigest: input.bundleDigest, sourceLogicalDigest: incoming.logicalDigest,
      importedAt: new Date().toISOString(), tasks: transferTaskReferences(incoming), addedRows: merged.addedRows, advancedTasks: merged.advancedTasks };
    db.exec('PRAGMA defer_foreign_keys=ON');
    for (const table of tables) {
      if (identity.schemaVersion < 4 && (OPERATIONAL_HISTORY_TABLES as readonly string[]).includes(table)) continue;
      const columns = OPERATIONAL_TRANSFER_COLUMNS[table];
      const insert = db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`);
      for (const row of merged.additions[table]) insert.run(...columns.map((key) => row[key] as SQLInputValue));
    }
    for (const object of merged.objects) db.prepare('INSERT INTO evidence_objects VALUES (?, ?, ?, ?)').run(object.sha256, object.byteLength, object.bytes, 'inline-utf8');
    for (const task of merged.advances) db.prepare('UPDATE tasks SET current_revision=?,state_version=?,evidence_frontier=? WHERE task_id=?').run(task.current_revision, task.state_version, task.evidence_frontier, task.task_id);
    db.prepare('UPDATE store_meta SET commit_sequence=?,next_alias=? WHERE singleton=1').run(merged.snapshot.commitSequence, merged.snapshot.nextAlias);
    db.prepare('INSERT INTO transfer_imports VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(requestKey, receipt.importId, identity.generation, input.bundleDigest,
      input.requestDigest, input.context.actorId, input.context.workspaceId, receipt.importedAt, operationalDigest(receipt), canonicalOperationalJson(receipt));
    captureOperationalTransferSnapshot(db, identity);
    assertOperationalWriteAuthority(options.assertWriteAuthority);
    db.exec('COMMIT'); transaction = false; committed = true;
    return { receipt, replayed: false };
  } catch (error) {
    if (transaction) { try { db.exec('ROLLBACK'); } catch { /* Preserve the original failure. */ } }
    if (committed && receipt) throw new OperationalImportCommitError(receipt);
    throw operationalSqliteError(error);
  } finally {
    let failure: unknown;
    try { db.close(); } catch (error) { failure = error; }
    try { assertOperationalWriteAuthority(release); } catch (error) { failure ??= error; }
    if (failure) {
      if (committed && receipt) throw new OperationalImportCommitError(receipt);
      throw operationalSqliteError(failure);
    }
  }
}

function mergeCompatibleTransfer(destination: OperationalTransferSnapshot, incoming: OperationalTransferSnapshot) {
  const additions = Object.fromEntries(tables.map((table) => [table, []])) as unknown as OperationalTransferTables;
  const mergedTables = Object.fromEntries(tables.map((table) => [table, [...destination.tables[table]]])) as OperationalTransferTables;
  const advances: OperationalTransferRow[] = [];
  const oldTasks = new Map(destination.tables.tasks.map((task) => [task.task_id, task]));
  for (const task of incoming.tables.tasks) {
    const old = oldTasks.get(task.task_id);
    if (!old) continue;
    const origin = scopedTransferData(destination, new Set([String(task.task_id)]));
    const offered = scopedTransferData(incoming, new Set([String(task.task_id)]));
    const forward = Number(task.state_version) > Number(old.state_version);
    const behind = Number(task.state_version) < Number(old.state_version);
    if (!forward && !behind && !equal(old, task)) fail('STORE_IMPORT_DIVERGENT', 'A capsule state differs at the same state version.');
    for (const table of tables.filter((name) => name !== 'tasks' && name !== 'transfer_imports')) {
      const baseline = forward ? origin.tables[table] : offered.tables[table];
      const candidate = new Map((forward ? offered.tables[table] : origin.tables[table]).map((row) => [rowKey(table, row), row]));
      if (baseline.some((row) => !equal(row, candidate.get(rowKey(table, row))))) fail('STORE_IMPORT_DIVERGENT', 'The incoming capsule is not a verifiable immutable-history fast forward or an already retained prefix.');
    }
    if (forward) {
      if (Number(task.current_revision) < Number(old.current_revision) || Number(task.evidence_frontier) < Number(old.evidence_frontier)) fail('STORE_IMPORT_DIVERGENT', 'A forward import cannot regress a revision or evidence frontier.');
      advances.push(task);
    }
  }
  for (const table of tables) {
    const existing = new Map(destination.tables[table].map((row) => [rowKey(table, row), row]));
    const unique = (uniqueKeys[table] ?? []).map((columns) => ({ columns, rows: new Map(destination.tables[table].map((row) => [canonicalOperationalJson(columns.map((key) => row[key])), row])) }));
    for (const row of incoming.tables[table]) {
      const old = existing.get(rowKey(table, row));
      if (old) {
        if (table !== 'tasks' && !equal(row, old)) fail(table === 'task_aliases' ? 'STORE_IMPORT_ALIAS_CONFLICT' : table === 'evidence_records' || table === 'audit_events' ? 'STORE_IMPORT_SEQUENCE_CONFLICT' : 'STORE_IMPORT_IDENTITY_CONFLICT', 'An immutable key already belongs to different origin facts.');
        continue;
      }
      const collision = unique.find(({ columns, rows }) => rows.has(canonicalOperationalJson(columns.map((key) => row[key]))));
      if (collision) fail(table === 'task_aliases' ? 'STORE_IMPORT_ALIAS_CONFLICT' : collision.columns.includes('commit_sequence') ? 'STORE_IMPORT_SEQUENCE_CONFLICT' : 'STORE_IMPORT_IDENTITY_CONFLICT', 'An immutable alias, sequence or permanent identity collides with destination history.');
      additions[table].push(row); mergedTables[table].push(row);
    }
  }
  for (const task of advances) mergedTables.tasks[mergedTables.tasks.findIndex((row) => row.task_id === task.task_id)] = task;
  const oldObjects = new Set(destination.objects.map((object) => object.sha256));
  const objects = incoming.objects.filter((object) => !oldObjects.has(object.sha256));
  const snapshot = validateOperationalTransferData({ ...destination, commitSequence: Math.max(destination.commitSequence, incoming.commitSequence), nextAlias: Math.max(destination.nextAlias, incoming.nextAlias), tables: mergedTables, objects: [...destination.objects, ...objects] });
  return { snapshot, additions, advances, objects, addedRows: tables.reduce((sum, table) => sum + additions[table].length, objects.length), advancedTasks: advances.length };
}

function fail(code: string, message: string): never { throw new OperationalStoreError(code, message); }
