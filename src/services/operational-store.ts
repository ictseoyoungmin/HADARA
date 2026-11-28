import { redactSecrets } from '../core/redaction';
import { VALIDATION_OPERATIONAL_SOURCE_POLICY } from '../evidence/validation-attempt';
import { OperationalDomainError, type OperationalEvidenceRecord } from '../storage/operational-domain';
import { createOperationalSqliteStore, openOperationalSqliteStore, OperationalCloseBlockedError } from '../storage/sqlite-operational-store';
import { OperationalCommitError, OperationalPublicationError, OperationalStoreError } from '../storage/sqlite-operational-runtime';
import { SqliteStoreError } from '../storage/sqlite-runtime';
import type { OperationalBeginValidationCommand, OperationalCapsuleSnapshot, OperationalCapsuleStore, OperationalMutationCommand, OperationalMutationContext, OperationalMutationReceipt, OperationalStoreIdentity, OperationalStoreInspection, OperationalValidationIntent } from '../storage/sqlite-operational-types';
import { assertOperationalProjectIdentity, OperationalInputError, prepareOperationalStoreDirectory, readOperationalRequest, resolveOperationalTarget } from './operational-store-input';
import { argvReportFields, executeValidationObservation, ValidationExecutionInputError, type ValidationObservation } from './validation-execution';
import { captureValidationSubject } from './validation-subject';

export interface OperationalRequest {
  schemaVersion: 'hadara.store.request.v1';
  context: OperationalMutationContext;
  command: OperationalMutationCommand | OperationalBeginValidationCommand;
}

export interface OperationalStoreReport {
  schemaVersion: 'hadara.store.development.v1';
  command: 'store.create' | 'store.write' | 'store.read' | 'store.validate';
  ok: boolean;
  authority: 'development-only';
  activationChanged: false;
  restoreQualified: false;
  domainWrites: boolean;
  readEffects: 'none' | 'sqlite-wal-coordination';
  dbPath: string;
  store?: OperationalStoreIdentity;
  receipt?: OperationalMutationReceipt;
  resultReceipt?: OperationalMutationReceipt;
  replayed?: boolean;
  inspection?: OperationalStoreInspection;
  snapshot?: OperationalCapsuleSnapshot;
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

const PUBLIC_MUTATIONS = new Set(['capsule.create', 'capsule.update', 'capsule.handoff', 'capsule.transition', 'capsule.reopen', 'capsule.close', 'evidence.append', 'validation.interrupt']);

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
  const report = baseReport('store.read', options.dbPath);
  let store: OperationalCapsuleStore | undefined;
  try {
    if (options.limit !== undefined && (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 100)) {
      throw new OperationalInputError('STORE_INSPECTION_LIMIT_INVALID', 'The read limit must be an integer from 1 to 100.');
    }
    const target = resolveOperationalTarget(projectRoot, options.dbPath);
    assertOperationalProjectIdentity(projectRoot, options.projectId);
    report.readEffects = 'sqlite-wal-coordination';
    store = openOperationalSqliteStore(target, { expectedProjectId: options.projectId, readOnly: true });
    report.store = store.identity;
    const inspection = store.inspect({ taskId: options.taskId, limit: options.limit ?? 20 });
    report.inspection = redactValue({
      authority: inspection.authority, identity: inspection.identity, commitSequence: inspection.commitSequence,
      counts: inspection.counts, taskCount: inspection.taskCount, truncated: inspection.truncated,
      tasks: inspection.tasks.map((task) => ({ identity: task.identity, title: task.title, lifecycle: task.lifecycle,
        contentRevision: task.contentRevision, evidenceFrontier: task.evidenceFrontier, ...(task.proofId ? { proofId: task.proofId } : {}) })),
      runtime: inspection.runtime
    });
    if (options.taskId !== undefined) {
      const read = store.readSnapshot({ kind: 'task', taskId: options.taskId, currentSubject: currentSubject(projectRoot) });
      if (!read.ok || !read.snapshot) throw new OperationalInputError('STORE_TASK_NOT_FOUND', 'The requested capsule is not present in the selected store.');
      report.snapshot = publicSnapshot(read.snapshot);
    }
    report.ok = true;
  } catch (error) { addError(report, error); }
  finally { closeStore(store, report); }
  return report;
}

