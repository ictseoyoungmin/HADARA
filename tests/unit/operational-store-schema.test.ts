import { describe, expect, it } from 'vitest';
import { loadSchema, validateSchema } from '../../src/core/schema';
import { VALIDATION_OPERATIONAL_SOURCE_POLICY, validationSourceScopeForPolicy } from '../../src/evidence/validation-attempt';
import { OPERATIONAL_DOMAIN_LIMITS } from '../../src/storage/operational-domain';
import { assertOperationalContent } from '../../src/storage/operational-policy';

const hash = `sha256:${'a'.repeat(64)}`;
const content = {
  title: 'Schema fixture', goalMarkdown: 'Exercise strict report boundaries.', scopeMarkdown: 'Development store.',
  planMarkdown: 'Validate all fields.', notesMarkdown: '', acceptance: [], validationChecks: [], risks: [], handoff: []
};
const context = { projectId: 'project', storeId: 'store', storeGeneration: 'generation', actorId: 'operator', workspaceId: 'workspace', operationId: 'operation', requestKey: 'request' };
const identity = { projectId: 'project', storeId: 'store', generation: 'generation', schemaVersion: 2, minReaderVersion: 2, minWriterVersion: 2, createdAt: '2026-11-28T00:00:00Z' };
const subject = { state: 'available', kind: 'git-worktree-input-manifest', policy: VALIDATION_OPERATIONAL_SOURCE_POLICY, manifestHash: hash, fileCount: 1, headCommit: null, scope: validationSourceScopeForPolicy(VALIDATION_OPERATIONAL_SOURCE_POLICY) };
const execution = { exitCode: 0, signal: null, timedOut: false, durationMs: 10, stdoutHash: hash, stderrHash: hash, commandStarted: true, failureKind: 'none', failureClass: 'none' };
const validation = {
  schemaVersion: 'hadara.validation.attempt.v1', id: 'va:00000000-0000-4000-8000-000000000001', check: 'Fixture check', checkKey: 'a'.repeat(16),
  observedAt: '2026-11-28T00:00:00Z', completedAt: '2026-11-28T00:00:01Z', argvHash: hash,
  provenance: { kind: 'executed', executor: 'node-child-process', recorder: { nodeVersion: 'v22.23.5', platform: 'linux', arch: 'x64' }, environment: 'inherited-not-captured' },
  execution, subject: { state: 'stable', before: subject, after: subject }
};
const receipt = {
  schemaVersion: 'hadara.store.operation.v1', operationId: 'operation', requestKey: 'request', requestDigest: hash, commandKind: 'capsule.close',
  projectId: 'project', storeId: 'store', generation: 'generation', commitSequence: 3, committedAt: '2026-11-28T00:00:02Z',
  taskId: 'task', alias: 'T-0001', revision: 2, revisionDigest: hash, proofId: 'proof'
};
const summary = {
  identity: { id: 'task', alias: 'T-0001', kind: 'permanent' }, title: content.title,
  lifecycle: { owner: 'lifecycle-writer', recordedStatus: 'Done', rawStatus: 'Done' },
  contentRevision: { kind: 'stored-revision', revision: 2, digest: hash, scope: 'capsule-revision', persisted: true }, evidenceFrontier: 1
};
const evidence = {
  id: 'evidence', taskId: 'task', sequence: 1, payloadDigest: hash, recordedAt: '2026-11-28T00:00:01Z',
  category: 'validation', outcome: 'passed', visibility: 'public', summary: 'Observed fixture.', provenance: 'executed',
  attemptId: validation.id, checkId: 'check', definitionDigest: hash, validation,
  artifacts: [{ reference: 'object:sha256:fixture', visibility: 'public', artifactType: 'command-log', sha256: hash, byteLength: 1, availability: 'verified' }],
  resolves: [], supersedes: []
};
const fullReport = {
  schemaVersion: 'hadara.store.development.v1', command: 'store.validate', ok: true, authority: 'development-only', activationChanged: false,
  restoreQualified: false, domainWrites: true, readEffects: 'sqlite-wal-coordination', dbPath: '.hadara/store/development/test.sqlite3',
  store: identity, receipt, resultReceipt: { ...receipt, commandKind: 'validation.result' }, replayed: false,
  inspection: {
    authority: 'development-only', identity, commitSequence: 3,
    counts: { tasks: 1, revisions: 2, evidence: 1, objects: 1, attempts: 1, pendingAttempts: 0, proofs: 1, operations: 3, auditEvents: 3 },
    taskCount: 1, truncated: false, tasks: [{ ...summary, proofId: 'proof' }],
    runtime: { driver: 'node:sqlite', nodeVersion: 'v22.23.5', sqliteVersion: '3.54.1', platform: 'linux', journalMode: 'wal', foreignKeys: true, synchronous: 'full', busyTimeoutMs: 5000, readOnly: true, readEffects: 'sqlite-wal-coordination' }
  },
  snapshot: {
    ...summary, content, evidence: [evidence], evidenceVisibility: 'public',
    attempts: [{ id: validation.id, taskId: 'task', checkId: 'check', definitionDigest: hash, argvHash: hash, state: 'completed', evidenceId: 'evidence' }],
    proof: { id: 'proof', taskId: 'task', finalRevision: 2, recordedAt: '2026-11-28T00:00:02Z', verdict: 'closed-valid',
      evaluation: { ok: true, issues: [], finalRevision: 2, finalRevisionDigest: hash, evidenceFrontier: 1, qualifyingEvidenceIds: ['evidence'],
        relevantEvidenceIds: ['evidence'], evidenceDigest: hash, policyDigest: hash, verifier: { id: 'hadara.operational-close', version: 1 }, subject, basisDigest: hash } },
    proofApplicability: 'current'
  },
  validation: {
    attemptId: validation.id, state: 'completed', commandExecuted: true, status: 'Passed', evidenceId: 'evidence',
    observation: {
      argvHash: hash, argvPreview: ['node', 'check.js'], argvRedacted: false, argvPreviewLimitBytes: 16384, argvPreviewTruncated: false, argvOmittedBytes: 0,
      status: 'Passed', detail: 'exit 0', summary: 'Observed fixture.', validation, issues: [],
      execution: { ...execution, capture: { mode: 'file', stdoutBytes: 0, stderrBytes: 0, stdoutPreview: '', stderrPreview: '', stdoutTruncated: false,
        stderrTruncated: false, previewLimitBytes: 16384, previewMode: 'redacted', redacted: false, redactionFindingCount: 0,
        omittedBytes: 0, controlSequenceFindingCount: 0, controlCharactersStripped: false, fallbackUsed: false } }
    }
  },
  issues: []
};

