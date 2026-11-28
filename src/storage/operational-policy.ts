import { redactSecrets } from '../core/redaction';
import { isEligibleEvidenceResolver, resolveTypedNegativeEvidence, type EvidencePolicyRecord } from '../evidence/domain-policy';
import { analyzeTypedAcceptanceEvidenceSemantics, classifyEvidenceStrength } from '../evidence/semantics';
import { isValidationAttemptMetadata, isValidationSubjectSnapshot, VALIDATION_OPERATIONAL_SOURCE_POLICY, type ValidationSubjectSnapshot } from '../evidence/validation-attempt';
import { analyzeAcceptanceRows } from '../task/acceptance';
import { explicitSeparateCapsuleIntent, hasExplicitSameTaskCloseInstruction, validateHandoffContinuationSemantics } from '../task/handoff-continuation';
import {
  OPERATIONAL_DOMAIN_LIMITS, OperationalDomainError, canonicalOperationalJson, operationalCheckDigest, operationalDigest, operationalRevisionDigest,
  type OperationalAttemptState, type OperationalCapsuleContent, type OperationalCheckDefinition, type OperationalCloseEvaluation,
  type OperationalCloseInput, type OperationalEvidenceRecord, type OperationalPolicyIssue
} from './operational-domain';

const CONTENT_KEYS = ['title', 'goalMarkdown', 'scopeMarkdown', 'planMarkdown', 'notesMarkdown', 'acceptance', 'validationChecks', 'risks', 'handoff', 'decisions'];
const ACCEPTANCE_KEYS = ['id', 'criterion', 'origin', 'required', 'deferrable', 'status', 'rawStatus', 'evidenceRefs', 'decisionRefs', 'riskRefs', 'followUpRefs'];
const ACCEPTANCE_STATUSES = ['Met', 'Not Met', 'In Progress', 'Pending', 'TBD', 'Deferred', 'Blocked', 'Partial', 'Not Applicable', 'Superseded', 'Follow-up Created', 'Accepted Risk', 'Unknown'];
const RISK_STATUSES = ['open', 'mitigated', 'resolved', 'accepted-risk', 'deferred', 'out-of-scope', 'not-applicable', 'blocked'];
const EVIDENCE_CATEGORIES = ['validation', 'implementation', 'release', 'security', 'policy', 'operation', 'decision', 'handoff', 'audit', 'note', 'observation'];
const EVIDENCE_OUTCOMES = ['passed', 'failed', 'blocked', 'unknown', 'recorded', 'not-applicable'];
const EVIDENCE_KEYS = ['id', 'taskId', 'sequence', 'payloadDigest', 'recordedAt', 'category', 'outcome', 'visibility', 'summary', 'provenance', 'attemptId', 'checkId', 'definitionDigest', 'validation', 'artifacts', 'resolves', 'supersedes'];
const POLICY = {
  id: 'hadara.operational-close', version: 1,
  sourcePolicy: VALIDATION_OPERATIONAL_SOURCE_POLICY,
  acceptance: 'shared-typed-rows-and-exact-evidence-v1',
  checks: 'stable-definition-argv-provenance-and-source-v1',
  execution: 'durable-intent-result-and-interruption-resolution-v1',
  handoff: 'all-rows-pre-close-terminal-explicit-create-v1',
  references: 'same-task-evidence-authored-decisions-risks-and-existing-followups-v1',
  proof: 'final-content-revision-and-relevant-immutable-evidence-v1'
} as const;