export function writeOperationalStoreReport(projectRoot: string, options: StoreRequestSelection): OperationalStoreReport {
  const report = baseReport('store.write', options.dbPath);
  let store: OperationalCapsuleStore | undefined;
  try {
    const request = loadRequest(projectRoot, options.requestFile, false);
    store = openForRequest(projectRoot, options.dbPath, request, report);
    const command = request.command as OperationalMutationCommand;
    const needsSubject = command.kind === 'capsule.close' || (command.kind === 'evidence.append' && command.evidence.checkId !== undefined);
    const result = store.mutate(command, request.context, needsSubject ? { currentSubject: currentSubject(projectRoot) } : undefined);
    report.receipt = result.receipt;
    report.replayed = result.replayed;
    report.domainWrites = !result.replayed;
    report.ok = true;
  } catch (error) { addError(report, error); }
  finally { closeStore(store, report); }
  return report;
}

/** Child execution is authorized explicitly and never occurs within the store's transaction. */
export function validateOperationalStoreReport(projectRoot: string, options: StoreRequestSelection & { argv: string[]; timeoutMs?: number }): OperationalStoreReport {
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
    const request = loadRequest(projectRoot, options.requestFile, true);
    store = openForRequest(projectRoot, options.dbPath, request, report);
    const argvHash = argvReportFields(options.argv, false).argvHash;
    const begin = store.beginValidation(request.command as OperationalBeginValidationCommand, request.context, {
      argvHash, timeoutMs, sourcePolicy: VALIDATION_OPERATIONAL_SOURCE_POLICY
    });
    report.receipt = begin.receipt;
    report.replayed = begin.replayed;
    report.domainWrites = !begin.replayed;
    report.validation = { attemptId: begin.intent.id, state: begin.intent.state, commandExecuted: false };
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
  return { schemaVersion: 'hadara.store.development.v1', command, ok: false, authority: 'development-only', activationChanged: false,
    restoreQualified: false, domainWrites: false, readEffects: 'none', dbPath: redactSecrets(dbPath), issues: [] };
}

function loadRequest(projectRoot: string, requestFile: string, validation: boolean): OperationalRequest {
  const value = readOperationalRequest(projectRoot, requestFile);
  if (!isObject(value) || Object.keys(value).some((key) => !['schemaVersion', 'context', 'command'].includes(key))
    || value.schemaVersion !== 'hadara.store.request.v1' || !isObject(value.context) || !isObject(value.command)) {
    throw new OperationalInputError('STORE_REQUEST_INVALID', 'Use a versioned store request with exactly context and command fields.');
  }
  const required = ['projectId', 'storeId', 'storeGeneration', 'actorId', 'workspaceId', 'operationId', 'requestKey'];
  if (Object.keys(value.context).some((key) => ![...required, 'runId'].includes(key))
    || [...required, ...(value.context.runId === undefined ? [] : ['runId'])].some((key) => {
      const item = value.context[key];
      return typeof item !== 'string' || !item || item !== item.trim() || item.length > 256 || /[\x00-\x1f\x7f]/.test(item) || redactSecrets(item) !== item;
    })) throw new OperationalInputError('STORE_CONTEXT_INVALID', 'The request must bind complete store, actor, workspace, and operation identities.');
  if (validation ? value.command.kind !== 'validation.begin' : !PUBLIC_MUTATIONS.has(String(value.command.kind))) {
    throw new OperationalInputError('STORE_COMMAND_UNSUPPORTED', validation ? 'store validate requires a validation.begin request.' : 'This typed command is not available through store write. Executed results belong to store validate.');
  }
  return value as unknown as OperationalRequest;
}

