import { describe, expect, it } from 'vitest';
import { canResolveEvidence, type EvidencePolicyRecord } from '../../src/evidence/domain-policy';
import { VALIDATION_OPERATIONAL_SOURCE_POLICY, VALIDATION_SOURCE_POLICY, validationSourceScopeForPolicy, type ValidationAttemptMetadata, type ValidationSubjectSnapshot } from '../../src/evidence/validation-attempt';
import { operationalCheckDigest, operationalDigest, operationalRevisionDigest, type OperationalAttemptState, type OperationalCapsuleContent, type OperationalCloseInput, type OperationalEvidenceRecord } from '../../src/storage/operational-domain';
import { assertOperationalCloseEvaluation, assertOperationalContent, assertOperationalEvidenceRecord, canResolveOperationalEvidence, evaluateOperationalClose, evaluateOperationalProofApplicability } from '../../src/storage/operational-policy';

const hash = (value: string) => operationalDigest(value);
const taskId = 'task:11111111-1111-4111-8111-111111111111';
const evidenceId = 'ev:11111111-1111-4111-8111-111111111111';
const attemptId = 'va:11111111-1111-4111-8111-111111111111';

function subject(): ValidationSubjectSnapshot {
  return { state: 'available', kind: 'git-worktree-input-manifest', policy: VALIDATION_OPERATIONAL_SOURCE_POLICY,
    manifestHash: hash('source'), fileCount: 1, headCommit: null, scope: validationSourceScopeForPolicy(VALIDATION_OPERATIONAL_SOURCE_POLICY) };
}

function content(): OperationalCapsuleContent {
  return {
    title: 'Native capsule', goalMarkdown: 'Implement checked behavior without materialized documents.', scopeMarkdown: 'Typed store commands.', planMarkdown: 'Validate the implementation.', notesMarkdown: '',
    acceptance: [{ id: 'AC-1', criterion: 'The required check passed.', origin: 'original', required: true, deferrable: false, status: 'Met', rawStatus: 'Met', evidenceRefs: [evidenceId], decisionRefs: [], riskRefs: [], followUpRefs: [] }],
    validationChecks: [{ id: 'check:unit', label: 'Unit validation', required: true, argvHash: hash(['node', 'test.js']), requiredProvenance: 'executed', evidenceRefs: [] }],
    risks: [], handoff: [{ id: 'handoff:finished', phase: 'pre-close', action: 'Implementation and review are complete.', disposition: 'terminal', createTaskAllowed: false, reason: 'No remaining pre-close work.', requiredReading: [], resolutionRefs: [] }]
  };
}

function validation(provenance: 'executed' | 'asserted' = 'executed'): ValidationAttemptMetadata {
  return {
    schemaVersion: 'hadara.validation.attempt.v1', id: attemptId, check: 'Unit validation', checkKey: 'a'.repeat(16),
    observedAt: '2026-11-28T00:00:00.000Z', completedAt: '2026-11-28T00:00:01.000Z', argvHash: hash(['node', 'test.js']),
    provenance: { kind: provenance, executor: provenance === 'executed' ? 'node-child-process' : 'direct-result', recorder: { nodeVersion: '22.23.5', platform: 'linux', arch: 'x64' }, environment: 'inherited-not-captured' },
    execution: { exitCode: 0, signal: null, timedOut: false, durationMs: 1, stdoutHash: hash(''), stderrHash: hash(''), commandStarted: provenance === 'executed', failureKind: 'none', failureClass: 'none' },
    subject: { state: 'stable', before: subject(), after: subject() }
  };
}

function evidence(overrides: Partial<OperationalEvidenceRecord> = {}): OperationalEvidenceRecord {
  return {
    id: evidenceId, taskId, sequence: 1, payloadDigest: hash('evidence1'), recordedAt: '2026-11-28T00:00:01.000Z', category: 'validation', outcome: 'passed', visibility: 'public', summary: 'The real check passed.', provenance: 'executed',
    attemptId, checkId: 'check:unit', definitionDigest: operationalCheckDigest(content().validationChecks[0]), validation: validation(), artifacts: [], resolves: [], supersedes: [], ...overrides
  };
}

