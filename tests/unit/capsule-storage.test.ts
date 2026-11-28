import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createInitPlanningResult } from '../../src/init/planner';
import { applyInitPlanningResult } from '../../src/init/transaction';
import { createTaskListReport, createTaskReadReport } from '../../src/services/task-read-model';
import { CapsuleStoreCapabilityError, type LegacyCreateCommand } from '../../src/storage/capsule-store';
import { createLegacyFileReader } from '../../src/storage/legacy-file-reader';
import { createLegacyFileStore } from '../../src/storage/legacy-file-store';
import { createTaskCreateReport } from '../../src/task/task-create';
import { analyzeAcceptanceReadiness, analyzeAcceptanceRows, type AcceptanceRow } from '../../src/task/acceptance';

const roots: string[] = [];

function project(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-capsule-store-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('legacy capsule storage boundary', () => {
  it('validates typed acceptance without filenames or Markdown while retaining the legacy policy', () => {
    const criterion: AcceptanceRow = { id: 'AC-1', criterion: 'Preserve unresolved work.', origin: 'original', required: true, deferrable: false, status: 'Deferred', rawStatus: 'Deferred', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] };
    const analysis = analyzeAcceptanceRows([criterion]);
    expect(analysis.blockers.map((blocker) => blocker.code)).toEqual(['ACCEPTANCE_NONDEFERRABLE_DEFERRED', 'ACCEPTANCE_DEFERRED_WITHOUT_DECISION']);
    const permitted = { ...criterion, required: false, deferrable: true, decisionRefs: ['D-1'], status: 'Accepted Risk' as const, rawStatus: 'Accepted Risk' };
    expect(analyzeAcceptanceRows([permitted]).blockers.map((blocker) => blocker.code)).toEqual(['ACCEPTANCE_ACCEPTED_RISK_WITHOUT_RISK_RECORD']);
    expect(analyzeAcceptanceRows([{ ...permitted, riskRefs: ['R-1'] }]).blockers).toEqual([]);
    expect(analyzeAcceptanceRows([{ ...permitted, status: 'Follow-up Created', rawStatus: 'Follow-up Created' }]).blockers.map((blocker) => blocker.code)).toEqual(['ACCEPTANCE_FOLLOWUP_WITHOUT_FOLLOWUP']);
    const legacy = '| ID | Criterion | State | Required | Deferrable |\n|---|---|---|---|---|\n| AC-1 | Preserve unresolved work. | Deferred | Yes | No |\n';
    expect(analyzeAcceptanceReadiness(legacy)).toEqual(analysis);
  });

  it.each(['legacy', 'init-v1'] as const)('preserves exact public read/list projections for %s projects', (mode) => {
    const root = project();
    if (mode === 'init-v1') {
      const plan = createInitPlanningResult(root, 'minimal', { storage: 'file' });
      expect(applyInitPlanningResult(root, plan, { planHash: plan.plan.planHash }).ok).toBe(true);
    }
    const created = createTaskCreateReport(root, 'Read compatible capsule');
    expect(created.ok).toBe(true);
    const capsule = 'tasks/T-0001-read-compatible-capsule';
    const summary = { id: 'T-0001', title: 'Read compatible capsule', status: 'Draft', slug: 'read-compatible-capsule', capsule };
    const expectedFiles = Object.fromEntries(['TASK.md', 'EVIDENCE.md', 'evidence.jsonl', 'HANDOFF.md'].map((name) => [name, fs.readFileSync(path.join(root, capsule, name), 'utf8')]));
    const before = diskState(root);

    expect(createTaskListReport(root)).toEqual({ schemaVersion: 'hadara.task.list.v1', command: 'task.list', ok: true, count: 1, tasks: [summary] });
    expect(createTaskReadReport(root, 'T-0001')).toEqual({ schemaVersion: 'hadara.task.read.v1', command: 'task.read', ok: true, taskId: 'T-0001', task: summary, files: expectedFiles, evidenceIndex: [], issues: [] });
    const read = createLegacyFileReader(root).readSnapshot({ kind: 'task', taskId: 'T-0001' });
    expect(read.snapshot).not.toHaveProperty('dir');
    expect(read.snapshot).not.toHaveProperty('path');
    expect(read.snapshot).not.toHaveProperty('legacy');
    expect(read.legacy).toMatchObject({ capsule });
    expect(read.snapshot?.lifecycle).toEqual({ owner: 'lifecycle-writer', recordedStatus: 'Draft', rawStatus: 'Draft' });
    expect(read.snapshot?.derived.proof.assessment).toBe('not-evaluated');
    expect(read.snapshot?.derived.delivery).toEqual({ support: 'unavailable-in-legacy', observations: [] });
    expect(diskState(root)).toEqual(before);
  });

  it('keeps legacy sidecar precedence, semantic gates, handoff permission, and unknown source sections', () => {
    const root = project();
    const store = createLegacyFileStore(root);
    const task = store.mutate({ kind: 'legacy.create', title: 'Legacy sections' });
    const acceptance = '# Acceptance\n\n| ID | Criterion | State | Required | Deferrable | Evidence | Reference |\n|---|---|---|---|---|---|---|\n| AC-7 | Preserve the planned exception. | Deferred | Yes | Yes | | D-7 |\n';
    fs.writeFileSync(path.join(task.dir, 'ACCEPTANCE.md'), acceptance);
    fs.writeFileSync(path.join(task.dir, 'TESTS.md'), '# Tests\n\n## Routine\n\n| Command | Required For Done | Latest Result | Evidence | Custom |\n|---|---|---|---|---|\n| npm test | Yes | Failed | old attempt | retain value |\n\n## Special\n\n| Check | Required? | Latest Result | Evidence |\n|---|---|---|---|\n| External environment | No | Not Run | unavailable |\n');
    fs.writeFileSync(path.join(task.dir, 'HANDOFF.md'), '# Handoff\n\n## Pre-Close Operator Action\n\n| Step | Disposition | Create Task | Reason | Required Reading |\n|---|---|---|---|---|\n| No pending work. | terminal | no | Finished. | docs/ARCHITECTURE.md |\n\n## Post-Close Continuation\n\n| Step | Disposition | Create Task | Reason | Required Reading |\n|---|---|---|---|---|\n| Inspect an existing release. | actionable | no | The operator owns delivery. | docs/RELEASE_READINESS.md |\n');
    const unknown = '# Extension\n\n## Local Decision\n\nRetain **unknown** wording and | punctuation.\n';
    fs.writeFileSync(path.join(task.dir, 'CUSTOM.md'), unknown);
    const before = diskState(root);

    const read = store.readSnapshot({ kind: 'task', taskId: task.id });

    expect(read.snapshot?.authored.acceptance).toEqual([expect.objectContaining({ id: 'AC-7', status: 'Deferred', rawStatus: 'Deferred', required: true, deferrable: true, decisionRefs: ['D-7'] })]);
    expect(read.snapshot?.authored.acceptanceMarkdown).toBe(acceptance);
    expect(read.snapshot?.authored.validation).toEqual([
      expect.objectContaining({ label: 'npm test', command: 'npm test', gate: true, rawStatus: 'Failed', cells: expect.objectContaining({ Custom: 'retain value' }) }),
      expect.objectContaining({ label: 'External environment', gate: false, rawStatus: 'Not Run' })
    ]);
    expect(read.snapshot?.authored.handoff.find((item) => item.phase === 'post-close')?.normalized).toEqual({ disposition: 'actionable', createTaskAllowed: false });
    expect(read.legacy?.authoredDocuments['CUSTOM.md']).toBe(unknown);
    expect(diskState(root)).toEqual(before);
  });

  it('preserves mixed evidence identity and filtering without rewriting unknown records', () => {
    const root = project();
    const store = createLegacyFileStore(root);
    const task = store.mutate({ kind: 'legacy.create', title: 'Mixed evidence' });
    const indexPath = path.join(task.dir, 'evidence.jsonl');
    const old = { schemaVersion: 'hadara.evidence.v1', time: '2026-05-24T00:00:00.000Z', taskId: task.id, kind: 'note', result: 'failed', visibility: 'public', summary: 'Old failure remains history.' };
    fs.writeFileSync(indexPath, `${JSON.stringify(old)}\n`);
    const appended = store.mutate({ kind: 'legacy.evidence.append', record: { taskId: task.id, kind: 'note', result: 'passed', summary: 'Later recorded observation.' } });
    const privateRecord = { ...old, visibility: 'private', summary: 'sensitive private observation', evidencePath: 'private.log', absolutePath: '/operator/private.log' };
    fs.appendFileSync(indexPath, `${JSON.stringify(privateRecord)}\nnot-json\n`);
    const before = diskState(root);

    const read = store.readSnapshot({ kind: 'task', taskId: task.id });
    const privateRead = store.readSnapshot({ kind: 'task', taskId: task.id, includePrivate: true });

    expect(read.snapshot?.evidence).toHaveLength(2);
    expect(read.snapshot?.evidence[0]).toMatchObject({ id: expect.stringMatching(/^legacy:T-0001:1:/), idStability: 'unstable-on-reorder', outcome: 'failed' });
    expect(read.snapshot?.evidence[1].id).toBe(appended.evidence.id);
    expect(read.issues).toContainEqual(expect.objectContaining({ code: 'EVIDENCE_INDEX_JSON_INVALID' }));
    expect(JSON.stringify(read)).not.toContain('sensitive private observation');
    expect(privateRead.snapshot?.evidence).toHaveLength(3);
    expect(JSON.stringify(privateRead)).not.toContain('/operator/private.log');
    expect(JSON.stringify(privateRead)).not.toContain('private.log');
    expect(diskState(root)).toEqual(before);
  });

  it('keeps the content token portable and independent of projections and evidence appends', () => {
    const root = project();
    const store = createLegacyFileStore(root);
    const task = store.mutate({ kind: 'legacy.create', title: 'Content revision' });
    const initial = store.readSnapshot({ kind: 'task', taskId: task.id }).snapshot?.contentRevision;
    const copy = project();
    fs.cpSync(root, copy, { recursive: true });
    expect(createLegacyFileReader(copy).readSnapshot({ kind: 'task', taskId: task.id }).snapshot?.contentRevision).toEqual(initial);
    store.mutate({ kind: 'legacy.evidence.append', record: { taskId: task.id, kind: 'note', result: 'passed', summary: 'Observation does not edit authored content.' } });
    fs.appendFileSync(path.join(task.dir, 'EVIDENCE.md'), '\nProjection-only formatting.\n');
    expect(store.readSnapshot({ kind: 'task', taskId: task.id }).snapshot?.contentRevision).toEqual(initial);
    fs.appendFileSync(path.join(task.dir, 'TASK.md'), '\n## New authored note\n\nThe content changed.\n');
    expect(store.readSnapshot({ kind: 'task', taskId: task.id }).snapshot?.contentRevision.digest).not.toBe(initial?.digest);
    expect(store.capabilities).toMatchObject({ atomicSnapshots: false, compareAndSwap: false, databaseTransactions: false, contentRevision: 'digest-only' });
  });

  it('reports artifact presence without claiming a hash verification or fresh close proof', () => {
    const root = project();
    const store = createLegacyFileStore(root);
    const task = store.mutate({ kind: 'legacy.create', title: 'Artifact availability' });
    fs.writeFileSync(path.join(root, 'report.txt'), 'Sanitized result.\n');
    const appended = store.mutate({ kind: 'legacy.evidence.append', record: { taskId: task.id, kind: 'command-log', result: 'passed', summary: 'Bound bytes.', path: 'report.txt' } });
    const before = store.readSnapshot({ kind: 'task', taskId: task.id });
    expect(before.snapshot?.evidence[0].artifacts[0].availability).toBe('present-unverified');
    expect(before.snapshot?.derived.proof.assessment).toBe('not-evaluated');
    const artifact = appended.evidence.schemaVersion === 'hadara.evidence.v2' ? appended.evidence.artifacts[0] : undefined;
    expect(artifact).toBeDefined();
    fs.rmSync(path.join(task.dir, artifact!.path));
    const after = store.readSnapshot({ kind: 'task', taskId: task.id });
    expect(after.snapshot?.evidence[0].artifacts[0].availability).toBe('missing');
    expect(after.snapshot?.contentRevision).toEqual(before.snapshot?.contentRevision);
  });

  it('reads missing tasks without creating state and rejects unsupported mutations explicitly', () => {
    const root = project();
    const store = createLegacyFileStore(root);
    const before = diskState(root);
    expect(store.readSnapshot({ kind: 'list' })).toEqual({ ok: true, capsules: [] });
    expect(store.readSnapshot({ kind: 'task', taskId: 'T-0001' })).toMatchObject({ ok: false, issues: [{ code: 'TASK_NOT_FOUND' }] });
    const unsupported = { kind: 'capsule.update', taskId: 'T-0001', expectedRevision: 'sha256:unknown' } as unknown as LegacyCreateCommand;
    expect(() => store.mutate(unsupported)).toThrow(CapsuleStoreCapabilityError);
    expect(() => store.mutate(unsupported)).toThrow(expect.objectContaining({ code: 'CAPABILITY_UNAVAILABLE' }));
    expect(diskState(root)).toEqual(before);
  });

  it('retains create locking and zero-write guarded close refusals through the command seam', () => {
    const root = project();
    const store = createLegacyFileStore(root);
    const task = store.mutate({ kind: 'legacy.create', title: 'Guarded commands', options: { onBeforeCreateAttempt: ({ dir, attempt }) => { if (attempt === 1) fs.mkdirSync(dir); } } });
    expect(task.id).toBe('T-0002');
    const before = diskState(task.dir);
    const boardBefore = fs.readFileSync(path.join(root, 'docs', 'TASK_BOARD.md'), 'utf8');
    const plan = store.mutate({ kind: 'legacy.close', taskId: task.id, options: { dryRun: true } });
    expect(plan.ok).toBe(false);
    expect(plan.writeSummary.executedWrites).toBe(0);
    const refused = store.mutate({ kind: 'legacy.close', taskId: task.id, options: { planHash: `sha256:${'0'.repeat(64)}` } });
    expect(refused.ok).toBe(false);
    expect(refused.writeSummary.executedWrites).toBe(0);
    expect(diskState(task.dir)).toEqual(before);
    expect(fs.readFileSync(path.join(root, 'docs', 'TASK_BOARD.md'), 'utf8')).toBe(boardBefore);
  });
});

function diskState(root: string): Record<string, string> {
  const state: Record<string, string> = {};
  function walk(dir: string): void {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const relative = path.relative(root, full).split(path.sep).join('/');
      if (entry.isDirectory()) {
        state[`${relative}/`] = 'directory';
        walk(full);
      } else {
        state[relative] = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
      }
    }
  }
  walk(root);
  return state;
}