/** Strict domain shape at the write boundary; incomplete draft work is assessed by close. */
export function assertOperationalContent(value: unknown): asserts value is OperationalCapsuleContent {
  const fail = () => { throw new OperationalDomainError('STORE_CONTENT_INVALID', 'Native capsule content is malformed or exceeds its bounded typed contract.'); };
  if (!object(value) || !keys(value, CONTENT_KEYS) || !boundedJson(value, OPERATIONAL_DOMAIN_LIMITS.contentBytes)) return fail();
  if (!text(value.title, true) || !['goalMarkdown', 'scopeMarkdown', 'planMarkdown', 'notesMarkdown'].every((key) => text(value[key]))) return fail();
  if (!items(value.acceptance) || !items(value.validationChecks) || !items(value.risks) || !items(value.handoff)
    || (value.decisions !== undefined && !items(value.decisions))) return fail();
  for (const row of value.acceptance) {
    if (!object(row) || !keys(row, ACCEPTANCE_KEYS) || !id(row.id) || !text(row.criterion, true)
      || !oneOf(row.origin, ['original', 'planned', 'discovered', 'reviewer-feedback', 'generated', 'migration'])
      || typeof row.required !== 'boolean' || typeof row.deferrable !== 'boolean' || !oneOf(row.status, ACCEPTANCE_STATUSES)
      || row.rawStatus !== row.status || !['evidenceRefs', 'decisionRefs', 'riskRefs', 'followUpRefs'].every((key) => refs(row[key]))) return fail();
  }
  for (const check of value.validationChecks) {
    if (!object(check) || !keys(check, ['id', 'label', 'required', 'argvHash', 'requiredProvenance', 'evidenceRefs'])
      || !id(check.id) || !text(check.label, true) || redactSecrets(check.label) !== check.label || typeof check.required !== 'boolean' || !hash(check.argvHash)
      || !oneOf(check.requiredProvenance, ['executed', 'asserted', 'either']) || !refs(check.evidenceRefs)) return fail();
  }
  for (const risk of value.risks) {
    if (!object(risk) || !keys(risk, ['id', 'summary', 'status', 'evidenceRefs', 'decisionRefs']) || !id(risk.id)
      || !text(risk.summary, true) || !oneOf(risk.status, RISK_STATUSES) || !refs(risk.evidenceRefs) || !refs(risk.decisionRefs)) return fail();
  }
  for (const row of value.handoff) {
    if (!object(row) || !keys(row, ['id', 'phase', 'action', 'disposition', 'createTaskAllowed', 'reason', 'requiredReading', 'resolutionRefs'])
      || !id(row.id) || !oneOf(row.phase, ['pre-close', 'post-close']) || !text(row.action, true) || !text(row.reason)
      || !oneOf(row.disposition, ['actionable', 'waiting-for-operator', 'blocked', 'terminal', 'unresolved'])
      || typeof row.createTaskAllowed !== 'boolean' || !items(row.requiredReading) || !row.requiredReading.every((entry) => text(entry, true))
      || !refs(row.resolutionRefs)) return fail();
    if (validateHandoffContinuationSemantics({ disposition: row.disposition as string, createTask: row.createTaskAllowed ? 'yes' : 'no' })) return fail();
  }
  for (const decision of value.decisions ?? []) {
    if (!object(decision) || !keys(decision, ['id', 'summary']) || !id(decision.id) || !text(decision.summary, true)) return fail();
  }
  if (![value.acceptance, value.validationChecks, value.risks, value.handoff, value.decisions ?? []].every(uniqueIds)) return fail();
}

/** Storage facts have one provenance and one observation identity, never caller-assigned execution. */
export function assertOperationalEvidenceRecord(value: unknown): asserts value is OperationalEvidenceRecord {
  const fail = () => { throw new OperationalDomainError('STORE_EVIDENCE_INVALID', 'Stored native evidence does not satisfy its immutable typed contract.'); };
  if (!object(value) || !keys(value, EVIDENCE_KEYS) || !id(value.id) || !id(value.taskId) || !positiveInteger(value.sequence)
    || !hash(value.payloadDigest) || !timestamp(value.recordedAt) || !oneOf(value.category, EVIDENCE_CATEGORIES)
    || !oneOf(value.outcome, EVIDENCE_OUTCOMES) || !oneOf(value.visibility, ['public', 'private']) || !text(value.summary, true)
    || !oneOf(value.provenance, ['executed', 'asserted']) || !refs(value.resolves) || !refs(value.supersedes) || !items(value.artifacts)
    || (value.attemptId !== undefined && !id(value.attemptId)) || (value.checkId !== undefined && !id(value.checkId))
    || (value.definitionDigest !== undefined && !hash(value.definitionDigest)) || ((value.checkId === undefined) !== (value.definitionDigest === undefined))) return fail();
  if (value.validation !== undefined) {
    if (!isValidationAttemptMetadata(value.validation) || value.validation.provenance.kind !== value.provenance
      || value.validation.id !== value.attemptId || value.checkId === undefined || !boundedJson(value.validation, OPERATIONAL_DOMAIN_LIMITS.textBytes)) return fail();
    if (value.outcome === 'passed' && !successfulValidation(value.validation)) return fail();
  } else if (value.provenance === 'executed') return fail();
  for (const material of value.artifacts) {
    if (!object(material) || !keys(material, ['reference', 'visibility', 'artifactType', 'sha256', 'byteLength', 'availability'])
      || !id(material.reference) || !oneOf(material.visibility, ['public', 'private'])
      || !oneOf(material.artifactType, ['test-log', 'command-log', 'diff-summary', 'screenshot', 'note', 'unknown'])
      || !oneOf(material.availability, ['unchecked', 'present-unverified', 'missing', 'withheld', 'verified', 'corrupt'])
      || (material.sha256 !== undefined && !hash(material.sha256))
      || (material.byteLength !== undefined && !nonnegativeInteger(material.byteLength))
      || (material.availability === 'verified' && (!hash(material.sha256) || !nonnegativeInteger(material.byteLength)))) return fail();
  }
}

