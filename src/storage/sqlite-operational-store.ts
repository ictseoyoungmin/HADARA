import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { redactSecrets } from '../core/redaction';
import { isValidationAttemptMetadata, type ValidationAttemptMetadata, type ValidationSubjectSnapshot } from '../evidence/validation-attempt';
import type { CapsuleLifecycleStatus } from './capsule-domain';
import { OPERATIONAL_DOMAIN_LIMITS, canonicalOperationalJson, operationalCheckDigest, operationalDigest, operationalRevisionDigest, type OperationalCapsuleContent, type OperationalCloseEvaluation, type OperationalEvidenceRecord, type OperationalPolicyIssue } from './operational-domain';
import { assertOperationalContent, assertOperationalEvidenceRecord, canResolveOperationalEvidence, evaluateOperationalClose, evaluateOperationalProofApplicability, qualifiesCheck } from './operational-policy';
import { OperationalSqliteReader, assertOperationalIdentity, identityFromMeta, operationalEvidencePayloadDigest, readOperationalMeta, type OperationalTaskState } from './sqlite-operational-reader';
import { acquireOperationalWriteAuthority, assertOperationalPath, assertOperationalWriteAuthority, OperationalCommitError, OperationalPublicationError, OperationalStoreError, operationalSqliteError } from './sqlite-operational-runtime';
import { operationalImmutableTriggers, operationalSchema } from './sqlite-operational-schema';
import { insertLegacyHistory, legacyMetadata } from './sqlite-operational-history';
import { captureOperationalTransferSnapshot } from './sqlite-operational-transfer';
import type { SqliteLegacyImportInput } from './sqlite-import-types';
import type { OperationalBeginValidationCommand, OperationalBeginValidationResult, OperationalCapsuleStore, OperationalMutationCommand, OperationalMutationContext, OperationalMutationObservation, OperationalMutationReceipt, OperationalMutationResult, OperationalOpenOptions, OperationalStoreIdentity, OperationalValidationResultInput } from './sqlite-operational-types';
import { assertExpectedRevision, assertMutationCommand, assertMutationContext, boundedText, identityText, object, only, prepareInlineObjects, requireOperationalSubject, type PreparedInlineObject } from './sqlite-operational-validation';
import { configureSqlite, sha256, sqliteDriver, syncOperationalDirectory } from './sqlite-runtime';
import { SQLITE_STORE_APPLICATION_ID } from './sqlite-schema';

export { OperationalCommitError, OperationalPublicationError, OperationalStoreError } from './sqlite-operational-runtime';

export class OperationalCloseBlockedError extends OperationalStoreError {
  constructor(readonly issues: OperationalPolicyIssue[]) {
    super('CAPSULE_CLOSE_BLOCKED', `Close is blocked by ${issues.filter((issue) => issue.severity === 'error').map((issue) => issue.code).slice(0, 20).join(', ')}.`);
    this.name = 'OperationalCloseBlockedError';
  }
}

export interface OperationalCreatePublicationOptions { beforePublish?: (identity: OperationalStoreIdentity) => void }

export function createOperationalSqliteStore(dbPath: string, input: { projectId: string; schemaVersion?: 3 | 4 }, options: OperationalCreatePublicationOptions = {}): OperationalStoreIdentity {
  return createSqliteStore(dbPath, input, undefined, options);
}

export function createMigratedOperationalStore(dbPath: string, input: SqliteLegacyImportInput, options: OperationalCreatePublicationOptions = {}): OperationalStoreIdentity {
  return createSqliteStore(dbPath, { projectId: input.projectId, schemaVersion: 4 }, input, options);
}

