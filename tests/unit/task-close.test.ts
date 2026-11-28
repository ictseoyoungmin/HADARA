import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleTaskCommand } from '../../src/cli/task';
import { validateSchema } from '../../src/core/schema';
import { appendEvidence, appendEvidenceWithResult } from '../../src/evidence/evidence';
import { createTaskAuditCloseReport, createTaskCloseReport, formatTaskAuditCloseReport } from '../../src/task/close';
import { createTaskCloseTransactionReport } from '../../src/task/close';
import { createTaskCapsule } from '../../src/task/task-capsule';
import { createTaskClosePlanReport } from '../../src/task/close';
import { createCloseGuardedWritePlan } from '../../src/task/close/guardedWrites';
import type { TaskCloseProofAppendGuard } from '../../src/task/close/proof';
import { createTaskWorkbenchReport } from '../../src/services/task-workbench';
import { createValidationRunReport } from '../../src/services/validation-run';

const roots: string[] = [];

function tempProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-task-close-'));
  roots.push(dir);
  fs.mkdirSync(path.join(dir, '.hadara'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.hadara', 'scaffold.json'), `${JSON.stringify({ hadaraProtocol: '0.4' }, null, 2)}\n`, 'utf8');
  fs.writeFileSync(
    path.join(dir, '.hadara', 'slot-registry.json'),
    `${JSON.stringify({ schemaVersion: 'hadara.managedSlot.registry.v1', registryVersion: 1, slots: [], tableSchemas: [] }, null, 2)}\n`,
    'utf8'
  );
  return dir;
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
  process.exitCode = undefined;
});

