import type { EvidenceCategory, EvidenceOutcome } from '../evidence/evidence';
import type { EvidenceArtifactType } from '../evidence/normalizer';
import type { ValidationAttemptMetadata, ValidationSubjectSnapshot } from '../evidence/validation-attempt';
import type { CapsuleLifecycleStatus, CapsuleSnapshot, CapsuleSummary, PersistedCapsuleContentRevision } from './capsule-domain';
import type { SqliteUnresolvedImportRef } from './sqlite-import-types';
import type { CapsuleListSnapshot, CapsuleReader, CapsuleReadSnapshot } from './capsule-store';
import type { OperationalAttemptState, OperationalCapsuleContent, OperationalCloseEvaluation, OperationalEvidenceRecord, OperationalHandoffItem } from './operational-domain';

export const OPERATIONAL_SQLITE_SCHEMA_VERSION = 3;
export const OPERATIONAL_ATTACHMENT_LIMITS = { objectBytes: 1024 * 1024, requestBytes: 8 * 1024 * 1024, objects: 32 } as const;

export interface OperationalStoreIdentity {
  projectId: string;
  storeId: string;
  generation: string;
  schemaVersion: 2 | 3 | 4;
  minReaderVersion: 2 | 3 | 4;
  minWriterVersion: 2 | 3 | 4;
  createdAt: string;
}

/** Explicit runtime identity, not workspace attachment or lease authority. */
export interface OperationalMutationContext {
  projectId: string;
  storeId: string;
  storeGeneration: string;
  actorId: string;
  workspaceId: string;
  runId?: string;
  operationId: string;
  requestKey: string;
}

export interface OperationalInlineAttachment {
  text: string;
  visibility: 'public' | 'private';
  artifactType: EvidenceArtifactType;
}

export interface OperationalAssertedEvidenceInput {
  category: EvidenceCategory;
  outcome: EvidenceOutcome;
  visibility: 'public' | 'private';
  summary: string;
  checkId?: string;
  resolves?: string[];
  supersedes?: string[];
  attachments?: OperationalInlineAttachment[];
}

export type OperationalMutationCommand =
  | { kind: 'capsule.create'; alias?: string; content: OperationalCapsuleContent }
  | { kind: 'capsule.adopt-legacy'; taskId: string; expectedRevision: number; content: OperationalCapsuleContent }
  | { kind: 'capsule.resolve-legacy'; taskId: string; expectedRevision: number; referenceIds: string[]; reason: string; evidenceRefs: string[] }
  | { kind: 'capsule.update'; taskId: string; expectedRevision: number; content: OperationalCapsuleContent }
  | { kind: 'capsule.handoff'; taskId: string; expectedRevision: number; items: OperationalHandoffItem[] }
  | { kind: 'capsule.transition'; taskId: string; expectedRevision: number; status: 'Draft' | 'In Progress' | 'Blocked'; reason: string }
  | { kind: 'capsule.reopen'; taskId: string; expectedRevision: number; reason: string }
  | { kind: 'evidence.append'; taskId: string; evidence: OperationalAssertedEvidenceInput }
  | { kind: 'capsule.close'; taskId: string; expectedRevision: number }
  | { kind: 'validation.interrupt'; taskId: string; attemptId: string; reason: string };

export interface OperationalBeginValidationCommand {
  kind: 'validation.begin';
  taskId: string;
  expectedRevision: number;
  checkId: string;
}

/** Observations are service-owned and excluded from user mutation JSON. */
export interface OperationalMutationObservation {
  currentSubject?: ValidationSubjectSnapshot;
  expectedCloseBasisDigest?: string;
}

export interface OperationalValidationResultInput {
  attemptId: string;
  status: 'Passed' | 'Failed' | 'Blocked';
  summary: string;
  visibility: 'public' | 'private';
  validation: ValidationAttemptMetadata;
  attachments?: OperationalInlineAttachment[];
}

export interface OperationalMutationReceipt {
  schemaVersion: 'hadara.store.operation.v1';
  operationId: string;
  requestKey: string;
  requestDigest: string;
  commandKind: OperationalMutationCommand['kind'] | 'validation.begin' | 'validation.result';
  projectId: string;
  storeId: string;
  generation: string;
  commitSequence: number;
  committedAt: string;
  taskId: string;
  alias: string;
  revision: number;
  revisionDigest: string;
  evidenceId?: string;
  evidenceSequence?: number;
  attemptId?: string;
  proofId?: string;
}

export interface OperationalMutationResult {
  receipt: OperationalMutationReceipt;
  replayed: boolean;
}

export interface OperationalValidationIntent extends OperationalAttemptState {
  revision: number;
  checkLabel: string;
  startedAt: string;
  actorId: string;
  workspaceId: string;
  runId?: string;
  timeoutMs: number;
  sourcePolicy: 'hadara.validation.git-inputs.v2';
}