function openForRequest(projectRoot: string, dbPath: string, request: OperationalRequest, report: OperationalStoreReport): OperationalCapsuleStore {
  const target = resolveOperationalTarget(projectRoot, dbPath);
  assertOperationalProjectIdentity(projectRoot, request.context.projectId);
  report.readEffects = 'sqlite-wal-coordination';
  const store = openOperationalSqliteStore(target, { expectedProjectId: request.context.projectId, expectedStoreId: request.context.storeId,
    expectedGeneration: request.context.storeGeneration, readOnly: false });
  report.store = store.identity;
  return store;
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

function publicSnapshot(snapshot: OperationalCapsuleSnapshot): OperationalCapsuleSnapshot {
  const content = snapshot.content;
  return redactValue({
    identity: snapshot.identity, title: snapshot.title, lifecycle: snapshot.lifecycle, contentRevision: snapshot.contentRevision,
    content: { title: content.title, goalMarkdown: content.goalMarkdown, scopeMarkdown: content.scopeMarkdown, planMarkdown: content.planMarkdown,
      notesMarkdown: content.notesMarkdown, acceptance: content.acceptance, validationChecks: content.validationChecks, risks: content.risks,
      handoff: content.handoff, ...(content.decisions ? { decisions: content.decisions } : {}) },
    evidenceFrontier: snapshot.evidenceFrontier, evidenceVisibility: 'public' as const,
    evidence: snapshot.evidence.filter((item) => item.visibility === 'public').map((item) => ({
      id: item.id, taskId: item.taskId, sequence: item.sequence, payloadDigest: item.payloadDigest, recordedAt: item.recordedAt,
      category: item.category, outcome: item.outcome, visibility: item.visibility, summary: item.summary, provenance: item.provenance,
      ...(item.attemptId ? { attemptId: item.attemptId } : {}),
      ...(item.checkId ? { checkId: item.checkId } : {}), ...(item.definitionDigest ? { definitionDigest: item.definitionDigest } : {}),
      ...(item.validation ? { validation: item.validation } : {}),
      artifacts: item.artifacts.filter((artifact) => artifact.visibility === 'public').map((artifact) => ({
        reference: artifact.reference, visibility: artifact.visibility, artifactType: artifact.artifactType,
        sha256: artifact.sha256, byteLength: artifact.byteLength, availability: artifact.availability
      })), resolves: item.resolves, supersedes: item.supersedes
    })),
    attempts: snapshot.attempts,
    ...(snapshot.proof ? { proof: { id: snapshot.proof.id, taskId: snapshot.proof.taskId, finalRevision: snapshot.proof.finalRevision,
      recordedAt: snapshot.proof.recordedAt, verdict: snapshot.proof.verdict, evaluation: {
        ok: snapshot.proof.evaluation.ok,
        issues: snapshot.proof.evaluation.issues.map((issue) => ({ severity: issue.severity, code: issue.code, message: issue.message,
          ...(issue.reference ? { reference: issue.reference } : {}) })),
        finalRevision: snapshot.proof.evaluation.finalRevision, finalRevisionDigest: snapshot.proof.evaluation.finalRevisionDigest,
        evidenceFrontier: snapshot.proof.evaluation.evidenceFrontier,
        qualifyingEvidenceIds: snapshot.proof.evaluation.qualifyingEvidenceIds, relevantEvidenceIds: snapshot.proof.evaluation.relevantEvidenceIds,
        evidenceDigest: snapshot.proof.evaluation.evidenceDigest, policyDigest: snapshot.proof.evaluation.policyDigest,
        verifier: { id: snapshot.proof.evaluation.verifier.id, version: snapshot.proof.evaluation.verifier.version },
        subject: snapshot.proof.evaluation.subject, basisDigest: snapshot.proof.evaluation.basisDigest
      } } } : {}),
    proofApplicability: snapshot.proofApplicability
  });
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
