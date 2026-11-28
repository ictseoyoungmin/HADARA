import crypto from 'node:crypto';
import type { EvidenceCategory, EvidenceOutcome } from '../evidence/evidence';
import type { ValidationAttemptMetadata, ValidationSubjectSnapshot } from '../evidence/validation-attempt';
import type { AcceptanceRow } from '../task/acceptance';
import type { TaskHandoffContinuationDisposition } from '../task/handoff-continuation';
import type { CapsuleEvidenceMaterial, CapsuleLifecycleStatus } from './capsule-domain';

export const OPERATIONAL_DOMAIN_LIMITS = { contentBytes: 1_048_576, textBytes: 65_536, items: 1_000, evidenceRecords: 100_000 } as const;

export interface OperationalCheckDefinition {
  id: string;
  label: string;
  required: boolean;
  argvHash: string;
  requiredProvenance: 'executed' | 'asserted' | 'either';
  /** Selecting observations does not change the check definition digest. */
  evidenceRefs: string[];
}

export interface OperationalHandoffItem {
  id: string;
  phase: 'pre-close' | 'post-close';
  action: string;
  disposition: TaskHandoffContinuationDisposition;
  createTaskAllowed: boolean;
  reason: string;
  requiredReading: string[];
  resolutionRefs: string[];
}

export interface OperationalRiskDisposition {
  id: string;
  summary: string;
  status: 'open' | 'mitigated' | 'resolved' | 'accepted-risk' | 'deferred' | 'out-of-scope' | 'not-applicable' | 'blocked';
  evidenceRefs: string[];
  decisionRefs: string[];
}

/** Native authored state has no editable Markdown copy of its typed tables. */
export interface OperationalCapsuleContent {
  title: string;
  goalMarkdown: string;
  scopeMarkdown: string;
  planMarkdown: string;
  notesMarkdown: string;
  /** rawStatus is the validated mirror of status, never a second status authority. */
  acceptance: AcceptanceRow[];
  validationChecks: OperationalCheckDefinition[];
  risks: OperationalRiskDisposition[];
  handoff: OperationalHandoffItem[];
  decisions?: Array<{ id: string; summary: string }>;
}

/** Immutable storage facts. Generic command inputs cannot assign these fields. */
export interface OperationalEvidenceRecord {
  id: string;
  taskId: string;
  sequence: number;
  payloadDigest: string;
  recordedAt: string;
  category: EvidenceCategory;
  outcome: EvidenceOutcome;
  visibility: 'public' | 'private';
  summary: string;
  provenance: 'executed' | 'asserted';
  /** Bound by the execution ledger, including explicitly interrupted attempts. */
  attemptId?: string;
  checkId?: string;
  definitionDigest?: string;
  validation?: ValidationAttemptMetadata;
  artifacts: CapsuleEvidenceMaterial[];
  resolves: string[];
  supersedes: string[];
}

/** Minimal view of the durable execution ledger needed by close policy. */
export interface OperationalAttemptState {
  id: string;
  taskId: string;
  checkId: string;
  definitionDigest: string;
  argvHash: string;
  state: 'pending' | 'completed' | 'interrupted';
  evidenceId?: string;
  interruptionEvidenceId?: string;
}

export interface OperationalPolicyIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  reference?: string;
}

export interface OperationalCloseInput {
  projectId: string;
  taskId: string;
  currentRevision: number;
  lifecycle: CapsuleLifecycleStatus;
  content: OperationalCapsuleContent;
  evidenceFrontier: number;
  evidence: OperationalEvidenceRecord[];
  attempts: OperationalAttemptState[];
  /** Server-resolved task identities and aliases; task existence is immutable in S3. */
  knownTaskIds: string[];
  /** The current task's aliases cannot masquerade as a separate follow-up. */
  currentTaskAliases?: string[];
  /** Captured by the service against the declared project; never a JSON command field. */
  currentSubject: ValidationSubjectSnapshot;
  unresolvedReferences?: number;
}

export interface OperationalCloseEvaluation {
  ok: boolean;
  issues: OperationalPolicyIssue[];
  finalRevision: number;
  finalRevisionDigest: string;
  evidenceFrontier: number;
  qualifyingEvidenceIds: string[];
  relevantEvidenceIds: string[];
  evidenceDigest: string;
  policyDigest: string;
  verifier: { id: 'hadara.operational-close'; version: 1 };
  subject: ValidationSubjectSnapshot;
  basisDigest: string;
}

export class OperationalDomainError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'OperationalDomainError';
  }
}

export function operationalDigest(value: unknown): string {
  return `sha256:${crypto.createHash('sha256').update(canonicalOperationalJson(value)).digest('hex')}`;
}

export function canonicalOperationalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalOperationalJson).join(',')}]`;
  return `{${Object.keys(value).sort().filter((key) => (value as Record<string, unknown>)[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${canonicalOperationalJson((value as Record<string, unknown>)[key])}`).join(',')}}`;
}

export function operationalCheckDigest(check: OperationalCheckDefinition): string {
  const { evidenceRefs: _observations, ...definition } = check;
  return operationalDigest({ schemaVersion: 'hadara.operational-check.v1', ...definition });
}

export function operationalRevisionDigest(content: OperationalCapsuleContent, lifecycle: CapsuleLifecycleStatus): string {
  return operationalDigest({ schemaVersion: 'hadara.operational-capsule.v1', content, lifecycle });
}