export interface OperationalBeginValidationResult extends OperationalMutationResult {
  intent: OperationalValidationIntent;
  /** True only for the new intent's creator; retries never launch another child. */
  shouldExecute: boolean;
  completedReceipt?: OperationalMutationReceipt;
  completedOutcome?: EvidenceOutcome;
}

export interface OperationalCloseProof {
  id: string;
  taskId: string;
  finalRevision: number;
  recordedAt: string;
  verdict: 'closed-valid';
  evaluation: OperationalCloseEvaluation;
}

export interface OperationalCapsuleSnapshot extends CapsuleSummary {
  contentRevision: PersistedCapsuleContentRevision;
  content: OperationalCapsuleContent;
  evidenceFrontier: number;
  evidence: OperationalEvidenceRecord[];
  evidenceVisibility: 'public' | 'including-private';
  attempts: OperationalAttemptState[];
  proof?: OperationalCloseProof;
  proofApplicability: 'not-evaluated' | 'current' | 'stale' | 'unverifiable';
  importedHistory?: ImportedHistoryMetadata;
}

export interface ImportedHistoryMetadata {
  importId: string;
  parserVersion: string;
  importedAt: string;
  historicalProof: 'not-reverified';
  unresolvedReferences: Array<SqliteUnresolvedImportRef & { id: string; resolved: boolean }>;
}

export interface HistoricalCapsuleSnapshot extends CapsuleSnapshot {
  contentRevision: PersistedCapsuleContentRevision;
  importedHistory: ImportedHistoryMetadata;
}

export interface OperationalCapsuleReadSnapshot extends CapsuleReadSnapshot<OperationalCapsuleSnapshot> {
  historical?: HistoricalCapsuleSnapshot;
}

export interface OperationalStoreInspection {
  authority: 'development-only' | 'project';
  identity: OperationalStoreIdentity;
  commitSequence: number;
  counts: { tasks: number; revisions: number; evidence: number; objects: number; attempts: number; pendingAttempts: number; proofs: number; operations: number; auditEvents: number };
  taskCount: number;
  truncated: boolean;
  tasks: Array<CapsuleSummary & { contentRevision: PersistedCapsuleContentRevision; evidenceFrontier: number; proofId?: string; historical?: true }>;
  runtime: { driver: 'node:sqlite'; nodeVersion: string; sqliteVersion: string; platform: 'linux' | 'win32'; journalMode: 'wal'; foreignKeys: true; synchronous: 'full'; busyTimeoutMs: number; readOnly: boolean; readEffects: 'sqlite-wal-coordination' };
}

export type OperationalAuthoredRevision = Pick<OperationalCapsuleSnapshot, 'identity' | 'lifecycle' | 'contentRevision' | 'content'>;

/** A single committed database view, independent of materialized document files. */
export interface OperationalStoreView {
  inspection: OperationalStoreInspection;
  snapshot?: OperationalCapsuleSnapshot;
  historical?: HistoricalCapsuleSnapshot;
}

export interface OperationalOpenOptions {
  expectedProjectId: string;
  expectedStoreId?: string;
  expectedGeneration?: string;
  readOnly?: boolean;
  /** Service-owned binding fence; never supplied by mutation request JSON. */
  assertWriteAuthority?: () => void;
  /** Excludes binding publication only for the short mutation transaction. */
  acquireWriteAuthority?: () => () => void;
}

export interface OperationalCapsuleStore extends CapsuleReader<OperationalCapsuleSnapshot> {
  /** Read-only preflight for optional write guards; payload equality remains the writer's responsibility. */
  hasCommittedRequest(context: OperationalMutationContext): boolean;
  readonly identity: OperationalStoreIdentity;
  inspect(options?: { taskId?: string; limit?: number }): OperationalStoreInspection;
  readAuthoredRevision(taskId: string, revision: number): OperationalAuthoredRevision;
  readView(options?: { taskId?: string; limit?: number; includePrivate?: boolean; currentSubject?: ValidationSubjectSnapshot }): OperationalStoreView;
  readSnapshot(query: { kind: 'list' }): CapsuleListSnapshot;
  readSnapshot(query: { kind: 'task'; taskId: string; includePrivate?: boolean; currentSubject?: ValidationSubjectSnapshot }): OperationalCapsuleReadSnapshot;
  mutate(command: OperationalMutationCommand, context: OperationalMutationContext, observation?: OperationalMutationObservation): OperationalMutationResult;
  beginValidation(command: OperationalBeginValidationCommand, context: OperationalMutationContext, input: { argvHash: string; timeoutMs: number; sourcePolicy: 'hadara.validation.git-inputs.v2' }): OperationalBeginValidationResult;
  recordValidation(input: OperationalValidationResultInput, context: OperationalMutationContext): OperationalMutationResult;
  close(): void;
}

/** Lifecycle completion belongs only to guarded close. */
export const OPERATIONAL_EDITABLE_STATUSES: readonly CapsuleLifecycleStatus[] = ['Draft', 'In Progress', 'Blocked'];