function completed(record: OperationalEvidenceRecord): OperationalAttemptState {
  return { id: record.attemptId!, taskId, checkId: record.checkId!, definitionDigest: record.definitionDigest!, argvHash: record.validation!.argvHash, state: 'completed', evidenceId: record.id };
}

function input(): OperationalCloseInput {
  const record = evidence();
  return { projectId: 'project:fixture', taskId, currentRevision: 3, lifecycle: 'In Progress', content: content(), evidenceFrontier: 1,
    evidence: [record], attempts: [completed(record)], knownTaskIds: [taskId, 'T-0001', 'task:followup', 'T-0002'], currentTaskAliases: ['T-0001'], currentSubject: subject() };
}

function note(sequence: number, outcome: OperationalEvidenceRecord['outcome'] = 'recorded'): OperationalEvidenceRecord {
  return { id: `ev:note${sequence}`, taskId, sequence, payloadDigest: hash(`note${sequence}`), recordedAt: '2026-11-28T01:00:00.000Z', category: 'note', outcome, visibility: 'public', summary: 'Delivery observation.', provenance: 'asserted', artifacts: [], resolves: [], supersedes: [] };
}

function failedRecord(): OperationalEvidenceRecord {
  const result = evidence({ id: 'ev:failed', payloadDigest: hash('failed'), outcome: 'failed' });
  result.validation!.execution = { ...result.validation!.execution, exitCode: 1, failureKind: 'non-zero-exit', failureClass: 'assertion' };
  return result;
}

function laterPassed(): OperationalEvidenceRecord {
  const result = evidence({ id: 'ev:repaired', sequence: 2, payloadDigest: hash('repaired'), attemptId: 'va:22222222-2222-4222-8222-222222222222' });
  result.validation!.id = result.attemptId!;
  return result;
}

describe('native typed content', () => {
  it('has one authored authority and excludes observation selection from the check definition digest', () => {
    const draft = content();
    expect(() => assertOperationalContent(draft)).not.toThrow();
    const definition = operationalCheckDigest(draft.validationChecks[0]);
    draft.validationChecks[0].evidenceRefs.push(evidenceId);
    expect(operationalCheckDigest(draft.validationChecks[0])).toBe(definition);
    expect(operationalCheckDigest({ ...draft.validationChecks[0], argvHash: hash('different command') })).not.toBe(definition);
  });

  it.each([
    (draft: any) => { draft.lifecycle = 'Done'; },
    (draft: any) => { draft.acceptanceMarkdown = '| duplicate authority |'; },
    (draft: any) => { draft.acceptance[0].rawStatus = 'Pending'; },
    (draft: any) => { draft.validationChecks[0].provenance = 'executed'; },
    (draft: any) => { draft.validationChecks[0].label = 'Command api_key=sk-abcdefghijklmnopqrstuvwxyz'; },
    (draft: any) => { draft.handoff[0].createTaskAllowed = true; },
    (draft: any) => { draft.acceptance.push({ ...draft.acceptance[0] }); },
    (draft: any) => { draft.risks = [{ id: 'R-1', summary: 'Risk', status: 'resolved', evidenceRefs: [], decisionRefs: [], approval: true }]; },
    (draft: any) => { draft.decisions = [{ id: 'D-1', summary: 'Decision', authenticated: true }]; },
    (draft: any) => { draft.title = 'x'.repeat(65_537); }
  ])('rejects forged authorities, malformed nested input and bounded-limit violations', (mutate) => {
    const draft = content(); mutate(draft);
    expect(() => assertOperationalContent(draft)).toThrow(expect.objectContaining({ code: 'STORE_CONTENT_INVALID' }));
  });
});

