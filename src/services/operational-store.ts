import { redactSecrets } from '../core/redaction';
import { readOperationalReadModel } from './operational-read-model';
import { VALIDATION_OPERATIONAL_SOURCE_POLICY } from '../evidence/validation-attempt';
import { OperationalDomainError, type OperationalEvidenceRecord } from '../storage/operational-domain';
import { createOperationalSqliteStore, OperationalCloseBlockedError } from '../storage/sqlite-operational-store';
import { openSelectedOperationalStore, operationalStoreAuthority, resolveSelectedOperationalStore } from './operational-store-selection';
import { OperationalCommitError, OperationalPublicationError, OperationalStoreError } from '../storage/sqlite-operational-runtime';
import { SqliteStoreError } from '../storage/sqlite-runtime';
import type { HistoricalCapsuleSnapshot, OperationalBeginValidationCommand, OperationalCapsuleSnapshot, OperationalCapsuleStore, OperationalMutationCommand, OperationalMutationContext, OperationalMutationReceipt, OperationalStoreIdentity, OperationalStoreInspection, OperationalValidationIntent } from '../storage/sqlite-operational-types';
import { assertOperationalMutationContext, assertOperationalProjectIdentity, OperationalInputError, prepareOperationalStoreDirectory, readOperationalRequest, resolveOperationalTarget } from './operational-store-input';
import { argvReportFields, executeValidationObservation, ValidationExecutionInputError, type ValidationObservation } from './validation-execution';
import { captureValidationSubject } from './validation-subject';
import { observeOperationalRecovery, type OperationalRecoveryObservation } from './operational-recovery-policy';

export interface OperationalRequest {
  schemaVersion: 'hadara.store.request.v1';
  context: OperationalMutationContext;
  command: OperationalMutationCommand | OperationalBeginValidationCommand;
}

export interface OperationalStoreReport {
  schemaVersion: 'hadara.store.development.v1';
  command: 'store.create' | 'store.write' | 'store.read' | 'store.validate';
  ok: boolean;
  authority: 'development-only' | 'project';
  activationChanged: false;
  restoreQualified: false;
  domainWrites: boolean;
  readEffects: 'none' | 'sqlite-wal-coordination';
  dbPath: string;
  store?: OperationalStoreIdentity;
  receipt?: OperationalMutationReceipt;
  resultReceipt?: OperationalMutationReceipt;
  replayed?: boolean;
  recovery?: OperationalRecoveryObservation[];
  inspection?: OperationalStoreInspection;
  snapshot?: OperationalCapsuleSnapshot;
  historical?: HistoricalCapsuleSnapshot;
  validation?: {
    attemptId: string;
    state: 'pending' | 'interrupted' | 'completed' | 'result-unrecorded';
    commandExecuted: boolean;
    status?: 'Passed' | 'Failed' | 'Blocked';
    evidenceId?: string;
    observation?: ValidationObservation;
  };
  issues: Array<{ severity: 'error' | 'warning'; code: string; message: string }>;
}

interface StoreSelection { dbPath: string; projectId: string }
interface StoreRequestSelection { dbPath: string; requestFile: string }

const PUBLIC_MUTATIONS = new Set(['capsule.adopt-legacy', 'capsule.resolve-legacy', 'capsule.create', 'capsule.update', 'capsule.handoff', 'capsule.transition', 'capsule.reopen', 'capsule.close', 'evidence.append', 'validation.interrupt']);

export function createOperationalStoreReport(projectRoot: string, options: StoreSelection): OperationalStoreReport {
  const report = baseReport('store.create', options.dbPath);
  try {
    const target = resolveOperationalTarget(projectRoot, options.dbPath);
    assertOperationalProjectIdentity(projectRoot, options.projectId);
    prepareOperationalStoreDirectory(projectRoot, options.dbPath);
    report.store = createOperationalSqliteStore(target, { projectId: options.projectId });
    report.domainWrites = true;
    report.ok = true;
  } catch (error) { addError(report, error); }
  return report;
}