function createSqliteStore(dbPath: string, input: { projectId: string; schemaVersion?: 3 | 4 }, legacy?: SqliteLegacyImportInput, options: OperationalCreatePublicationOptions = {}): OperationalStoreIdentity {
  if (!input || !identityText(input.projectId) || !only(input, ['projectId', 'schemaVersion']) || input.schemaVersion !== undefined && ![3, 4].includes(input.schemaVersion)) throw new OperationalStoreError('STORE_PROJECT_ID_INVALID', 'A bounded explicit project identity and supported creation schema are required.');
  const schemaVersion = input.schemaVersion ?? 3;
  const target = path.resolve(dbPath);
  assertOperationalPath(target, true);
  if (fs.existsSync(target)) throw new OperationalStoreError('STORE_ALREADY_EXISTS', 'The development store already exists; creation never overwrites or converts it.');
  const { DatabaseSync } = sqliteDriver({ operational: true });
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  assertOperationalPath(target, true);
  const temporary = path.join(path.dirname(target), `.${path.basename(target)}.create-${crypto.randomUUID()}.sqlite3`);
  const descriptor = fs.openSync(temporary, 'wx', 0o600);
  fs.closeSync(descriptor);
  const identity: OperationalStoreIdentity = { projectId: input.projectId, storeId: `store:${crypto.randomUUID()}`, generation: crypto.randomUUID(), schemaVersion, minReaderVersion: schemaVersion, minWriterVersion: schemaVersion, createdAt: new Date().toISOString() };
  let db: DatabaseSync | undefined;
  let published = false;
  try {
    db = new DatabaseSync(temporary);
    configureSqlite(db, 'import');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`PRAGMA application_id=${SQLITE_STORE_APPLICATION_ID}; PRAGMA user_version=${schemaVersion};`);
      db.exec(operationalSchema(schemaVersion));
      db.prepare('INSERT INTO store_meta VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1)').run(identity.projectId, identity.storeId, identity.generation, schemaVersion, schemaVersion, schemaVersion, 'development-only', identity.createdAt);
      if (legacy) insertLegacyHistory(db, legacy);
      db.exec(operationalImmutableTriggers(schemaVersion));
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    if (db.prepare('PRAGMA foreign_key_check').all().length > 0) throw new OperationalStoreError('STORE_CORRUPT', 'The new operational schema failed its relational integrity check.');
    if (legacy) captureOperationalTransferSnapshot(db, identity);
    if (Number(db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()?.busy) !== 0) throw new OperationalStoreError('STORE_BUSY', 'The new store could not complete its bootstrap checkpoint.');
    db.close(); db = undefined;
    // Windows FlushFileBuffers requires write access; this is our private new file.
    const complete = fs.openSync(temporary, fs.constants.O_RDWR | (fs.constants.O_NOFOLLOW ?? 0));
    try { fs.fsyncSync(complete); } finally { fs.closeSync(complete); }
    assertOperationalPath(target, true);
    options.beforePublish?.(structuredClone(identity));
    try { fs.linkSync(temporary, target); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new OperationalStoreError('STORE_ALREADY_EXISTS', 'Another creator published this target first. The existing store is preserved.');
      throw error;
    }
    published = true;
    return identity;
  } catch (error) {
    if (published) throw new OperationalPublicationError(identity);
    throw operationalSqliteError(error);
  } finally {
    let failed = false;
    try { db?.close(); } catch { failed = true; }
    for (const filename of [temporary, `${temporary}-wal`, `${temporary}-shm`, `${temporary}-journal`]) {
      try { fs.unlinkSync(filename); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') failed = true; }
    }
    try {
      syncOperationalDirectory(path.dirname(target));
    } catch { failed = true; }
    if (failed) {
      if (published) throw new OperationalPublicationError(identity);
      throw new OperationalStoreError('STORE_OPERATION_FAILED', 'Store creation failed to complete temporary cleanup or directory synchronization.');
    }
  }
}

export function openOperationalSqliteStore(dbPath: string, options: OperationalOpenOptions): OperationalCapsuleStore {
  return new OperationalSqliteStore(dbPath, options);
}

interface MutationChange {
  task: OperationalTaskState;
  evidenceId?: string;
  evidenceSequence?: number;
  attemptId?: string;
  proofId?: string;
}

class OperationalSqliteStore extends OperationalSqliteReader implements OperationalCapsuleStore {
  hasCommittedRequest(context: OperationalMutationContext): boolean {
    assertMutationContext(context);
    return this.readTransaction(() => {
      this.assertContextIdentity(context);
      const row = this.db.prepare('SELECT * FROM operations WHERE request_key = ? OR operation_id = ?').get(context.requestKey, context.operationId);
      if (!row || row.generation !== this.identity.generation || row.request_key !== context.requestKey || row.operation_id !== context.operationId
        || row.actor_id !== context.actorId || row.workspace_id !== context.workspaceId || row.run_id !== (context.runId ?? null)) return false;
      this.operationReceipt(row);
      return true;
    });
  }