describe('task close report', () => {
  it('checks the actual source root during virtual bookkeeping previews and completes a bound close', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Virtual source boundary');
    completeTask(root, task.id, task.dir);
    fs.writeFileSync(path.join(root, 'source.js'), 'source inputs');
    expect(spawnSync('git', ['-C', root, 'init', '-q']).status).toBe(0);
    const validation = createValidationRunReport(root, { taskId: task.id, check: 'Bound check', argv: [process.execPath, '-e', 'process.exit(0)'] });
    expect(validation.attempt.subject?.state).toBe('stable');
    rewriteFile(path.join(task.dir, 'TASK.md'), (content) => content
      .replace('| Status | Done |', '| Status | In Progress |')
      .replace(/## Validation\r?\n[\s\S]*?(?=\n## |$)/, `## Validation\n\n| Check | Gate | Status | Detail | Evidence |\n|---|---|---|---|---|\n| Bound check | Yes | Passed | Verified current inputs. | ${validation.evidence!.id} |\n`));
    const preview = createTaskClosePlanReport(root, task.id);
    expect(preview.issues.filter((issue) => issue.code.includes('VALIDATION_SOURCE_'))).toEqual([]);
    expect(preview.blockingIssues).toEqual([]);
    expect(preview.pendingWrites.length).toBeGreaterThan(0);
    const close = createTaskCloseTransactionReport(root, task.id);
    expect(close.issues.filter((issue) => issue.code.includes('VALIDATION_SOURCE_'))).toEqual([]);
    expect(close.closeState).toBe('closed-valid');
  });

  it('blocks stale bound evidence in virtual previews and ignores source overrides for actual close', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Stale virtual source');
    completeTask(root, task.id, task.dir);
    fs.writeFileSync(path.join(root, 'source.js'), 'before');
    expect(spawnSync('git', ['-C', root, 'init', '-q']).status).toBe(0);
    const validation = createValidationRunReport(root, { taskId: task.id, check: 'Bound check', argv: [process.execPath, '-e', 'process.exit(0)'] });
    rewriteFile(path.join(task.dir, 'TASK.md'), (content) => content
      .replace('| Status | Done |', '| Status | In Progress |')
      .replace(/## Validation\r?\n[\s\S]*?(?=\n## |$)/, `## Validation\n\n| Check | Gate | Status | Detail | Evidence |\n|---|---|---|---|---|\n| Bound check | Yes | Passed | Verified inputs. | ${validation.evidence!.id} |\n`));
    const originalSource = tempProject();
    fs.cpSync(root, originalSource, { recursive: true });
    fs.writeFileSync(path.join(root, 'source.js'), 'after');
    const beforeIndex = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8');
    const preview = createTaskClosePlanReport(root, task.id);
    expect(preview.ok).toBe(false);
    expect(preview.issues).toContainEqual(expect.objectContaining({ code: 'TASK_VALIDATION_VALIDATION_SOURCE_STALE' }));
    const execute = createTaskCloseReport(root, task.id, 'execute', { validationSourceRoot: originalSource });
    expect(execute.ok).toBe(false);
    expect(execute.issues).toContainEqual(expect.objectContaining({ code: 'TASK_VALIDATION_VALIDATION_SOURCE_STALE' }));
    expect(fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8')).toBe(beforeIndex);
  });

  it('includes resolved structured reference sources in new close snapshots', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close snapshot reference sources');
    completeTask(root, task.id, task.dir);

    const report = createTaskCloseReport(root, task.id, 'dry-run');

    expect(report.ok).toBe(true);
    expect(report.closeEvidence.closeEvidenceSnapshot).toMatchObject({
      unresolvedEvidenceRefs: [],
      evidenceReferenceSources: [
        expect.objectContaining({ sourcePath: expect.stringContaining('/ACCEPTANCE.md'), section: 'ACCEPTANCE.md', rowId: 'AC-1', field: 'Evidence' })
      ]
    });
  });

  it('blocks close without writes when a structured readiness reference is truncated', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close truncated reference');
    completeTask(root, task.id, task.dir);
    rewriteFile(path.join(task.dir, 'ACCEPTANCE.md'), (content) => content.replace(/ev:T-\d{4}:[a-f0-9]{24}/, `ev:${task.id}:abc123`));

    const report = createTaskCloseReport(root, task.id, 'dry-run');

    expect(report.ok).toBe(false);
    expect(report.closeEvidence.planned).toBe(false);
    expect(report.closeEvidence.closeEvidenceSnapshot?.evidenceRefsUsedForReadiness).toEqual([]);
    expect(report.closeEvidence.closeEvidenceSnapshot?.unresolvedEvidenceRefs).toEqual([
      expect.objectContaining({ id: `ev:${task.id}:abc123`, syntaxValid: false, resolved: false })
    ]);
    expect(report.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ severity: 'error', code: 'TASK_VALIDATION_STRUCTURED_EVIDENCE_REF_MALFORMED' })
    ]));
  });

  it('closes a clean capsule through the public v3 transaction without an exposed plan hash', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction clean');
    completeTask(root, task.id, task.dir);

    const report = createTaskCloseTransactionReport(root, task.id);

    expect(report).toMatchObject({
      schemaVersion: 'hadara.task.close.v3',
      command: 'task.close',
      ok: true,
      mode: 'execute',
      taskId: task.id,
      closeState: 'closed-valid',
      terminal: true,
      operatorGuidance: expect.stringContaining('Report closed-valid and stop'),
      planStatus: 'satisfied',
      readOnly: false,
      transaction: {
        strategy: 'close-auto',
        internalReview: true,
        proofLast: true,
        stalePlanGuard: true,
        markerPersistence: {
          cleanupWrites: 1,
          progressWrites: 0
        }
      },
      writeSummary: {
        executedMutationSteps: 1,
        evidenceAppends: 2,
        closeProofAppended: true,
        idempotentNoop: false
      },
      source: {
        closePlan: {
          schemaVersion: 'hadara.task.close_plan.v1',
          command: 'task.close-plan',
          ok: true,
          state: 'closed-valid'
        }
      }
    });
    expect(report.transaction.planHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(report.transaction.markerPersistence.contentWrites).toBeLessThanOrEqual(4);
    expect(report.transaction.markerPersistence.cleanupWrites).toBeLessThanOrEqual(1);
    expect(report.transaction.lockOrder).toEqual(['project-lifecycle', 'task-board', 'task-scoped', 'evidence-append']);
    expect(report.transaction.locks.map((lock) => lock.name)).toEqual(['project-lifecycle', 'task-board', 'task-scoped']);
    expect(report.transaction.locks.every((lock) => lock.path.startsWith('.hadara/local/locks/'))).toBe(true);
    expect(report.transaction.operation).toMatchObject({
      taskId: task.id,
      phase: 'closed-valid',
      persisted: false,
      pendingSteps: []
    });
    expect(report.transaction.operation?.planHash).toBe(report.transaction.planHash);
    expect(report.source.closePlan.execution?.requestedPlanHash).toBe(report.transaction.planHash);
    expect(report.source.closePlan.steps.map((step) => step.id)).toEqual(['ready', 'close', 'audit-close']);
    expect(report.source.closePlan).toMatchObject({
      writeSetHash: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
      writes: []
    });
    expect(fs.existsSync(path.join(root, '.hadara', 'local', 'task-close', `${task.id}.json`))).toBe(false);
    expect(report.writeSummary.executedSteps).toEqual(['ready', 'close', 'audit-close']);
    expect(report.primaryNextAction).toBeUndefined();
    expect(report.nextActions).toEqual([]);
    expect(report.operatorGuidance).toContain('do not run task status');
    expect(fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8')).toContain('Task close validation');
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('returns blocked recovery without lifecycle-owned writes when public close cannot proceed', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction blocked');
    const before = snapshotFiles(root);

    const report = createTaskCloseTransactionReport(root, task.id);

    expect(snapshotFiles(root)).toEqual(before);
    expect(report).toMatchObject({
      schemaVersion: 'hadara.task.close.v3',
      command: 'task.close',
      ok: false,
      mode: 'dry-run',
      closeState: 'blocked',
      readOnly: true,
      writeSummary: {
        executedWrites: 0,
        executedMutationSteps: 0,
        evidenceAppends: 0,
        executedSteps: [],
        closeProofAppended: false
      },
      recovery: {
        required: true
      }
    });
    expect(report.recovery?.action.writeBoundary).not.toBe('read-only');
    expect(report.transaction.markerPersistence).toMatchObject({ contentWrites: 1, cleanupWrites: 1, progressWrites: 0 });
    expect(report.recovery?.action.command).toContain('hadara ');
    expect(report.nextActions.map((action) => action.command ?? '').join('\n')).toContain('hadara ');
    expect(report.source.closePlan.mode).toBe('dry-run');
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('does not expose guarded writes-owned Draft guarded writes as a full-status blocker', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close status guarded writes');
    completeTask(root, task.id, task.dir);
    const taskPath = path.join(task.dir, 'TASK.md');
    fs.writeFileSync(taskPath, fs.readFileSync(taskPath, 'utf8').replace('| Status | Done |', '| Status | Draft |'), 'utf8');
    const boardPath = path.join(root, 'docs', 'TASK_BOARD.md');
    fs.writeFileSync(boardPath, fs.readFileSync(boardPath, 'utf8').replace('| Done |', '| Draft |'), 'utf8');

    const report = createTaskWorkbenchReport(root, task.id, new Date('2026-06-02T00:00:00.000Z'), { detail: 'full' });

    expect(report.state.ready).toBe(true);
    expect(report.issues.map((issue) => issue.code)).not.toEqual(
      expect.arrayContaining(['TASK_VALIDATION_TASK_STATUS_NOT_DONE', 'TASK_VALIDATION_TASK_BOARD_STATUS_NOT_DONE'])
    );
    expect(report.nextActions).toContainEqual(expect.objectContaining({ command: `hadara task close --task ${task.id} --dry-run --json` }));
    expect(validateSchema('hadara.task.workbench.v1', report).ok).toBe(true);
  });

  it('returns the current reviewed plan hash in executable close-plan guidance', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close reviewed compact action');
    completeTask(root, task.id, task.dir);
    fs.writeFileSync(
      path.join(task.dir, 'TASK.md'),
      fs.readFileSync(path.join(task.dir, 'TASK.md'), 'utf8').replace('| Status | Done |', '| Status | Draft |'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(root, 'docs', 'TASK_BOARD.md'),
      fs.readFileSync(path.join(root, 'docs', 'TASK_BOARD.md'), 'utf8').replace('| Done |', '| Draft |'),
      'utf8'
    );

    const report = createTaskClosePlanReport(root, task.id);

    expect(report.planHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(report.primaryNextAction).toMatchObject({
      id: 'closePlan-execute-reviewed-plan',
      command: `hadara task close --task ${task.id} --execute --plan-hash ${report.planHash} --json`,
      writeBoundary: 'task-close-transaction'
    });
    expect(report.primaryNextAction?.command).not.toContain('--dry-run');
    expect(report.primaryNextAction?.command).not.toContain('--auto');
  });

  it('rejects invalid post-close continuation semantics before any lifecycle write', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close post-write handoff preflight');
    completeTask(root, task.id, task.dir);
    fs.writeFileSync(
      path.join(task.dir, 'TASK.md'),
      fs.readFileSync(path.join(task.dir, 'TASK.md'), 'utf8').replace('| Status | Done |', '| Status | Draft |'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(root, 'docs', 'TASK_BOARD.md'),
      fs.readFileSync(path.join(root, 'docs', 'TASK_BOARD.md'), 'utf8').replace('| Done |', '| Draft |'),
      'utf8'
    );
    fs.writeFileSync(path.join(task.dir, 'HANDOFF.md'), `# Handoff

## Current State

| Field | Value |
|---|---|
| TaskStatus | Draft |

## Last Completed

| Item | Evidence |
|---|---|
| Fixture implementation and validation completed. | Canonical fixture evidence. |

## Pre-Close Operator Action

| Step | Disposition | Create Task | Reason | Required Reading |
|---|---|---|---|---|
| No separate operator action. | terminal | no | Fixture is ready. | TASK.md |

## Post-Close Continuation

| Step | Disposition | Create Task | Reason | Required Reading |
|---|---|---|---|---|
| Publish and merge this closed-valid capsule. | actionable | no | Delivery is already authorized. | TASK.md |
| Await release approval. | waiting-for-operator | yes | Deliberate semantic conflict in a later row. | TASK.md |
`, 'utf8');
    const before = snapshotFiles(root);

    const dryRun = createTaskClosePlanReport(root, task.id);
    const blocked = createTaskCloseTransactionReport(root, task.id);

    expect(dryRun.ok).toBe(false);
    expect(dryRun.pendingWrites).toEqual([]);
    expect(dryRun.issues).toContainEqual(expect.objectContaining({ code: 'HANDOFF_CONTINUATION_SEMANTIC_CONFLICT' }));
    expect(blocked.ok).toBe(false);
    expect(blocked.writeSummary).toMatchObject({
      executedWrites: 0,
      executedMutationSteps: 0,
      executedFileWrites: 0,
      evidenceAppends: 0,
      closeProofAppended: false
    });
    expect(blocked.issues).toContainEqual(expect.objectContaining({ code: 'HANDOFF_CONTINUATION_SEMANTIC_CONFLICT' }));
    expect(snapshotFiles(root)).toEqual(before);
    expect(fs.existsSync(path.join(root, '.hadara', 'local', 'task-close', `${task.id}.json`))).toBe(false);

    rewriteFile(path.join(task.dir, 'HANDOFF.md'), (content) => content.replace('| waiting-for-operator | yes |', '| waiting-for-operator | no |'));
    const repaired = createTaskCloseTransactionReport(root, task.id);

    expect(repaired).toMatchObject({ ok: true, closeState: 'closed-valid', terminal: true });
    expect(repaired.writeSummary.closeProofAppended).toBe(true);
  });

  it('blocks unresolved pre-close work with task creation disabled before any lifecycle write', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Pending pre-close work');
    completeTask(root, task.id, task.dir);
    rewriteFile(path.join(task.dir, 'TASK.md'), (content) => content.replace('| Status | Done |', '| Status | Draft |'));
    rewriteFile(path.join(root, 'docs', 'TASK_BOARD.md'), (content) => content.replace('| Done |', '| Draft |'));
    fs.writeFileSync(path.join(task.dir, 'HANDOFF.md'), `# Handoff

## Last Completed

| Item | Evidence |
|---|---|
| Fixture implementation completed. | Canonical fixture evidence. |

## Pre-Close Operator Action

| Step | Disposition | Create Task | Reason | Required Reading |
|---|---|---|---|---|
| Resolve the outstanding acceptance blocker. | actionable | no | Existing work remains unfinished. | TASK.md |

## Post-Close Continuation

| Step | Disposition | Create Task | Reason | Required Reading |
|---|---|---|---|---|
| Publish the reviewed changes. | actionable | no | Delivery is already authorized. | TASK.md |
`, 'utf8');
    const before = snapshotFiles(root);

    const blocked = createTaskCloseTransactionReport(root, task.id);

    expect(blocked.ok).toBe(false);
    expect(blocked.issues.some((issue) => issue.code.endsWith('HANDOFF_PRE_CLOSE_NOT_TERMINAL'))).toBe(true);
    expect(blocked.writeSummary.executedWrites).toBe(0);
    expect(blocked.writeSummary.closeProofAppended).toBe(false);
    expect(snapshotFiles(root)).toEqual(before);
  });

  it('fails closed with zero lifecycle-owned writes when a transaction lock is contended', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction lock timeout');
    completeTask(root, task.id, task.dir);
    const lockDir = path.join(root, '.hadara', 'local', 'locks', 'task-board.lock');
    fs.mkdirSync(lockDir, { recursive: true });
    fs.writeFileSync(path.join(lockDir, 'lock.json'), `${JSON.stringify({ pid: process.pid, token: 'fixture-live-lock', command: 'test-holder', createdAt: new Date().toISOString() })}\n`, 'utf8');
    const beforeTask = fs.readFileSync(path.join(task.dir, 'TASK.md'), 'utf8');
    const beforeBoard = fs.readFileSync(path.join(root, 'docs', 'TASK_BOARD.md'), 'utf8');
    const beforeEvidence = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8');

    const report = createTaskCloseTransactionReport(root, task.id, { lockTimeoutMs: 25 });

    expect(report).toMatchObject({
      schemaVersion: 'hadara.task.close.v3',
      command: 'task.close',
      ok: false,
      mode: 'execute-refused',
      closeState: 'blocked',
      planStatus: 'blocked',
      readOnly: true,
      writeSummary: {
        plannedWrites: 0,
        executedWrites: 0,
        executedSteps: [],
        closeProofAppended: false
      }
    });
    expect(report.issues).toContainEqual(expect.objectContaining({ code: 'TASK_CLOSE_TRANSACTION_LOCK_TIMEOUT' }));
    expect(report.recovery?.action.command).toBe(`hadara task close --task ${task.id} --json`);
    expect(report.recovery?.action.writeBoundary).toBe('task-close-transaction');
    expect(report.primaryNextAction).toMatchObject({
      command: `hadara task close --task ${task.id} --json`,
      writeBoundary: 'task-close-transaction'
    });
    expect(report.transaction.locks.map((lock) => lock.name)).toEqual(['project-lifecycle']);
    expect(report.transaction.locks[0]?.path).toBe('.hadara/local/locks/project-lifecycle.lock');
    expect(fs.readFileSync(path.join(task.dir, 'TASK.md'), 'utf8')).toBe(beforeTask);
    expect(fs.readFileSync(path.join(root, 'docs', 'TASK_BOARD.md'), 'utf8')).toBe(beforeBoard);
    expect(fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8')).toBe(beforeEvidence);
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('uses the same zero-write timeout contract for project and task-scoped locks', () => {
    for (const [name, lockDir] of [
      ['project-lifecycle', path.join('.hadara', 'local', 'locks', 'project-lifecycle.lock')],
      ['task-scoped', 'TASK_LOCK']
    ] as const) {
      const root = tempProject();
      const task = createTaskCapsule(root, `Close transaction ${name} timeout`);
      completeTask(root, task.id, task.dir);
      const actualLockDir = lockDir === 'TASK_LOCK'
        ? path.join(root, '.hadara', 'local', 'locks', 'task-close', `${task.id}.lock`)
        : path.join(root, lockDir);
      fs.mkdirSync(actualLockDir, { recursive: true });
      fs.writeFileSync(path.join(actualLockDir, 'lock.json'), `${JSON.stringify({ pid: process.pid, token: `${name}-fixture-lock`, command: 'test-holder', createdAt: new Date().toISOString() })}\n`, 'utf8');
      const before = snapshotFiles(root);

      const report = createTaskCloseTransactionReport(root, task.id, { lockTimeoutMs: 25 });

      expect(snapshotFiles(root)).toEqual(before);
      expect(report).toMatchObject({
        ok: false,
        mode: 'execute-refused',
        writeSummary: {
          executedMutationSteps: 0,
          executedFileWrites: 0,
          evidenceAppends: 0,
          closeProofAppended: false
        }
      });
      expect(report.issues).toContainEqual(expect.objectContaining({ code: 'TASK_CLOSE_TRANSACTION_LOCK_TIMEOUT' }));
      expect(report.issues.find((issue) => issue.code === 'TASK_CLOSE_TRANSACTION_LOCK_TIMEOUT')?.message).toContain(name);
      expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
    }
  });

  it('reclaims stale transaction locks with dead owners before retrying close', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction stale lock reclaim');
    completeTask(root, task.id, task.dir);
    const lockDir = path.join(root, '.hadara', 'local', 'locks', 'task-board.lock');
    fs.mkdirSync(lockDir, { recursive: true });
    fs.writeFileSync(
      path.join(lockDir, 'lock.json'),
      `${JSON.stringify({ pid: 999999999, token: 'dead-owner', command: 'task.close', createdAt: new Date().toISOString() })}\n`,
      'utf8'
    );

    const report = createTaskCloseTransactionReport(root, task.id, { lockTimeoutMs: 100 });

    expect(report.ok).toBe(true);
    expect(report.transaction.locks).toContainEqual(
      expect.objectContaining({
        name: 'task-board',
        contended: true,
        staleReclaimed: true,
        staleReason: 'owner-dead',
        ownerPid: 999999999
      })
    );
    expect(report.closeState).toBe('closed-valid');
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('does not reclaim a fresh metadata gap while another process is acquiring a lock', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction fresh metadata gap');
    completeTask(root, task.id, task.dir);
    const lockDir = path.join(root, '.hadara', 'local', 'locks', 'task-board.lock');
    fs.mkdirSync(lockDir, { recursive: true });

    const report = createTaskCloseTransactionReport(root, task.id, { lockTimeoutMs: 25 });

    expect(report.ok).toBe(false);
    expect(report.issues).toContainEqual(expect.objectContaining({ code: 'TASK_CLOSE_TRANSACTION_LOCK_TIMEOUT' }));
    expect(report.transaction.locks).not.toContainEqual(expect.objectContaining({ name: 'task-board', staleReclaimed: true }));
    expect(fs.existsSync(lockDir)).toBe(true);
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('reclaims old invalid metadata through the stale-lock path', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction invalid metadata reclaim');
    completeTask(root, task.id, task.dir);
    const lockDir = path.join(root, '.hadara', 'local', 'locks', 'task-board.lock');
    fs.mkdirSync(lockDir, { recursive: true });
    fs.writeFileSync(path.join(lockDir, 'lock.json'), '{not json', 'utf8');
    const old = new Date(Date.now() - 10_000);
    fs.utimesSync(lockDir, old, old);

    const report = createTaskCloseTransactionReport(root, task.id, { lockTimeoutMs: 100 });

    expect(report.ok).toBe(true);
    expect(report.transaction.locks).toContainEqual(
      expect.objectContaining({
        name: 'task-board',
        contended: true,
        staleReclaimed: true,
        staleReason: 'metadata-invalid'
      })
    );
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('does not reclaim a live-owner lock only because it is old', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction live old lock');
    completeTask(root, task.id, task.dir);
    const lockDir = path.join(root, '.hadara', 'local', 'locks', 'task-board.lock');
    fs.mkdirSync(lockDir, { recursive: true });
    const old = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    fs.writeFileSync(
      path.join(lockDir, 'lock.json'),
      `${JSON.stringify({ pid: process.pid, token: 'live-old-owner', command: 'task.close', createdAt: old })}\n`,
      'utf8'
    );

    const report = createTaskCloseTransactionReport(root, task.id, { lockTimeoutMs: 25 });

    expect(report.ok).toBe(false);
    expect(report.issues).toContainEqual(expect.objectContaining({ code: 'TASK_CLOSE_TRANSACTION_LOCK_TIMEOUT' }));
    expect(report.transaction.locks).not.toContainEqual(expect.objectContaining({ name: 'task-board', staleReclaimed: true }));
    expect(fs.existsSync(lockDir)).toBe(true);
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('leaves a recreated lock in place when release cannot prove token ownership', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction release ownership');
    completeTask(root, task.id, task.dir);
    fs.writeFileSync(
      path.join(root, 'docs', 'TASK_BOARD.md'),
      fs.readFileSync(path.join(root, 'docs', 'TASK_BOARD.md'), 'utf8').replace(`| ${task.id} | Close transaction release ownership | Done |`, `| ${task.id} | Close transaction release ownership | Draft |`),
      'utf8'
    );
    const lockDir = path.join(root, '.hadara', 'local', 'locks', 'task-close', `${task.id}.lock`);
    let replaced = false;

    const report = createTaskCloseTransactionReport(root, task.id, {
      onProgress(event) {
        if (replaced || event.step !== 'guarded-writes' || event.phase !== 'executed') return;
        replaced = true;
        fs.rmSync(lockDir, { recursive: true, force: true });
        fs.mkdirSync(lockDir, { recursive: true });
      }
    });

    expect(report.ok).toBe(true);
    expect(replaced).toBe(true);
    expect(fs.existsSync(lockDir)).toBe(true);
    expect(fs.existsSync(path.join(lockDir, 'lock.json'))).toBe(false);
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('keeps the explicit reviewed plan hash on both the operation marker and the execute refusal report', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction reviewed hash');
    completeTask(root, task.id, task.dir);
    const review = createTaskClosePlanReport(root, task.id);
    const boardPath = path.join(root, 'docs', 'TASK_BOARD.md');
    fs.writeFileSync(
      boardPath,
      fs
        .readFileSync(boardPath, 'utf8')
        .split(/\r?\n/)
        .map((line) => (line.startsWith(`| ${task.id} |`) ? line.replace('| Done |', '| Draft |') : line))
        .join('\n'),
      'utf8'
    );

    const report = createTaskCloseTransactionReport(root, task.id, { planHash: review.planHash });

    expect(report).toMatchObject({
      ok: false,
      mode: 'execute-refused',
      transaction: {
        strategy: 'close-reviewed-plan',
        internalReview: false
      }
    });
    expect(report.transaction.planHash).toBe(review.planHash);
    expect(report.transaction.operation?.planHash).toBe(review.planHash);
    expect(report.source.closePlan.execution?.requestedPlanHash).toBe(review.planHash);
    expect(report.source.closePlan.execution?.planHashMatched).toBe(false);
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('persists guarded write intent and reports actual target file writes separately from mutation steps', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction write intent');
    completeTask(root, task.id, task.dir);
    fs.writeFileSync(
      path.join(task.dir, 'TASK.md'),
      fs.readFileSync(path.join(task.dir, 'TASK.md'), 'utf8').replace('| Status | Done |', '| Status | Draft |'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(root, 'docs', 'TASK_BOARD.md'),
      fs.readFileSync(path.join(root, 'docs', 'TASK_BOARD.md'), 'utf8').replace(`| ${task.id} | Close transaction write intent | Done |`, `| ${task.id} | Close transaction write intent | Draft |`),
      'utf8'
    );

    const report = createTaskCloseTransactionReport(root, task.id);
    const expectedWrites = report.transaction.operation?.expectedWrites ?? [];
    const targetWrites = expectedWrites.filter((write) => write.writeBoundary === 'task-local');
    const capsulePath = path.relative(root, task.dir).split(path.sep).join('/');

    expect(report.ok).toBe(true);
    expect(report.transaction.operation).toMatchObject({
      intendedFinalState: 'closed-valid',
      closeBasisHash: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
      closeSourceHash: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
      planFingerprint: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
      writeSetHash: expect.stringMatching(/^sha256:[a-f0-9]{64}$/)
    });
    expect(report.transaction.operation?.closeSourceHash).not.toBe(report.transaction.operation?.closeBasisHash);
    expect(expectedWrites).toEqual(expect.arrayContaining([
      expect.objectContaining({
        step: 'guarded-writes',
        path: 'docs/TASK_BOARD.md',
        expectedBeforeExists: true,
        expectedBeforeHash: expect.stringMatching(/^sha256:/),
        afterHash: expect.stringMatching(/^sha256:/)
      })
    ]));
    expect(expectedWrites).toEqual(expect.arrayContaining([
      expect.objectContaining({
        step: 'close',
        path: `${capsulePath}/evidence.jsonl`,
        writeBoundary: 'evidence-append',
        appendKind: 'readiness-evidence',
        appendOrder: 1,
        idempotencyKey: expect.stringContaining(`task-close-plan-readiness:${task.id}:`),
        recordHash: expect.stringMatching(/^sha256:/)
      }),
      expect.objectContaining({
        step: 'close',
        path: `${capsulePath}/evidence.jsonl`,
        writeBoundary: 'evidence-append',
        appendKind: 'close-proof',
        appendOrder: 2,
        idempotencyKey: expect.stringContaining(`close:${task.id}:`),
        recordHash: expect.stringMatching(/^sha256:/)
      })
    ]));
    expect(targetWrites.length).toBeGreaterThan(1);
    expect(report.writeSummary.executedMutationSteps).toBeLessThan(targetWrites.length);
    expect(report.writeSummary.executedFileWrites).toBe(targetWrites.length);
    expect(report.transaction.markerPersistence.contentWrites).toBeLessThanOrEqual(4);
    expect(report.transaction.markerPersistence.progressWrites).toBe(0);
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('fails closed with zero writes when a close operation marker is malformed', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction malformed marker');
    completeTask(root, task.id, task.dir);
    const operationPath = path.join(root, '.hadara', 'local', 'task-close', `${task.id}.json`);
    fs.mkdirSync(path.dirname(operationPath), { recursive: true });
    fs.writeFileSync(operationPath, '{not-json', 'utf8');
    const before = snapshotFiles(root);

    const report = createTaskCloseTransactionReport(root, task.id);

    expect(snapshotFiles(root)).toEqual(before);
    expect(report).toMatchObject({
      ok: false,
      mode: 'execute-refused',
      readOnly: true,
      closeState: 'blocked',
      writeSummary: {
        executedWrites: 0,
        executedFileWrites: 0,
        evidenceAppends: 0,
        closeProofAppended: false
      },
      recovery: {
        required: true
      }
    });
    expect(report.issues).toContainEqual(expect.objectContaining({ code: 'TASK_CLOSE_OPERATION_MARKER_MALFORMED' }));
    expect(report.primaryNextAction?.writeBoundary).toBe('read-only');
    expect(closeProofCount(task.dir)).toBe(0);
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('fails closed when a close operation marker has schema-invalid nested state', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction invalid marker schema');
    completeTask(root, task.id, task.dir);
    const operationPath = path.join(root, '.hadara', 'local', 'task-close', `${task.id}.json`);

    expect(() => createTaskCloseTransactionReport(root, task.id, {
      faultHooks: {
        afterOperationPrepared() {
          throw new Error('stop after operation marker');
        }
      }
    })).toThrow('stop after operation marker');
    const marker = JSON.parse(fs.readFileSync(operationPath, 'utf8'));
    marker.attempts = [{}];
    marker.mutationSummary = { executedWrites: -10, closeProofAppended: false, idempotentNoop: false };
    marker.unexpected = true;
    fs.writeFileSync(operationPath, `${JSON.stringify(marker, null, 2)}\n`, 'utf8');
    const before = snapshotFiles(root);

    const report = createTaskCloseTransactionReport(root, task.id);

    expect(snapshotFiles(root)).toEqual(before);
    expect(report).toMatchObject({
      ok: false,
      mode: 'execute-refused',
      recovery: {
        required: true,
        resumable: false
      }
    });
    expect(report.issues).toContainEqual(expect.objectContaining({
      code: 'TASK_CLOSE_OPERATION_MARKER_INVALID'
    }));
    expect(closeProofCount(task.dir)).toBe(0);
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('fails closed with zero writes when a close operation marker is schema-invalid JSON', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction invalid marker');
    completeTask(root, task.id, task.dir);
    const operationPath = path.join(root, '.hadara', 'local', 'task-close', `${task.id}.json`);
    fs.mkdirSync(path.dirname(operationPath), { recursive: true });
    fs.writeFileSync(operationPath, `${JSON.stringify({ taskId: task.id, operationId: 'fixture', planHash: 'sha256:fixture' }, null, 2)}\n`, 'utf8');
    const before = snapshotFiles(root);

    const report = createTaskCloseTransactionReport(root, task.id);

    expect(snapshotFiles(root)).toEqual(before);
    expect(report).toMatchObject({
      ok: false,
      mode: 'execute-refused',
      readOnly: true,
      writeSummary: {
        executedWrites: 0,
        executedFileWrites: 0,
        evidenceAppends: 0,
        closeProofAppended: false
      }
    });
    expect(report.issues).toContainEqual(expect.objectContaining({ code: 'TASK_CLOSE_OPERATION_MARKER_INVALID' }));
    expect(closeProofCount(task.dir)).toBe(0);
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('fails closed without overwriting a valid recovery marker when the close basis changed', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction marker mismatch');
    completeTask(root, task.id, task.dir);
    const operationPath = path.join(root, '.hadara', 'local', 'task-close', `${task.id}.json`);

    expect(() => createTaskCloseTransactionReport(root, task.id, {
      faultHooks: {
        afterOperationPrepared() {
          throw new Error('fault after operation prepared');
        }
      }
    })).toThrow('fault after operation prepared');

    const originalMarker = fs.readFileSync(operationPath, 'utf8');
    const originalState = JSON.parse(originalMarker);
    expect(originalState).toMatchObject({
      taskId: task.id,
      phase: 'applying',
      expectedWrites: expect.any(Array)
    });
    fs.writeFileSync(path.join(task.dir, 'TASK.md'), `${fs.readFileSync(path.join(task.dir, 'TASK.md'), 'utf8')}\n`, 'utf8');
    const before = snapshotFiles(root);

    const report = createTaskCloseTransactionReport(root, task.id);

    expect(snapshotFiles(root)).toEqual(before);
    expect(fs.readFileSync(operationPath, 'utf8')).toBe(originalMarker);
    expect(report).toMatchObject({
      ok: false,
      mode: 'execute-refused',
      readOnly: true,
      writeSummary: {
        executedWrites: 0,
        executedFileWrites: 0,
        evidenceAppends: 0,
        closeProofAppended: false
      }
    });
    expect(report.issues).toContainEqual(expect.objectContaining({ code: 'TASK_CLOSE_OPERATION_RECOVERY_REQUIRED' }));
    expect(closeProofCount(task.dir)).toBe(0);
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('keeps the shared reviewed hash across the public auto-close minute-boundary refusal', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-28T13:59:59.000+09:00'));
    try {
      const root = tempProject();
      const task = createTaskCapsule(root, 'Close transaction minute boundary');
      completeTask(root, task.id, task.dir);
      const taskPath = path.join(task.dir, 'TASK.md');
      const boardPath = path.join(root, 'docs', 'TASK_BOARD.md');
      fs.writeFileSync(
        taskPath,
        fs.readFileSync(taskPath, 'utf8').replace('| Status | Done |', '| Status | Draft |'),
        'utf8'
      );
      fs.writeFileSync(
        boardPath,
        fs
          .readFileSync(boardPath, 'utf8')
          .split(/\r?\n/)
          .map((line) => (line.startsWith(`| ${task.id} |`) ? line.replace('| Done |', '| Draft |') : line))
          .join('\n'),
        'utf8'
      );

      let reviewedPlanHash: string | undefined;
      const report = createTaskCloseTransactionReport(root, task.id, {
        onAutoReview(review) {
          reviewedPlanHash = review.planHash;
          vi.setSystemTime(new Date('2026-07-28T14:00:00.000+09:00'));
        }
      });

      expect(report).toMatchObject({
        ok: false,
        mode: 'execute-refused',
        transaction: {
          strategy: 'close-auto',
          internalReview: true
        }
      });
      expect(reviewedPlanHash).toMatch(/^sha256:[a-f0-9]{64}$/);
      expect(report.transaction.planHash).toBe(reviewedPlanHash);
      expect(report.transaction.operation?.planHash).toBe(reviewedPlanHash);
      expect(report.source.closePlan.execution?.requestedPlanHash).toBe(reviewedPlanHash);
      expect(report.source.closePlan.execution?.planHashMatched).toBe(false);
      expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('persists local operation state when execution writes lifecycle state then stops on a later blocker', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction partial recovery');
    completeTask(root, task.id, task.dir);
    fs.writeFileSync(
      path.join(root, 'docs', 'TASK_BOARD.md'),
      fs.readFileSync(path.join(root, 'docs', 'TASK_BOARD.md'), 'utf8').replace(`| ${task.id} | Close transaction partial recovery | Done |`, `| ${task.id} | Close transaction partial recovery | Draft |`),
      'utf8'
    );
    let mutated = false;

    const report = createTaskCloseTransactionReport(root, task.id, {
      onProgress(event) {
        if (event.step !== 'guarded-writes' || event.phase !== 'executed' || mutated) return;
        mutated = true;
        fs.writeFileSync(path.join(task.dir, 'TASK.md'), fs.readFileSync(path.join(task.dir, 'TASK.md'), 'utf8').replace('| TBD | reference | active | TBD |', '| docs/TASK_BOARD.md | constrains | active | Invalid role fixture. |'), 'utf8');
      }
    });

    const operationPath = path.join(root, '.hadara', 'local', 'task-close', `${task.id}.json`);
    expect(report.ok).toBe(false);
    expect(report.writeSummary.executedWrites).toBeGreaterThan(0);
    expect(report.writeSummary.closeProofAppended).toBe(false);
    expect(report.transaction.operation).toMatchObject({
      taskId: task.id,
      phase: 'recovery-required',
      persisted: true,
      completedSteps: ['ready', 'guarded-writes'],
      pendingSteps: ['close', 'audit-close'],
      mutationSummary: {
        executedWrites: 1,
        closeProofAppended: false,
        idempotentNoop: false
      }
    });
    expect(report.transaction.operation?.stepJournal).toEqual(expect.arrayContaining([
      expect.objectContaining({ step: 'guarded-writes', phase: 'intent', status: 'start', mutated: false }),
      expect.objectContaining({ step: 'guarded-writes', phase: 'outcome', status: 'executed', mutated: true }),
      expect.objectContaining({ step: 'ready', phase: 'outcome', status: 'satisfied', mutated: false }),
      expect.objectContaining({ step: 'close', phase: 'outcome', status: 'blocked', mutated: false })
    ]));
    expect(report.transaction.operation?.attempts).toHaveLength(1);
    expect(fs.existsSync(operationPath)).toBe(true);
    const persisted = JSON.parse(fs.readFileSync(operationPath, 'utf8'));
    expect(persisted).toMatchObject({
      taskId: task.id,
      phase: 'recovery-required',
      completedSteps: ['ready', 'guarded-writes'],
      mutationSummary: {
        executedWrites: 1,
        closeProofAppended: false,
        idempotentNoop: false
      }
    });
    expect(fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8')).not.toContain('close-proof');
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('fails closed when a persisted partial operation has close-source drift after repair', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction partial retry');
    completeTask(root, task.id, task.dir);
    fs.writeFileSync(
      path.join(root, 'docs', 'TASK_BOARD.md'),
      fs.readFileSync(path.join(root, 'docs', 'TASK_BOARD.md'), 'utf8').replace(`| ${task.id} | Close transaction partial retry | Done |`, `| ${task.id} | Close transaction partial retry | Draft |`),
      'utf8'
    );
    let mutated = false;
    const taskPath = path.join(task.dir, 'TASK.md');

    const partial = createTaskCloseTransactionReport(root, task.id, {
      onProgress(event) {
        if (event.step !== 'guarded-writes' || event.phase !== 'executed' || mutated) return;
        mutated = true;
        fs.writeFileSync(taskPath, fs.readFileSync(taskPath, 'utf8').replace('| TBD | reference | active | TBD |', '| docs/TASK_BOARD.md | constrains | active | Invalid role fixture. |'), 'utf8');
      }
    });

    const operationPath = path.join(root, '.hadara', 'local', 'task-close', `${task.id}.json`);
    expect(partial.ok).toBe(false);
    expect(partial.transaction.operation).toMatchObject({ phase: 'recovery-required', persisted: true });
    expect(fs.existsSync(operationPath)).toBe(true);

    fs.writeFileSync(taskPath, fs.readFileSync(taskPath, 'utf8').replace('| docs/TASK_BOARD.md | constrains | active | Invalid role fixture. |', '| docs/TASK_BOARD.md | reference | active | Repaired role fixture. |'), 'utf8');
    const recovered = createTaskCloseTransactionReport(root, task.id);

    expect(recovered).toMatchObject({
      ok: false,
      closeState: 'blocked',
      recovery: {
        required: true,
        operationId: partial.transaction.operation?.operationId,
        phase: 'recovery-required',
        resumable: false
      }
    });
    expect(recovered.issues).toContainEqual(expect.objectContaining({
      code: 'TASK_CLOSE_OPERATION_RECOVERY_REQUIRED',
      message: expect.stringContaining('close source hash changed')
    }));
    expect(fs.existsSync(operationPath)).toBe(true);
    const records = fs
      .readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8')
      .trim()
      .split(/\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    expect(records.filter((record) => (record.tags ?? []).includes('close-proof'))).toHaveLength(0);
    expect(validateSchema('hadara.task.close.v3', recovered).ok).toBe(true);
  });

  it('resumes a prefix-partial marker by finishing the remaining real guarded writes write with correct content', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction prefix resume');
    completeTask(root, task.id, task.dir);
    const taskPath = path.join(task.dir, 'TASK.md');
    const boardPath = path.join(root, 'docs', 'TASK_BOARD.md');
    // Revert both TASK.md status and the Task Board row to Draft so guarded writes has two
    // real, independent task-local writes pending (mirrors the "minute boundary" fixture).
    fs.writeFileSync(taskPath, fs.readFileSync(taskPath, 'utf8').replace('| Status | Done |', '| Status | Draft |'), 'utf8');
    fs.writeFileSync(
      boardPath,
      fs.readFileSync(boardPath, 'utf8').split(/\r?\n/).map((line: string) => (line.startsWith(`| ${task.id} |`) ? line.replace('| Done |', '| Draft |') : line)).join('\n'),
      'utf8'
    );
    const operationPath = path.join(root, '.hadara', 'local', 'task-close', `${task.id}.json`);

    // Learn the real guarded writes plan (paths + exact after-content) before touching anything.
    const guardedWritePlan = createCloseGuardedWritePlan(root, task.id, 'dry-run');
    expect(guardedWritePlan.writes.filter((write) => write.field === 'task-status' || write.field === 'task-board-row')).toHaveLength(2);

    expect(() => createTaskCloseTransactionReport(root, task.id, {
      faultHooks: {
        afterOperationPrepared() {
          throw new Error('stop after operation marker');
        }
      }
    })).toThrow('stop after operation marker');

    const marker = JSON.parse(fs.readFileSync(operationPath, 'utf8'));
    const taskLocalWrites = marker.expectedWrites.filter((write: { writeBoundary: string }) => write.writeBoundary === 'task-local');
    expect(taskLocalWrites.length).toBeGreaterThanOrEqual(2);

    // Simulate a crash that renamed every task-local write except the last one into place
    // before the process died: pre-apply their real after-content in order, leaving only
    // the last write (still "before") for the resumed attempt to actually perform. Applying
    // a strict prefix (rather than an arbitrary entry) avoids the TASK.md/HANDOFF.md update
    // coupling in guarded writes's own diff (HANDOFF.md's resync is gated on TASK.md still
    // needing guarded writes), so every already-applied write also independently re-diffs to
    // "no change" on resume, matching what a real atomic-rename-order crash would leave.
    const alreadyAppliedWrites = taskLocalWrites.slice(0, -1);
    for (const write of alreadyAppliedWrites) {
      const realWrite = guardedWritePlan.writes.find((candidate) => candidate.path === write.path && candidate.field === write.field);
      expect(realWrite?.contentAfter).toBeTruthy();
      fs.writeFileSync(path.join(root, write.path), realWrite!.contentAfter!, 'utf8');
      expect(hashText(fs.readFileSync(path.join(root, write.path), 'utf8'))).toBe(write.afterHash);
    }

    const recovered = createTaskCloseTransactionReport(root, task.id);

    expect(recovered.ok).toBe(true);
    expect(recovered.transaction.operation).toMatchObject({
      operationId: marker.operationId,
      phase: 'closed-valid',
      resumedFromOperation: true,
      persisted: false
    });
    expect(recovered.transaction.operation?.expectedWrites).toEqual(marker.expectedWrites);
    expect(recovered.transaction.operation?.mutationSummary?.recoveredWrites).toBe(alreadyAppliedWrites.length);
    // Every task-local write, including the ones NOT pre-applied, must land with the exact
    // expected content — this is the actual pending-write execution the reviewer flagged.
    for (const write of taskLocalWrites) {
      expect(hashText(fs.readFileSync(path.join(root, write.path), 'utf8'))).toBe(write.afterHash);
    }
    expect(fs.existsSync(operationPath)).toBe(false);
    expect(closeProofCount(task.dir)).toBe(1);
    expect(validateSchema('hadara.task.close.v3', recovered).ok).toBe(true);
  });

  it('fails closed when the regenerated write set no longer matches the persisted pending writes', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction write set drift');
    completeTask(root, task.id, task.dir);
    const taskPath = path.join(task.dir, 'TASK.md');
    const boardPath = path.join(root, 'docs', 'TASK_BOARD.md');
    fs.writeFileSync(taskPath, fs.readFileSync(taskPath, 'utf8').replace('| Status | Done |', '| Status | Draft |'), 'utf8');
    fs.writeFileSync(
      boardPath,
      fs.readFileSync(boardPath, 'utf8').split(/\r?\n/).map((line: string) => (line.startsWith(`| ${task.id} |`) ? line.replace('| Done |', '| Draft |') : line)).join('\n'),
      'utf8'
    );
    const operationPath = path.join(root, '.hadara', 'local', 'task-close', `${task.id}.json`);

    expect(() => createTaskCloseTransactionReport(root, task.id, {
      faultHooks: {
        afterOperationPrepared() {
          throw new Error('stop after operation marker');
        }
      }
    })).toThrow('stop after operation marker');

    // Corrupt the persisted marker's still-pending write set without touching the close
    // source (closeSourceHash stays valid), simulating tampering or a code-drift mismatch
    // between what was recorded and what would actually be regenerated on resume.
    const marker = JSON.parse(fs.readFileSync(operationPath, 'utf8'));
    const pendingIndex = marker.expectedWrites.findIndex((write: { writeBoundary: string }) => write.writeBoundary === 'task-local');
    marker.expectedWrites[pendingIndex].afterHash = hashText('tampered-after-content\n');
    // Keep writeSetHash internally consistent with the tampered expectedWrites so the
    // fast reuse path (which only compares stored hashes) doesn't mask the mismatch;
    // the fix under test recomputes the write set from the current filesystem instead
    // of trusting the stored hash.
    marker.writeSetHash = hashText(JSON.stringify(marker.expectedWrites));
    fs.writeFileSync(operationPath, `${JSON.stringify(marker, null, 2)}\n`, 'utf8');
    const before = snapshotFiles(root);

    const report = createTaskCloseTransactionReport(root, task.id);

    expect(snapshotFiles(root)).toEqual(before);
    expect(report).toMatchObject({ ok: false, mode: 'execute-refused', readOnly: true });
    expect(report.recovery?.resumable).toBe(false);
    expect(report.issues).toContainEqual(expect.objectContaining({
      code: 'TASK_CLOSE_OPERATION_RECOVERY_REQUIRED',
      message: expect.stringContaining('expected write set changed')
    }));
    expect(closeProofCount(task.dir)).toBe(0);
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('fails closed when marker writeSetHash no longer matches persisted expectedWrites', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction marker hash binding');
    completeTask(root, task.id, task.dir);
    const operationPath = path.join(root, '.hadara', 'local', 'task-close', `${task.id}.json`);

    expect(() => createTaskCloseTransactionReport(root, task.id, {
      faultHooks: {
        afterOperationPrepared() {
          throw new Error('stop after operation marker');
        }
      }
    })).toThrow('stop after operation marker');

    const marker = JSON.parse(fs.readFileSync(operationPath, 'utf8'));
    marker.expectedWrites[0].path = `${marker.expectedWrites[0].path}.tampered`;
    fs.writeFileSync(operationPath, `${JSON.stringify(marker, null, 2)}\n`, 'utf8');
    const before = snapshotFiles(root);

    const report = createTaskCloseTransactionReport(root, task.id);

    expect(snapshotFiles(root)).toEqual(before);
    expect(report).toMatchObject({ ok: false, mode: 'execute-refused', readOnly: true });
    expect(report.recovery?.classificationAvailable).toBe(false);
    expect(report.issues).toContainEqual(expect.objectContaining({
      code: 'TASK_CLOSE_OPERATION_MARKER_INVALID',
      message: expect.stringContaining('writeSetHash does not match expectedWrites')
    }));
    expect(closeProofCount(task.dir)).toBe(0);
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('fails closed when a proof-pending marker retries after close-source drift instead of skipping drift detection', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction proof-pending drift');
    completeTask(root, task.id, task.dir);
    const operationPath = path.join(root, '.hadara', 'local', 'task-close', `${task.id}.json`);
    const taskPath = path.join(task.dir, 'TASK.md');

    expect(() => createTaskCloseTransactionReport(root, task.id, {
      faultHooks: {
        afterProofIntent() {
          throw new Error('stop before proof append');
        }
      }
    })).toThrow('stop before proof append');
    expect(fs.existsSync(operationPath)).toBe(true);
    const marker = JSON.parse(fs.readFileSync(operationPath, 'utf8'));
    expect(marker.phase).toBe('proof-pending');
    expect(closeProofCount(task.dir)).toBe(0);

    // Drift the close source (TASK.md content) after the proof-pending marker was recorded.
    fs.appendFileSync(taskPath, '\n<!-- close-source drift after proof-pending -->\n', 'utf8');
    const before = snapshotFiles(root);

    const report = createTaskCloseTransactionReport(root, task.id);

    expect(snapshotFiles(root)).toEqual(before);
    expect(report).toMatchObject({ ok: false, mode: 'execute-refused', readOnly: true });
    expect(report.recovery?.resumable).toBe(false);
    expect(report.issues).toContainEqual(expect.objectContaining({
      code: 'TASK_CLOSE_OPERATION_RECOVERY_REQUIRED',
      message: expect.stringContaining('close source hash changed')
    }));
    expect(closeProofCount(task.dir)).toBe(0);
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('rechecks actual close source after final verification before appending proof', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction proof append source race');
    completeTask(root, task.id, task.dir);
    const taskPath = path.join(task.dir, 'TASK.md');
    let mutated = false;

    const report = createTaskCloseTransactionReport(root, task.id, {
      faultHooks: {
        afterFinalVerification() {
          mutated = true;
          fs.appendFileSync(taskPath, '\n<!-- close-source drift after final verification -->\n', 'utf8');
        }
      }
    });

    expect(mutated).toBe(true);
    expect(report).toMatchObject({
      ok: false,
      mode: 'execute',
      writeSummary: {
        closeProofAppended: false
      }
    });
    expect(report.issues).toContainEqual(expect.objectContaining({
      code: 'TASK_CLOSE_PROOF_APPEND_SOURCE_HASH_CHANGED'
    }));
    expect(closeProofCount(task.dir)).toBe(0);
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('fails closed when the proof-pending marker is deleted before proof append', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction missing proof marker');
    completeTask(root, task.id, task.dir);
    const operationPath = path.join(root, '.hadara', 'local', 'task-close', `${task.id}.json`);
    let deleted = false;

    const report = createTaskCloseTransactionReport(root, task.id, {
      faultHooks: {
        afterProofIntent() {
          deleted = true;
          fs.rmSync(operationPath, { force: true });
        }
      }
    });

    expect(deleted).toBe(true);
    expect(report).toMatchObject({
      ok: false,
      mode: 'execute',
      writeSummary: {
        closeProofAppended: false
      }
    });
    expect(report.issues).toContainEqual(expect.objectContaining({
      code: 'TASK_CLOSE_PROOF_APPEND_MARKER_MISSING'
    }));
    expect(closeProofCount(task.dir)).toBe(0);
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('fails closed when the proof-pending marker is malformed before proof append', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction malformed proof marker');
    completeTask(root, task.id, task.dir);
    const operationPath = path.join(root, '.hadara', 'local', 'task-close', `${task.id}.json`);
    let corrupted = false;

    const report = createTaskCloseTransactionReport(root, task.id, {
      faultHooks: {
        afterProofIntent() {
          corrupted = true;
          fs.writeFileSync(operationPath, '{bad json\n', 'utf8');
        }
      }
    });

    expect(corrupted).toBe(true);
    expect(report).toMatchObject({
      ok: false,
      mode: 'execute',
      writeSummary: {
        closeProofAppended: false
      }
    });
    expect(report.issues).toContainEqual(expect.objectContaining({
      code: 'TASK_CLOSE_PROOF_APPEND_MARKER_MALFORMED'
    }));
    expect(closeProofCount(task.dir)).toBe(0);
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('fails closed with a structured issue when the task capsule disappears before proof append', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction missing task at proof');
    completeTask(root, task.id, task.dir);
    let removed = false;

    const report = createTaskCloseTransactionReport(root, task.id, {
      faultHooks: {
        afterProofIntent() {
          removed = true;
          fs.rmSync(task.dir, { recursive: true, force: true });
        }
      }
    });

    expect(removed).toBe(true);
    expect(report).toMatchObject({
      ok: false,
      mode: 'execute',
      writeSummary: {
        closeProofAppended: false
      }
    });
    expect(report.issues).toContainEqual(expect.objectContaining({
      code: 'TASK_CLOSE_PROOF_APPEND_TASK_MISSING'
    }));
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('requires a proof append guard on direct close-plan execute paths', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close plan guard required');
    completeTask(root, task.id, task.dir);
    const dryRun = createTaskClosePlanReport(root, task.id);

    const report = createTaskClosePlanReport(root, task.id, {
      executeRequested: true,
      planHash: dryRun.planHash
    });

    expect(report).toMatchObject({
      ok: false,
      mode: 'execute-refused',
      execution: {
        stoppedAt: 'close',
        executedSteps: []
      }
    });
    expect(report.issues).toContainEqual(expect.objectContaining({
      code: 'TASK_CLOSE_PROOF_APPEND_GUARD_REQUIRED'
    }));
    expect(closeProofCount(task.dir)).toBe(0);
  });

  it('refuses direct close-plan execute before guarded writes when proof append guard is missing', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close plan guard before writes');
    completeTask(root, task.id, task.dir);
    const taskPath = path.join(task.dir, 'TASK.md');
    const boardPath = path.join(root, 'docs', 'TASK_BOARD.md');
    fs.writeFileSync(taskPath, fs.readFileSync(taskPath, 'utf8').replace('| Status | Done |', '| Status | Draft |'), 'utf8');
    fs.writeFileSync(
      boardPath,
      fs.readFileSync(boardPath, 'utf8').replace(`| ${task.id} | Close plan guard before writes | Done |`, `| ${task.id} | Close plan guard before writes | Draft |`),
      'utf8'
    );
    const beforeTask = fs.readFileSync(taskPath, 'utf8');
    const beforeBoard = fs.readFileSync(boardPath, 'utf8');
    const dryRun = createTaskClosePlanReport(root, task.id);

    const report = createTaskClosePlanReport(root, task.id, {
      executeRequested: true,
      planHash: dryRun.planHash
    });

    expect(report).toMatchObject({
      ok: false,
      mode: 'execute-refused',
      execution: {
        stoppedAt: 'guarded-writes',
        executedSteps: []
      }
    });
    expect(report.issues).toContainEqual(expect.objectContaining({
      code: 'TASK_CLOSE_PROOF_APPEND_GUARD_REQUIRED'
    }));
    expect(fs.readFileSync(taskPath, 'utf8')).toBe(beforeTask);
    expect(fs.readFileSync(boardPath, 'utf8')).toBe(beforeBoard);
    expect(closeProofCount(task.dir)).toBe(0);
  });

  it('refuses direct close-plan execute before guarded writes when the proof append guard provider returns undefined', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close plan undefined guard before writes');
    completeTask(root, task.id, task.dir);
    const taskPath = path.join(task.dir, 'TASK.md');
    const boardPath = path.join(root, 'docs', 'TASK_BOARD.md');
    fs.writeFileSync(taskPath, fs.readFileSync(taskPath, 'utf8').replace('| Status | Done |', '| Status | Draft |'), 'utf8');
    fs.writeFileSync(
      boardPath,
      fs.readFileSync(boardPath, 'utf8').replace(`| ${task.id} | Close plan undefined guard before writes | Done |`, `| ${task.id} | Close plan undefined guard before writes | Draft |`),
      'utf8'
    );
    const beforeTask = fs.readFileSync(taskPath, 'utf8');
    const beforeBoard = fs.readFileSync(boardPath, 'utf8');
    const dryRun = createTaskClosePlanReport(root, task.id);

    const report = createTaskClosePlanReport(root, task.id, {
      executeRequested: true,
      planHash: dryRun.planHash,
      proofAppendGuard: () => undefined
    });

    expect(report).toMatchObject({
      ok: false,
      mode: 'execute-refused',
      execution: {
        stoppedAt: 'guarded-writes',
        executedSteps: []
      }
    });
    expect(report.issues).toContainEqual(expect.objectContaining({
      code: 'TASK_CLOSE_PROOF_APPEND_GUARD_REQUIRED'
    }));
    expect(fs.readFileSync(taskPath, 'utf8')).toBe(beforeTask);
    expect(fs.readFileSync(boardPath, 'utf8')).toBe(beforeBoard);
    expect(closeProofCount(task.dir)).toBe(0);
  });

  it('refuses direct close-plan execute before guarded writes when the proof append guard provider throws', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close plan throwing guard before writes');
    completeTask(root, task.id, task.dir);
    const taskPath = path.join(task.dir, 'TASK.md');
    const boardPath = path.join(root, 'docs', 'TASK_BOARD.md');
    fs.writeFileSync(taskPath, fs.readFileSync(taskPath, 'utf8').replace('| Status | Done |', '| Status | Draft |'), 'utf8');
    fs.writeFileSync(
      boardPath,
      fs.readFileSync(boardPath, 'utf8').replace(`| ${task.id} | Close plan throwing guard before writes | Done |`, `| ${task.id} | Close plan throwing guard before writes | Draft |`),
      'utf8'
    );
    const beforeTask = fs.readFileSync(taskPath, 'utf8');
    const beforeBoard = fs.readFileSync(boardPath, 'utf8');
    const dryRun = createTaskClosePlanReport(root, task.id);

    const report = createTaskClosePlanReport(root, task.id, {
      executeRequested: true,
      planHash: dryRun.planHash,
      proofAppendGuard: () => {
        throw new Error('guard unavailable');
      }
    });

    expect(report).toMatchObject({
      ok: false,
      mode: 'execute-refused',
      execution: {
        stoppedAt: 'guarded-writes',
        executedSteps: []
      }
    });
    expect(report.issues).toContainEqual(expect.objectContaining({
      code: 'TASK_CLOSE_PROOF_APPEND_GUARD_PROVIDER_FAILED',
      message: expect.stringContaining('guard unavailable')
    }));
    expect(fs.readFileSync(taskPath, 'utf8')).toBe(beforeTask);
    expect(fs.readFileSync(boardPath, 'utf8')).toBe(beforeBoard);
    expect(closeProofCount(task.dir)).toBe(0);
  });

  it('refuses direct close-plan execute before guarded writes when a cached proof guard points at a missing operation marker', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close plan cached missing marker');
    completeTask(root, task.id, task.dir);
    const taskPath = path.join(task.dir, 'TASK.md');
    const boardPath = path.join(root, 'docs', 'TASK_BOARD.md');
    fs.writeFileSync(taskPath, fs.readFileSync(taskPath, 'utf8').replace('| Status | Done |', '| Status | Draft |'), 'utf8');
    fs.writeFileSync(
      boardPath,
      fs.readFileSync(boardPath, 'utf8').replace(`| ${task.id} | Close plan cached missing marker | Done |`, `| ${task.id} | Close plan cached missing marker | Draft |`),
      'utf8'
    );
    const dryRun = createTaskClosePlanReport(root, task.id);
    const operation = prepareCloseOperationMarker(root, task.id, dryRun.planHash ?? '');
    const guard = proofGuardFromMarker(operation);
    const beforeTask = fs.readFileSync(taskPath, 'utf8');
    const beforeBoard = fs.readFileSync(boardPath, 'utf8');
    fs.rmSync(path.join(root, guard.markerPath), { force: true });

    const report = createTaskClosePlanReport(root, task.id, {
      executeRequested: true,
      planHash: dryRun.planHash,
      proofAppendGuard: () => guard
    });

    expect(report).toMatchObject({
      ok: false,
      mode: 'execute-refused',
      execution: {
        stoppedAt: 'guarded-writes',
        executedSteps: []
      }
    });
    expect(report.issues).toContainEqual(expect.objectContaining({
      code: 'TASK_CLOSE_PROOF_APPEND_MARKER_MISSING'
    }));
    expect(fs.readFileSync(taskPath, 'utf8')).toBe(beforeTask);
    expect(fs.readFileSync(boardPath, 'utf8')).toBe(beforeBoard);
    expect(closeProofCount(task.dir)).toBe(0);
  });

  it('refuses direct close-plan execute before guarded writes when a cached proof guard does not match the marker identity', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close plan cached mismatch marker');
    completeTask(root, task.id, task.dir);
    const taskPath = path.join(task.dir, 'TASK.md');
    const boardPath = path.join(root, 'docs', 'TASK_BOARD.md');
    fs.writeFileSync(taskPath, fs.readFileSync(taskPath, 'utf8').replace('| Status | Done |', '| Status | Draft |'), 'utf8');
    fs.writeFileSync(
      boardPath,
      fs.readFileSync(boardPath, 'utf8').replace(`| ${task.id} | Close plan cached mismatch marker | Done |`, `| ${task.id} | Close plan cached mismatch marker | Draft |`),
      'utf8'
    );
    const dryRun = createTaskClosePlanReport(root, task.id);
    const operation = prepareCloseOperationMarker(root, task.id, dryRun.planHash ?? '');
    const guard = proofGuardFromMarker(operation);
    operation.planHash = 'sha256:changed';
    fs.writeFileSync(path.join(root, guard.markerPath), `${JSON.stringify(operation, null, 2)}\n`, 'utf8');
    const beforeTask = fs.readFileSync(taskPath, 'utf8');
    const beforeBoard = fs.readFileSync(boardPath, 'utf8');

    const report = createTaskClosePlanReport(root, task.id, {
      executeRequested: true,
      planHash: dryRun.planHash,
      proofAppendGuard: () => guard
    });

    expect(report).toMatchObject({
      ok: false,
      mode: 'execute-refused',
      execution: {
        stoppedAt: 'guarded-writes',
        executedSteps: []
      }
    });
    expect(report.issues).toContainEqual(expect.objectContaining({
      code: 'TASK_CLOSE_PROOF_APPEND_MARKER_MISMATCH',
      message: expect.stringContaining('planHash')
    }));
    expect(fs.readFileSync(taskPath, 'utf8')).toBe(beforeTask);
    expect(fs.readFileSync(boardPath, 'utf8')).toBe(beforeBoard);
    expect(closeProofCount(task.dir)).toBe(0);
  });

  it('refuses direct close-plan execute before guarded writes when marker and guard are internally consistent but bound to another plan hash', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close plan stale bound plan hash');
    completeTask(root, task.id, task.dir);
    const taskPath = path.join(task.dir, 'TASK.md');
    const boardPath = path.join(root, 'docs', 'TASK_BOARD.md');
    fs.writeFileSync(taskPath, fs.readFileSync(taskPath, 'utf8').replace('| Status | Done |', '| Status | Draft |'), 'utf8');
    fs.writeFileSync(
      boardPath,
      fs.readFileSync(boardPath, 'utf8').replace(`| ${task.id} | Close plan stale bound plan hash | Done |`, `| ${task.id} | Close plan stale bound plan hash | Draft |`),
      'utf8'
    );
    const dryRun = createTaskClosePlanReport(root, task.id);
    const operation = prepareCloseOperationMarker(root, task.id, 'sha256:another-reviewed-plan');
    const guard = proofGuardFromMarker(operation);
    const beforeTask = fs.readFileSync(taskPath, 'utf8');
    const beforeBoard = fs.readFileSync(boardPath, 'utf8');

    const report = createTaskClosePlanReport(root, task.id, {
      executeRequested: true,
      planHash: dryRun.planHash,
      proofAppendGuard: () => guard
    });

    expect(report).toMatchObject({
      ok: false,
      mode: 'execute-refused',
      execution: {
        stoppedAt: 'guarded-writes',
        executedSteps: []
      }
    });
    expect(report.issues).toContainEqual(expect.objectContaining({
      code: 'TASK_CLOSE_PROOF_APPEND_PLAN_HASH_MISMATCH'
    }));
    expect(fs.readFileSync(taskPath, 'utf8')).toBe(beforeTask);
    expect(fs.readFileSync(boardPath, 'utf8')).toBe(beforeBoard);
    expect(closeProofCount(task.dir)).toBe(0);
  });

  it('refuses direct close-plan execute before guarded writes when marker task-local writes are not the reviewed guarded writes', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close plan stale bound write set');
    completeTask(root, task.id, task.dir);
    const taskPath = path.join(task.dir, 'TASK.md');
    const boardPath = path.join(root, 'docs', 'TASK_BOARD.md');
    fs.writeFileSync(taskPath, fs.readFileSync(taskPath, 'utf8').replace('| Status | Done |', '| Status | Draft |'), 'utf8');
    fs.writeFileSync(
      boardPath,
      fs.readFileSync(boardPath, 'utf8').replace(`| ${task.id} | Close plan stale bound write set | Done |`, `| ${task.id} | Close plan stale bound write set | Draft |`),
      'utf8'
    );
    const dryRun = createTaskClosePlanReport(root, task.id);
    expect(dryRun.writes.length).toBeGreaterThan(0);
    const operation = prepareCloseOperationMarker(root, task.id, dryRun.planHash ?? '');
    const guard = proofGuardFromMarker(operation);
    const beforeTask = fs.readFileSync(taskPath, 'utf8');
    const beforeBoard = fs.readFileSync(boardPath, 'utf8');

    const report = createTaskClosePlanReport(root, task.id, {
      executeRequested: true,
      planHash: dryRun.planHash,
      proofAppendGuard: () => guard
    });

    expect(report).toMatchObject({
      ok: false,
      mode: 'execute-refused',
      execution: {
        stoppedAt: 'guarded-writes',
        executedSteps: []
      }
    });
    expect(report.issues).toContainEqual(expect.objectContaining({
      code: 'TASK_CLOSE_PROOF_APPEND_GUARDED_WRITES_MISMATCH'
    }));
    expect(fs.readFileSync(taskPath, 'utf8')).toBe(beforeTask);
    expect(fs.readFileSync(boardPath, 'utf8')).toBe(beforeBoard);
    expect(closeProofCount(task.dir)).toBe(0);
  });

  it('stops before a guarded write without lifecycle mutation or close proof', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction before write fault');
    completeTask(root, task.id, task.dir);
    fs.writeFileSync(
      path.join(root, 'docs', 'TASK_BOARD.md'),
      fs.readFileSync(path.join(root, 'docs', 'TASK_BOARD.md'), 'utf8').replace(`| ${task.id} | Close transaction before write fault | Done |`, `| ${task.id} | Close transaction before write fault | Draft |`),
      'utf8'
    );
    const beforeTask = fs.readFileSync(path.join(task.dir, 'TASK.md'), 'utf8');
    const beforeBoard = fs.readFileSync(path.join(root, 'docs', 'TASK_BOARD.md'), 'utf8');

    const report = createTaskCloseTransactionReport(root, task.id, {
      faultHooks: {
        beforeWrite() {
          throw new Error('fault before guarded write');
        }
      }
    });

    expect(fs.readFileSync(path.join(task.dir, 'TASK.md'), 'utf8')).toBe(beforeTask);
    expect(fs.readFileSync(path.join(root, 'docs', 'TASK_BOARD.md'), 'utf8')).toBe(beforeBoard);
    expect(report).toMatchObject({
      ok: false,
      writeSummary: {
        executedFileWrites: 0,
        evidenceAppends: 0,
        closeProofAppended: false
      }
    });
    expect(closeProofCount(task.dir)).toBe(0);
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('fails closed after a guarded write hook exception without close proof', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction guarded write hook');
    completeTask(root, task.id, task.dir);
    fs.writeFileSync(
      path.join(root, 'docs', 'TASK_BOARD.md'),
      fs.readFileSync(path.join(root, 'docs', 'TASK_BOARD.md'), 'utf8').replace(`| ${task.id} | Close transaction guarded write hook | Done |`, `| ${task.id} | Close transaction guarded write hook | Draft |`),
      'utf8'
    );
    let writes = 0;

    const report = createTaskCloseTransactionReport(root, task.id, {
      faultHooks: {
        afterWrite() {
          writes += 1;
          if (writes === 1) throw new Error('fault after first guarded write');
        }
      }
    });

    expect(writes).toBe(1);
    expect(report.ok).toBe(false);
    expect(report.transaction.operation?.phase).toBe('blocked');
    expect(report.transaction.operation?.stepJournal).toContainEqual(
      expect.objectContaining({ step: 'guarded-writes', phase: 'outcome', status: 'blocked', mutated: false })
    );
    expect(closeProofCount(task.dir)).toBe(0);
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('fails closed when a target file fsync fails before rename', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction fsync fault');
    completeTask(root, task.id, task.dir);
    fs.writeFileSync(
      path.join(root, 'docs', 'TASK_BOARD.md'),
      fs.readFileSync(path.join(root, 'docs', 'TASK_BOARD.md'), 'utf8').replace(`| ${task.id} | Close transaction fsync fault | Done |`, `| ${task.id} | Close transaction fsync fault | Draft |`),
      'utf8'
    );
    const beforeTask = fs.readFileSync(path.join(task.dir, 'TASK.md'), 'utf8');
    const beforeBoard = fs.readFileSync(path.join(root, 'docs', 'TASK_BOARD.md'), 'utf8');

    const report = createTaskCloseTransactionReport(root, task.id, {
      faultHooks: {
        beforeWrite() {
          throw new Error('fsync fixture failure');
        }
      }
    });

    expect(fs.readFileSync(path.join(task.dir, 'TASK.md'), 'utf8')).toBe(beforeTask);
    expect(fs.readFileSync(path.join(root, 'docs', 'TASK_BOARD.md'), 'utf8')).toBe(beforeBoard);
    expect(report).toMatchObject({
      ok: false,
      writeSummary: {
        executedFileWrites: 0,
        evidenceAppends: 0,
        closeProofAppended: false
      }
    });
    expect(report.transaction.operation?.phase).toBe('blocked');
    expect(report.transaction.operation?.stepJournal).toContainEqual(
      expect.objectContaining({ step: 'guarded-writes', phase: 'outcome', status: 'blocked', mutated: false })
    );
    expect(closeProofCount(task.dir)).toBe(0);
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('does not count an execute-time duplicate close proof as a mutating write', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction existing noop');
    completeTask(root, task.id, task.dir);
    let raced = false;

    const report = createTaskCloseTransactionReport(root, task.id, {
      onProgress(event) {
        if (raced || event.step !== 'close' || event.phase !== 'start') return;
        raced = true;
        const concurrent = createTaskCloseReport(root, task.id, 'execute');
        expect(concurrent.ok).toBe(true);
        appendEvidenceWithResult(root, {
          taskId: task.id,
          kind: 'command-log',
          summary: concurrent.closeEvidence.summary,
          result: concurrent.closeEvidence.result,
          visibility: 'public',
          tags: ['close-proof', `idempotency:${concurrent.closeEvidenceWrite?.idempotencyKey}`],
          idempotencyKey: concurrent.closeEvidenceWrite?.idempotencyKey,
          actor: concurrent.actor,
          closeEvidenceSnapshot: concurrent.closeEvidence.closeEvidenceSnapshot
        });
      }
    });

    expect(raced).toBe(true);
    expect(report).toMatchObject({
      ok: true,
      closeState: 'closed-valid',
      writeSummary: {
        executedWrites: 0,
        executedMutationSteps: 0,
        evidenceAppends: 1,
        closeProofAppended: false,
        idempotentNoop: true
      }
    });
    expect(report.transaction.markerPersistence).toMatchObject({ progressWrites: 0 });
    expect(report.source.closePlan.execution?.executedSteps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'close', status: 'executed', writeOutcome: 'existing-noop' })
      ])
    );
    expect(report.transaction.operation?.mutationSummary).toMatchObject({
      executedWrites: 0,
      closeProofAppended: false,
      idempotentNoop: true
    });
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
  });

  it('recovers an interrupted run after close proof append without duplicating proof', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction proof append fault');
    completeTask(root, task.id, task.dir);
    const operationPath = path.join(root, '.hadara', 'local', 'task-close', `${task.id}.json`);
    let interrupted = false;

    expect(() => createTaskCloseTransactionReport(root, task.id, {
      faultHooks: {
        afterCloseProofAppend() {
          interrupted = true;
          throw new Error('fault after close proof append');
        }
      }
    })).toThrow('fault after close proof append');

    expect(interrupted).toBe(true);
    expect(fs.existsSync(operationPath)).toBe(true);
    expect(JSON.parse(fs.readFileSync(operationPath, 'utf8'))).toMatchObject({
      taskId: task.id,
      phase: 'proof-pending',
      proof: {
        idempotencyKey: expect.stringContaining(`close:${task.id}:`),
        outcome: 'pending'
      }
    });
    expect(closeProofCount(task.dir)).toBe(1);

    const recovered = createTaskCloseTransactionReport(root, task.id);

    expect(recovered).toMatchObject({
      ok: true,
      closeState: 'closed-valid',
      writeSummary: {
        closeProofAppended: false,
        idempotentNoop: true
      }
    });
    expect(fs.existsSync(operationPath)).toBe(false);
    expect(closeProofCount(task.dir)).toBe(1);
    expect(validateSchema('hadara.task.close.v3', recovered).ok).toBe(true);
  });

  it('recovers proof-pending interruption after readiness evidence append', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction proof pending fault');
    completeTask(root, task.id, task.dir);

    expect(() => createTaskCloseTransactionReport(root, task.id, {
      faultHooks: {
        afterReadinessEvidenceAppend() {
          throw new Error('fault after readiness evidence');
        }
      }
    })).toThrow('fault after readiness evidence');

    expect(closeProofCount(task.dir)).toBe(0);
    const recordsAfterFault = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8');
    expect(recordsAfterFault).toContain('task-close-plan-readiness');

    const recovered = createTaskCloseTransactionReport(root, task.id);
    const recordsAfterRecovery = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8');

    expect(recovered).toMatchObject({
      ok: true,
      closeState: 'closed-valid',
      writeSummary: {
        closeProofAppended: true
      }
    });
    expect(closeProofCount(task.dir)).toBe(1);
    expect(recordsAfterRecovery.split(/\n/).filter((line) => line.includes('"task-close-plan-readiness"'))).toHaveLength(1);
    expect(validateSchema('hadara.task.close.v3', recovered).ok).toBe(true);
  });

  it('persists durable proof-pending intent before close proof append', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction durable proof pending');
    completeTask(root, task.id, task.dir);
    const operationPath = path.join(root, '.hadara', 'local', 'task-close', `${task.id}.json`);

    expect(() => createTaskCloseTransactionReport(root, task.id, {
      faultHooks: {
        afterProofIntent() {
          throw new Error('fault after proof intent');
        }
      }
    })).toThrow('fault after proof intent');

    expect(closeProofCount(task.dir)).toBe(0);
    const persisted = JSON.parse(fs.readFileSync(operationPath, 'utf8'));
    expect(persisted).toMatchObject({
      taskId: task.id,
      phase: 'proof-pending',
      finalSourceHash: expect.stringMatching(/^sha256:/),
      proof: {
        idempotencyKey: expect.stringContaining(`close:${task.id}:`),
        outcome: 'pending'
      }
    });

    const recovered = createTaskCloseTransactionReport(root, task.id);

    expect(recovered.ok).toBe(true);
    expect(closeProofCount(task.dir)).toBe(1);
    expect(fs.existsSync(operationPath)).toBe(false);
    expect(validateSchema('hadara.task.close.v3', recovered).ok).toBe(true);
  });

  it('recovers an interrupted run before terminal cleanup without duplicating proof', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction terminal cleanup fault');
    completeTask(root, task.id, task.dir);
    const operationPath = path.join(root, '.hadara', 'local', 'task-close', `${task.id}.json`);

    expect(() => createTaskCloseTransactionReport(root, task.id, {
      faultHooks: {
        beforeTerminalCleanup() {
          throw new Error('fault before terminal cleanup');
        }
      }
    })).toThrow('fault before terminal cleanup');

    expect(fs.existsSync(operationPath)).toBe(true);
    expect(closeProofCount(task.dir)).toBe(1);

    const recovered = createTaskCloseTransactionReport(root, task.id);

    expect(recovered).toMatchObject({
      ok: true,
      closeState: 'closed-valid',
      writeSummary: {
        closeProofAppended: false,
        idempotentNoop: true
      }
    });
    expect(fs.existsSync(operationPath)).toBe(false);
    expect(closeProofCount(task.dir)).toBe(1);
    expect(validateSchema('hadara.task.close.v3', recovered).ok).toBe(true);
  });

  it('journals post-proof recovery only after guarded writes already succeeded', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction proof before guarded writes failure');
    completeTask(root, task.id, task.dir);
    fs.writeFileSync(
      path.join(root, 'docs', 'TASK_BOARD.md'),
      fs.readFileSync(path.join(root, 'docs', 'TASK_BOARD.md'), 'utf8').replace(`| ${task.id} | Close transaction proof before guarded writes failure | Done |`, `| ${task.id} | Close transaction proof before guarded writes failure | Draft |`),
      'utf8'
    );
    const taskPath = path.join(task.dir, 'TASK.md');
    const originalTask = fs.readFileSync(taskPath, 'utf8');
    let sabotaged = false;

    const partial = createTaskCloseTransactionReport(root, task.id, {
      onProgress(event) {
        if (sabotaged || event.step !== 'close' || event.phase !== 'executed') return;
        sabotaged = true;
        fs.writeFileSync(taskPath, `${fs.readFileSync(taskPath, 'utf8')}\n`, 'utf8');
      }
    });

    const operationPath = path.join(root, '.hadara', 'local', 'task-close', `${task.id}.json`);
    expect(partial.ok).toBe(false);
    expect(partial.writeSummary).toMatchObject({
      executedWrites: 2,
      closeProofAppended: true
    });
    expect(partial.transaction.operation).toMatchObject({
      phase: 'recovery-required',
      persisted: true,
      mutationSummary: {
        executedWrites: 2,
        closeProofAppended: true,
        idempotentNoop: false
      }
    });
    expect(partial.transaction.operation?.stepJournal).toEqual(expect.arrayContaining([
      expect.objectContaining({ step: 'ready', phase: 'outcome', status: 'satisfied', mutated: false }),
      expect.objectContaining({ step: 'close', phase: 'intent', status: 'start', mutated: false }),
      expect.objectContaining({ step: 'close', phase: 'outcome', status: 'executed', mutated: true, writeOutcome: 'appended' }),
      expect.objectContaining({ step: 'guarded-writes', phase: 'outcome', status: 'executed', mutated: true })
    ]));
    expect(fs.existsSync(operationPath)).toBe(true);

    // Restoring TASK.md to exactly the content the marker's close-source hash was
    // computed from is a genuine no-op from the close basis's point of view: guarded writes
    // and close proof already succeeded for real, and audit now sees matching content.
    // This must resolve as a legitimate idempotent success, not a permanent block.
    fs.writeFileSync(taskPath, originalTask, 'utf8');
    const recovered = createTaskCloseTransactionReport(root, task.id);

    expect(recovered).toMatchObject({
      ok: true,
      closeState: 'closed-valid',
      writeSummary: {
        executedWrites: 0,
        closeProofAppended: false,
        idempotentNoop: true
      }
    });
    expect(fs.existsSync(operationPath)).toBe(false);
    expect(closeProofCount(task.dir)).toBe(1);
    expect(validateSchema('hadara.task.close.v3', recovered).ok).toBe(true);
  });

  it('rejects malformed operation journal entries through the close schema', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close schema negative fixture');
    completeTask(root, task.id, task.dir);

    const report = createTaskCloseTransactionReport(root, task.id);
    expect(validateSchema('hadara.task.close.v3', report).ok).toBe(true);
    expect(validateSchema('hadara.task.close.v3', {
      ...report,
      transaction: {
        ...report.transaction,
        operation: report.transaction.operation ? {
          ...report.transaction.operation,
          stepJournal: [{
            seq: 1,
            step: 'guarded-writes',
            phase: 'intent',
            status: 'not-real',
            writeBoundary: 'read-only',
            mutated: false,
            at: report.generatedAt
          }]
        } : report.transaction.operation
      }
    }).ok).toBe(false);
  });

  it('treats public close retry on an already closed capsule as an idempotent no-op', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close transaction retry');
    completeTask(root, task.id, task.dir);
    const first = createTaskCloseTransactionReport(root, task.id);
    expect(first.ok).toBe(true);
    const afterFirst = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8');

    const retry = createTaskCloseTransactionReport(root, task.id);
    const afterRetry = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8');

    expect(retry).toMatchObject({
      ok: true,
      closeState: 'closed-valid',
      planStatus: 'satisfied',
      writeSummary: {
        executedWrites: 0,
        closeProofAppended: false,
        idempotentNoop: true
      }
    });
    expect(retry.writeSummary.executedSteps).toEqual(['ready', 'close', 'audit-close']);
    expect(retry.primaryNextAction).toBeUndefined();
    expect(retry.nextActions).toEqual([]);
    expect(afterRetry).toBe(afterFirst);
    expect(validateSchema('hadara.task.close.v3', retry).ok).toBe(true);
  });

  it('prints compact task close JSON by default and keeps the v3 transaction behind --detail full', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'CLI close transaction');
    completeTask(root, task.id, task.dir);
    const output: string[] = [];
    const originalLog = console.log;
    console.log = (message?: unknown) => {
      output.push(String(message));
    };
    try {
      expect(handleTaskCommand({ args: ['task', 'close', '--task', task.id, '--json'], projectRoot: root, jsonOutput: true })).toBe(true);
    } finally {
      console.log = originalLog;
    }

    const report = JSON.parse(output.join('\n'));
    expect(report).toMatchObject({
      schemaVersion: 'hadara.task.close.summary.v1',
      command: 'task.close',
      ok: true,
      mode: 'execute',
      closeState: 'closed-valid',
      terminal: true,
      writes: {
        closeProofAppended: true
      },
      diagnostics: {
        generatedBy: 'cli',
        commandPath: 'task.close',
        slow: false
      },
      detailCommand: `hadara task close --task ${task.id} --detail full --json`
    });

    output.length = 0;
    console.log = (message?: unknown) => {
      output.push(String(message));
    };
    try {
      expect(handleTaskCommand({ args: ['task', 'close', '--task', task.id, '--detail', 'full', '--json'], projectRoot: root, jsonOutput: true })).toBe(true);
    } finally {
      console.log = originalLog;
    }
    const full = JSON.parse(output.join('\n'));
    expect(full.schemaVersion).toBe('hadara.task.close.v3');
    expect(full.source.closePlan.schemaVersion).toBe('hadara.task.close_plan.v1');
    expect(validateSchema('hadara.task.close.v3', full).ok).toBe(true);
  });

  it('creates a read-only closePlan with loop-boundary next actions for a completed task', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close ready task');
    completeTask(root, task.id, task.dir);

    const report = createTaskCloseReport(root, task.id, 'dry-run');

    expect(report).toMatchObject({
      schemaVersion: 'hadara.task.close.v1',
      command: 'task.close',
      ok: true,
      mode: 'dry-run',
      taskId: task.id,
      actor: { agentId: 'unknown', runId: 'local', role: 'operator', parentRunId: null },
      validation: {
        ok: true,
        level: 'done',
        issueCount: 0
      },
      evidenceLint: { ok: true, issueCount: 0 },
      protocolDoctor: { ok: true, issueCount: 0 },
      closeEvidence: {
        planned: true,
        appended: false,
        kind: 'command-log',
        result: 'passed',
        excludedFromCurrentValidationLoop: true
      },
      closeEvidenceWrite: {
        duplicateFound: false,
        duplicateAction: 'append'
      }
    });
    expect(report.closeEvidenceWrite?.idempotencyKey).toBe(`close:${task.id}:${report.validation.validatedBeforeCloseEvidenceSourceHash}:${report.validation.validatedBeforeCloseEvidenceReportHash}`);
    expect(report.validation.validatedBeforeCloseEvidenceReportHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(report.validation.validatedBeforeCloseEvidenceSourceHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(report.validation.slotRegistryVersion).toBe(1);
    expect(report.validation.slotRegistryHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(report.closeEvidence.slotRegistryVersion).toBe(1);
    expect(report.closeEvidence.slotRegistryHash).toBe(report.validation.slotRegistryHash);
    expect(report.closeEvidence.closeEvidenceSnapshot).toMatchObject({
      requiredAcceptanceIds: ['AC-1'],
      latestFailedOrBlockedEvidenceRefs: [],
      unresolvedEvidenceClassifications: []
    });
    expect(report.closeEvidence.closeEvidenceSnapshot?.evidenceSummaryHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(report.closeEvidence.summary).toContain(`slotRegistryHash ${report.validation.slotRegistryHash}`);
    expect(report.validation.validatedBeforeCloseEvidenceHash).toBe(report.validation.validatedBeforeCloseEvidenceReportHash);
    expect(report.lifecycle).toMatchObject({
      model: 'validation-close-audit',
      reportPhase: 'pre-close-plan',
      nextPhaseAfterSuccess: 'close-execute',
      validationPhase: {
        role: 'prove-readiness',
        command: `hadara task close --task ${task.id} --dry-run --json`,
        includesCloseEvidenceAppend: false
      },
      closePhase: {
        role: 'record-proof',
        command: `hadara task close --task ${task.id} --json`,
        writes: 'close-evidence-only'
      },
      auditPhase: {
        role: 'check-close-record',
        command: `hadara task status --task ${task.id} --detail full --json`,
        writes: 'none'
      },
      closeEvidenceLoopBoundary: {
        excludedFromCurrentValidationLoop: true
      }
    });
    expect(report.nextActions.map((action) => action.id)).toEqual(['append-close-evidence']);
    expect(report.primaryNextAction).toMatchObject({
      id: 'append-close-evidence',
      loopBoundary: true,
      command: `hadara task close --task ${task.id} --json`,
      writeBoundary: 'evidence-append',
      recommendedActorRole: 'worker',
      requiresBeforeHash: false,
      stalePlanRisk: 'low'
    });
    expect(report.primaryNextAction).not.toHaveProperty('message');
  });

  it('reports blockers for tasks that are not done-ready', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close blocked task');

    const report = createTaskCloseReport(root, task.id, 'dry-run');

    expect(report.ok).toBe(false);
    expect(report.summary.blockers).toBeGreaterThan(0);
    expect(report.closeEvidence.planned).toBe(false);
    expect(report.primaryNextAction).toMatchObject({ id: 'run-done-validation', writeBoundary: 'read-only' });
    expect(report.nextActions).toContainEqual(expect.objectContaining({ id: 'resolve-close-blockers', required: true }));
    expect(report.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'TASK_VALIDATION_ACCEPTANCE_INCOMPLETE',
          path: `tasks/${task.id}-close-blocked-task/TASK.md`,
          heading: 'Acceptance Criteria',
          fixHint: expect.stringContaining('acceptance criterion'),
          remediationHint: expect.objectContaining({
            path: `tasks/${task.id}-close-blocked-task/TASK.md`,
            heading: 'Acceptance Criteria',
            blocking: true
          })
        })
      ])
    );
  });

  it('appends only close evidence in execute mode after blockers pass', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close execute evidence');
    completeTask(root, task.id, task.dir);

    const before = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8');
    const transaction = createTaskCloseTransactionReport(root, task.id);
    const after = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8');
    const audit = createTaskAuditCloseReport(root, task.id);

    expect(transaction.ok).toBe(true);
    expect(transaction.writeSummary).toMatchObject({
      evidenceAppends: 2,
      closeProofAppended: true
    });
    expect(after.split(/\r?\n/).filter(Boolean).length).toBe(before.split(/\r?\n/).filter(Boolean).length + 2);
    expect(after).toContain('"kind":"command-log"');
    expect(after).toContain('"Task close validation for ' + task.id);
    const closeRecord = JSON.parse(after.trim().split(/\r?\n/).at(-1) ?? '{}');
    expect(closeRecord).toMatchObject({
      schemaVersion: 'hadara.evidence.v2',
      closeEvidenceSnapshot: expect.any(Object),
      actor: { agentId: 'unknown', runId: 'local', role: 'operator', parentRunId: null }
    });
    expect(closeRecord.tags).toEqual(expect.arrayContaining(['close-proof', `idempotency:${closeRecord.idempotencyKey}`]));
    expect(audit.auditVerdict.verdict).toBe('closed-valid');
  });

  it('does not append duplicate close evidence for the same source and report hash', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close duplicate evidence');
    completeTask(root, task.id, task.dir);
    const firstReport = createTaskCloseTransactionReport(root, task.id);
    const afterFirst = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8');

    const duplicateReport = createTaskCloseTransactionReport(root, task.id);
    const afterDuplicate = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8');

    expect(firstReport.ok).toBe(true);
    expect(duplicateReport.ok).toBe(true);
    expect(duplicateReport.writeSummary).toMatchObject({
      executedWrites: 0,
      closeProofAppended: false,
      idempotentNoop: true
    });
    expect(afterDuplicate).toBe(afterFirst);
    const audit = createTaskAuditCloseReport(root, task.id);
    expect(audit.closeEvidenceAudit).toMatchObject({
      latestCloseEvidenceId: expect.stringMatching(new RegExp(`^ev:${task.id}:`)),
      supersededCloseEvidenceIds: [],
      duplicateCloseEvidenceCount: 0,
      verdict: 'valid'
    });
  });

  it('refuses a stale reviewed plan after close proof already exists without appending a duplicate', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close race recheck');
    completeTask(root, task.id, task.dir);
    const stalePlan = createTaskClosePlanReport(root, task.id, { executeRequested: false });
    const firstReport = createTaskCloseTransactionReport(root, task.id);
    const afterFirst = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8');

    const staleExecuteReport = createTaskCloseTransactionReport(root, task.id, {
      dryRun: false,
      planHash: stalePlan.planHash
    });
    const afterStaleExecute = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8');

    expect(firstReport.ok).toBe(true);
    expect(staleExecuteReport.ok).toBe(false);
    expect(staleExecuteReport.writeSummary).toMatchObject({
      executedWrites: 0,
      closeProofAppended: false,
      idempotentNoop: false
    });
    expect(staleExecuteReport.issues).toContainEqual(expect.objectContaining({ code: 'TASK_CLOSE_PLAN_PLAN_HASH_MISMATCH' }));
    expect(afterStaleExecute).toBe(afterFirst);
    const audit = createTaskAuditCloseReport(root, task.id);
    expect(audit.closeEvidenceAudit).toMatchObject({
      duplicateCloseEvidenceCount: 0,
      verdict: 'valid'
    });
  });

  it('appends changed close evidence and marks the previous proof as superseded', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close supersedes evidence');
    completeTask(root, task.id, task.dir);
    const firstReport = createTaskCloseTransactionReport(root, task.id);
    const firstRecord = JSON.parse(fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8').trim().split(/\r?\n/).at(-1) ?? '{}');

    fs.appendFileSync(path.join(task.dir, 'TASK.md'), '\n<!-- close-source drift for supersede fixture -->\n', 'utf8');
    const secondReport = createTaskCloseTransactionReport(root, task.id);
    const records = fs
      .readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8')
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line));
    const secondRecord = records.at(-1);

    expect(secondReport.ok).toBe(true);
    expect(secondReport.writeSummary.closeProofAppended).toBe(true);
    expect(secondRecord.tags).toEqual(expect.arrayContaining([`supersedes:${firstRecord.id}`, `idempotency:${secondRecord.idempotencyKey}`]));
    const audit = createTaskAuditCloseReport(root, task.id);
    expect(audit.latestCloseEvidence?.id).toBe(secondRecord.id);
    expect(audit.closeEvidenceAudit).toMatchObject({
      latestCloseEvidenceId: secondRecord.id,
      supersededCloseEvidenceIds: [firstRecord.id],
      duplicateCloseEvidenceCount: 0,
      verdict: 'valid'
    });
    expect(audit.auditVerdict).toMatchObject({
      verdict: 'closed-valid',
      reportHashMatches: true,
      sourceHashMatches: true
    });
  });

  it('audits close evidence and reports hash drift as a warning', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close audit evidence');
    completeTask(root, task.id, task.dir);
    const closeTransaction = createTaskCloseTransactionReport(root, task.id);

    const audit = createTaskAuditCloseReport(root, task.id);
    expect(audit).toMatchObject({
      schemaVersion: 'hadara.task.audit_close.v1',
      command: 'task.audit-close',
      ok: true,
      actor: { agentId: 'unknown', runId: 'local', role: 'operator', parentRunId: null },
      summary: { closeEvidenceRecords: 1, blockers: 0 }
    });
    expect(audit.nextActions).toEqual([]);
    expect(closeTransaction.ok).toBe(true);
    expect(audit.latestCloseEvidence?.validationReportHash).toMatch(/^sha256:/);
    expect(audit.latestCloseEvidence?.sourceHash).toMatch(/^sha256:/);
    expect(audit.latestCloseEvidence?.slotRegistryHash).toMatch(/^sha256:/);
    expect(audit.latestCloseEvidence?.closeEvidenceSnapshot).toEqual(audit.currentCloseEvidenceSnapshot);
    expect(audit.closeEvidenceAudit).toMatchObject({
      latestCloseEvidenceId: expect.stringMatching(new RegExp(`^ev:${task.id}:`)),
      supersededCloseEvidenceIds: [],
      duplicateCloseEvidenceCount: 0,
      verdict: 'valid'
    });
    expect(audit.auditVerdict).toMatchObject({
      phase: 'post-close-audit',
      verdict: 'closed-valid',
      closeEvidenceFound: true,
      closeEvidenceValid: true,
      reportHashMatches: true,
      sourceHashMatches: true,
      slotRegistryHashMatches: true,
      recordedValidationReportHash: audit.currentValidationReportHash,
      recordedSourceHash: audit.currentSourceHash,
      recordedSlotRegistryHash: audit.currentSlotRegistryHash,
      recordedSlotRegistryVersion: audit.currentSlotRegistryVersion,
      currentValidationReportHash: audit.currentValidationReportHash,
      currentSourceHash: audit.currentSourceHash,
      currentSlotRegistryHash: audit.currentSlotRegistryHash,
      currentSlotRegistryVersion: audit.currentSlotRegistryVersion,
      blockers: 0,
      warnings: 0,
      writeBoundary: 'read-only',
      model: 'validation-close-audit'
    });
    expect(formatTaskAuditCloseReport(audit)).toContain('State\n- Closed: yes');
    expect(formatTaskAuditCloseReport(audit)).toContain('Close Evidence\n- Latest: passed');
    expect(formatTaskAuditCloseReport(audit)).toContain('- Slot registry hash: sha256:');
    expect(formatTaskAuditCloseReport(audit)).toContain('Audit\n- Verdict: closed-valid');
    expect(formatTaskAuditCloseReport(audit)).toContain('- Blockers: 0');
    expect(formatTaskAuditCloseReport(audit)).toContain('Suggested next');

    fs.appendFileSync(path.join(task.dir, 'TASK.md'), '\n<!-- close-source drift for audit fixture -->\n', 'utf8');
    const drift = createTaskAuditCloseReport(root, task.id);
    expect(drift.ok).toBe(true);
    expect(drift.auditVerdict).toMatchObject({
      verdict: 'closed-with-drift-warnings',
      closeEvidenceFound: true,
      closeEvidenceValid: true,
      reportHashMatches: true,
      sourceHashMatches: false,
      writeBoundary: 'read-only'
    });
    expect(drift.issues).toContainEqual(expect.objectContaining({ severity: 'warning', code: 'TASK_CLOSE_AUDIT_SOURCE_HASH_DRIFT' }));

    fs.appendFileSync(path.join(root, '.hadara', 'slot-registry.json'), '\n', 'utf8');
    const registryDrift = createTaskAuditCloseReport(root, task.id);
    expect(registryDrift.auditVerdict).toMatchObject({
      verdict: 'closed-with-drift-warnings',
      slotRegistryHashMatches: false
    });
    expect(registryDrift.issues).toContainEqual(expect.objectContaining({ severity: 'warning', code: 'TASK_CLOSE_AUDIT_SLOT_REGISTRY_HASH_DRIFT' }));
  });

  it('reports evidence snapshot drift without placing proof in close-source docs', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close snapshot drift');
    completeTask(root, task.id, task.dir);
    const closeReport = createTaskCloseTransactionReport(root, task.id);
    expect(closeReport.ok).toBe(true);

    appendEvidence(root, { taskId: task.id, kind: 'command-log', summary: 'Post-close validation failed.', result: 'failed', visibility: 'public', category: 'validation' });
    const drift = createTaskAuditCloseReport(root, task.id);

    expect(drift.auditVerdict.verdict).toBe('closed-with-drift-warnings');
    expect(drift.issues).toContainEqual(expect.objectContaining({ severity: 'warning', code: 'EVIDENCE_SNAPSHOT_DRIFT' }));
    expect(drift.currentCloseEvidenceSnapshot?.latestFailedOrBlockedEvidenceRefs).toHaveLength(1);
    expect(fs.readFileSync(path.join(task.dir, 'TASK.md'), 'utf8')).not.toContain('## Close Proof');
    expect(fs.readFileSync(path.join(task.dir, 'HANDOFF.md'), 'utf8')).not.toContain('CloseState');
    expect(fs.readFileSync(path.join(task.dir, 'EVIDENCE.md'), 'utf8')).toContain('## Close Proof');
  });

  it('does not flag a failed evidence record as unresolved once a later record resolves it', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close snapshot resolution reuse');
    completeTask(root, task.id, task.dir);

    const failed = appendEvidenceWithResult(root, {
      taskId: task.id,
      kind: 'command-log',
      summary: 'Full validation failed on a transient environment issue.',
      result: 'failed',
      category: 'validation',
      outcome: 'failed',
      visibility: 'public'
    });
    const failedId = failed.evidence.schemaVersion === 'hadara.evidence.v2' ? failed.evidence.id : undefined;
    expect(failedId).toBeDefined();

    const beforeResolution = createTaskCloseReport(root, task.id, 'dry-run');
    expect(beforeResolution.closeEvidence.closeEvidenceSnapshot?.latestFailedOrBlockedEvidenceRefs).toContain(failedId);

    appendEvidenceWithResult(root, {
      taskId: task.id,
      kind: 'command-log',
      summary: 'Full validation passed after re-running in a clean environment.',
      result: 'passed',
      category: 'validation',
      outcome: 'passed',
      visibility: 'public',
      tags: [`resolves:${failedId}`]
    });

    const afterResolution = createTaskCloseReport(root, task.id, 'dry-run');
    expect(afterResolution.closeEvidence.closeEvidenceSnapshot?.latestFailedOrBlockedEvidenceRefs).not.toContain(failedId);
    expect(afterResolution.closeEvidence.closeEvidenceSnapshot?.unresolvedEvidenceClassifications).not.toContainEqual(expect.objectContaining({ evidenceRef: failedId }));
  });

  it('reports missing close evidence during audit', () => {
    const root = tempProject();
    const task = createTaskCapsule(root, 'Close audit missing');
    completeTask(root, task.id, task.dir);

    const audit = createTaskAuditCloseReport(root, task.id);

    expect(audit.ok).toBe(false);
    expect(audit.auditVerdict).toMatchObject({
      verdict: 'not-closed',
      closeEvidenceFound: false,
      closeEvidenceValid: false,
      blockers: 1,
      writeBoundary: 'read-only'
    });
    expect(audit.primaryNextAction).toMatchObject({
      id: 'close-first',
      command: `hadara task close --task ${task.id} --dry-run --json`,
      writeBoundary: 'read-only',
      recommendedActorRole: 'worker',
      requiresBeforeHash: false,
      stalePlanRisk: 'none'
    });
    expect(audit.closeEvidenceAudit).toMatchObject({
      supersededCloseEvidenceIds: [],
      duplicateCloseEvidenceCount: 0,
      verdict: 'not-closed'
    });
    expect(audit.issues).toContainEqual(expect.objectContaining({ code: 'TASK_CLOSE_EVIDENCE_MISSING' }));
  });
});