describe('native close policy', () => {
  it('closes typed content without any filesystem dependency and freezes the intended final revision', () => {
    const facts = input();
    const result = evaluateOperationalClose(facts);
    expect(result).toMatchObject({ ok: true, issues: [], finalRevision: 4, finalRevisionDigest: operationalRevisionDigest(facts.content, 'Done'), evidenceFrontier: 1, qualifyingEvidenceIds: [evidenceId], relevantEvidenceIds: [evidenceId] });
    expect(() => assertOperationalCloseEvaluation(result, { projectId: facts.projectId, taskId, evidence: facts.evidence })).not.toThrow();
    expect(facts.lifecycle).toBe('In Progress');
    expect(facts.currentRevision).toBe(3);
    expect(JSON.stringify(result)).not.toContain('TASK.md');
    facts.projectId = 'owner/project identity@example';
    expect(evaluateOperationalClose(facts).ok).toBe(true);
  });

  it('retains required nondeferrable acceptance and resolves decision, risk and follow-up identities', () => {
    const facts = input();
    Object.assign(facts.content.acceptance[0], { status: 'Follow-up Created', rawStatus: 'Follow-up Created', decisionRefs: ['D-unknown'], followUpRefs: ['GH-123'] });
    expect(evaluateOperationalClose(facts).issues.map((issue) => issue.code)).toEqual(expect.arrayContaining(['ACCEPTANCE_NONDEFERRABLE_DEFERRED', 'ACCEPTANCE_DECISION_NOT_FOUND', 'ACCEPTANCE_FOLLOWUP_NOT_FOUND']));
    facts.content.decisions = [{ id: 'D-1', summary: 'Move the optional criterion to a separate existing task.' }];
    Object.assign(facts.content.acceptance[0], { deferrable: true, decisionRefs: ['D-1'], followUpRefs: ['T-0001'] });
    expect(evaluateOperationalClose(facts).issues.map((issue) => issue.code)).toContain('ACCEPTANCE_FOLLOWUP_SELF_REFERENCE');
    facts.content.acceptance[0].followUpRefs = ['T-0002'];
    expect(evaluateOperationalClose(facts).ok).toBe(true);
    Object.assign(facts.content.acceptance[0], { status: 'Accepted Risk', rawStatus: 'Accepted Risk', riskRefs: ['R-1'] });
    facts.content.risks = [{ id: 'R-1', summary: 'Explicit residual risk.', status: 'open', evidenceRefs: [], decisionRefs: ['D-1'] }];
    expect(evaluateOperationalClose(facts).issues.map((issue) => issue.code)).toContain('ACCEPTANCE_RISK_NOT_ACCEPTED');
    facts.content.risks[0].status = 'accepted-risk';
    expect(evaluateOperationalClose(facts).ok).toBe(true);
  });

  it('checks every handoff row, keeps actionability separate from creation, and rejects stale close instructions', () => {
    const facts = input();
    facts.content.handoff.push({ ...facts.content.handoff[0], id: 'handoff:second', disposition: 'actionable' });
    expect(evaluateOperationalClose(facts).issues.map((issue) => issue.code)).toContain('HANDOFF_PRE_CLOSE_UNFINISHED');
    Object.assign(facts.content.handoff[1], { phase: 'post-close', action: 'Inspect the delivered logs.', disposition: 'actionable', createTaskAllowed: false });
    expect(evaluateOperationalClose(facts).ok).toBe(true);
    facts.content.handoff[1].action = 'Implement the deferred feature in a new task.';
    expect(evaluateOperationalClose(facts).issues.map((issue) => issue.code)).toContain('HANDOFF_POST_CLOSE_SEPARATE_TASK_REQUIRES_CREATE');
    facts.content.handoff[1].createTaskAllowed = true;
    expect(evaluateOperationalClose(facts).ok).toBe(true);
    Object.assign(facts.content.handoff[1], { action: 'Run hadara task close --task T-0001.', createTaskAllowed: false });
    expect(evaluateOperationalClose(facts).issues.map((issue) => issue.code)).toContain('HANDOFF_SAME_TASK_CLOSE_STALE');
  });

  it('does not let a generic unbound passed assertion manufacture a substantive close witness', () => {
    const facts = input();
    facts.evidence = [{ ...note(1, 'passed'), id: evidenceId, category: 'implementation' }];
    facts.attempts = [];
    facts.content.validationChecks = [];
    const result = evaluateOperationalClose(facts);
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toContain('TASK_DONE_WITHOUT_SUBSTANTIVE_EVIDENCE');
  });

  it('allows explicit asserted checks while preventing them from satisfying executed-only definitions', () => {
    const facts = input();
    facts.evidence[0].provenance = 'asserted';
    facts.evidence[0].validation = validation('asserted');
    facts.attempts = [];
    expect(evaluateOperationalClose(facts).issues.map((issue) => issue.code)).toContain('VALIDATION_PROVENANCE_INELIGIBLE');
    facts.content.validationChecks[0].requiredProvenance = 'asserted';
    facts.evidence[0].definitionDigest = operationalCheckDigest(facts.content.validationChecks[0]);
    expect(evaluateOperationalClose(facts).ok).toBe(true);
  });

  it('requires the current check definition, actual completed ledger and current stable source', () => {
    const changedDefinition = input();
    changedDefinition.content.validationChecks[0].argvHash = hash('new command');
    expect(evaluateOperationalClose(changedDefinition).issues.map((issue) => issue.code)).toContain('VALIDATION_CHECK_DEFINITION_MISMATCH');
    const unbound = input(); unbound.attempts = [];
    expect(evaluateOperationalClose(unbound).issues.map((issue) => issue.code)).toContain('VALIDATION_EXECUTION_UNBOUND');
    const stale = input(); (stale.currentSubject as any).manifestHash = hash('new source');
    expect(evaluateOperationalClose(stale).issues.map((issue) => issue.code)).toContain('VALIDATION_SOURCE_STALE');
    const unstable = input(); unstable.evidence[0].validation!.subject.state = 'unstable';
    expect(evaluateOperationalClose(unstable).issues.map((issue) => issue.code)).toContain('VALIDATION_SOURCE_UNSTABLE');
    const legacyPolicy = input();
    for (const source of [legacyPolicy.evidence[0].validation!.subject.before, legacyPolicy.evidence[0].validation!.subject.after]) {
      Object.assign(source, { policy: VALIDATION_SOURCE_POLICY, scope: validationSourceScopeForPolicy(VALIDATION_SOURCE_POLICY) });
    }
    expect(evaluateOperationalClose(legacyPolicy).issues.map((issue) => issue.code)).toContain('VALIDATION_SOURCE_UNSTABLE');
    const forgedScope = input(); (forgedScope.currentSubject as any).scope.excludedPrefixes.push('src/');
    expect(() => evaluateOperationalClose(forgedScope)).toThrow(expect.objectContaining({ code: 'STORE_CLOSE_FACTS_INVALID' }));
  });

  it('does not accept a passed label when its actual execution metadata failed', () => {
    const record = evidence(); record.validation!.execution.exitCode = 1;
    expect(() => assertOperationalEvidenceRecord(record)).toThrow(expect.objectContaining({ code: 'STORE_EVIDENCE_INVALID' }));
    const unknown = evidence() as any; unknown.extraProvenance = 'executed';
    expect(() => assertOperationalEvidenceRecord(unknown)).toThrow(expect.objectContaining({ code: 'STORE_EVIDENCE_INVALID' }));
  });

  it('requires immutable ordered resolutions and cannot repair executed failures with assertions', () => {
    const failed = failedRecord(); const passed = laterPassed();
    const attempts = [completed(failed), completed(passed)];
    expect(canResolveOperationalEvidence(passed, failed, attempts)).toBe(true);
    expect(canResolveOperationalEvidence({ ...passed, sequence: 1 }, failed, attempts)).toBe(false);
    expect(canResolveOperationalEvidence({ ...passed, taskId: 'task:other' }, failed, attempts)).toBe(false);
    const assertion = { ...passed, provenance: 'asserted' as const, validation: validation('asserted') };
    expect(canResolveOperationalEvidence(assertion, failed, attempts)).toBe(false);
    const facts = input();
    facts.evidence = [failed, passed]; facts.evidenceFrontier = 2; facts.attempts = attempts;
    facts.content.acceptance[0].evidenceRefs = [failed.id, passed.id];
    expect(evaluateOperationalClose(facts).issues.map((issue) => issue.code)).toContain('TASK_DONE_WITH_FAILED_EVIDENCE');
    passed.resolves = [failed.id];
    expect(evaluateOperationalClose(facts).ok).toBe(true);
    facts.evidence = [passed, failed];
    expect(evaluateOperationalClose(facts).ok).toBe(true); // Storage sequence, never input-array order.
  });

  it('keeps a pending intent blocking and supports explicit interruption followed by a real repair', () => {
    const facts = input();
    const pending: OperationalAttemptState = { ...facts.attempts[0], id: 'va:33333333-3333-4333-8333-333333333333', state: 'pending', evidenceId: undefined };
    facts.attempts.push(pending);
    expect(evaluateOperationalClose(facts).issues.map((issue) => issue.code)).toContain('VALIDATION_ATTEMPT_PENDING');
    const interrupted = { ...note(2, 'unknown'), id: 'ev:interrupted', attemptId: pending.id, checkId: pending.checkId, definitionDigest: pending.definitionDigest };
    Object.assign(pending, { state: 'interrupted', evidenceId: interrupted.id, interruptionEvidenceId: interrupted.id });
    facts.evidence.push(interrupted); facts.evidenceFrontier = 2;
    expect(evaluateOperationalClose(facts).issues.map((issue) => issue.code)).toContain('VALIDATION_INTERRUPTION_UNRESOLVED');
    const repaired = laterPassed(); repaired.sequence = 3; repaired.resolves = [interrupted.id];
    facts.attempts.push(completed(repaired)); facts.evidence.push(repaired); facts.evidenceFrontier = 3;
    expect(evaluateOperationalClose(facts).ok).toBe(true);
  });

  it('retains and reconciles the real late result of the same explicitly interrupted attempt', () => {
    const facts = input(); const interrupted = { ...note(1, 'unknown'), id: 'ev:interrupted', attemptId, checkId: 'check:unit', definitionDigest: facts.evidence[0].definitionDigest };
    const late = evidence({ sequence: 2, resolves: [interrupted.id] });
    facts.evidence = [interrupted, late]; facts.evidenceFrontier = 2;
    facts.attempts = [{ ...completed(late), interruptionEvidenceId: interrupted.id }];
    expect(canResolveOperationalEvidence(late, interrupted, facts.attempts)).toBe(true);
    expect(evaluateOperationalClose(facts).ok).toBe(true);
  });

  it('keeps missing references and unavailable material explicit', () => {
    const facts = input(); facts.content.acceptance[0].evidenceRefs.push('ev:missing');
    expect(evaluateOperationalClose(facts).issues.map((issue) => issue.code)).toContain('EVIDENCE_REFERENCE_NOT_FOUND');
    facts.content.acceptance[0].evidenceRefs.pop();
    facts.evidence[0].artifacts.push({ reference: hash('material'), artifactType: 'test-log', visibility: 'private', sha256: hash('material'), byteLength: 12, availability: 'corrupt' });
    expect(evaluateOperationalClose(facts).issues.map((issue) => issue.code)).toContain('EVIDENCE_MATERIAL_UNAVAILABLE');
  });

  it('preserves an earlier repaired failure without requiring its historical source to equal a later current check', () => {
    const facts = input(); const failed = failedRecord(); const repaired = laterPassed(); repaired.resolves = [failed.id];
    const current = evidence({ id: 'ev:current', sequence: 3, payloadDigest: hash('current'), attemptId: 'va:44444444-4444-4444-8444-444444444444' });
    current.validation!.id = current.attemptId!;
    for (const snapshot of [current.validation!.subject.before, current.validation!.subject.after, facts.currentSubject]) {
      (snapshot as any).manifestHash = hash('new source');
    }
    facts.evidence = [failed, repaired, current]; facts.attempts = facts.evidence.map(completed); facts.evidenceFrontier = 3;
    facts.content.acceptance[0].evidenceRefs = [current.id];
    const evaluation = evaluateOperationalClose(facts);
    expect(evaluation.ok).toBe(true);
    expect(evaluation.relevantEvidenceIds).toEqual([failed.id, repaired.id, current.id]);
  });
});