/** Shared by automatic recorder relations, explicit relation validation and close. No marker is required yet. */
export function canResolveOperationalEvidence(
  source: OperationalEvidenceRecord,
  target: OperationalEvidenceRecord,
  attempts: readonly OperationalAttemptState[]
): boolean {
  if (source.id === target.id || source.taskId !== target.taskId || source.sequence <= target.sequence) return false;
  const interrupted = interruptionAttempt(target, attempts);
  if (interrupted) {
    if (source.provenance !== 'executed' || source.outcome !== 'passed' || !source.validation
      || source.checkId !== interrupted.checkId || source.definitionDigest !== interrupted.definitionDigest
      || source.validation.argvHash !== interrupted.argvHash || !hasBoundExecution(source, attempts, false)) return false;
    return successfulValidation(source.validation) && stableNativeSubject(source.validation.subject);
  }
  if (source.provenance !== target.provenance) return false;
  if (!isEligibleEvidenceResolver(policyRecord(target), policyRecord(source))) return false;
  if (target.validation && !source.validation) return false;
  if (source.validation && !stableNativeSubject(source.validation.subject)) return false;
  return source.provenance !== 'executed' || hasBoundExecution(source, attempts, false);
}

/** Pure close assessment; service captures source, storage owns atomic revision/frontier recheck. */
export function evaluateOperationalClose(input: OperationalCloseInput): OperationalCloseEvaluation {
  assertOperationalContent(input.content);
  assertCloseFacts(input);
  const issues: OperationalPolicyIssue[] = [];
  const add = (code: string, message: string, reference?: string, severity: 'error' | 'warning' = 'error') => {
    issues.push({ severity, code, message, ...(reference ? { reference } : {}) });
  };
  const records = [...input.evidence].sort((left, right) => left.sequence - right.sequence);
  const byId = new Map(records.map((record) => [record.id, record]));
  const checks = new Map(input.content.validationChecks.map((check) => [check.id, check]));
  const relevant = new Set<string>();
  const qualifying = new Set<string>();
  const citedWitnesses = new Set<string>();
  const addReference = (reference: string, owner: string) => {
    if (!byId.has(reference)) add('EVIDENCE_REFERENCE_NOT_FOUND', 'An authored evidence reference does not resolve to this capsule.', owner);
    else relevant.add(reference);
  };

  if (!meaningful(input.content.goalMarkdown)) add('CAPSULE_GOAL_UNRESOLVED', 'Close requires a concrete capsule goal.');
  if (input.content.acceptance.length === 0) add('ACCEPTANCE_EMPTY', 'Close requires explicit acceptance criteria.');
  for (const blocker of analyzeAcceptanceRows(input.content.acceptance).blockers) {
    add(blocker.code, 'An acceptance criterion is not ready for completion.', blocker.row.id);
  }
  const decisions = new Set((input.content.decisions ?? []).map((decision) => decision.id));
  const risks = new Map(input.content.risks.map((risk) => [risk.id, risk]));
  const taskIds = new Set(input.knownTaskIds);
  for (const row of input.content.acceptance) {
    if (!meaningful(row.criterion)) add('ACCEPTANCE_CRITERION_UNRESOLVED', 'An acceptance criterion remains a placeholder.', row.id);
    row.evidenceRefs.forEach((reference) => addReference(reference, row.id));
    row.evidenceRefs.forEach((reference) => { if (byId.has(reference)) citedWitnesses.add(reference); });
    if (row.decisionRefs.some((reference) => !decisions.has(reference))) add('ACCEPTANCE_DECISION_NOT_FOUND', 'An acceptance decision reference has no authored decision.', row.id);
    if (row.riskRefs.some((reference) => !risks.has(reference))) add('ACCEPTANCE_RISK_NOT_FOUND', 'An acceptance risk reference has no authored risk.', row.id);
    if (row.followUpRefs.some((reference) => !taskIds.has(reference))) add('ACCEPTANCE_FOLLOWUP_NOT_FOUND', 'An acceptance follow-up reference has no task in this store.', row.id);
    if (row.status === 'Follow-up Created' && row.followUpRefs.some((reference) => reference === input.taskId || input.currentTaskAliases?.includes(reference))) add('ACCEPTANCE_FOLLOWUP_SELF_REFERENCE', 'A follow-up must identify a separate existing task.', row.id);
    if (row.status === 'Accepted Risk' && row.riskRefs.some((reference) => risks.get(reference)?.status !== 'accepted-risk')) {
      add('ACCEPTANCE_RISK_NOT_ACCEPTED', 'Accepted-risk criteria require explicitly accepted risk records.', row.id);
    }
  }
  for (const risk of input.content.risks) {
    risk.evidenceRefs.forEach((reference) => addReference(reference, risk.id));
    if (risk.decisionRefs.some((reference) => !decisions.has(reference))) add('RISK_DECISION_NOT_FOUND', 'A risk decision reference has no authored decision.', risk.id);
    if (['accepted-risk', 'deferred', 'out-of-scope', 'not-applicable'].includes(risk.status) && risk.decisionRefs.length === 0) {
      add('RISK_DISPOSITION_WITHOUT_DECISION', 'A residual-risk disposition requires an authored decision reference.', risk.id);
    }
  }
  if (input.content.handoff.length === 0) add('HANDOFF_EMPTY', 'Close requires an explicit handoff disposition.');
  for (const row of input.content.handoff) {
    if (!meaningful(row.action) || !meaningful(row.reason)) add('HANDOFF_UNRESOLVED', 'Every handoff row requires a concrete action and reason.', row.id);
    if (row.phase === 'pre-close' && (row.disposition !== 'terminal' || row.createTaskAllowed)) {
      add('HANDOFF_PRE_CLOSE_UNFINISHED', 'Every pre-close handoff row must be terminal before close.', row.id);
    }
    if ([input.taskId, ...(input.currentTaskAliases ?? [])].some((taskId) => hasExplicitSameTaskCloseInstruction(row.action, taskId))) {
      add('HANDOFF_SAME_TASK_CLOSE_STALE', 'A completed capsule cannot hand off an instruction to close itself again.', row.id);
    }
    if (row.phase === 'post-close' && explicitSeparateCapsuleIntent(row.action) && !row.createTaskAllowed) {
      add('HANDOFF_POST_CLOSE_SEPARATE_TASK_REQUIRES_CREATE', 'An explicit new or separate task continuation requires task creation to be enabled.', row.id);
    }
    row.resolutionRefs.forEach((reference) => addReference(reference, row.id));
  }
  if ((input.unresolvedReferences ?? 0) !== 0) add('STORE_REFERENCES_UNRESOLVED', 'Unresolved storage references must be settled before close.');

  const validRelations = records.map((record) => ({ ...record, resolves: record.resolves.filter((reference) => validRelation(record, reference)), supersedes: record.supersedes.filter((reference) => validRelation(record, reference)) }));
  function validRelation(source: OperationalEvidenceRecord, reference: string): boolean {
    const target = byId.get(reference);
    if (!target || !canResolveOperationalEvidence(source, target, input.attempts)) {
      add('EVIDENCE_RELATION_INVALID', 'An evidence relation does not preserve append order, check identity or provenance.', source.id);
      return false;
    }
    return true;
  }
  const policyRecords = validRelations.map(policyRecord);
  for (const issue of analyzeTypedAcceptanceEvidenceSemantics(input.content.acceptance, policyRecords)) {
    if (issue.severity === 'error') add(issue.code, 'Acceptance evidence does not support its recorded disposition.', issue.evidenceId);
  }
  const typedRisks = input.content.risks.map((risk) => ({ id: risk.id, state: risk.status.replace(/-/g, ' '), evidenceRefs: risk.evidenceRefs }));
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (record.outcome !== 'failed' && record.outcome !== 'blocked') continue;
    relevant.add(record.id);
    const resolved = resolveTypedNegativeEvidence(policyRecords[index], policyRecords.slice(index + 1), typedRisks);
    if (!resolved.resolved) add(record.outcome === 'failed' ? 'TASK_DONE_WITH_FAILED_EVIDENCE' : 'TASK_DONE_WITH_UNEXPLAINED_BLOCKED_EVIDENCE', 'A negative observation has no eligible later resolution or explicit risk disposition.', record.id);
    else if (resolved.reference && byId.has(resolved.reference)) relevant.add(resolved.reference);
  }
  for (const attempt of input.attempts) {
    if (attempt.state === 'pending') add('VALIDATION_ATTEMPT_PENDING', 'An execution intent has no durable outcome or explicit interruption.', attempt.id);
    const interruptionId = attempt.interruptionEvidenceId ?? (attempt.state === 'interrupted' ? attempt.evidenceId : undefined);
    if (interruptionId) {
      const interrupted = byId.get(interruptionId);
      if (!interrupted || !interruptionAttempt(interrupted, input.attempts)) {
        add('VALIDATION_INTERRUPTION_INVALID', 'An interrupted execution lacks its immutable interruption observation.', attempt.id);
        continue;
      }
      relevant.add(interruptionId);
      const resolver = validRelations.find((record) => record.resolves.includes(interruptionId) || record.supersedes.includes(interruptionId));
      if (!resolver) add('VALIDATION_INTERRUPTION_UNRESOLVED', 'An interrupted execution requires a later bound executed result that explicitly resolves its observation.', attempt.id);
      else relevant.add(resolver.id);
    }
  }

  for (const check of input.content.validationChecks) {
    check.evidenceRefs.forEach((reference) => addReference(reference, check.id));
    if (!check.required && check.evidenceRefs.length === 0) continue;
    const selected = check.evidenceRefs.length > 0
      ? check.evidenceRefs.flatMap((reference) => byId.has(reference) ? [byId.get(reference)!] : [])
      : [...records].reverse().filter((record) => record.checkId === check.id && record.definitionDigest === operationalCheckDigest(check) && provenancePermitted(record, check)).slice(0, 1);
    if (selected.length === 0) add('VALIDATION_REQUIRED_CHECK_MISSING', 'A declared required check has no matching immutable observation.', check.id);
    for (const record of selected) {
      relevant.add(record.id);
      if (qualifiesCheck(record, check, input, add)) qualifying.add(record.id);
    }
  }
  // Explicit acceptance witnesses bind today's source. Earlier resolved failures remain historical facts.
  for (const reference of citedWitnesses) {
    const record = byId.get(reference)!;
    if (record.outcome !== 'passed' || !record.validation) continue;
    const check = record.checkId ? checks.get(record.checkId) : undefined;
    if (!check) add('VALIDATION_CHECK_NOT_FOUND', 'A cited validation result has no current check definition.', record.id);
    else if (qualifiesCheck(record, check, input, add)) qualifying.add(record.id);
  }
  const substantive = records.filter((record) => classifyEvidenceStrength(record) === 'substantive-positive');
  if (![...qualifying].some((reference) => classifyEvidenceStrength(byId.get(reference)!) === 'substantive-positive')) {
    const fallback = [...substantive].reverse().find((record) => record.checkId && checks.has(record.checkId)
      && qualifiesCheck(record, checks.get(record.checkId)!, input, () => undefined, false));
    if (fallback) {
      relevant.add(fallback.id);
      if (qualifiesCheck(fallback, checks.get(fallback.checkId!)!, input, add)) qualifying.add(fallback.id);
    }
    else add('TASK_DONE_WITHOUT_SUBSTANTIVE_EVIDENCE', 'Close requires a successful current-source check observation with the declared provenance.');
  }
  if (qualifying.size > 0 && [...qualifying].every((reference) => byId.get(reference)?.visibility === 'private')) {
    add('TASK_DONE_WITH_PRIVATE_ONLY_EVIDENCE', 'All qualifying evidence is private; the public summary does not expose its material.', undefined, 'warning');
  }
  for (const reference of relevant) {
    const record = byId.get(reference)!;
    if (record.artifacts.some((material) => material.availability !== 'verified')) {
      add('EVIDENCE_MATERIAL_UNAVAILABLE', 'A required evidence material is missing, withheld, unverified or corrupt.', reference);
    }
  }
  if (input.currentSubject.state !== 'available' || input.currentSubject.policy !== VALIDATION_OPERATIONAL_SOURCE_POLICY) {
    add('VALIDATION_SOURCE_UNAVAILABLE', 'Native close requires an available source snapshot under the operational source policy.');
  }
  const relevantEvidenceIds = records.filter((record) => relevant.has(record.id)).map((record) => record.id);
  const evidenceDigest = operationalDigest(relevantEvidenceIds.map((reference) => ({ id: reference, payloadDigest: byId.get(reference)!.payloadDigest })));
  const policyDigest = operationalDigest(POLICY);
  const finalRevision = input.currentRevision + 1;
  const finalRevisionDigest = operationalRevisionDigest(input.content, 'Done');
  const qualifyingEvidenceIds = records.filter((record) => qualifying.has(record.id)).map((record) => record.id);
  const basisDigest = operationalDigest({ projectId: input.projectId, taskId: input.taskId, finalRevision, finalRevisionDigest, evidenceFrontier: input.evidenceFrontier, evidenceDigest, qualifyingEvidenceIds, policyDigest, subject: subjectIdentity(input.currentSubject) });
  return {
    ok: !issues.some((issue) => issue.severity === 'error'), issues: uniqueIssues(issues), finalRevision, finalRevisionDigest,
    evidenceFrontier: input.evidenceFrontier, qualifyingEvidenceIds, relevantEvidenceIds, evidenceDigest, policyDigest,
    verifier: { id: 'hadara.operational-close', version: 1 }, subject: structuredClone(input.currentSubject), basisDigest
  };
}

