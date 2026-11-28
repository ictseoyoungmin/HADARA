import type { EvidenceCategory, EvidenceOutcome } from './evidence';
import type { ValidationAttemptMetadata } from './validation-attempt';

/** The shared decision needs evidence facts, not a JSONL filename or artifact path. */
export interface EvidencePolicyRecord {
  id: string;
  category: EvidenceCategory;
  outcome: EvidenceOutcome;
  tags: readonly string[];
  persistedSchemaVersion?: string;
  validation?: ValidationAttemptMetadata;
  checkId?: string;
  definitionDigest?: string;
  provenance?: 'executed' | 'asserted';
}

export interface EvidenceRiskDisposition {
  id?: string;
  state: string;
  evidenceRefs: readonly string[];
}

/** Exact markers cannot bypass the provenance and check identity of a bound attempt. */
export function canResolveEvidence(target: EvidencePolicyRecord, candidate: EvidencePolicyRecord): boolean {
  if (!candidate.tags.includes(`resolves:${target.id}`) && !candidate.tags.includes(`supersedes:${target.id}`)) return false;
  return isEligibleEvidenceResolver(target, candidate);
}

/** Eligibility alone lets recorders choose automatic markers through this same policy. */
export function isEligibleEvidenceResolver(target: EvidencePolicyRecord, candidate: EvidencePolicyRecord): boolean {
  if (!['passed', 'recorded'].includes(candidate.outcome)) return false;
  if (target.provenance !== undefined && candidate.provenance !== target.provenance) return false;
  if (target.checkId !== undefined && (candidate.checkId !== target.checkId || candidate.definitionDigest !== target.definitionDigest)) return false;
  const previous = target.validation;
  const next = candidate.validation;
  if (previous) {
    if (!next || previous.provenance.kind !== next.provenance.kind || previous.checkKey !== next.checkKey || previous.argvHash !== next.argvHash) return false;
  } else if (next?.provenance.kind === 'asserted' && target.provenance === undefined) {
    // A new assertion cannot retroactively acquire an unknown historical execution.
    return false;
  }
  if (next && !usableResolutionSubject(next)) return false;
  if (next && (next.execution.exitCode !== 0 || next.execution.timedOut || next.execution.failureKind !== 'none'
    || (next.provenance.kind === 'executed' && !next.execution.commandStarted))) return false;
  return true;
}

/** Caller supplies only later immutable observations in their canonical append order. */
export function resolveTypedNegativeEvidence(
  target: EvidencePolicyRecord,
  later: readonly EvidencePolicyRecord[],
  risks: readonly EvidenceRiskDisposition[] = []
): { resolved: boolean; reference?: string } {
  const exact = later.find((candidate) => canResolveEvidence(target, candidate));
  if (exact) return { resolved: true, reference: exact.id };
  if (target.outcome === 'failed' && target.persistedSchemaVersion === 'hadara.evidence.v1') {
    const compatible = later.find((candidate) => candidate.persistedSchemaVersion === 'hadara.evidence.v1' && candidate.outcome === 'passed' && candidate.category === target.category);
    if (compatible) return { resolved: true, reference: compatible.id };
  }
  const allowed = target.outcome === 'failed'
    ? ['mitigated', 'resolved', 'accepted risk']
    : target.outcome === 'blocked' ? ['deferred', 'accepted risk', 'out of scope', 'not applicable', 'blocked'] : [];
  const risk = risks.find((item) => allowed.includes(item.state) && item.evidenceRefs.includes(target.id));
  return risk ? { resolved: true, reference: risk.id ? `risk:${risk.id}` : 'TASK.md#Risks / Follow-ups' } : { resolved: false };
}

function usableResolutionSubject(attempt: ValidationAttemptMetadata): boolean {
  const subject = attempt.subject;
  return subject.state === 'stable'
    || (subject.state === 'unavailable' && subject.before.state === 'unavailable' && subject.after.state === 'unavailable');
}