describe('recorded close proof applicability', () => {
  it('keeps post-close record-only delivery notes current while detecting a new failure', () => {
    const facts = input(); const proof = evaluateOperationalClose(facts);
    facts.currentRevision = proof.finalRevision; facts.lifecycle = 'Done';
    facts.evidence.push(note(2)); facts.evidenceFrontier = 2;
    expect(evaluateOperationalProofApplicability(proof, facts)).toBe('current');
    facts.evidence.push(note(3, 'failed')); facts.evidenceFrontier = 3;
    expect(evaluateOperationalProofApplicability(proof, facts)).toBe('stale');
    expect(proof.ok).toBe(true);
    expect(proof.evidenceFrontier).toBe(1);
  });

  it('keeps source head bookkeeping out of applicability but detects changed content/source and unavailable material', () => {
    const facts = input(); const proof = evaluateOperationalClose(facts); facts.currentRevision = 4; facts.lifecycle = 'Done';
    (facts.currentSubject as any).headCommit = 'a'.repeat(40);
    expect(evaluateOperationalProofApplicability(proof, facts)).toBe('current');
    facts.content.notesMarkdown = 'Authored state changed.';
    expect(evaluateOperationalProofApplicability(proof, facts)).toBe('stale');
    facts.content.notesMarkdown = '';
    (facts.currentSubject as any).manifestHash = hash('new source');
    expect(evaluateOperationalProofApplicability(proof, facts)).toBe('stale');
    facts.currentSubject = { state: 'unavailable', policy: VALIDATION_OPERATIONAL_SOURCE_POLICY, reason: 'source-unreadable' };
    expect(evaluateOperationalProofApplicability(proof, facts)).toBe('unverifiable');
    facts.currentRevision += 1;
    expect(evaluateOperationalProofApplicability(proof, facts)).toBe('stale');
  });

  it('detects altered proof basis, missing historical evidence, and payload mismatches', () => {
    const facts = input(); const proof = evaluateOperationalClose(facts);
    expect(() => assertOperationalCloseEvaluation({ ...proof, finalRevision: 99 }, { projectId: facts.projectId, taskId })).toThrow(expect.objectContaining({ code: 'STORE_PROOF_INVALID' }));
    expect(() => assertOperationalCloseEvaluation(proof, { projectId: facts.projectId, taskId, evidence: [] })).toThrow(expect.objectContaining({ code: 'STORE_PROOF_INVALID' }));
    expect(() => assertOperationalCloseEvaluation(proof, { projectId: facts.projectId, taskId, evidence: [{ ...facts.evidence[0], payloadDigest: hash('altered') }] })).toThrow(expect.objectContaining({ code: 'STORE_PROOF_INVALID' }));
  });

  it('keeps the selected substantive witness in the basis when current source becomes unavailable', () => {
    const facts = input(); facts.content.validationChecks[0].required = false;
    facts.evidence[0].definitionDigest = operationalCheckDigest(facts.content.validationChecks[0]); facts.attempts = [completed(facts.evidence[0])];
    const recordOnly = note(2); facts.evidence.push(recordOnly); facts.evidenceFrontier = 2;
    facts.content.acceptance[0].evidenceRefs = [recordOnly.id];
    const proof = evaluateOperationalClose(facts); expect(proof.ok).toBe(true);
    facts.lifecycle = 'Done'; facts.currentRevision = proof.finalRevision;
    facts.currentSubject = { state: 'unavailable', policy: VALIDATION_OPERATIONAL_SOURCE_POLICY, reason: 'source-unreadable' };
    expect(evaluateOperationalProofApplicability(proof, facts)).toBe('unverifiable');
    facts.attempts.push({ ...facts.attempts[0], id: 'va:55555555-5555-4555-8555-555555555555', state: 'pending', evidenceId: undefined });
    expect(evaluateOperationalProofApplicability(proof, facts)).toBe('stale');
  });
});

describe('shared legacy and native resolver policy', () => {
  it('prevents an explicit marker from bypassing the executed provenance or command binding', () => {
    const target: EvidencePolicyRecord = { id: 'ev:failed', category: 'validation', outcome: 'failed', tags: [], validation: validation() };
    const candidate: EvidencePolicyRecord = { id: 'ev:fixed', category: 'validation', outcome: 'passed', tags: ['resolves:ev:failed'], validation: validation('asserted') };
    expect(canResolveEvidence(target, candidate)).toBe(false);
    candidate.validation = validation(); candidate.validation.argvHash = hash('unrelated command');
    expect(canResolveEvidence(target, candidate)).toBe(false);
    candidate.validation = validation();
    expect(canResolveEvidence(target, candidate)).toBe(true);
  });
});
