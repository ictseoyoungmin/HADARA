import { redactSecrets } from '../core/redaction';
import { OperationalDomainError } from '../storage/operational-domain';
import { openSelectedOperationalStore, operationalStoreAuthority } from './operational-store-selection';
import { OperationalCommitError, OperationalStoreError } from '../storage/sqlite-operational-runtime';
import type { OperationalCapsuleStore, OperationalMutationContext, OperationalMutationReceipt, OperationalStoreIdentity } from '../storage/sqlite-operational-types';
import { sha256, SqliteStoreError } from '../storage/sqlite-runtime';
import { decodeOperationalEdit, encodeOperationalEdit } from './operational-edit';
import { OPERATIONAL_DOCUMENT_MAX_BYTES, OperationalDocumentPublicationError, prepareOperationalEditDirectory,
  publishOperationalText, resolveOperationalDocumentPath, type OperationalDocumentOutput } from './operational-document-files';
import { readOperationalReadModel, type OperationalReadOptions, type OperationalStoreSelection } from './operational-read-model';
import { renderOperationalDocument, type OperationalDocumentView, type OperationalRenderedDocument } from './operational-render';
import { assertOperationalMutationContext, OperationalInputError, readOperationalRequest, readOperationalText } from './operational-store-input';
import { observeOperationalRecovery, type OperationalRecoveryObservation } from './operational-recovery-policy';

type DocumentCommand = 'store.render' | 'store.export' | 'store.edit' | 'store.apply-edit';
export interface OperationalDocumentReport {
  schemaVersion: 'hadara.store.render.v1' | 'hadara.store.export.v1' | 'hadara.store.edit.v1' | 'hadara.store.apply_edit.v1';
  command: DocumentCommand;
  ok: boolean;
  authority: 'development-only' | 'project';
  activationChanged: false;
  restoreQualified: false;
  domainWrites: boolean;
  readEffects: 'none' | 'sqlite-wal-coordination';
  dbPath: string;
  store?: OperationalStoreIdentity;
  document?: OperationalRenderedDocument;
  output?: OperationalDocumentOutput;
  edit?: { path: string; sha256: string; taskId: string; baseRevision: number; inputPreserved: true };
  receipt?: OperationalMutationReceipt;
  replayed?: boolean;
  recovery?: OperationalRecoveryObservation[];
  issues: Array<{ severity: 'error' | 'warning'; code: string; message: string }>;
}

export interface OperationalEditRequest {
  schemaVersion: 'hadara.store.edit.request.v1';
  context: OperationalMutationContext;
  editFile: string;
}

export function renderOperationalStoreReport(projectRoot: string, options: OperationalReadOptions & { view: OperationalDocumentView }): OperationalDocumentReport {
  const report = baseReport('store.render', options.dbPath);
  try {
    const read = readOperationalReadModel(projectRoot, options);
    if (read.store) report.store = read.store;
    report.readEffects = read.readEffects;
    report.issues = read.issues;
    if (!read.ok) return report;
    report.document = renderOperationalDocument(read, options.view);
    report.ok = true;
  } catch (error) { addError(report, error); }
  return report;
}

export function exportOperationalStoreReport(projectRoot: string, options: OperationalReadOptions & { view: OperationalDocumentView; output: string }): OperationalDocumentReport {
  const report = baseReport('store.export', options.dbPath);
  try {
    resolveOperationalDocumentPath(projectRoot, options.output, 'export');
    const rendered = renderOperationalStoreReport(projectRoot, options);
    if (rendered.store) report.store = rendered.store;
    report.readEffects = rendered.readEffects;
    report.issues = rendered.issues;
    if (!rendered.ok || !rendered.document) return report;
    report.document = rendered.document;
    report.output = publishOperationalText(projectRoot, options.output, rendered.document.content);
    report.ok = true;
  } catch (error) { addError(report, error); }
  return report;
}

/** Explicit draft creation only; never invokes an editor, watches files, or mutates a revision. */
export function prepareOperationalEditReport(projectRoot: string, options: OperationalStoreSelection & { taskId: string; output: string }): OperationalDocumentReport {
  const report = baseReport('store.edit', options.dbPath);
  let store: OperationalCapsuleStore | undefined;
  try {
    resolveOperationalDocumentPath(projectRoot, options.output, 'edit');
    report.readEffects = 'sqlite-wal-coordination';
    store = openSelectedOperationalStore(projectRoot, options.dbPath, { expectedProjectId: options.projectId, readOnly: true });
    report.store = store.identity;
    const read = store.readSnapshot({ kind: 'task', taskId: options.taskId });
    if (!read.snapshot && read.historical) throw new OperationalInputError('CAPSULE_NATIVE_REQUIRED', 'Historical content remains immutable. Explicitly adopt authored native content before preparing an edit draft.');
    if (!read.ok || !read.snapshot) throw new OperationalInputError('TASK_NOT_FOUND', 'The requested capsule is not present in this development store.');
    // Use original authored content. Redaction is a display policy, never an authoring mutation.
    const text = encodeOperationalEdit(store.identity, read.snapshot);
    prepareOperationalEditDirectory(projectRoot, options.output);
    report.output = publishOperationalText(projectRoot, options.output, text);
    report.edit = { path: options.output, sha256: sha256(text), taskId: read.snapshot.identity.id,
      baseRevision: read.snapshot.contentRevision.revision, inputPreserved: true };
    report.ok = true;
  } catch (error) { addError(report, error); }
  finally { closeStore(store, report); }
  return report;
}