export function readOperationalStoreReport(projectRoot: string, options: StoreSelection & { taskId?: string; limit?: number }): OperationalStoreReport {
  const model = readOperationalReadModel(projectRoot, options);
  const report = baseReport('store.read', options.dbPath);
  report.ok = model.ok;
  report.readEffects = model.readEffects;
  if (model.store) report.store = model.store;
  if (model.inspection) report.inspection = model.inspection;
  if (model.snapshot) report.snapshot = model.snapshot;
  if (model.historical) report.historical = model.historical;
  report.issues = model.issues;
  // S3's selected read returned a one-task inspection. Preserve that published envelope.
  if (options.taskId !== undefined && model.snapshot && model.inspection) {
    const task = model.snapshot;
    report.inspection = { ...model.inspection, taskCount: 1, truncated: false, tasks: [{ identity: task.identity,
      title: task.title, lifecycle: task.lifecycle, contentRevision: task.contentRevision, evidenceFrontier: task.evidenceFrontier,
      ...(task.proof ? { proofId: task.proof.id } : {}) }] };
  }
  return report;
}

export function writeOperationalStoreReport(projectRoot: string, options: StoreRequestSelection): OperationalStoreReport {
  return executeOperationalWrite(projectRoot, options.dbPath, () => loadRequest(projectRoot, options.requestFile, false));
}

/** Ordinary project commands share the same request validation, recovery and transaction owner. */
export function writeOperationalRequestReport(projectRoot: string, options: { dbPath: string; request: unknown; expectedCloseBasisDigest?: string }): OperationalStoreReport {
  return executeOperationalWrite(projectRoot, options.dbPath, () => validateOperationalRequest(options.request, false), options.expectedCloseBasisDigest);
}

function executeOperationalWrite(projectRoot: string, dbPath: string, requestValue: () => OperationalRequest, expectedCloseBasisDigest?: string): OperationalStoreReport {
  const options = { dbPath };
  const report = baseReport('store.write', options.dbPath);
  let store: OperationalCapsuleStore | undefined;
  try {
    const request = requestValue();
    store = openForRequest(projectRoot, options.dbPath, request, report);
    const command = request.command as OperationalMutationCommand;
    if (!store.hasCommittedRequest(request.context) && !recoveryGuard(projectRoot, options.dbPath, store.identity, report, 'before-write')) return report;
    const needsSubject = command.kind === 'capsule.close' || command.kind === 'capsule.resolve-legacy'
      || (command.kind === 'evidence.append' && command.evidence.checkId !== undefined);
    const result = store.mutate(command, request.context, needsSubject ? { currentSubject: currentSubject(projectRoot), ...(expectedCloseBasisDigest ? { expectedCloseBasisDigest } : {}) } : undefined);
    report.receipt = result.receipt;
    report.replayed = result.replayed;
    report.domainWrites = !result.replayed;
    report.ok = true;
  } catch (error) { addError(report, error); }
  finally {
    if (store && report.receipt?.commandKind === 'capsule.close' && report.receipt.proofId) {
      recoveryGuard(projectRoot, options.dbPath, store.identity, report, 'after-close', report.receipt.proofId);
    }
    closeStore(store, report);
  }
  return report;
}

/** Child execution is authorized explicitly and never occurs within the store's transaction. */
export function validateOperationalStoreReport(projectRoot: string, options: StoreRequestSelection & { argv: string[]; timeoutMs?: number }): OperationalStoreReport {
  return executeOperationalValidation(projectRoot, options, () => loadRequest(projectRoot, options.requestFile, true));
}

export function validateOperationalRequestReport(projectRoot: string, options: { dbPath: string; request: unknown; argv: string[]; timeoutMs?: number }): OperationalStoreReport {
  return executeOperationalValidation(projectRoot, options, () => validateOperationalRequest(options.request, true));
}