/** Recorded verdict remains immutable. This only assesses its applicability to current facts. */
export function evaluateOperationalProofApplicability(
  proof: OperationalCloseEvaluation,
  input: OperationalCloseInput
): 'current' | 'stale' | 'unverifiable' {
  assertOperationalCloseEvaluation(proof, { projectId: input.projectId, taskId: input.taskId, evidence: input.evidence });
  assertOperationalContent(input.content);
  if (!proof.ok || input.lifecycle !== 'Done' || input.currentRevision !== proof.finalRevision
    || operationalRevisionDigest(input.content, 'Done') !== proof.finalRevisionDigest || operationalDigest(POLICY) !== proof.policyDigest) return 'stale';
  const current = evaluateOperationalClose(input);
  if (current.evidenceDigest !== proof.evidenceDigest) return 'stale';
  if (input.currentSubject.state !== 'available') {
    const unavailableConsequences = ['EVIDENCE_MATERIAL_UNAVAILABLE', 'VALIDATION_SOURCE_UNAVAILABLE', 'VALIDATION_SOURCE_STALE', 'TASK_DONE_WITHOUT_SUBSTANTIVE_EVIDENCE'];
    return current.issues.some((issue) => issue.severity === 'error' && !unavailableConsequences.includes(issue.code)) ? 'stale' : 'unverifiable';
  }
  if (canonicalOperationalJson(subjectIdentity(current.subject)) !== canonicalOperationalJson(subjectIdentity(proof.subject))) return 'stale';
  if (current.issues.some((issue) => issue.severity === 'error' && !['EVIDENCE_MATERIAL_UNAVAILABLE', 'VALIDATION_SOURCE_UNAVAILABLE'].includes(issue.code))) return 'stale';
  return current.ok ? 'current' : 'unverifiable';
}