function completeTask(root: string, taskId: string, taskDir: string): void {
  const validation = appendEvidenceWithResult(root, {
    taskId,
    kind: 'test-log',
    summary: 'Close-ready fixture validation passed.',
    result: 'passed',
    visibility: 'public'
  });
  fs.writeFileSync(
    path.join(taskDir, 'TASK.md'),
    fs
      .readFileSync(path.join(taskDir, 'TASK.md'), 'utf8')
      .replace(/\| Status \| Draft \|/g, '| Status | Done |')
      .replace('| Created | TBD |', '| Created | 2026-06-02 |')
      .replace('| Updated | TBD |', '| Updated | 2026-06-02 |')
      .replace(/\nDraft\n/, '\nDone\n')
      .replace('| TBD | Replace with the smallest verifiable outcome. |', '| Exercise task closening. | Fixture verifies close readiness. |')
      .replace('| TBD | TBD |', '| Complete fixture documents. | Needed for done-level validation. |')
      .replace('| TBD | TBD |', '| Broad workflow mutation. | Outside fixture scope. |')
      .replace(/\| \d{4}-\d{2}-\d{2} \| Draft \| Initial task scaffold\. \|/, '| 2026-06-02 | Done | Fixture complete. |'),
    'utf8'
  );
  updateTaskBoardDone(root, taskId);
  fs.writeFileSync(path.join(taskDir, 'PLAN.md'), '# Plan\n\n| Step | Action | Status | Evidence |\n|---|---|---|---|\n| 1 | Complete fixture. | Done | Fixture. |\n', 'utf8');
  fs.writeFileSync(path.join(taskDir, 'CONTEXT.md'), '# Context\n\n## Required Reading Used\n\n| Document | Why It Matters | Read Status |\n|---|---|---|\n| docs/TASK_BOARD.md | Fixture. | Read |\n\n## Assumptions\n\n| Assumption | Source | Risk If Wrong |\n|---|---|---|\n| Fixture is complete. | Test | Low. |\n\n## Constraints\n\n| Constraint | Source | Notes |\n|---|---|---|\n| Read-only closePlan. | Test | No writes. |\n', 'utf8');
  fs.writeFileSync(path.join(taskDir, 'FILES.md'), '# Files\n\n| Path | Action | Reason | Status |\n|---|---|---|---|\n| src/task/close/proof.ts | Add | Close plan. | Done |\n', 'utf8');
  fs.writeFileSync(path.join(taskDir, 'ACCEPTANCE.md'), `# Acceptance Criteria\n\n| ID | Criterion | Status | Evidence |\n|---|---|---|---|\n| AC-1 | Fixture complete. | Met | ${validation.evidence.id} |\n`, 'utf8');
  fs.writeFileSync(path.join(taskDir, 'TESTS.md'), '# Tests\n\n## Routine Checks\n\n| Command | Purpose | Required For Done | Latest Result | Evidence |\n|---|---|---|---|---|\n| Fixture | Exercise close. | Yes | Passed | Evidence. |\n\n## Special Checks\n\n| Check | Required? | Reason | Latest Result | Evidence |\n|---|---|---|---|---|\n| None | No | Fixture. | Not Run | Not applicable. |\n', 'utf8');
  fs.writeFileSync(path.join(taskDir, 'RISKS.md'), '# Risks\n\n| Risk | Impact | Likelihood | Mitigation | Status |\n|---|---|---|---|---|\n| Fixture drift | Low | Low | Keep local. | Mitigated |\n', 'utf8');
  fs.writeFileSync(path.join(taskDir, 'DECISIONS.md'), '# Decisions\n\n| ID | Decision | Status | Rationale | Evidence |\n|---|---|---|---|---|\n| D-1 | Use fixture. | Accepted | Test closePlan. | Test. |\n', 'utf8');
  fs.writeFileSync(path.join(taskDir, 'HANDOFF.md'), '# Handoff\n\n## Current State\n\n| Field | Value |\n|---|---|\n| Status | Done |\n\n## Last Completed\n\n| Item | Evidence |\n|---|---|\n| Fixture complete. | Evidence. |\n\n## Next Recommended Step\n\n| Step | Reason | Required Reading |\n|---|---|---|\n| Continue. | Done. | docs/TASK_BOARD.md |\n', 'utf8');
}