/** Import permitted authored fields through the existing transactional CAS/idempotency owner. */
export function applyOperationalEditReport(projectRoot: string, options: { dbPath: string; requestFile: string }): OperationalDocumentReport {
  return applyOperationalEditValue(projectRoot, options.dbPath, () => readOperationalRequest(projectRoot, options.requestFile));
}

export function applyOperationalEditRequestReport(projectRoot: string, options: { dbPath: string; request: unknown }): OperationalDocumentReport {
  return applyOperationalEditValue(projectRoot, options.dbPath, () => options.request);
}

function applyOperationalEditValue(projectRoot: string, dbPath: string, requestValue: () => unknown): OperationalDocumentReport {
  const options = { dbPath };
  const report = baseReport('store.apply-edit', options.dbPath);
  let store: OperationalCapsuleStore | undefined;
  try {
    const value = requestValue();
    if (!isObject(value) || Object.keys(value).some((key) => !['schemaVersion', 'context', 'editFile'].includes(key))
      || value.schemaVersion !== 'hadara.store.edit.request.v1' || typeof value.editFile !== 'string') {
      throw new OperationalInputError('EDIT_REQUEST_INVALID', 'Use a versioned edit request containing exactly schemaVersion, context, and editFile.');
    }
    assertOperationalMutationContext(value.context);
    const request = value as unknown as OperationalEditRequest;
    resolveOperationalDocumentPath(projectRoot, request.editFile, 'edit');
    const text = readOperationalText(projectRoot, request.editFile, OPERATIONAL_DOCUMENT_MAX_BYTES);
    const edit = decodeOperationalEdit(text);
    report.edit = { path: request.editFile, sha256: sha256(text), taskId: edit.base.taskId,
      baseRevision: edit.base.revision, inputPreserved: true };
    if (edit.base.projectId !== request.context.projectId || edit.base.storeId !== request.context.storeId
      || edit.base.generation !== request.context.storeGeneration) {
      throw new OperationalInputError('EDIT_STORE_MISMATCH', 'The edit base belongs to a different project, store, or generation. Both the draft and stored state were preserved.');
    }
    report.readEffects = 'sqlite-wal-coordination';
    store = openSelectedOperationalStore(projectRoot, options.dbPath, { expectedProjectId: request.context.projectId, expectedStoreId: request.context.storeId,
      expectedGeneration: request.context.storeGeneration, workspaceId: request.context.workspaceId, readOnly: false });
    report.store = store.identity;
    // Verify against immutable history so an identical retry remains valid after a successful apply.
    const base = store.readAuthoredRevision(edit.base.taskId, edit.base.revision);
    if (base.identity.id !== edit.base.taskId || base.identity.alias !== edit.base.alias
      || base.contentRevision.digest !== edit.base.revisionDigest || base.lifecycle.recordedStatus !== edit.base.lifecycle) {
      throw new OperationalInputError('EDIT_BASE_MISMATCH', 'Immutable edit metadata does not match the stored base revision. No content was imported.');
    }
    const recovery = store.hasCommittedRequest(request.context) ? [] : observeOperationalRecovery(projectRoot, options.dbPath, store.identity, 'before-write');
    if (recovery.length) {
      report.recovery = recovery;
      report.issues.push(...recovery.flatMap(value => value.issues));
      if (recovery.some(value => !value.ok)) return report;
    }
    const result = store.mutate({ kind: 'capsule.update', taskId: edit.base.taskId, expectedRevision: edit.base.revision, content: edit.content }, request.context);
    report.receipt = result.receipt;
    report.replayed = result.replayed;
    report.domainWrites = !result.replayed;
    report.ok = true;
  } catch (error) { addError(report, error); }
  finally { closeStore(store, report); }
  return report;
}

function baseReport(command: DocumentCommand, dbPath: string): OperationalDocumentReport {
  const versions = { 'store.render': 'hadara.store.render.v1', 'store.export': 'hadara.store.export.v1',
    'store.edit': 'hadara.store.edit.v1', 'store.apply-edit': 'hadara.store.apply_edit.v1' } as const;
  return { schemaVersion: versions[command], command, ok: false, authority: operationalStoreAuthority(dbPath), activationChanged: false,
    restoreQualified: false, domainWrites: false, readEffects: 'none', dbPath: typeof dbPath === 'string' ? redactSecrets(dbPath) : '', issues: [] };
}

function addError(report: OperationalDocumentReport, error: unknown): void {
  if (error instanceof OperationalDocumentPublicationError) report.output = error.output;
  if (error instanceof OperationalCommitError) { report.receipt = error.receipt; report.domainWrites = true; }
  const known = error instanceof OperationalInputError || error instanceof OperationalStoreError
    || error instanceof OperationalDomainError || error instanceof SqliteStoreError;
  report.ok = false;
  report.issues.push({ severity: 'error', code: known ? error.code : 'DOCUMENT_OPERATION_FAILED',
    message: known ? redactSecrets(error.message).slice(0, 2048) : 'The document operation could not be completed. Stored state and submitted input were not replaced by a fallback.' });
}

function closeStore(store: OperationalCapsuleStore | undefined, report: OperationalDocumentReport): void {
  try { store?.close(); }
  catch { report.ok = false; report.issues.push({ severity: 'warning', code: 'STORE_CONNECTION_CLOSE_FAILED',
    message: 'The connection could not finish closing. Any returned receipt or completed document remains valid; no completed operation was rolled back.' }); }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