/** Verify frozen proof data without treating a historical verdict as a fresh approval. */
export function assertOperationalCloseEvaluation(
  value: unknown,
  context: { projectId: string; taskId: string; evidence?: readonly OperationalEvidenceRecord[] }
): asserts value is OperationalCloseEvaluation {
  const fail = () => { throw new OperationalDomainError('STORE_PROOF_INVALID', 'A stored close evaluation does not match its bounded immutable proof basis.'); };
  if (!object(value) || !keys(value, ['ok', 'issues', 'finalRevision', 'finalRevisionDigest', 'evidenceFrontier', 'qualifyingEvidenceIds', 'relevantEvidenceIds', 'evidenceDigest', 'policyDigest', 'verifier', 'subject', 'basisDigest'])
    || typeof value.ok !== 'boolean' || !Array.isArray(value.issues) || value.issues.length > OPERATIONAL_DOMAIN_LIMITS.evidenceRecords
    || !positiveInteger(value.finalRevision) || !hash(value.finalRevisionDigest) || !nonnegativeInteger(value.evidenceFrontier)
    || !proofRefs(value.qualifyingEvidenceIds) || !proofRefs(value.relevantEvidenceIds) || !hash(value.evidenceDigest) || !hash(value.policyDigest)
    || !hash(value.basisDigest) || !object(value.verifier) || !keys(value.verifier, ['id', 'version'])
    || value.verifier.id !== 'hadara.operational-close' || value.verifier.version !== 1
    || !isValidationSubjectSnapshot(value.subject) || value.subject.policy !== VALIDATION_OPERATIONAL_SOURCE_POLICY) return fail();
  for (const issue of value.issues) {
    if (!object(issue) || !keys(issue, ['severity', 'code', 'message', 'reference']) || !oneOf(issue.severity, ['error', 'warning'])
      || !id(issue.code) || !text(issue.message, true) || (issue.reference !== undefined && !id(issue.reference))) return fail();
  }
  if (value.ok !== !value.issues.some((issue) => (issue as OperationalPolicyIssue).severity === 'error')
    || value.qualifyingEvidenceIds.some((reference) => !(value.relevantEvidenceIds as string[]).includes(reference))
    || (value.ok && (value.qualifyingEvidenceIds.length === 0 || value.subject.state !== 'available' || value.finalRevision < 2))) return fail();
  const expected = operationalDigest({ projectId: context.projectId, taskId: context.taskId, finalRevision: value.finalRevision,
    finalRevisionDigest: value.finalRevisionDigest, evidenceFrontier: value.evidenceFrontier, evidenceDigest: value.evidenceDigest, qualifyingEvidenceIds: value.qualifyingEvidenceIds,
    policyDigest: value.policyDigest, subject: subjectIdentity(value.subject) });
  if (expected !== value.basisDigest) return fail();
  if (context.evidence) {
    const records = new Map(context.evidence.map((record) => [record.id, record]));
    if (value.relevantEvidenceIds.some((reference) => !records.has(reference) || records.get(reference)!.taskId !== context.taskId
      || records.get(reference)!.sequence > Number(value.evidenceFrontier))) return fail();
    const frozen = value.relevantEvidenceIds.map((reference) => ({ id: reference, payloadDigest: records.get(reference)!.payloadDigest }));
    if (operationalDigest(frozen) !== value.evidenceDigest) return fail();
  }
}