function rewriteFile(filePath: string, update: (content: string) => string): void {
  fs.writeFileSync(filePath, update(fs.readFileSync(filePath, 'utf8')), 'utf8');
}

function updateTaskBoardDone(root: string, taskId: string): void {
  const taskBoard = path.join(root, 'docs', 'TASK_BOARD.md');
  fs.writeFileSync(
    taskBoard,
    fs
      .readFileSync(taskBoard, 'utf8')
      .split(/\r?\n/)
      .map((line) => (line.startsWith(`| ${taskId} |`) ? line.replace('| Draft |', '| Done |') : line))
      .join('\n'),
    'utf8'
  );
}


function closeProofCount(taskDir: string): number {
  return fs
    .readFileSync(path.join(taskDir, 'evidence.jsonl'), 'utf8')
    .trim()
    .split(/\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { tags?: string[] })
    .filter((record) => (record.tags ?? []).includes('close-proof'))
    .length;
}

function snapshotFiles(root: string): Record<string, string> {
  const result: Record<string, string> = {};
  function walk(dir: string): void {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      result[path.relative(root, full).split(path.sep).join('/')] = fs.readFileSync(full, 'utf8');
    }
  }
  walk(root);
  return result;
}

function prepareCloseOperationMarker(root: string, taskId: string, planHash: string): Record<string, any> {
  const markerPath = path.join(root, '.hadara', 'local', 'task-close', `${taskId}.json`);
  fs.mkdirSync(path.dirname(markerPath), { recursive: true });
  const expectedWrites: any[] = [];
  const operation = {
    operationId: 'op-test',
    taskId,
    idempotencyKey: 'idem-test',
    intendedFinalState: 'closed-valid',
    phase: 'applying',
    closeBasisHash: 'sha256:basis',
    closeSourceHash: 'sha256:basis',
    planHash,
    writeSetHash: hashTestObject(expectedWrites),
    expectedWrites,
    completedSteps: [],
    pendingSteps: [],
    path: path.relative(root, markerPath).split(path.sep).join('/'),
    persisted: true,
    createdAt: '2026-07-29T00:00:00.000Z',
    updatedAt: '2026-07-29T00:00:00.000Z'
  };
  fs.writeFileSync(markerPath, `${JSON.stringify(operation, null, 2)}\n`, 'utf8');
  return operation;
}

function proofGuardFromMarker(operation: Record<string, any>): TaskCloseProofAppendGuard {
  return {
    markerPath: operation.path,
    taskId: operation.taskId,
    operationId: operation.operationId,
    operationIdempotencyKey: operation.idempotencyKey,
    closeBasisHash: operation.closeBasisHash,
    planHash: operation.planHash,
    writeSetHash: operation.writeSetHash,
    expectedWrites: operation.expectedWrites
  };
}

function hashTestObject(value: unknown): string {
  return hashText(JSON.stringify(value));
}

function hashText(value: string): string {
  return `sha256:${crypto.createHash('sha256').update(value, 'utf8').digest('hex')}`;
}
