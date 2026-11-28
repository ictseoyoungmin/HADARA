import type { EvidenceAppendResult, EvidenceRecord } from '../evidence/evidence';
import type { EvidenceListIssue, EvidenceListRecord } from '../services/evidence-list';
import type { CreateTaskCapsuleOptions, TaskCapsule } from '../task/task-capsule';
import type { TaskCloseTransactionOptions } from '../task/close/execute';
import type { TaskCloseTransactionReport } from '../task/close/model';
import type { CapsuleSnapshot, CapsuleSummary } from './capsule-domain';

export interface LegacyCapsuleStoreCapabilities {
  backend: 'legacy-files';
  physicalCapsules: true;
  atomicSnapshots: false;
  contentRevision: 'digest-only';
  compareAndSwap: false;
  databaseTransactions: false;
  guardedLegacyClose: true;
  deliveryObservations: false;
  reportVersions: readonly ['hadara.task.list.v1', 'hadara.task.read.v1'];
}

export interface SqliteCapsuleReadCapabilities {
  backend: 'sqlite-staging';
  physicalCapsules: false;
  atomicSnapshots: true;
  contentRevision: 'immutable-revision';
  compareAndSwap: false;
  databaseTransactions: true;
  guardedLegacyClose: false;
  deliveryObservations: false;
  reportVersions: readonly ['hadara.store.inspect.v1'];
}

export interface OperationalCapsuleCapabilities {
  backend: 'sqlite-operational';
  physicalCapsules: false;
  atomicSnapshots: true;
  contentRevision: 'immutable-revision';
  compareAndSwap: boolean;
  databaseTransactions: true;
  guardedLegacyClose: false;
  guardedOperationalClose: boolean;
  deliveryObservations: false;
  reportVersions: readonly ['hadara.store.development.v1'];
}

export type CapsuleStoreCapabilities = LegacyCapsuleStoreCapabilities | SqliteCapsuleReadCapabilities | OperationalCapsuleCapabilities;

export const LEGACY_CAPSULE_CAPABILITIES: LegacyCapsuleStoreCapabilities = Object.freeze({
  backend: 'legacy-files',
  physicalCapsules: true,
  atomicSnapshots: false,
  contentRevision: 'digest-only',
  compareAndSwap: false,
  databaseTransactions: false,
  guardedLegacyClose: true,
  deliveryObservations: false,
  reportVersions: ['hadara.task.list.v1', 'hadara.task.read.v1'] as const
});

export interface LegacyCapsuleLocation {
  capsule: string;
  slug: string;
}

export interface CapsuleSummaryEntry {
  snapshot: CapsuleSummary;
  legacy?: LegacyCapsuleLocation;
}

export interface LegacyCapsuleSummaryEntry extends CapsuleSummaryEntry {
  legacy: LegacyCapsuleLocation;
}

export interface CapsuleListSnapshot {
  ok: true;
  capsules: CapsuleSummaryEntry[];
}

export interface LegacyCapsuleListSnapshot extends CapsuleListSnapshot {
  capsules: LegacyCapsuleSummaryEntry[];
}

export interface CapsuleReadSnapshot<TSnapshot extends CapsuleSummary = CapsuleSnapshot> {
  ok: boolean;
  taskId: string;
  snapshot?: TSnapshot;
  /** Materialization and raw source provenance never become domain requirements. */
  legacy?: LegacyCapsuleLocation & {
    files: Record<string, string>;
    authoredDocuments: Record<string, string>;
    evidenceIndex: EvidenceListRecord[];
  };
  issues: EvidenceListIssue[];
}

export type CapsuleQuery = { kind: 'list' } | { kind: 'task'; taskId: string; includePrivate?: boolean };

/** Synchronous to match both existing services and the qualified DatabaseSync driver. */
export interface CapsuleReader<TSnapshot extends CapsuleSummary = CapsuleSnapshot> {
  readonly capabilities: CapsuleStoreCapabilities;
  readSnapshot(query: { kind: 'list' }): CapsuleListSnapshot;
  readSnapshot(query: { kind: 'task'; taskId: string; includePrivate?: boolean }): CapsuleReadSnapshot<TSnapshot>;
}

export interface LegacyCapsuleReader extends CapsuleReader {
  readonly capabilities: LegacyCapsuleStoreCapabilities;
  readSnapshot(query: { kind: 'list' }): LegacyCapsuleListSnapshot;
  readSnapshot(query: { kind: 'task'; taskId: string; includePrivate?: boolean }): CapsuleReadSnapshot;
}

export interface LegacyCreateCommand {
  kind: 'legacy.create';
  title: string;
  options?: Pick<CreateTaskCapsuleOptions, 'templateId' | 'maxCreateRetries' | 'onBeforeCreateAttempt' | 'lockTimeoutMs' | 'targets'>;
}

export interface LegacyEvidenceAppendCommand {
  kind: 'legacy.evidence.append';
  record: Omit<EvidenceRecord, 'time'>;
}

export interface LegacyCloseCommand {
  kind: 'legacy.close';
  taskId: string;
  options?: TaskCloseTransactionOptions;
}

export type LegacyCapsuleCommand = LegacyCreateCommand | LegacyEvidenceAppendCommand | LegacyCloseCommand;

/** Existing command results retain their exact guards, errors, and path contracts. */
export interface CapsuleStore extends LegacyCapsuleReader {
  mutate(command: LegacyCreateCommand): TaskCapsule;
  mutate(command: LegacyEvidenceAppendCommand): EvidenceAppendResult;
  mutate(command: LegacyCloseCommand): TaskCloseTransactionReport;
}

export class CapsuleStoreCapabilityError extends Error {
  readonly code = 'CAPABILITY_UNAVAILABLE';

  constructor(capability: string) {
    super(`The legacy capsule store does not support ${capability}. No database backend or generic revision mutation is active.`);
    this.name = 'CapsuleStoreCapabilityError';
  }
}