export function qualifiesCheck(record: OperationalEvidenceRecord, check: OperationalCheckDefinition, input: OperationalCloseInput, add: (code: string, message: string, reference?: string) => void, requireCurrentSource = true): boolean {
  const fail = (code: string, message: string) => { add(code, message, record.id); return false; };
  if (record.checkId !== check.id || record.definitionDigest !== operationalCheckDigest(check) || !record.validation
    || record.validation.argvHash !== check.argvHash || record.validation.check !== check.label) return fail('VALIDATION_CHECK_DEFINITION_MISMATCH', 'The observation is not bound to the current immutable check definition.');
  if (!provenancePermitted(record, check)) return fail('VALIDATION_PROVENANCE_INELIGIBLE', 'The observation provenance is not permitted by the declared check.');
  if (record.provenance === 'executed' && !hasBoundExecution(record, input.attempts, true)) return fail('VALIDATION_EXECUTION_UNBOUND', 'Executed evidence has no matching durable completed intent and result.');
  if (record.outcome !== 'passed' || !successfulValidation(record.validation)) return fail('VALIDATION_CHECK_NOT_PASSED', 'The selected check observation does not record a successful result.');
  if (!stableNativeSubject(record.validation.subject)) return fail('VALIDATION_SOURCE_UNSTABLE', 'The observation does not bind an available stable operational source snapshot.');
  if (requireCurrentSource && !sameSource(record.validation.subject.after, input.currentSubject)) return fail('VALIDATION_SOURCE_STALE', 'The observation source differs from the currently captured project source.');
  return true;
}