function executeOperationalValidation(projectRoot: string, options: { dbPath: string; argv: string[]; timeoutMs?: number }, requestValue: () => OperationalRequest): OperationalStoreReport {
  const report = baseReport('store.validate', options.dbPath);
  let store: OperationalCapsuleStore | undefined;
  try {
    if (!Array.isArray(options.argv) || options.argv.length === 0 || options.argv.length > 1000
      || options.argv.some((arg) => typeof arg !== 'string' || arg.includes('\0'))
      || Buffer.byteLength(JSON.stringify(options.argv), 'utf8') > 1024 * 1024) {
      throw new OperationalInputError('VALIDATION_COMMAND_REQUIRED', 'Provide a bounded explicit command after --.');
    }
    const timeoutMs = options.timeoutMs ?? 120_000;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 3_600_000) {
      throw new OperationalInputError('VALIDATION_TIMEOUT_INVALID', 'Validation timeout must be an integer from 1 to 3600000 milliseconds.');
    }
    const request = requestValue();
    store = openForRequest(projectRoot, options.dbPath, request, report);
    const argvHash = argvReportFields(options.argv, false).argvHash;
    if (!store.hasCommittedRequest(request.context) && !recoveryGuard(projectRoot, options.dbPath, store.identity, report, 'before-write')) return report;
    const begin = store.beginValidation(request.command as OperationalBeginValidationCommand, request.context, {
      argvHash, timeoutMs, sourcePolicy: VALIDATION_OPERATIONAL_SOURCE_POLICY
    });
    report.receipt = begin.receipt;
    report.replayed = begin.replayed;
    report.domainWrites = !begin.replayed;
    report.validation = { attemptId: begin.intent.id, state: begin.intent.state, commandExecuted: false };
    assertRequestAuthority(projectRoot, options.dbPath, request.context);
    if (!begin.shouldExecute) {
      report.resultReceipt = begin.completedReceipt;
      if (begin.intent.state === 'completed') {
        const snapshot = store.readSnapshot({ kind: 'task', taskId: begin.intent.taskId, includePrivate: true }).snapshot;
        const evidence = snapshot?.evidence.find((item) => item.id === begin.intent.evidenceId);
        if (!evidence) throw new OperationalInputError('STORE_CORRUPT', 'A completed validation intent is missing its recorded result.');
        report.validation.status = outcomeStatus(evidence);
        report.validation.evidenceId = evidence.id;
        report.ok = report.validation.status === 'Passed';
      } else {
        report.issues.push({ severity: 'warning', code: 'VALIDATION_INTENT_UNFINISHED', message: 'This request already has an unfinished or interrupted execution intent. No command was launched; use a new request for a deliberate new execution.' });
      }
      return report;
    }
    const observed = publicObservation(executeValidationObservation(projectRoot, {
      check: begin.intent.checkLabel, argv: options.argv, timeoutMs, attemptId: begin.intent.id,
      sourcePolicy: VALIDATION_OPERATIONAL_SOURCE_POLICY
    }));
    report.validation = { attemptId: begin.intent.id, state: 'result-unrecorded', commandExecuted: observed.execution.commandStarted,
      status: observed.status, observation: observed };
    assertRequestAuthority(projectRoot, options.dbPath, request.context);
    if (!store.hasCommittedRequest(validationResultContext(request.context, begin.intent)) && !recoveryGuard(projectRoot, options.dbPath, store.identity, report, 'before-write')) return report;
    const result = store.recordValidation({
      attemptId: begin.intent.id, status: observed.status, summary: observed.summary, visibility: 'public', validation: observed.validation,
      attachments: [{ text: JSON.stringify(observed, null, 2) + '\n', visibility: 'public', artifactType: 'command-log' }]
    }, validationResultContext(request.context, begin.intent));
    report.resultReceipt = result.receipt;
    report.validation.state = 'completed';
    report.validation.evidenceId = result.receipt.evidenceId;
    report.domainWrites = true;
    report.issues.push(...observed.issues.map((issue) => ({ severity: issue.severity === 'error' ? 'error' as const : 'warning' as const,
      code: issue.code, message: issue.message })));
    report.ok = observed.status === 'Passed';
  } catch (error) { addError(report, error); }
  finally { closeStore(store, report); }
  return report;
}

function baseReport(command: OperationalStoreReport['command'], dbPath: string): OperationalStoreReport {
  return { schemaVersion: 'hadara.store.development.v1', command, ok: false, authority: operationalStoreAuthority(dbPath), activationChanged: false,
    restoreQualified: false, domainWrites: false, readEffects: 'none', dbPath: redactSecrets(dbPath), issues: [] };
}

function recoveryGuard(root: string, selector: string, identity: OperationalStoreIdentity, report: OperationalStoreReport,
  phase: 'before-write' | 'after-close', proofId?: string): boolean {
  const observations = observeOperationalRecovery(root, selector, identity, phase, proofId);
  if (observations.length) report.recovery = [...(report.recovery ?? []), ...observations];
  report.issues.push(...observations.flatMap(value => value.issues));
  if (observations.some(value => !value.ok)) { report.ok = false; return false; }
  return true;
}

function loadRequest(projectRoot: string, requestFile: string, validation: boolean): OperationalRequest {
  return validateOperationalRequest(readOperationalRequest(projectRoot, requestFile), validation);
}

