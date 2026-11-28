import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { appendEvidenceWithResult, createEvidenceProjectionReport, createEvidenceV2Fingerprint, type EvidenceV2IndexRecord } from '../../src/evidence/evidence';
import { planUnpublishedEvidencePrivacy, privatizeUnpublishedEvidence, UNPUBLISHED_PRIVACY_SUMMARY, type UnpublishedPrivacyHooks } from '../../src/evidence/unpublished-privacy';
import { unpublishedPrivacyPendingPath } from '../../src/evidence/unpublished-privacy-state';
import { privateEvidenceBindingPaths, verifyBoundPrivateEvidenceArtifact } from '../../src/evidence/private-manifest';
import { resolveHadaraPaths } from '../../src/core/paths';
import { createEvidenceLintReport } from '../../src/services/evidence-lint';
import { createEvidenceMigrationPreviewReport } from '../../src/services/evidence-migration';
import { createTaskCapsule } from '../../src/task/task-capsule';

const roots: string[] = [];
afterEach(() => { vi.unstubAllEnvs(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const hash = (bytes: string | Buffer) => `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
function git(root: string, args: string[]) {
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout;
}
function fixture(outcome: 'passed' | 'failed' | 'blocked' = 'failed') {
  vi.stubEnv('HADARA_HOME', undefined);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-unpublished-privacy-')); roots.push(root);
  fs.writeFileSync(path.join(root, '.gitignore'), '.hadara/local/\n');
  git(root, ['init', '-q']); git(root, ['config', 'user.name', 'Privacy fixture']); git(root, ['config', 'user.email', 'fixture@example.invalid']);
  git(root, ['add', '.gitignore']); git(root, ['commit', '-qm', 'Initial public fixture']);
  const task = createTaskCapsule(root, 'Unpublished privacy correction');
  appendEvidenceWithResult(root, { taskId: task.id, kind: 'note', summary: 'An unchanged earlier observation.', result: 'unknown', outcome: 'recorded' });
  fs.mkdirSync(path.join(root, '.hadara/local'), { recursive: true });
  const bytes = Buffer.from('confidential-repository-identity /private/source/path\nExact UTF-8 한글 bytes.\r\n');
  fs.writeFileSync(path.join(root, '.hadara/local/input.log'), bytes);
  const record = appendEvidenceWithResult(root, { taskId: task.id, kind: 'command-log', category: 'validation', result: outcome,
    summary: 'Preflight for confidential-repository-identity at /private/source/path.', path: '.hadara/local/input.log',
    idempotencyKey: 'public-safe-request' }).evidence as EvidenceV2IndexRecord;
  appendEvidenceWithResult(root, { taskId: task.id, kind: 'note', summary: 'An unchanged later observation.', result: 'unknown', outcome: 'recorded' });
  const ledgerPath = path.join(task.dir, 'evidence.jsonl');
  const artifactPath = path.join(task.dir, record.artifacts[0].path);
  const ledger = fs.readFileSync(ledgerPath);
  const projection = fs.readFileSync(path.join(task.dir, 'EVIDENCE.md'));
  const input = { taskId: task.id, evidenceId: record.id };
  return { root, task, record, bytes, ledgerPath, artifactPath, ledger, projection, input };
}
function rows(f: ReturnType<typeof fixture>) { return fs.readFileSync(f.ledgerPath, 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line) as EvidenceV2IndexRecord); }
function recovery(f: ReturnType<typeof fixture>, planHash: string) { return path.join(f.root, '.hadara/local/evidence-privacy', f.task.id, planHash.slice(7)); }

describe('unpublished evidence privacy correction', () => {
  it.each(['passed', 'failed', 'blocked'] as const)('preserves the exact private preimage and %s outcome while publishing one auditable correction', (outcome) => {
    const f = fixture(outcome);
    const preview = planUnpublishedEvidencePrivacy(f.root, f.input);
    expect(preview).toMatchObject({ mode: 'plan', phase: 'review-required', plan: { originalOutcome: outcome, publicSummary: UNPUBLISHED_PRIVACY_SUMMARY } });
    expect(fs.existsSync(path.join(f.root, '.hadara/local/evidence-privacy'))).toBe(false);
    expect(fs.readFileSync(f.ledgerPath)).toEqual(f.ledger);
    expect(fs.readFileSync(f.artifactPath)).toEqual(f.bytes);
    expect(JSON.stringify(preview)).not.toContain('confidential-repository-identity');
    expect(JSON.stringify(preview)).not.toContain('/private/source/path');
    const input = { ...f.input, planHash: preview.plan.planHash };
    const result = privatizeUnpublishedEvidence(f.root, input);
    expect(result).toMatchObject({ ok: true, phase: 'complete', replayed: false });
    const current = rows(f);
    const corrected = current.find((record) => record.id === f.record.id)!;
    expect(corrected).toMatchObject({ id: f.record.id, time: f.record.time, outcome, category: f.record.category,
      visibility: 'private', summary: UNPUBLISHED_PRIVACY_SUMMARY, artifacts: [], legacy: { result: outcome, kind: 'command-log' },
      idempotencyKey: f.record.idempotencyKey });
    expect(corrected.legacy.evidencePath).toBeUndefined();
    expect(corrected.fingerprint).toBe(createEvidenceV2Fingerprint(corrected));
    const previousLines = f.ledger.toString('utf8').split('\n');
    const currentLines = fs.readFileSync(f.ledgerPath, 'utf8').split('\n');
    expect(currentLines[0]).toBe(previousLines[0]); expect(currentLines[2]).toBe(previousLines[2]);
    expect(current).toHaveLength(4);
    expect(current[3]).toMatchObject({ category: 'audit', outcome: 'recorded', legacy: { result: 'unknown' } });
    expect(current[3].summary).toContain(preview.plan.before.record);
    expect(current[3].summary).toContain(hash(f.bytes));
    expect(current[3].tags.some((tag) => tag.startsWith('resolves:'))).toBe(false);
    expect(fs.readFileSync(path.join(recovery(f, input.planHash), 'original-ledger.bin'))).toEqual(f.ledger);
    expect(fs.readFileSync(path.join(recovery(f, input.planHash), 'original-artifact.bin'))).toEqual(f.bytes);
    expect(fs.readFileSync(path.join(recovery(f, input.planHash), 'original-projection.bin'))).toEqual(f.projection);
    verifyBoundPrivateEvidenceArtifact(f.root, f.task.id, f.record.id, corrected.privateArtifact!);
    const privatePaths = privateEvidenceBindingPaths(f.task.id, corrected.privateArtifact!.manifestId);
    const portable = resolveHadaraPaths({ projectRoot: f.root }).portableRoot;
    expect(fs.readFileSync(path.join(portable, privatePaths.artifactPath))).toEqual(f.bytes);
    expect(fs.existsSync(f.artifactPath)).toBe(false);
    expect(git(f.root, ['check-ignore', '--', path.relative(f.root, path.join(recovery(f, input.planHash), 'original-ledger.bin'))]).trim()).not.toBe('');
    const projection = fs.readFileSync(path.join(f.task.dir, 'EVIDENCE.md'), 'utf8');
    expect(projection).not.toContain('confidential-repository-identity'); expect(projection).not.toContain('/private/source/path');
    expect(projection).toContain(UNPUBLISHED_PRIVACY_SUMMARY);
    expect(createEvidenceLintReport(f.root, f.task.id).issues.some((issue) => issue.code === 'UNPUBLISHED_EVIDENCE_PRIVACY_PENDING')).toBe(false);
    const after = fs.readFileSync(f.ledgerPath);
    const replay = privatizeUnpublishedEvidence(f.root, input);
    expect(replay.replayed).toBe(true); expect(replay.receipt).toEqual(result.receipt);
    expect(fs.readFileSync(f.ledgerPath)).toEqual(after);
    expect(planUnpublishedEvidencePrivacy(f.root, input).phase).toBe('complete');
    expect(fs.existsSync(path.join(f.root, unpublishedPrivacyPendingPath(f.task.id)))).toBe(false);
  });

  it.each(['ledger-indexed', 'artifact-indexed', 'task-indexed', 'committed-then-untracked'] as const)('refuses %s without changing public bytes', (state) => {
    const f = fixture();
    const relative = path.relative(f.root, state === 'artifact-indexed' ? f.artifactPath : state === 'task-indexed' ? path.join(f.task.dir, 'TASK.md') : f.ledgerPath);
    git(f.root, ['add', '--', relative]);
    if (state === 'committed-then-untracked') {
      git(f.root, ['commit', '-qm', 'Published fixture event']);
      git(f.root, ['rm', '--cached', '--', relative]); git(f.root, ['commit', '-qm', 'Untrack already published fixture']);
    }
    expect(() => planUnpublishedEvidencePrivacy(f.root, f.input)).toThrow(expect.objectContaining({ code: 'PRIVACY_ALREADY_PUBLISHED' }));
    expect(fs.readFileSync(f.ledgerPath)).toEqual(f.ledger); expect(fs.readFileSync(f.artifactPath)).toEqual(f.bytes);
    expect(fs.existsSync(path.join(f.root, '.hadara/local/evidence-privacy'))).toBe(false);
  });

  it.each(['task-done', 'board-done', 'close-proof'] as const)('refuses %s even while the capsule is untracked', (state) => {
    const f = fixture();
    if (state === 'task-done') {
      const file = path.join(f.task.dir, 'TASK.md'); fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('| Status | Draft |', '| Status | Done |'));
    } else if (state === 'board-done') {
      const file = path.join(f.root, 'docs/TASK_BOARD.md'); fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('| Draft |', '| Done |'));
    } else appendEvidenceWithResult(f.root, { taskId: f.task.id, kind: 'note', summary: 'Fixture close event.', result: 'passed', tags: ['close-proof'] });
    const before = fs.readFileSync(f.ledgerPath);
    expect(() => planUnpublishedEvidencePrivacy(f.root, f.input)).toThrow(expect.objectContaining({ code: 'PRIVACY_CAPSULE_CLOSED' }));
    expect(fs.readFileSync(f.ledgerPath)).toEqual(before); expect(fs.readFileSync(f.artifactPath)).toEqual(f.bytes);
  });

  it.each(['renamed-indexed', 'renamed-committed', 'reflog-only'] as const)('rejects prior task identity exposure through %s', (state) => {
    const f = fixture();
    const relative = path.relative(f.root, f.ledgerPath);
    if (state === 'reflog-only') {
      git(f.root, ['add', '--', relative]); git(f.root, ['commit', '-qm', 'Previously committed evidence']);
      git(f.root, ['reset', '--mixed', 'HEAD~1']);
      expect(git(f.root, ['log', '--all', '--format=%H', '--', relative]).trim()).toBe('');
    } else {
      const prior = path.join(f.root, 'tasks', `${f.task.id}-earlier-title`, 'TASK.md');
      fs.mkdirSync(path.dirname(prior)); fs.writeFileSync(prior, 'Earlier capsule title.');
      git(f.root, ['add', '--', path.relative(f.root, prior)]);
      if (state === 'renamed-committed') {
        git(f.root, ['commit', '-qm', 'Earlier capsule identity']);
        git(f.root, ['rm', '--', path.relative(f.root, prior)]); git(f.root, ['commit', '-qm', 'Remove earlier title']);
      }
    }
    expect(() => planUnpublishedEvidencePrivacy(f.root, f.input)).toThrow(expect.objectContaining({ code: 'PRIVACY_ALREADY_PUBLISHED' }));
    expect(fs.readFileSync(f.ledgerPath)).toEqual(f.ledger); expect(fs.readFileSync(f.artifactPath)).toEqual(f.bytes);
    expect(fs.existsSync(path.join(f.root, '.hadara/local/evidence-privacy'))).toBe(false);
  });

  it('refuses to infer never-published state from shallow Git history', () => {
    const f = fixture();
    fs.writeFileSync(path.join(f.root, '.git/shallow'), git(f.root, ['rev-parse', 'HEAD']));
    expect(() => planUnpublishedEvidencePrivacy(f.root, f.input)).toThrow(expect.objectContaining({ code: 'PRIVACY_GIT_HISTORY_INCOMPLETE' }));
    expect(fs.readFileSync(f.ledgerPath)).toEqual(f.ledger); expect(fs.readFileSync(f.artifactPath)).toEqual(f.bytes);
    expect(fs.existsSync(path.join(f.root, '.hadara/local/evidence-privacy'))).toBe(false);
  });

  it('refuses a private recovery tree containing force-indexed content', () => {
    const f = fixture();
    git(f.root, ['add', '-f', '--', '.hadara/local/input.log']);
    expect(() => planUnpublishedEvidencePrivacy(f.root, f.input)).toThrow(expect.objectContaining({ code: 'PRIVACY_PRIVATE_LOCATION_UNSUPPORTED' }));
    expect(fs.readFileSync(f.ledgerPath)).toEqual(f.ledger); expect(fs.readFileSync(f.artifactPath)).toEqual(f.bytes);
    expect(fs.existsSync(path.join(f.root, '.hadara/local/evidence-privacy'))).toBe(false);
  });

  it.each(['artifact-restored', 'ledger-tampered', 'projection-tampered'] as const)('refuses a completed preview or replay when %s', (change) => {
    const f = fixture(); const input = { ...f.input, planHash: planUnpublishedEvidencePrivacy(f.root, f.input).plan.planHash };
    privatizeUnpublishedEvidence(f.root, input);
    if (change === 'artifact-restored') fs.writeFileSync(f.artifactPath, f.bytes);
    if (change === 'ledger-tampered') fs.appendFileSync(f.ledgerPath, 'Unexpected public bytes.\n');
    if (change === 'projection-tampered') fs.appendFileSync(path.join(f.task.dir, 'EVIDENCE.md'), 'Unexpected public bytes.\n');
    const ledger = fs.readFileSync(f.ledgerPath);
    expect(() => planUnpublishedEvidencePrivacy(f.root, input)).toThrow();
    expect(() => privatizeUnpublishedEvidence(f.root, input)).toThrow();
    expect(fs.readFileSync(f.ledgerPath)).toEqual(ledger);
  });

  it.each(['ledger-appended', 'artifact-changed', 'fingerprint-changed', 'malformed'] as const)('rejects %s after review', (change) => {
    const f = fixture(); const plan = planUnpublishedEvidencePrivacy(f.root, f.input).plan;
    if (change === 'ledger-appended') appendEvidenceWithResult(f.root, { taskId: f.task.id, kind: 'note', summary: 'A new observation.', result: 'unknown' });
    if (change === 'artifact-changed') fs.writeFileSync(f.artifactPath, 'Different bytes.');
    if (change === 'fingerprint-changed') fs.writeFileSync(f.ledgerPath, f.ledger.toString('utf8').replace('Preflight for', 'Changed preflight for'));
    if (change === 'malformed') fs.appendFileSync(f.ledgerPath, '{not-json}\n');
    const before = fs.readFileSync(f.ledgerPath); const artifact = fs.readFileSync(f.artifactPath);
    expect(() => privatizeUnpublishedEvidence(f.root, { ...f.input, planHash: plan.planHash })).toThrow();
    expect(fs.readFileSync(f.ledgerPath)).toEqual(before); expect(fs.readFileSync(f.artifactPath)).toEqual(artifact);
    expect(fs.existsSync(path.join(f.root, '.hadara/local/evidence-privacy'))).toBe(false);
  });

  it.each(['afterPreparation', 'afterLedgerPublish', 'afterProjectionPublish', 'afterArtifactRemoval', 'afterReceipt'] as const)('resumes safely after interruption at %s', (stage) => {
    const f = fixture(); const plan = planUnpublishedEvidencePrivacy(f.root, f.input).plan;
    const input = { ...f.input, planHash: plan.planHash };
    const hooks: UnpublishedPrivacyHooks = { [stage]: () => { throw new Error('Injected interruption.'); } };
    expect(() => privatizeUnpublishedEvidence(f.root, input, hooks)).toThrow('Injected interruption.');
    expect(fs.existsSync(path.join(f.root, unpublishedPrivacyPendingPath(f.task.id)))).toBe(true);
    expect(() => appendEvidenceWithResult(f.root, { taskId: f.task.id, kind: 'note', summary: 'Blocked during recovery.', result: 'unknown' }))
      .toThrow(expect.objectContaining({ code: 'UNPUBLISHED_EVIDENCE_PRIVACY_PENDING' }));
    expect(createEvidenceLintReport(f.root, f.task.id).issues).toContainEqual(expect.objectContaining({ code: 'UNPUBLISHED_EVIDENCE_PRIVACY_PENDING', severity: 'error' }));
    expect(planUnpublishedEvidencePrivacy(f.root, input).phase).toBe('recovery-required');
    const result = privatizeUnpublishedEvidence(f.root, input);
    expect(result.phase).toBe('complete'); expect(rows(f)).toHaveLength(4); expect(fs.existsSync(f.artifactPath)).toBe(false);
    expect(fs.readFileSync(path.join(recovery(f, plan.planHash), 'original-ledger.bin'))).toEqual(f.ledger);
    expect(fs.readFileSync(path.join(recovery(f, plan.planHash), 'original-artifact.bin'))).toEqual(f.bytes);
    expect(privatizeUnpublishedEvidence(f.root, input).receipt).toEqual(result.receipt);
  });

  it('rechecks publication immediately before the atomic ledger change and rejects newly staged input', () => {
    const f = fixture(); const plan = planUnpublishedEvidencePrivacy(f.root, f.input).plan;
    expect(() => privatizeUnpublishedEvidence(f.root, { ...f.input, planHash: plan.planHash }, {
      beforeLedgerPublish: () => { git(f.root, ['add', '--', path.relative(f.root, f.ledgerPath)]); }
    })).toThrow(expect.objectContaining({ code: 'PRIVACY_ALREADY_PUBLISHED' }));
    expect(fs.readFileSync(f.ledgerPath)).toEqual(f.ledger); expect(fs.readFileSync(f.artifactPath)).toEqual(f.bytes);
  });

  it('keeps migration and projection execute owners from rewriting pending recovery preimages', () => {
    const f = fixture();
    const originalLedger = Buffer.from(f.ledger.toString('utf8').replaceAll('\n', '\r\n\r\n'));
    fs.writeFileSync(f.ledgerPath, originalLedger);
    const projectionPath = path.join(f.task.dir, 'EVIDENCE.md');
    const originalProjection = Buffer.from('# EVIDENCE\n\nA stale preimage retained exactly.\n');
    fs.writeFileSync(projectionPath, originalProjection);
    const input = { ...f.input, planHash: planUnpublishedEvidencePrivacy(f.root, f.input).plan.planHash };
    expect(() => privatizeUnpublishedEvidence(f.root, input, { afterPreparation: () => { throw new Error('Stop.'); } })).toThrow('Stop.');
    const migration = createEvidenceMigrationPreviewReport({ projectRoot: f.root, taskId: f.task.id });
    expect(migration.ok).toBe(true);
    expect(() => createEvidenceMigrationPreviewReport({ projectRoot: f.root, taskId: f.task.id, execute: true, beforeHash: migration.beforeHash }))
      .toThrow(expect.objectContaining({ code: 'UNPUBLISHED_EVIDENCE_PRIVACY_PENDING' }));
    expect(createEvidenceProjectionReport(f.root, f.task.id).wouldChange).toBe(true);
    expect(() => createEvidenceProjectionReport(f.root, f.task.id, true))
      .toThrow(expect.objectContaining({ code: 'UNPUBLISHED_EVIDENCE_PRIVACY_PENDING' }));
    expect(fs.readFileSync(f.ledgerPath)).toEqual(originalLedger);
    expect(fs.readFileSync(projectionPath)).toEqual(originalProjection);
    expect(privatizeUnpublishedEvidence(f.root, input).phase).toBe('complete');
    expect(fs.readFileSync(path.join(recovery(f, input.planHash), 'original-ledger.bin'))).toEqual(originalLedger);
    expect(fs.readFileSync(path.join(recovery(f, input.planHash), 'original-projection.bin'))).toEqual(originalProjection);
  });

  it('fails closed if private recovery bytes or the ignored-path policy changes', () => {
    const f = fixture(); const input = { ...f.input, planHash: planUnpublishedEvidencePrivacy(f.root, f.input).plan.planHash };
    expect(() => privatizeUnpublishedEvidence(f.root, input, { afterPreparation: () => { throw new Error('Stop.'); } })).toThrow('Stop.');
    fs.writeFileSync(path.join(recovery(f, input.planHash), 'original-artifact.bin'), 'Tampered private preimage.');
    expect(() => privatizeUnpublishedEvidence(f.root, input)).toThrow(expect.objectContaining({ code: 'PRIVACY_RECOVERY_CORRUPT' }));
    expect(fs.readFileSync(f.ledgerPath)).toEqual(f.ledger); expect(fs.readFileSync(f.artifactPath)).toEqual(f.bytes);
    const second = fixture(); fs.writeFileSync(path.join(second.root, '.gitignore'), '');
    expect(() => planUnpublishedEvidencePrivacy(second.root, second.input)).toThrow(expect.objectContaining({ code: 'PRIVATE_PATH_NOT_IGNORED' }));
    expect(fs.readFileSync(second.ledgerPath)).toEqual(second.ledger);
  });
});
