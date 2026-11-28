import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleStoreCommand } from '../../src/cli/store';
import { validateSchema } from '../../src/core/schema';
import { createInitProjectConfig } from '../../src/init/model';
import { argvReportFields } from '../../src/services/validation-execution';
import type { OperationalRequest, OperationalStoreReport } from '../../src/services/operational-store';
import type { OperationalCapsuleContent } from '../../src/storage/operational-domain';
import { openOperationalSqliteStore } from '../../src/storage/sqlite-operational-store';
import type { OperationalMutationCommand, OperationalMutationContext, OperationalStoreIdentity } from '../../src/storage/sqlite-operational-types';

const roots: string[] = [];
const dbPath = '.hadara/store/development/work.sqlite3';
const projectId = 'S3-command-fixture';
let requestNumber = 0;

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = 0;
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function command(root: string, args: string[]): OperationalStoreReport {
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  process.exitCode = 0;
  try {
    expect(handleStoreCommand({ args: ['store', ...args, '--json'], projectRoot: root, jsonOutput: true })).toBe(true);
    const report = JSON.parse(output.mock.calls.at(-1)![0] as string) as OperationalStoreReport;
    expect(validateSchema('hadara.store.development.v1', report), JSON.stringify(report)).toMatchObject({ ok: true });
    return report;
  } finally { output.mockRestore(); process.exitCode = 0; }
}

function validateCommand(root: string, requestFile: string, argv: string[], timeout = 5000): OperationalStoreReport {
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  process.exitCode = 0;
  try {
    expect(handleStoreCommand({ args: ['store', 'validate', '--db', dbPath, '--request-file', requestFile, '--timeout-ms', String(timeout), '--json', '--', ...argv], projectRoot: root, jsonOutput: true })).toBe(true);
    const report = JSON.parse(output.mock.calls.at(-1)![0] as string) as OperationalStoreReport;
    expect(validateSchema('hadara.store.development.v1', report), JSON.stringify(report)).toMatchObject({ ok: true });
    return report;
  } finally { output.mockRestore(); process.exitCode = 0; }
}

function fresh() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-s3-command-'));
  roots.push(root);
  expect(spawnSync('git', ['init', '--quiet', root]).status).toBe(0);
  fs.writeFileSync(path.join(root, 'source.txt'), 'version one\n');
  const created = command(root, ['create', '--project-id', projectId, '--db', dbPath]);
  expect(created.ok, JSON.stringify(created.issues)).toBe(true);
  return { root, identity: created.store! };
}

function request(root: string, identity: OperationalStoreIdentity, cmd: OperationalRequest['command'], extra: Partial<OperationalMutationContext> = {}) {
  requestNumber += 1;
  const context: OperationalMutationContext = { projectId: identity.projectId, storeId: identity.storeId, storeGeneration: identity.generation,
    actorId: 'test-operator', workspaceId: 'test-workspace', operationId: `operation-${requestNumber}`, requestKey: `request-${requestNumber}`, ...extra };
  const value: OperationalRequest = { schemaVersion: 'hadara.store.request.v1', context, command: cmd };
  const relative = `.hadara/local/requests/request-${requestNumber}.json`;
  fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
  fs.writeFileSync(path.join(root, relative), JSON.stringify(value));
  return { relative, value };
}

function write(root: string, identity: OperationalStoreIdentity, cmd: OperationalMutationCommand) {
  const input = request(root, identity, cmd);
  return { input, report: command(root, ['write', '--db', dbPath, '--request-file', input.relative]) };
}

function content(argv: string[]): OperationalCapsuleContent {
  return {
    title: 'Native DB capsule', goalMarkdown: 'Complete a real command-backed lifecycle.', scopeMarkdown: 'The selected source and its explicit check.',
    planMarkdown: 'Run the declared check, review the evidence, then close.', notesMarkdown: '',
    acceptance: [{ id: 'AC-1', criterion: 'The declared command succeeds for the selected source.', origin: 'original', required: true, deferrable: false,
      status: 'Pending', rawStatus: 'Pending', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] }],
    validationChecks: [{ id: 'CHECK-1', label: 'Native command', required: true, argvHash: argvReportFields(argv, false).argvHash,
      requiredProvenance: 'executed', evidenceRefs: [] }],
    risks: [], handoff: [{ id: 'H-1', phase: 'post-close', action: 'No follow-up work is queued.', disposition: 'terminal',
      createTaskAllowed: false, reason: 'The selected work is complete after guarded close.', requiredReading: [], resolutionRefs: [] }]
  };
}