function assertCloseFacts(input: OperationalCloseInput): void {
  const fail = () => { throw new OperationalDomainError('STORE_CLOSE_FACTS_INVALID', 'Close facts are inconsistent, malformed or exceed their bounded contract.'); };
  if (!projectIdentity(input.projectId) || !id(input.taskId) || !positiveInteger(input.currentRevision)
    || !oneOf(input.lifecycle, ['Draft', 'In Progress', 'Blocked', 'Done', 'Partial', 'Superseded', 'Archived'])
    || !nonnegativeInteger(input.evidenceFrontier) || !Array.isArray(input.evidence) || input.evidence.length > OPERATIONAL_DOMAIN_LIMITS.evidenceRecords
    || !Array.isArray(input.attempts) || input.attempts.length > OPERATIONAL_DOMAIN_LIMITS.evidenceRecords
    || !Array.isArray(input.knownTaskIds) || input.knownTaskIds.length > OPERATIONAL_DOMAIN_LIMITS.evidenceRecords * 2 || !input.knownTaskIds.every(id)
    || (input.currentTaskAliases !== undefined && !refs(input.currentTaskAliases))
    || !isValidationSubjectSnapshot(input.currentSubject) || (input.unresolvedReferences !== undefined && !nonnegativeInteger(input.unresolvedReferences))) return fail();
  const sequence = new Set<number>();
  for (const record of input.evidence) {
    assertOperationalEvidenceRecord(record);
    if (record.taskId !== input.taskId || record.sequence > input.evidenceFrontier || sequence.has(record.sequence)) return fail();
    sequence.add(record.sequence);
  }
  if (!uniqueIds(input.evidence) || !uniqueIds(input.attempts)) return fail();
  for (const attempt of input.attempts) {
    if (!object(attempt) || !id(attempt.id) || attempt.taskId !== input.taskId || !id(attempt.checkId) || !hash(attempt.definitionDigest) || !hash(attempt.argvHash)
      || !oneOf(attempt.state, ['pending', 'completed', 'interrupted']) || (attempt.evidenceId !== undefined && !id(attempt.evidenceId))
      || (attempt.interruptionEvidenceId !== undefined && !id(attempt.interruptionEvidenceId))) return fail();
  }
}

function policyRecord(record: OperationalEvidenceRecord): EvidencePolicyRecord {
  return { id: record.id, category: record.category, outcome: record.outcome, provenance: record.provenance,
    tags: [...record.resolves.map((reference) => `resolves:${reference}`), ...record.supersedes.map((reference) => `supersedes:${reference}`)],
    ...(record.checkId ? { checkId: record.checkId, definitionDigest: record.definitionDigest } : {}), ...(record.validation ? { validation: record.validation } : {}) };
}

function interruptionAttempt(record: OperationalEvidenceRecord, attempts: readonly OperationalAttemptState[]): OperationalAttemptState | undefined {
  if (record.provenance !== 'asserted' || record.outcome !== 'unknown' || record.validation || !record.attemptId) return undefined;
  return attempts.find((attempt) => attempt.id === record.attemptId && attempt.taskId === record.taskId
    && attempt.checkId === record.checkId && attempt.definitionDigest === record.definitionDigest
    && (attempt.interruptionEvidenceId === record.id || (attempt.state === 'interrupted' && attempt.evidenceId === record.id)));
}