export function validateOperationalRequest(value: unknown, validation: boolean): OperationalRequest {
  if (!isObject(value) || Object.keys(value).some((key) => !['schemaVersion', 'context', 'command'].includes(key))
    || value.schemaVersion !== 'hadara.store.request.v1' || !isObject(value.context) || !isObject(value.command)) {
    throw new OperationalInputError('STORE_REQUEST_INVALID', 'Use a versioned store request with exactly context and command fields.');
  }
  assertOperationalMutationContext(value.context);
  if (validation ? value.command.kind !== 'validation.begin' : !PUBLIC_MUTATIONS.has(String(value.command.kind))) {
    throw new OperationalInputError('STORE_COMMAND_UNSUPPORTED', validation ? 'store validate requires a validation.begin request.' : 'This typed command is not available through store write. Executed results belong to store validate.');
  }
  return value as unknown as OperationalRequest;
}

function openForRequest(projectRoot: string, dbPath: string, request: OperationalRequest, report: OperationalStoreReport): OperationalCapsuleStore {
  report.readEffects = 'sqlite-wal-coordination';
  const store = openSelectedOperationalStore(projectRoot, dbPath, { expectedProjectId: request.context.projectId, expectedStoreId: request.context.storeId,
    expectedGeneration: request.context.storeGeneration, workspaceId: request.context.workspaceId, readOnly: false });
  report.store = store.identity;
  return store;
}

function assertRequestAuthority(projectRoot: string, dbPath: string, context: OperationalMutationContext): void {
  resolveSelectedOperationalStore(projectRoot, dbPath, { expectedProjectId: context.projectId, expectedStoreId: context.storeId,
    expectedGeneration: context.storeGeneration, workspaceId: context.workspaceId, readOnly: false });
}

function currentSubject(projectRoot: string) {
  return captureValidationSubject(projectRoot, { policy: VALIDATION_OPERATIONAL_SOURCE_POLICY });
}

function validationResultContext(context: OperationalMutationContext, intent: OperationalValidationIntent): OperationalMutationContext {
  const key = `validation-result:${intent.id}`;
  return { ...context, operationId: key, requestKey: key };
}

function outcomeStatus(evidence: OperationalEvidenceRecord): 'Passed' | 'Failed' | 'Blocked' {
  return evidence.outcome === 'passed' ? 'Passed' : evidence.outcome === 'failed' ? 'Failed' : 'Blocked';
}


function publicObservation(observed: ValidationObservation): ValidationObservation {
  const { rawArgv: _raw, ...withoutRaw } = observed;
  const { error, ...execution } = withoutRaw.execution;
  return redactValue({ ...withoutRaw, execution: { ...execution, ...(error ? { error: {
    code: error.code, message: error.message.slice(0, 2048)
  } } : {}) } });
}

function redactValue<T>(value: T): T {
  if (typeof value === 'string') return redactSecrets(value) as T;
  if (Array.isArray(value)) return value.map(redactValue) as T;
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactValue(item)])) as T;
  return value;
}

function addError(report: OperationalStoreReport, error: unknown): void {
  const detail = error as { code?: unknown; message?: unknown; receipt?: OperationalMutationReceipt };
  if (error instanceof OperationalCommitError) {
    if (report.command === 'store.validate' && error.receipt.commandKind === 'validation.result') {
      report.resultReceipt = error.receipt;
      if (report.validation) {
        report.validation.state = 'completed';
        report.validation.evidenceId = error.receipt.evidenceId;
      }
    } else report.receipt = error.receipt;
    report.domainWrites = true;
  }
  if (error instanceof OperationalPublicationError) { report.store = error.identity; report.domainWrites = true; }
  const known = error instanceof OperationalInputError || error instanceof OperationalStoreError || error instanceof OperationalDomainError
    || error instanceof SqliteStoreError || error instanceof ValidationExecutionInputError;
  report.ok = false;
  report.issues.push({ severity: 'error', code: known ? detail.code as string : 'STORE_OPERATION_FAILED',
    message: known && typeof detail.message === 'string' ? redactSecrets(detail.message).slice(0, 2048) : 'The selected store operation could not be completed. No fallback or automatic repair was attempted.' });
  if (error instanceof OperationalCloseBlockedError) {
    report.issues.push(...error.issues.slice(0, 50).map((issue) => ({
      severity: issue.severity, code: issue.code,
      message: redactSecrets(`${issue.reference ? `${issue.reference}: ` : ''}${issue.message}`).slice(0, 2048)
    })));
  }
}

function closeStore(store: OperationalCapsuleStore | undefined, report: OperationalStoreReport): void {
  try { store?.close(); }
  catch { report.ok = false; report.issues.push({ severity: 'warning', code: 'STORE_CONNECTION_CLOSE_FAILED', message: 'The connection could not finish closing. Any returned committed receipt remains valid; no committed operation was rolled back by this warning.' }); }
}

function isObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