  mutate(command: OperationalMutationCommand, context: OperationalMutationContext, observation: OperationalMutationObservation = {}): OperationalMutationResult {
    assertMutationContext(context);
    assertMutationCommand(command);
    const replay = this.preflightReplay(command, context);
    if (replay) return replay;
    const preparedObjects = command.kind === 'evidence.append' ? prepareInlineObjects(command.evidence.attachments) : [];
    const currentSubject = observation.currentSubject === undefined ? undefined : structuredClone(observation.currentSubject);
    let close: { stateVersion: number; evaluation: OperationalCloseEvaluation; terminalProofId?: string } | undefined;
    if (command.kind === 'capsule.close') {
      const subject = requireOperationalSubject(currentSubject);
      const basis = this.readTransaction(() => {
        const task = this.taskState(command.taskId);
        this.expected(task, command.expectedRevision);
        return { stateVersion: task.stateVersion, input: this.closeInput(task, subject), ...(task.lifecycle === 'Done' ? { proof: this.latestProof(task.taskId) } : {}) };
      });
      if (basis.input.lifecycle === 'Done') {
        if (!basis.proof || evaluateOperationalProofApplicability(basis.proof.evaluation, basis.input) !== 'current') throw new OperationalStoreError('CAPSULE_CLOSE_PROOF_STALE', 'The recorded close proof is not applicable to the current content, evidence, attempts and source. Reopen for further work before closing again.');
        close = { stateVersion: basis.stateVersion, evaluation: basis.proof.evaluation, terminalProofId: basis.proof.id };
      } else {
        const evaluation = evaluateOperationalClose(basis.input);
        if (!evaluation.ok) throw new OperationalCloseBlockedError(evaluation.issues);
        close = { stateVersion: basis.stateVersion, evaluation };
      }
      if (observation.expectedCloseBasisDigest !== undefined && observation.expectedCloseBasisDigest !== close.evaluation.basisDigest) throw new OperationalStoreError('CLOSE_PLAN_STALE', 'The evaluated close basis differs from the reviewed plan.');
    }
    return this.writeOperation(command.kind, command, context, (recordedAt) => {
      if (command.kind === 'capsule.create') return { task: this.createCapsule(command, context.operationId, recordedAt) };
      if (command.kind === 'capsule.adopt-legacy') return { task: this.adoptLegacy(command, context.operationId, recordedAt) };
      const task = this.taskState(command.taskId);
      if ('expectedRevision' in command) this.expected(task, command.expectedRevision);
      switch (command.kind) {
        case 'capsule.resolve-legacy': {
          this.assertEditable(task);
          if (this.identity.schemaVersion !== 4) throw new OperationalStoreError('CAPABILITY_UNAVAILABLE', 'This store has no imported history capability.');
          const basis = this.closeInput(task, requireOperationalSubject(currentSubject));
          const metadata = legacyMetadata(this.db, task.taskId, basis);
          if (!metadata || command.referenceIds.some((id) => !metadata.unresolvedReferences.some((ref) => ref.id === id))) throw new OperationalStoreError('IMPORT_REFERENCE_NOT_FOUND', 'Select retained unresolved references belonging to this capsule.');
          for (const id of command.evidenceRefs) {
            const evidence = basis.evidence.find((record) => record.id === id);
            const check = task.content.validationChecks.find((item) => item.id === evidence?.checkId);
            if (!evidence || evidence.provenance !== 'executed' || !check || !qualifiesCheck(evidence, check, basis, () => undefined)) throw new OperationalStoreError('IMPORT_RESOLUTION_EVIDENCE_INVALID', 'Legacy resolution requires completed current-source execution evidence for a current declared check.');
          }
          const revised = this.revise(task, task.content, task.lifecycle, context.operationId, recordedAt);
          for (const id of command.referenceIds) this.db.prepare('INSERT INTO legacy_resolutions VALUES (?, ?, ?, ?, ?, ?)').run(id, task.taskId, revised.revision, canonicalOperationalJson(command.evidenceRefs), command.reason, context.operationId);
          return { task: revised };
        }
        case 'capsule.update':
          this.assertEditable(task);
          return { task: this.revise(task, command.content, task.lifecycle, context.operationId, recordedAt) };
        case 'capsule.handoff':
          this.assertEditable(task);
          return { task: this.revise(task, { ...task.content, handoff: command.items }, task.lifecycle, context.operationId, recordedAt) };
        case 'capsule.transition':
          this.assertEditable(task);
          return { task: this.revise(task, task.content, command.status, context.operationId, recordedAt) };
        case 'capsule.reopen':
          if (task.lifecycle !== 'Done') throw new OperationalStoreError('LIFECYCLE_TRANSITION_INVALID', 'Only a completed capsule can be explicitly reopened.');
          return { task: this.revise(task, task.content, 'In Progress', context.operationId, recordedAt) };
        case 'evidence.append': {
          const input = command.evidence;
          const check = input.checkId ? task.content.validationChecks.find((item) => item.id === input.checkId) : undefined;
          if (input.checkId && !check) throw new OperationalStoreError('VALIDATION_CHECK_NOT_FOUND', 'The asserted observation must name an existing check definition.');
          const validation = check ? assertionMetadata(check, input.outcome, requireOperationalSubject(currentSubject), recordedAt) : undefined;
          const record = this.newEvidence(task, {
            category: input.category, outcome: input.outcome, visibility: input.visibility, summary: redactSecrets(input.summary), provenance: 'asserted',
            ...(check && validation ? { checkId: check.id, definitionDigest: operationalCheckDigest(check), attemptId: validation.id, validation } : {}),
            resolves: input.resolves ?? [], supersedes: input.supersedes ?? []
          }, preparedObjects, recordedAt);
          this.insertEvidence(record, preparedObjects, context.operationId);
          return { task: this.taskState(task.taskId), evidenceId: record.id, evidenceSequence: record.sequence };
        }
        case 'validation.interrupt': {
          const intent = this.intent(command.attemptId);
          if (intent.taskId !== task.taskId) throw new OperationalStoreError('EVIDENCE_TASK_MISMATCH', 'The intent belongs to a different task.');
          if (intent.state !== 'pending') throw new OperationalStoreError('VALIDATION_ATTEMPT_TERMINAL', 'This intent already has an interruption or actual result.');
          const record = this.newEvidence(task, { category: 'validation', outcome: 'unknown', visibility: 'public', summary: redactSecrets(`Execution interrupted: ${command.reason}`), provenance: 'asserted', attemptId: intent.id, checkId: intent.checkId, definitionDigest: intent.definitionDigest, resolves: [], supersedes: [] }, [], recordedAt);
          this.insertEvidence(record, [], context.operationId);
          this.db.prepare('INSERT INTO validation_interruptions VALUES (?, ?, ?)').run(intent.id, record.id, context.operationId);
          return { task: this.taskState(task.taskId), evidenceId: record.id, evidenceSequence: record.sequence, attemptId: intent.id };
        }
        case 'capsule.close': {
          if (!close || task.stateVersion !== close.stateVersion) throw new OperationalStoreError('CLOSE_BASIS_CHANGED', 'Capsule content, evidence or execution intents changed during close assessment. Retry with a new reviewed request.');
          if (close.terminalProofId) return { task, proofId: close.terminalProofId };
          const final = this.revise(task, task.content, 'Done', context.operationId, recordedAt);
          if (final.revision !== close.evaluation.finalRevision || final.digest !== close.evaluation.finalRevisionDigest) throw new OperationalStoreError('CLOSE_BASIS_CHANGED', 'The final revision does not match the evaluated close basis.');
          const proofId = `proof:${crypto.randomUUID()}`;
          this.db.prepare('INSERT INTO close_proofs VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(proofId, task.taskId, final.revision, close.evaluation.basisDigest, recordedAt, operationalDigest(close.evaluation), canonicalOperationalJson(close.evaluation), context.operationId);
          return { task: final, proofId };
        }
      }
    });
  }

  beginValidation(command: OperationalBeginValidationCommand, context: OperationalMutationContext, input: { argvHash: string; timeoutMs: number; sourcePolicy: 'hadara.validation.git-inputs.v2' }): OperationalBeginValidationResult {
    assertMutationContext(context);
    if (!object(command) || !only(command, ['kind', 'taskId', 'expectedRevision', 'checkId']) || command.kind !== 'validation.begin' || !identityText(command.taskId) || !identityText(command.checkId)) throw new OperationalStoreError('STORE_COMMAND_INVALID', 'A typed validation.begin command is required.');
    assertExpectedRevision(command.expectedRevision);
    if (!object(input) || !only(input, ['argvHash', 'timeoutMs', 'sourcePolicy']) || !/^sha256:[a-f0-9]{64}$/.test(input.argvHash) || !Number.isSafeInteger(input.timeoutMs) || input.timeoutMs <= 0 || input.timeoutMs > 86_400_000 || input.sourcePolicy !== 'hadara.validation.git-inputs.v2') throw new OperationalStoreError('VALIDATION_INTENT_INVALID', 'Execution identity requires its exact argv hash, bounded timeout and operational source policy.');
    const payload = { command, execution: input };
    const result = this.writeOperation('validation.begin', payload, context, (recordedAt) => {
      const task = this.taskState(command.taskId);
      this.expected(task, command.expectedRevision);
      const check = task.content.validationChecks.find((item) => item.id === command.checkId);
      if (!check) throw new OperationalStoreError('VALIDATION_CHECK_NOT_FOUND', 'The execution intent must name an existing check definition.');
      if (check.argvHash !== input.argvHash) throw new OperationalStoreError('VALIDATION_ARGV_MISMATCH', 'The requested command differs from the declared check. Update the check through a guarded content revision first.');
      const attemptId = `va:${crypto.randomUUID()}`;
      this.db.prepare('INSERT INTO validation_intents VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(attemptId, task.taskId, task.revision, check.id, check.label, operationalCheckDigest(check), input.argvHash, input.timeoutMs, input.sourcePolicy, recordedAt, context.actorId, context.workspaceId, context.operationId);
      this.bump(task.taskId);
      return { task: this.taskState(task.taskId), attemptId };
    });
    try {
      return this.readTransaction(() => {
        const intent = this.intent(result.receipt.attemptId!);
        const completedReceipt = this.completedValidationReceipt(intent.id);
        const completedOutcome = intent.state === 'completed' ? this.evidenceForTask(intent.taskId).find((record) => record.id === intent.evidenceId)?.outcome : undefined;
        return { ...result, intent, shouldExecute: !result.replayed && intent.state === 'pending', ...(completedReceipt ? { completedReceipt } : {}), ...(completedOutcome ? { completedOutcome } : {}) };
      });
    } catch (error) {
      if (!result.replayed) throw new OperationalCommitError(result.receipt);
      throw error;
    }
  }

  recordValidation(input: OperationalValidationResultInput, context: OperationalMutationContext): OperationalMutationResult {
    assertMutationContext(context);
    if (!object(input) || !only(input, ['attemptId', 'status', 'summary', 'visibility', 'validation', 'attachments']) || !identityText(input.attemptId) || !boundedText(input.summary, true) || !['public', 'private'].includes(input.visibility) || !isValidationAttemptMetadata(input.validation) || input.validation.provenance.kind !== 'executed' || input.validation.id !== input.attemptId) throw new OperationalStoreError('VALIDATION_RESULT_INVALID', 'Only the execution recorder may complete a durable intent with its matching executed observation.');
    const execution = input.validation.execution;
    const status = execution.failureKind !== 'none' && execution.failureKind !== 'non-zero-exit' ? 'Blocked' : execution.exitCode === 0 ? 'Passed' : 'Failed';
    if (input.status !== status) throw new OperationalStoreError('VALIDATION_RESULT_INVALID', 'The reported result does not agree with the actual execution fields.');
    const objects = prepareInlineObjects(input.attachments);
    return this.writeOperation('validation.result', input, context, (recordedAt) => {
      const intent = this.intent(input.attemptId);
      const origin = this.db.prepare('SELECT o.generation FROM validation_intents i JOIN operations o ON o.operation_id = i.operation_id WHERE i.attempt_id = ?').get(intent.id);
      if (origin?.generation !== this.identity.generation) throw new OperationalStoreError('VALIDATION_GENERATION_MISMATCH', 'This execution intent belongs to an earlier store generation. Its history is retained, but restoration does not transfer recorder authority. Start a new validation request.');
      if (intent.state === 'completed') throw new OperationalStoreError('VALIDATION_RESULT_ALREADY_RECORDED', 'This attempt already has an immutable result. Retry its original result-recording request.');
      if (intent.actorId !== context.actorId || intent.workspaceId !== context.workspaceId || intent.runId !== context.runId) throw new OperationalStoreError('VALIDATION_RECORDER_MISMATCH', 'The result recorder does not match the execution intent actor, workspace and run owner.');
      if (input.validation.argvHash !== intent.argvHash || input.validation.check !== intent.checkLabel || input.validation.subject.before.policy !== intent.sourcePolicy || input.validation.subject.after.policy !== intent.sourcePolicy || Date.parse(input.validation.observedAt) < Date.parse(intent.startedAt)) throw new OperationalStoreError('VALIDATION_INTENT_MISMATCH', 'The observation does not match the durable intent identity, command, source policy or observation time.');
      const task = this.taskState(intent.taskId);
      const prior = this.evidenceForTask(task.taskId);
      const attempts = this.attemptsForTask(task.taskId);
      const record = this.newEvidence(task, { category: 'validation', outcome: input.status === 'Passed' ? 'passed' : input.status === 'Failed' ? 'failed' : 'blocked', visibility: input.visibility, summary: redactSecrets(input.summary), provenance: 'executed', attemptId: intent.id, checkId: intent.checkId, definitionDigest: intent.definitionDigest, validation: input.validation, resolves: [], supersedes: [] }, objects, recordedAt);
      const interruptions = new Set(attempts.flatMap((attempt) => attempt.interruptionEvidenceId ? [attempt.interruptionEvidenceId] : []));
      if (record.outcome === 'passed') record.resolves = prior.filter((target) => (target.outcome === 'failed' || target.outcome === 'blocked' || interruptions.has(target.id)) && canResolveOperationalEvidence(record, target, attempts)).map((target) => target.id);
      record.payloadDigest = evidenceDigest(record);
      this.insertEvidence(record, objects, context.operationId);
      this.db.prepare('INSERT INTO validation_results VALUES (?, ?, ?)').run(intent.id, record.id, context.operationId);
      return { task: this.taskState(task.taskId), evidenceId: record.id, evidenceSequence: record.sequence, attemptId: intent.id };
    });
  }

  private preflightReplay(payload: unknown, context: OperationalMutationContext): OperationalMutationResult | undefined {
    this.assertWritable(context);
    const digest = requestDigest(payload, context);
    const release = acquireOperationalWriteAuthority(this.acquireWriteAuthority);
    let result: OperationalMutationResult | undefined;
    try {
      result = this.readTransaction(() => { this.assertWritable(context); return this.replay(context, digest); });
      return result;
    } finally {
      try { assertOperationalWriteAuthority(release); }
      catch (error) { if (result) throw new OperationalCommitError(result.receipt); throw error; }
    }
  }

  private writeOperation(kind: OperationalMutationReceipt['commandKind'], payload: unknown, context: OperationalMutationContext, write: (recordedAt: string) => MutationChange): OperationalMutationResult {
    this.assertWritable(context);
    const digest = requestDigest(payload, context);
    let begun = false;
    let committedReceipt: OperationalMutationReceipt | undefined;
    let release: (() => void) | undefined;
    try {
      release = acquireOperationalWriteAuthority(this.acquireWriteAuthority);
      this.db.exec('BEGIN IMMEDIATE'); begun = true;
      this.assertWritable(context);
      this.assertTransactionIntegrity();
      const replay = this.replay(context, digest);
      if (replay) { this.assertWritable(context); this.db.exec('COMMIT'); begun = false; committedReceipt = replay.receipt; return replay; }
      const recordedAt = new Date().toISOString();
      const change = write(recordedAt);
      const meta = readOperationalMeta(this.db);
      const receipt: OperationalMutationReceipt = {
        schemaVersion: 'hadara.store.operation.v1', operationId: context.operationId, requestKey: context.requestKey, requestDigest: digest,
        commandKind: kind, projectId: meta.project_id, storeId: meta.store_id, generation: meta.generation,
        commitSequence: meta.commit_sequence + 1, committedAt: recordedAt, taskId: change.task.taskId, alias: change.task.alias,
        revision: change.task.revision, revisionDigest: change.task.digest,
        ...(change.evidenceId ? { evidenceId: change.evidenceId, evidenceSequence: change.evidenceSequence } : {}),
        ...(change.attemptId ? { attemptId: change.attemptId } : {}), ...(change.proofId ? { proofId: change.proofId } : {})
      };
      this.db.prepare('INSERT INTO operations VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(context.requestKey, context.operationId, digest, context.actorId, context.workspaceId, context.runId ?? null, meta.generation, receipt.commitSequence, operationalDigest(receipt), canonicalOperationalJson(receipt));
      this.db.prepare('INSERT INTO audit_events VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(receipt.commitSequence, context.operationId, change.task.taskId, kind, context.actorId, context.workspaceId, digest, recordedAt);
      this.db.prepare('UPDATE store_meta SET commit_sequence = ? WHERE singleton = 1').run(receipt.commitSequence);
      this.assertWritable(context);
      this.db.exec('COMMIT'); begun = false; committedReceipt = receipt;
      return { receipt, replayed: false };
    } catch (error) {
      if (committedReceipt) throw new OperationalCommitError(committedReceipt);
      if (begun) { try { this.db.exec('ROLLBACK'); } catch { /* A failed connection must not turn an unacknowledged write into success. */ } }
      throw operationalSqliteError(error);
    } finally {
      try { assertOperationalWriteAuthority(release); }
      catch (error) { if (committedReceipt) throw new OperationalCommitError(committedReceipt); throw error; }
    }
  }

  private assertWritable(context: OperationalMutationContext): void {
    if (this.readOnly) throw new OperationalStoreError('CAPABILITY_UNAVAILABLE', 'This connection is read-only. Open an explicitly selected writer to perform mutations.');
    assertOperationalWriteAuthority(this.assertWriteAuthority);
    this.assertContextIdentity(context);
  }

  private assertContextIdentity(context: OperationalMutationContext): void {
    const meta = readOperationalMeta(this.db);
    assertOperationalIdentity(meta, { expectedProjectId: context.projectId, expectedStoreId: context.storeId, expectedGeneration: context.storeGeneration });
    if (meta.store_id !== this.identity.storeId || meta.generation !== this.identity.generation || meta.project_id !== this.identity.projectId) throw new OperationalStoreError('STORE_GENERATION_MISMATCH', 'The connection identity changed; reopen through the declared store binding.');
  }

  private replay(context: OperationalMutationContext, digest: string): OperationalMutationResult | undefined {
    const row = this.db.prepare('SELECT * FROM operations WHERE request_key = ? OR operation_id = ?').get(context.requestKey, context.operationId);
    if (!row) return undefined;
    if (row.generation !== this.identity.generation) throw new OperationalStoreError('REQUEST_GENERATION_MISMATCH', 'This request identity belongs to an earlier store generation. Its immutable receipt remains history; use a new request identity for new work.');
    if (row.request_key !== context.requestKey || row.operation_id !== context.operationId || row.request_digest !== digest) throw new OperationalStoreError('REQUEST_PAYLOAD_CONFLICT', 'This request or operation identity already belongs to a different canonical mutation.');
    return { receipt: this.operationReceipt(row), replayed: true };
  }

  private createCapsule(command: Extract<OperationalMutationCommand, { kind: 'capsule.create' }>, operationId: string, recordedAt: string): OperationalTaskState {
    const meta = readOperationalMeta(this.db);
    const alias = command.alias ?? `T-${String(meta.next_alias).padStart(4, '0')}`;
    if (!/^T-\d{4}$/.test(alias)) throw new OperationalStoreError('TASK_ALIAS_EXHAUSTED', 'The supported human task alias range is exhausted.');
    if (this.db.prepare('SELECT 1 FROM task_aliases WHERE alias = ?').get(alias)
      || this.identity.schemaVersion === 4 && this.db.prepare('SELECT 1 FROM legacy_capsules WHERE alias=?').get(alias)) throw new OperationalStoreError('TASK_ALIAS_CONFLICT', 'The task alias already belongs to another permanent task.');
    const taskId = `task:${crypto.randomUUID()}`;
    this.db.prepare('INSERT INTO tasks VALUES (?, 1, 1, 0)').run(taskId);
    this.db.prepare('INSERT INTO task_aliases VALUES (?, ?)').run(alias, taskId);
    this.validateReferences(command.content, taskId);
    this.db.prepare('INSERT INTO capsule_revisions VALUES (?, 1, ?, ?, ?, ?, ?, ?)').run(taskId, operationalRevisionDigest(command.content, 'Draft'), command.content.title, 'Draft', canonicalOperationalJson(command.content), recordedAt, operationId);
    this.db.prepare('UPDATE store_meta SET next_alias = ? WHERE singleton = 1').run(Math.max(meta.next_alias, Number(alias.slice(2)) + 1));
    return this.taskState(taskId);
  }

  private adoptLegacy(command: Extract<OperationalMutationCommand, { kind: 'capsule.adopt-legacy' }>, operationId: string, recordedAt: string): OperationalTaskState {
    if (this.identity.schemaVersion !== 4) throw new OperationalStoreError('CAPABILITY_UNAVAILABLE', 'This store has no imported history capability.');
    const row = this.db.prepare('SELECT task_id, alias FROM legacy_capsules WHERE task_id=? OR alias=?').get(command.taskId, command.taskId);
    if (!row) throw new OperationalStoreError('TASK_NOT_FOUND', 'The requested capsule has no retained imported history.');
    if (command.expectedRevision !== 1 || this.db.prepare('SELECT 1 FROM tasks WHERE task_id=?').get(row.task_id!)) throw new OperationalStoreError('REVISION_CONFLICT', 'Adoption requires the untouched historical revision 1.');
    const taskId = String(row.task_id);
    this.db.prepare('INSERT INTO tasks VALUES (?, 2, 2, 0)').run(taskId);
    this.db.prepare('INSERT INTO task_aliases VALUES (?, ?)').run(row.alias!, taskId);
    this.validateReferences(command.content, taskId);
    this.db.prepare('INSERT INTO capsule_revisions VALUES (?, 2, ?, ?, ?, ?, ?, ?)').run(taskId, operationalRevisionDigest(command.content, 'In Progress'), command.content.title, 'In Progress', canonicalOperationalJson(command.content), recordedAt, operationId);
    return this.taskState(taskId);
  }

  private revise(task: OperationalTaskState, content: OperationalCapsuleContent, lifecycle: CapsuleLifecycleStatus, operationId: string, recordedAt: string): OperationalTaskState {
    assertOperationalContent(content);
    this.validateReferences(content, task.taskId);
    const revision = task.revision + 1;
    this.db.prepare('INSERT INTO capsule_revisions VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(task.taskId, revision, operationalRevisionDigest(content, lifecycle), content.title, lifecycle, canonicalOperationalJson(content), recordedAt, operationId);
    const updated = this.db.prepare('UPDATE tasks SET current_revision = ?, state_version = state_version + 1 WHERE task_id = ? AND current_revision = ? AND state_version = ?').run(revision, task.taskId, task.revision, task.stateVersion);
    if (updated.changes !== 1) throw new OperationalStoreError('REVISION_CONFLICT', 'The task revision changed before its replacement committed.');
    return this.taskState(task.taskId);
  }

  private expected(task: OperationalTaskState, revision: number): void {
    if (task.revision !== revision) throw new OperationalStoreError('REVISION_CONFLICT', 'The task has a different current revision. Read it before preparing a replacement.');
  }

  private assertEditable(task: OperationalTaskState): void {
    if (!['Draft', 'In Progress', 'Blocked'].includes(task.lifecycle)) throw new OperationalStoreError('CAPSULE_NOT_EDITABLE', 'Closed content requires an explicit reopen before authored or handoff replacement.');
  }

  private bump(taskId: string, sequence?: number): void {
    this.db.prepare('UPDATE tasks SET state_version = state_version + 1, evidence_frontier = MAX(evidence_frontier, ?) WHERE task_id = ?').run(sequence ?? 0, taskId);
  }

  private validateReferences(content: OperationalCapsuleContent, taskId: string): void {
    const refs = [...content.acceptance.flatMap((item) => item.evidenceRefs), ...content.validationChecks.flatMap((item) => item.evidenceRefs), ...content.risks.flatMap((item) => item.evidenceRefs), ...content.handoff.flatMap((item) => item.resolutionRefs)];
    for (const reference of new Set(refs)) this.requireTaskEvidence(reference, taskId);
    const decisions = new Set((content.decisions ?? []).map((item) => item.id));
    const risks = new Set(content.risks.map((item) => item.id));
    if ([...content.acceptance.flatMap((item) => item.decisionRefs), ...content.risks.flatMap((item) => item.decisionRefs)].some((reference) => !decisions.has(reference)) || content.acceptance.some((item) => item.riskRefs.some((reference) => !risks.has(reference)))) throw new OperationalStoreError('CONTENT_REFERENCE_NOT_FOUND', 'An authored decision or risk reference has no corresponding stable item.');
    for (const reference of content.acceptance.flatMap((item) => item.followUpRefs)) this.resolveAnyTaskId(reference);
  }

  private requireTaskEvidence(reference: string, taskId: string): void {
    const record = this.db.prepare('SELECT task_id FROM evidence_records WHERE evidence_id = ?').get(reference);
    if (!record) throw new OperationalStoreError('EVIDENCE_REFERENCE_NOT_FOUND', 'A new evidence reference must identify an existing immutable observation.');
    if (record.task_id !== taskId) throw new OperationalStoreError('EVIDENCE_TASK_MISMATCH', 'S3 evidence references are scoped to their owning task; cross-task evidence qualification is unsupported.');
  }

  private newEvidence(task: OperationalTaskState, input: Omit<OperationalEvidenceRecord, 'id' | 'taskId' | 'sequence' | 'payloadDigest' | 'recordedAt' | 'artifacts'>, objects: PreparedInlineObject[], recordedAt: string): OperationalEvidenceRecord {
    const sequence = Number(this.db.prepare('SELECT COALESCE(MAX(sequence), 0) + 1 AS next FROM evidence_records').get()?.next);
    if (sequence > OPERATIONAL_DOMAIN_LIMITS.evidenceRecords) throw new OperationalStoreError('STORE_EVIDENCE_LIMIT', 'This development store reached its bounded observation limit.');
    const id = `ev:${task.taskId}:${crypto.randomUUID()}`;
    const record: OperationalEvidenceRecord = { ...input, id, taskId: task.taskId, sequence, recordedAt, payloadDigest: '', artifacts: objects.map((item, index) => ({ reference: `${id}:artifact:${index + 1}`, visibility: item.visibility, artifactType: item.artifactType, sha256: item.sha256, byteLength: item.byteLength, availability: 'verified' })) };
    record.payloadDigest = evidenceDigest(record);
    assertOperationalEvidenceRecord(record);
    return record;
  }

  private insertEvidence(record: OperationalEvidenceRecord, objects: PreparedInlineObject[], operationId: string): void {
    assertOperationalEvidenceRecord(record);
    const prior = this.evidenceForTask(record.taskId);
    const attempts = this.attemptsForTask(record.taskId);
    for (const reference of [...record.resolves, ...record.supersedes]) {
      this.requireTaskEvidence(reference, record.taskId);
      const target = prior.find((item) => item.id === reference)!;
      if (!canResolveOperationalEvidence(record, target, attempts)) throw new OperationalStoreError('EVIDENCE_RELATION_INVALID', 'The requested resolution does not preserve check identity, append order or execution provenance.');
    }
    for (const item of objects) {
      const existing = this.db.prepare('SELECT byte_length, bytes FROM evidence_objects WHERE sha256 = ?').get(item.sha256);
      if (existing) {
        if (!(existing.bytes instanceof Uint8Array) || existing.byte_length !== item.byteLength || sha256(existing.bytes) !== item.sha256) throw new OperationalStoreError('EVIDENCE_OBJECT_CORRUPT', 'An existing immutable object failed verification; append never silently repairs it.');
      } else this.db.prepare('INSERT INTO evidence_objects VALUES (?, ?, ?, ?)').run(item.sha256, item.byteLength, item.bytes, 'inline-utf8');
    }
    this.db.prepare('INSERT INTO evidence_records VALUES (?, ?, ?, ?, ?, ?)').run(record.sequence, record.id, record.taskId, record.payloadDigest, canonicalOperationalJson(record), operationId);
    for (let index = 0; index < objects.length; index += 1) {
      const item = objects[index];
      this.db.prepare('INSERT INTO evidence_objects_refs VALUES (?, ?, ?, ?, ?)').run(record.id, index + 1, item.sha256, item.visibility, item.artifactType);
    }
    for (const kind of ['resolves', 'supersedes'] as const) for (const reference of record[kind]) this.db.prepare('INSERT INTO evidence_relations VALUES (?, ?, ?)').run(record.id, reference, kind);
    this.bump(record.taskId, record.sequence);
  }
}

function requestDigest(payload: unknown, context: OperationalMutationContext): string {
  return operationalDigest({ schemaVersion: 'hadara.store.request-digest.v1', context, payload });
}

function evidenceDigest(record: OperationalEvidenceRecord): string {
  const { payloadDigest: _payloadDigest, ...facts } = record;
  return operationalEvidencePayloadDigest(facts);
}

function assertionMetadata(check: OperationalCapsuleContent['validationChecks'][number], outcome: OperationalEvidenceRecord['outcome'], currentSubject: ValidationSubjectSnapshot, recordedAt: string): ValidationAttemptMetadata {
  const passed = outcome === 'passed';
  const failed = outcome === 'failed';
  return {
    schemaVersion: 'hadara.validation.attempt.v1', id: `va:${crypto.randomUUID()}`, check: check.label, checkKey: operationalCheckDigest(check).slice(7, 23),
    observedAt: recordedAt, completedAt: recordedAt, argvHash: check.argvHash,
    provenance: { kind: 'asserted', executor: 'direct-result', recorder: { nodeVersion: process.versions.node, platform: process.platform, arch: process.arch }, environment: 'inherited-not-captured' },
    execution: { exitCode: passed ? 0 : failed ? 1 : null, signal: null, timedOut: false, durationMs: 0, stdoutHash: sha256(''), stderrHash: sha256(''), commandStarted: false, failureKind: passed ? 'none' : failed ? 'non-zero-exit' : 'launch-error', failureClass: passed ? 'none' : failed ? 'assertion' : 'environment-setup' },
    subject: { state: currentSubject.state === 'available' ? 'stable' : 'unavailable', before: structuredClone(currentSubject), after: structuredClone(currentSubject) }
  };
}