function hasBoundExecution(record: OperationalEvidenceRecord, attempts: readonly OperationalAttemptState[], requireCompleted: boolean): boolean {
  return !!record.validation && attempts.some((attempt) => attempt.id === record.attemptId && attempt.id === record.validation!.id
    && attempt.taskId === record.taskId && attempt.checkId === record.checkId && attempt.definitionDigest === record.definitionDigest
    && attempt.argvHash === record.validation!.argvHash && (!requireCompleted || (attempt.state === 'completed' && attempt.evidenceId === record.id))
    && (attempt.evidenceId === undefined || attempt.state !== 'completed' || attempt.evidenceId === record.id));
}

function stableNativeSubject(subject: NonNullable<OperationalEvidenceRecord['validation']>['subject']): boolean {
  return subject.state === 'stable' && subject.before.state === 'available' && subject.after.state === 'available'
    && subject.before.policy === VALIDATION_OPERATIONAL_SOURCE_POLICY && sameSource(subject.before, subject.after);
}

function sameSource(left: ValidationSubjectSnapshot, right: ValidationSubjectSnapshot): boolean {
  return left.state === 'available' && right.state === 'available' && left.policy === right.policy
    && left.manifestHash === right.manifestHash && canonicalOperationalJson(left.scope) === canonicalOperationalJson(right.scope);
}

function subjectIdentity(subject: ValidationSubjectSnapshot): unknown {
  if (subject.state !== 'available') return { state: subject.state, policy: subject.policy, reason: subject.reason };
  return { state: subject.state, kind: subject.kind, policy: subject.policy, manifestHash: subject.manifestHash, scope: subject.scope };
}

function successfulValidation(validation: NonNullable<OperationalEvidenceRecord['validation']>): boolean {
  return validation.execution.exitCode === 0 && validation.execution.signal === null && !validation.execution.timedOut
    && validation.execution.failureKind === 'none' && validation.execution.failureClass === 'none'
    && (validation.provenance.kind !== 'executed' || validation.execution.commandStarted);
}

function provenancePermitted(record: OperationalEvidenceRecord, check: OperationalCheckDefinition): boolean {
  return check.requiredProvenance === 'either' || check.requiredProvenance === record.provenance;
}

function object(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function keys(value: Record<string, unknown>, allowed: readonly string[]): boolean { return Object.keys(value).every((key) => allowed.includes(key)); }
function items(value: unknown): value is unknown[] { return Array.isArray(value) && value.length <= OPERATIONAL_DOMAIN_LIMITS.items; }
function id(value: unknown): value is string { return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(value) && redactSecrets(value) === value; }
function projectIdentity(value: unknown): value is string { return typeof value === 'string' && value.length > 0 && value.length <= 512 && Array.from(value).length <= 256 && Buffer.from(value, 'utf8').toString('utf8') === value && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value) && redactSecrets(value) === value; }
function refs(value: unknown): value is string[] { return items(value) && value.every(id) && new Set(value).size === value.length; }
function proofRefs(value: unknown): value is string[] { return Array.isArray(value) && value.length <= OPERATIONAL_DOMAIN_LIMITS.evidenceRecords && value.every(id) && new Set(value).size === value.length; }
function text(value: unknown, nonempty = false): value is string { return typeof value === 'string' && (!nonempty || value.trim().length > 0) && !value.includes('\0') && Buffer.byteLength(value, 'utf8') <= OPERATIONAL_DOMAIN_LIMITS.textBytes; }
function oneOf(value: unknown, values: readonly string[]): value is string { return typeof value === 'string' && values.includes(value); }
function hash(value: unknown): value is string { return typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value); }
function nonnegativeInteger(value: unknown): value is number { return Number.isSafeInteger(value) && Number(value) >= 0; }
function positiveInteger(value: unknown): value is number { return nonnegativeInteger(value) && value > 0; }
function timestamp(value: unknown): value is string { return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value)); }
function meaningful(value: string): boolean { return value.trim().length > 0 && !/^(?:tbd|todo|pending|unknown|placeholder|n\/a|[-.]+)$/i.test(value.trim()); }
function uniqueIds(values: unknown[]): boolean { const ids = values.map((value) => object(value) ? value.id : undefined); return !ids.includes(undefined) && new Set(ids).size === ids.length; }
function boundedJson(value: unknown, limit: number): boolean { try { return Buffer.byteLength(JSON.stringify(value), 'utf8') <= limit; } catch { return false; } }
function uniqueIssues(issues: OperationalPolicyIssue[]): OperationalPolicyIssue[] { return [...new Map(issues.map((issue) => [`${issue.severity}:${issue.code}:${issue.reference ?? ''}`, issue])).values()]; }