describe('operational store versioned schemas', () => {
  const request = (command: Record<string, unknown>) => ({ schemaVersion: 'hadara.store.request.v1', context, command });

  it.each([
    { kind: 'capsule.create', alias: 'T-0001', content },
    { kind: 'capsule.update', taskId: 'task', expectedRevision: 1, content },
    { kind: 'capsule.handoff', taskId: 'task', expectedRevision: 1, items: [] },
    { kind: 'capsule.transition', taskId: 'task', expectedRevision: 1, status: 'In Progress', reason: 'Begin.' },
    { kind: 'capsule.reopen', taskId: 'task', expectedRevision: 2, reason: 'Review again.' },
    { kind: 'evidence.append', taskId: 'task', evidence: { category: 'note', outcome: 'recorded', visibility: 'private', summary: 'Private observation.', attachments: [{ text: 'Private bytes supplied explicitly.', visibility: 'private', artifactType: 'note' }] } },
    { kind: 'capsule.close', taskId: 'task', expectedRevision: 1 },
    { kind: 'validation.interrupt', taskId: 'task', attemptId: validation.id, reason: 'Explicitly interrupted.' },
    { kind: 'validation.begin', taskId: 'task', expectedRevision: 1, checkId: 'check' }
  ])('accepts the typed $kind request shape', (command) => {
    expect(validateSchema('hadara.store.request.v1', request(command)).issues).toEqual([]);
  });

  it.each([
    { kind: 'capsule.update', taskId: 'task', content },
    { kind: 'capsule.close', taskId: 'task' },
    { kind: 'capsule.transition', taskId: 'task', expectedRevision: 1, status: 'Done', reason: 'Bypass.' },
    { kind: 'capsule.create', content: { ...content, lifecycle: 'Done' } },
    { kind: 'capsule.create', content: { ...content, handoff: [{ id: 'h', phase: 'post-close', action: 'Continue.', disposition: 'terminal', createTaskAllowed: false, reason: 'Complete.', requiredReading: [], resolutionRefs: [], proof: 'injected' }] } },
    { kind: 'evidence.append', taskId: 'task', evidence: { category: 'validation', outcome: 'passed', visibility: 'public', summary: 'Bypass.', provenance: 'executed' } },
    { kind: 'evidence.append', taskId: 'task', evidence: { category: 'note', outcome: 'recorded', visibility: 'private', summary: 'Unsafe locator.', attachments: [{ text: '', visibility: 'private', artifactType: 'note', path: '/external/private' }] } },
    { kind: 'validation.result', taskId: 'task', validation }
  ])('rejects machine-owned fields and incomplete revision guards in $kind', (command) => {
    expect(validateSchema('hadara.store.request.v1', request(command)).ok).toBe(false);
  });

  it('keeps actor and store identity scoped and rejects unknown context fields', () => {
    expect(validateSchema('hadara.store.request.v1', { ...request({ kind: 'capsule.create', content }), context: { ...context, sourcePolicy: 'invented' } }).ok).toBe(false);
    const { actorId: _actor, ...incomplete } = context;
    expect(validateSchema('hadara.store.request.v1', { ...request({ kind: 'capsule.create', content }), context: incomplete }).ok).toBe(false);
  });

  it('accepts the complete public receipt, snapshot, proof and validation observation', () => {
    expect(validateSchema('hadara.store.development.v1', fullReport).issues).toEqual([]);
    const reportSchema = loadSchema('hadara.store.development.v1') as Record<string, any>;
    const evidenceSchema = loadSchema('hadara.evidence.list.v1') as Record<string, any>;
    for (const definition of ['validationAttempt', 'validationProvenance', 'validationSourceBinding', 'validationSubjectSnapshot']) {
      expect(reportSchema.$defs[definition]).toEqual(evidenceSchema.$defs[definition]);
    }
    for (const field of ['issues', 'qualifyingEvidenceIds', 'relevantEvidenceIds']) {
      expect(reportSchema.$defs.evaluation.properties[field].maxItems).toBe(OPERATIONAL_DOMAIN_LIMITS.evidenceRecords);
    }
  });

  it('keeps published request and snapshot reading text compatible with the bounded authored contract', () => {
    const withReading = (length: number) => ({ ...content, handoff: [{ id: 'H-1', phase: 'post-close', action: 'Review the result.',
      disposition: 'actionable', createTaskAllowed: false, reason: 'An explicit review remains.', requiredReading: ['x'.repeat(length)], resolutionRefs: [] }] });
    const reportWithContent = (authored: ReturnType<typeof withReading>) => ({ ...fullReport, snapshot: { ...fullReport.snapshot, content: authored } });
    for (const length of [257, OPERATIONAL_DOMAIN_LIMITS.textBytes]) {
      const authored = withReading(length);
      expect(() => assertOperationalContent(authored)).not.toThrow();
      expect(validateSchema('hadara.store.request.v1', request({ kind: 'capsule.create', content: authored })).issues).toEqual([]);
      expect(validateSchema('hadara.store.development.v1', reportWithContent(authored)).issues).toEqual([]);
    }
    const oversized = withReading(OPERATIONAL_DOMAIN_LIMITS.textBytes + 1);
    expect(() => assertOperationalContent(oversized)).toThrow(expect.objectContaining({ code: 'STORE_CONTENT_INVALID' }));
    expect(validateSchema('hadara.store.request.v1', request({ kind: 'capsule.create', content: oversized })).ok).toBe(false);
    expect(validateSchema('hadara.store.development.v1', reportWithContent(oversized)).ok).toBe(false);
  });

  it.each(['rawArgv', 'nativeErrorPath', 'privateEvidence', 'privateArtifact', 'rawProvenance', 'unknownProofField'])('rejects the %s public projection leak', (attack) => {
    const value: any = structuredClone(fullReport);
    if (attack === 'rawArgv') value.validation.observation.rawArgv = ['secret'];
    if (attack === 'nativeErrorPath') value.validation.observation.execution.error = { code: 'ENOENT', message: 'Missing.', path: '/private/locator' };
    if (attack === 'privateEvidence') value.snapshot.evidence[0].visibility = 'private';
    if (attack === 'privateArtifact') value.snapshot.evidence[0].artifacts[0].visibility = 'private';
    if (attack === 'rawProvenance') value.snapshot.evidence[0].rawSource = 'private original bytes';
    if (attack === 'unknownProofField') value.snapshot.proof.evaluation.privateManifest = 'hidden binding';
    expect(validateSchema('hadara.store.development.v1', value).ok).toBe(false);
  });
});
