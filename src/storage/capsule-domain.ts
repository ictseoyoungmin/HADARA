import type { AcceptanceReadinessAnalysis, AcceptanceRow } from '../task/acceptance';
import type { NormalizedEvidenceRecord } from '../evidence/normalizer';
import type { TaskHandoffContinuationDisposition } from '../task/handoff-continuation';

/** Domain values do not require a capsule directory or a materialized document. */
export type CapsuleLifecycleStatus = 'Draft' | 'In Progress' | 'Blocked' | 'Done' | 'Partial' | 'Superseded' | 'Archived';

export interface CapsuleIdentity {
  id: string;
  alias: string;
  /** A legacy alias is not a newly persisted, globally permanent identity. */
  kind: 'legacy-alias' | 'permanent';
}

export interface LegacyCapsuleContentRevision {
  kind: 'content-digest';
  digest: string;
  scope: 'legacy-authored-documents';
  /** This token observes content. The legacy backend does not implement CAS. */
  persisted: false;
}

export interface PersistedCapsuleContentRevision {
  kind: 'stored-revision';
  revision: number;
  digest: string;
  scope: 'capsule-revision';
  persisted: true;
}

export type CapsuleContentRevision = LegacyCapsuleContentRevision | PersistedCapsuleContentRevision;

export interface CapsuleSummary {
  identity: CapsuleIdentity;
  title: string;
  lifecycle: {
    owner: 'lifecycle-writer';
    recordedStatus: CapsuleLifecycleStatus | null;
    rawStatus: string;
  };
}

export interface CapsuleValidationDefinition {
  label: string;
  command?: string;
  gate: boolean | null;
  rawGate: string;
  rawStatus: string;
  evidenceText: string;
  /** Unknown columns remain data, not an inferred execution result. */
  cells: Record<string, string>;
}

export interface CapsuleHandoffItem {
  phase: 'pre-close' | 'post-close';
  step: string;
  reason: string;
  requiredReading: string;
  rawDisposition: string;
  rawCreateTask: string;
  normalized: {
    disposition: TaskHandoffContinuationDisposition;
    createTaskAllowed: boolean;
  } | null;
  /** Legacy fallback is provenance; both phases must not become new authority. */
  legacyFallback: boolean;
  cells: Record<string, string>;
}

export type EvidenceMaterialAvailability = 'unchecked' | 'present-unverified' | 'missing' | 'withheld' | 'verified' | 'corrupt';

export interface CapsuleEvidenceMaterial {
  reference: string;
  visibility: 'public' | 'private';
  artifactType: NormalizedEvidenceRecord['artifactType'];
  sha256?: string;
  byteLength?: number;
  availability: EvidenceMaterialAvailability;
}

export type CapsuleEvidence = Omit<NormalizedEvidenceRecord, 'artifacts' | 'legacy' | 'sourceLine'> & {
  artifacts: CapsuleEvidenceMaterial[];
};

export interface HistoricalProofApplicability {
  assessment: 'not-evaluated' | 'current' | 'stale' | 'unverifiable';
  scope: 'legacy-close-source' | 'immutable-subject';
  taggedEvidenceRefs: string[];
}

/** Observation is separate from approval and from the capsule's close verdict. */
export interface CapsuleDeliveryObservation {
  kind: 'commit' | 'push' | 'pull-request' | 'merge' | 'release';
  subjectDigest: string;
  observedAt: string;
  outcome: 'succeeded' | 'failed' | 'unknown';
  evidenceRef: string;
}

export interface CapsuleSnapshot extends CapsuleSummary {
  contentRevision: CapsuleContentRevision;
  authored: {
    goalMarkdown: string;
    scopeMarkdown: string;
    planMarkdown: string;
    risksMarkdown: string;
    /** Retain checklist/unknown legacy syntax as content without inventing rows. */
    acceptanceMarkdown: string;
    acceptance: AcceptanceRow[];
    validationMarkdown: string;
    validation: CapsuleValidationDefinition[];
    handoffMarkdown: string;
    handoff: CapsuleHandoffItem[];
  };
  evidence: CapsuleEvidence[];
  evidenceVisibility: 'public' | 'including-private';
  derived: {
    acceptanceReadiness: Omit<AcceptanceReadinessAnalysis, 'rows'> & { scope: 'structured-table' };
    proof: HistoricalProofApplicability;
    delivery: {
      support: 'unavailable-in-legacy' | 'unavailable-in-staging';
      observations: CapsuleDeliveryObservation[];
    };
  };
}