function prepareReady(root: string, identity: OperationalStoreIdentity, argv = [process.execPath, '-e', 'console.log("verified")']) {
  const authored = content(argv);
  const created = write(root, identity, { kind: 'capsule.create', content: authored }).report;
  expect(created.ok, JSON.stringify(created.issues)).toBe(true);
  const taskId = created.receipt!.taskId;
  const validation = request(root, identity, { kind: 'validation.begin', taskId, expectedRevision: created.receipt!.revision, checkId: 'CHECK-1' });
  const checked = validateCommand(root, validation.relative, argv);
  expect(checked.ok, JSON.stringify(checked.issues)).toBe(true);
  expect(checked.validation?.observation?.validation.subject.state).toBe('stable');
  const evidenceId = checked.resultReceipt!.evidenceId!;
  authored.acceptance[0] = { ...authored.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [evidenceId] };
  authored.validationChecks[0].evidenceRefs = [evidenceId];
  const updated = write(root, identity, { kind: 'capsule.update', taskId, expectedRevision: created.receipt!.revision, content: authored }).report;
  expect(updated.ok, JSON.stringify(updated.issues)).toBe(true);
  return { taskId, authored, checked, validation, argv, revision: updated.receipt!.revision };
}

describe('explicit S3 development-store command boundary', () => {
  it('creates, authors, validates, hands off and closes without any task Markdown; replay does not repeat writes', () => {
    const { root, identity } = fresh();
    const ready = prepareReady(root, identity);
    const handed = write(root, identity, { kind: 'capsule.handoff', taskId: ready.taskId, expectedRevision: ready.revision,
      items: [{ id: 'H-1', phase: 'post-close', action: 'Review the delivered result.', disposition: 'actionable', createTaskAllowed: false,
        reason: 'Delivery continues under the same instruction.', requiredReading: [], resolutionRefs: [] }] }).report;
    expect(handed.ok, JSON.stringify(handed.issues)).toBe(true);
    const closed = write(root, identity, { kind: 'capsule.close', taskId: ready.taskId, expectedRevision: handed.receipt!.revision });
    expect(closed.report.ok, JSON.stringify(closed.report.issues)).toBe(true);
    const read = command(root, ['read', '--project-id', projectId, '--db', dbPath, '--task', ready.taskId]);
    expect(read).toMatchObject({ ok: true, authority: 'development-only', activationChanged: false, domainWrites: false, readEffects: 'sqlite-wal-coordination',
      snapshot: { lifecycle: { recordedStatus: 'Done' }, proofApplicability: 'current', proof: { verdict: 'closed-valid', finalRevision: handed.receipt!.revision + 1 } } });
    expect(read.snapshot!.proof!.evaluation.finalRevisionDigest).toBe(read.snapshot!.contentRevision.digest);
    const replay = command(root, ['write', '--db', dbPath, '--request-file', closed.input.relative]);
    expect(replay).toMatchObject({ ok: true, domainWrites: false, replayed: true, receipt: closed.report.receipt });
    expect(fs.existsSync(path.join(root, 'tasks'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'docs'))).toBe(false);
    expect(fs.existsSync(path.join(root, '.hadara/project.json'))).toBe(false);
    expect(fs.existsSync(path.join(root, '.hadara/store/binding.json'))).toBe(false);
    expect(spawnSync('git', ['-C', root, 'check-ignore', '--quiet', dbPath]).status).toBe(0);
    expect(fs.existsSync(path.join(root, '.gitignore'))).toBe(false);
    expect(fs.readFileSync(path.join(root, 'source.txt'), 'utf8')).toBe('version one\n');
  });

  it('rejects stale edits, changed request payloads, and forged execution metadata', () => {
    const { root, identity } = fresh();
    const ready = prepareReady(root, identity);
    const stale = write(root, identity, { kind: 'capsule.update', taskId: ready.taskId, expectedRevision: ready.revision - 1, content: ready.authored }).report;
    expect(stale.ok).toBe(false);
    expect(stale.domainWrites).toBe(false);
    const input = request(root, identity, { kind: 'evidence.append', taskId: ready.taskId, evidence: { category: 'note', outcome: 'recorded', visibility: 'public', summary: 'A diagnostic note.' } });
    const added = command(root, ['write', '--db', dbPath, '--request-file', input.relative]);
    expect(added.ok).toBe(true);
    (input.value.command as Extract<OperationalMutationCommand, { kind: 'evidence.append' }>).evidence.summary = 'A changed request.';
    fs.writeFileSync(path.join(root, input.relative), JSON.stringify(input.value));
    const changed = command(root, ['write', '--db', dbPath, '--request-file', input.relative]);
    expect(changed.ok).toBe(false);
    expect(changed.domainWrites).toBe(false);
    const invalid = request(root, identity, { kind: 'evidence.append', taskId: ready.taskId, evidence: { category: 'validation', outcome: 'passed', visibility: 'public', summary: 'An assertion.' } });
    (invalid.value.command as any).evidence.provenance = 'executed';
    fs.writeFileSync(path.join(root, invalid.relative), JSON.stringify(invalid.value));
    expect(command(root, ['write', '--db', dbPath, '--request-file', invalid.relative]).ok).toBe(false);
    const read = command(root, ['read', '--project-id', projectId, '--db', dbPath, '--task', ready.taskId]);
    expect(read.snapshot!.evidence.filter((item) => item.provenance === 'executed')).toHaveLength(1);
    expect(read.snapshot!.contentRevision.revision).toBe(ready.revision);
  });

  it('closes an explicitly asserted check through public evidence.append but cannot substitute it for an executed check', () => {
    const { root, identity } = fresh();
    const argv = [process.execPath, '-e', 'require("node:fs").writeFileSync("manual-check-must-not-run", "executed")'];
    for (const requiredProvenance of ['asserted', 'executed'] as const) {
      const authored = content(argv);
      authored.validationChecks[0].requiredProvenance = requiredProvenance;
      const created = write(root, identity, { kind: 'capsule.create', content: authored }).report;
      expect(created.ok, JSON.stringify(created.issues)).toBe(true);
      const taskId = created.receipt!.taskId;
      const appended = write(root, identity, { kind: 'evidence.append', taskId, evidence: {
        category: 'validation', outcome: 'passed', visibility: 'public', summary: 'The operator confirmed the declared check for this source.', checkId: 'CHECK-1'
      } });
      expect(appended.report.ok, JSON.stringify(appended.report.issues)).toBe(true);
      expect(appended.input.value.command).not.toHaveProperty('currentSubject');
      const evidenceId = appended.report.receipt!.evidenceId!;
      authored.acceptance[0] = { ...authored.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [evidenceId] };
      authored.validationChecks[0].evidenceRefs = [evidenceId];
      const updated = write(root, identity, { kind: 'capsule.update', taskId, expectedRevision: created.receipt!.revision, content: authored }).report;
      expect(updated.ok, JSON.stringify(updated.issues)).toBe(true);
      const closed = write(root, identity, { kind: 'capsule.close', taskId, expectedRevision: updated.receipt!.revision }).report;
      const read = command(root, ['read', '--project-id', projectId, '--db', dbPath, '--task', taskId]);
      expect(read.ok, JSON.stringify(read.issues)).toBe(true);
      expect(read.snapshot!.attempts).toEqual([]);
      expect(read.snapshot!.evidence).toHaveLength(1);
      expect(read.snapshot!.evidence[0]).toMatchObject({ id: evidenceId, provenance: 'asserted', checkId: 'CHECK-1', outcome: 'passed',
        validation: { provenance: { kind: 'asserted', executor: 'direct-result' }, execution: { commandStarted: false },
          subject: { state: 'stable', before: { state: 'available', policy: 'hadara.validation.git-inputs.v2' }, after: { state: 'available', policy: 'hadara.validation.git-inputs.v2' } } } });
      expect(read.snapshot!.evidence[0].validation!.argvHash).toBe(authored.validationChecks[0].argvHash);
      if (requiredProvenance === 'asserted') {
        expect(closed.ok, JSON.stringify(closed.issues)).toBe(true);
        expect(read.snapshot).toMatchObject({ lifecycle: { recordedStatus: 'Done' }, proofApplicability: 'current',
          proof: { verdict: 'closed-valid', finalRevision: updated.receipt!.revision + 1, evaluation: { qualifyingEvidenceIds: [evidenceId] } } });
      } else {
        expect(closed).toMatchObject({ ok: false, domainWrites: false,
          issues: expect.arrayContaining([
            expect.objectContaining({ code: 'CAPSULE_CLOSE_BLOCKED', message: expect.stringContaining('VALIDATION_PROVENANCE_INELIGIBLE') }),
            expect.objectContaining({ code: 'VALIDATION_PROVENANCE_INELIGIBLE', severity: 'error' })
          ]) });
        expect(read.snapshot!.lifecycle.recordedStatus).toBe('Draft');
        expect(read.snapshot!.contentRevision.revision).toBe(updated.receipt!.revision);
        expect(read.snapshot!.proof).toBeUndefined();
      }
    }
    expect(fs.existsSync(path.join(root, 'manual-check-must-not-run'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'tasks'))).toBe(false);
  });

  it('does not launch a completed request again, and binds changed execution timeout to a conflict', () => {
    const { root, identity } = fresh();
    const argv = [process.execPath, '-e', 'const fs=require("node:fs");const p=".hadara/local/counter";fs.mkdirSync(".hadara/local",{recursive:true});fs.appendFileSync(p,"run\\n");'];
    const ready = prepareReady(root, identity, argv);
    const replay = validateCommand(root, ready.validation.relative, argv);
    expect(replay).toMatchObject({ ok: true, replayed: true, domainWrites: false, receipt: ready.checked.receipt, resultReceipt: ready.checked.resultReceipt,
      validation: { state: 'completed', commandExecuted: false, status: 'Passed' } });
    expect(fs.readFileSync(path.join(root, '.hadara/local/counter'), 'utf8')).toBe('run\n');
    const conflicting = validateCommand(root, ready.validation.relative, argv, 6000);
    expect(conflicting.ok).toBe(false);
    expect(fs.readFileSync(path.join(root, '.hadara/local/counter'), 'utf8')).toBe('run\n');
  });

  it('keeps an unreconciled intent explicit and never reruns it automatically', () => {
    const { root, identity } = fresh();
    const argv = [process.execPath, '-e', 'require("node:fs").writeFileSync("should-not-exist","ran")'];
    const created = write(root, identity, { kind: 'capsule.create', content: content(argv) }).report;
    const beginRequest = request(root, identity, { kind: 'validation.begin', taskId: created.receipt!.taskId, expectedRevision: 1, checkId: 'CHECK-1' });
    const store = openOperationalSqliteStore(path.join(root, dbPath), { expectedProjectId: projectId, expectedStoreId: identity.storeId, expectedGeneration: identity.generation, readOnly: false });
    let intentId: string;
    try {
      intentId = store.beginValidation(beginRequest.value.command as any, beginRequest.value.context,
        { argvHash: argvReportFields(argv, false).argvHash, timeoutMs: 5000, sourcePolicy: 'hadara.validation.git-inputs.v2' }).intent.id;
    } finally { store.close(); }
    const repeated = validateCommand(root, beginRequest.relative, argv);
    expect(repeated).toMatchObject({ ok: false, replayed: true, domainWrites: false, validation: { state: 'pending', commandExecuted: false } });
    expect(fs.existsSync(path.join(root, 'should-not-exist'))).toBe(false);
    const interrupted = write(root, identity, { kind: 'validation.interrupt', taskId: created.receipt!.taskId, attemptId: intentId!, reason: 'The original execution owner was stopped.' }).report;
    expect(interrupted.ok).toBe(true);
    expect(validateCommand(root, beginRequest.relative, argv).validation?.state).toBe('interrupted');
  });

  it('blocks stale source at close and keeps historical proof separate from later source applicability', () => {
    const { root, identity } = fresh();
    const ready = prepareReady(root, identity);
    fs.writeFileSync(path.join(root, 'source.txt'), 'version two\n');
    const stale = write(root, identity, { kind: 'capsule.close', taskId: ready.taskId, expectedRevision: ready.revision }).report;
    expect(stale.ok).toBe(false);
    expect(stale.domainWrites).toBe(false);
    fs.writeFileSync(path.join(root, 'source.txt'), 'version one\n');
    expect(write(root, identity, { kind: 'capsule.close', taskId: ready.taskId, expectedRevision: ready.revision }).report.ok).toBe(true);
    fs.writeFileSync(path.join(root, 'source.txt'), 'version two\n');
    const read = command(root, ['read', '--project-id', projectId, '--db', dbPath, '--task', ready.taskId]);
    expect(read.snapshot).toMatchObject({ lifecycle: { recordedStatus: 'Done' }, proof: { verdict: 'closed-valid' }, proofApplicability: 'stale' });
  });

  it('filters private evidence and artifacts independently even when object bytes deduplicate', () => {
    const { root, identity } = fresh();
    const ready = prepareReady(root, identity);
    const text = 'shared bytes across two visibility references';
    expect(write(root, identity, { kind: 'evidence.append', taskId: ready.taskId, evidence: { category: 'note', outcome: 'recorded', visibility: 'private', summary: 'private-summary-marker',
      attachments: [{ text, visibility: 'private', artifactType: 'note' }] } }).report.ok).toBe(true);
    expect(write(root, identity, { kind: 'evidence.append', taskId: ready.taskId, evidence: { category: 'note', outcome: 'recorded', visibility: 'public', summary: 'Public note.',
      attachments: [{ text, visibility: 'public', artifactType: 'note' }, { text: 'private-object-only-marker', visibility: 'private', artifactType: 'note' }] } }).report.ok).toBe(true);
    const read = command(root, ['read', '--project-id', projectId, '--db', dbPath, '--task', ready.taskId]);
    expect(JSON.stringify(read)).not.toContain('private-summary-marker');
    expect(JSON.stringify(read)).not.toContain('private-object-only-marker');
    expect(read.snapshot!.evidence.every((item) => item.visibility === 'public' && item.artifacts.every((artifact) => artifact.visibility === 'public'))).toBe(true);
    expect(read.snapshot!.evidence.find((item) => item.summary === 'Public note.')!.artifacts).toHaveLength(1);
  });

  it('fails closed for missing stores, static project mismatch, symlinks and malformed request envelopes', () => {
    const { root, identity } = fresh();
    const missing = command(root, ['read', '--project-id', projectId, '--db', '.hadara/store/development/missing.sqlite3']);
    expect(missing.ok).toBe(false);
    expect(fs.existsSync(path.join(root, '.hadara/store/development/missing.sqlite3'))).toBe(false);
    fs.writeFileSync(path.join(root, '.hadara/project.json'), JSON.stringify(createInitProjectConfig('foreign-project', 'minimal')));
    expect(command(root, ['read', '--project-id', projectId, '--db', dbPath]).ok).toBe(false);
    fs.unlinkSync(path.join(root, '.hadara/project.json'));
    const input = request(root, identity, { kind: 'capsule.create', content: content([process.execPath, '-e', '']) });
    const forged = { ...input.value, currentSubject: { state: 'available' } };
    fs.writeFileSync(path.join(root, input.relative), JSON.stringify(forged));
    expect(command(root, ['write', '--db', dbPath, '--request-file', input.relative]).ok).toBe(false);
    fs.symlinkSync(path.join(root, dbPath), path.join(root, '.hadara/store/development/link.sqlite3'));
    expect(command(root, ['read', '--project-id', projectId, '--db', '.hadara/store/development/link.sqlite3']).ok).toBe(false);
    expect(command(root, ['create', '--project-id', projectId, '--db', '.hadara/store/project.sqlite3']).ok).toBe(false);
  });

  it('does not recreate a deleted working-tree target that remains tracked in the Git index', () => {
    const { root } = fresh();
    expect(spawnSync('git', ['-C', root, 'add', '-f', '--', dbPath]).status).toBe(0);
    fs.unlinkSync(path.join(root, dbPath));
    const rejected = command(root, ['create', '--project-id', projectId, '--db', dbPath]);
    expect(rejected).toMatchObject({ ok: false, domainWrites: false,
      issues: [expect.objectContaining({ code: 'STORE_TRACKED_TARGET_CONFLICT' })] });
    expect(fs.existsSync(path.join(root, dbPath))).toBe(false);
  });
});
