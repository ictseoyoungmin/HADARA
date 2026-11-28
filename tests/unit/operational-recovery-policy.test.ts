import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOperationalBackupReport } from '../../src/services/operational-recovery';
import { operationalRecoveryPolicyReport } from '../../src/services/operational-recovery-policy';
import { createOperationalStoreReport, readOperationalStoreReport, validateOperationalStoreReport, writeOperationalStoreReport, type OperationalRequest } from '../../src/services/operational-store';
import { argvReportFields } from '../../src/services/validation-execution';
import * as execution from '../../src/services/validation-execution';
import type { OperationalCapsuleContent } from '../../src/storage/operational-domain';
import { inspectOperationalBackupSnapshot } from '../../src/storage/sqlite-operational-recovery';
import type { OperationalMutationCommand, OperationalMutationContext, OperationalStoreIdentity } from '../../src/storage/sqlite-operational-types';
import { sha256 } from '../../src/storage/sqlite-runtime';
import * as runtime from '../../src/storage/sqlite-runtime';

const roots: string[] = [];
const dbPath = '.hadara/store/development/policy.sqlite3';
const projectId = 'project:recovery-policy';
let serial = 0;
afterEach(() => {
  vi.restoreAllMocks(); vi.useRealTimers();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});
function time(value: string): void { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(value)); }
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-policy-')); roots.push(root);
  const env = { ...process.env }; for (const key of Object.keys(env)) if (key.toUpperCase().startsWith('GIT_')) delete env[key];
  execFileSync('git', ['init', '--quiet', root], { env });
  fs.writeFileSync(path.join(root, 'source.txt'), 'The source checkout is independent.\n');
  fs.mkdirSync(path.join(root, '.hadara/local'), { recursive: true });
  const created = createOperationalStoreReport(root, { dbPath, projectId }); expect(created.ok, JSON.stringify(created.issues)).toBe(true);
  return { root, identity: created.store! };
}
type Fixture = ReturnType<typeof fixture>;
function context(f: Fixture): OperationalMutationContext {
  const key = `policy-${++serial}`;
  return { projectId, storeId: f.identity.storeId, storeGeneration: f.identity.generation, actorId: 'policy-author', workspaceId: 'policy-workspace', operationId: key, requestKey: key };
}
function content(argv?: string[]): OperationalCapsuleContent {
  return { title: 'Policy-protected capsule', goalMarkdown: 'Retain recovery state before writes.', scopeMarkdown: 'Opt-in private recovery.', planMarkdown: 'Write and close with evidence.', notesMarkdown: '',
    acceptance: [{ id: 'AC-1', criterion: 'The check passes.', origin: 'original', required: true, deferrable: false, status: 'Pending', rawStatus: 'Pending', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] }],
    validationChecks: [{ id: 'CHECK-1', label: 'Recovery verification', required: true, argvHash: argv ? argvReportFields(argv, false).argvHash : sha256('policy-check'), requiredProvenance: argv ? 'executed' : 'asserted', evidenceRefs: [] }], risks: [],
    handoff: [{ id: 'handoff:terminal', phase: 'pre-close', action: 'Required work is complete.', disposition: 'terminal', createTaskAllowed: false, reason: 'No remaining work before close.', requiredReading: [], resolutionRefs: [] }] };
}
function request(f: Fixture, command: OperationalRequest['command'], ctx = context(f)): string {
  const requestFile = `.hadara/local/request-${++serial}.json`;
  fs.writeFileSync(path.join(f.root, requestFile), JSON.stringify({ schemaVersion: 'hadara.store.request.v1', context: ctx, command }));
  return requestFile;
}
function write(f: Fixture, command: OperationalMutationCommand) {
  const requestFile = request(f, command); return { requestFile, report: writeOperationalStoreReport(f.root, { dbPath, requestFile }) };
}
function configure(f: Fixture, extra: Record<string, unknown> = {}) {
  const requestFile = `.hadara/local/config-${++serial}.json`;
  fs.writeFileSync(path.join(f.root, requestFile), JSON.stringify({ schemaVersion: 'hadara.store.recovery.policy.request.v1', projectId, storeId: f.identity.storeId,
    generation: f.identity.generation, includePrivate: true, daily: true, postClose: false, retain: 3, timeZone: 'UTC', ...extra }));
  return operationalRecoveryPolicyReport(f.root, { dbPath, projectId, requestFile });
}
function statePath(f: Fixture): string {
  const directory = path.join(f.root, '.hadara/store/recovery');
  const entries = fs.readdirSync(directory).filter((name) => name.endsWith('.json')); expect(entries).toHaveLength(1);
  return path.join(directory, entries[0]);
}
function state(f: Fixture): { backups: Array<{ key: string; kind: string; path: string; manifestDigest: string }> } { return JSON.parse(fs.readFileSync(statePath(f), 'utf8')); }
function finish(f: Fixture) {
  const authored = content(); const created = write(f, { kind: 'capsule.create', content: authored }).report;
  expect(created.ok, JSON.stringify(created.issues)).toBe(true); const taskId = created.receipt!.taskId;
  const evidence = write(f, { kind: 'evidence.append', taskId, evidence: { category: 'validation', outcome: 'passed', visibility: 'public', summary: 'The manual review passed.', checkId: 'CHECK-1' } }).report;
  expect(evidence.ok, JSON.stringify(evidence.issues)).toBe(true);
  authored.acceptance[0] = { ...authored.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [evidence.receipt!.evidenceId!] };
  authored.validationChecks[0].evidenceRefs = [evidence.receipt!.evidenceId!];
  const updated = write(f, { kind: 'capsule.update', taskId, expectedRevision: 1, content: authored }).report; expect(updated.ok, JSON.stringify(updated.issues)).toBe(true);
  return write(f, { kind: 'capsule.close', taskId, expectedRevision: 2 });
}

describe('explicit private operational recovery policy', () => {
  it('does not create policy or backup directories when the user has not opted in', () => {
    const f = fixture(); const inspected = operationalRecoveryPolicyReport(f.root, { dbPath, projectId });
    expect(inspected).toMatchObject({ ok: true, configured: false, policyWrites: false, domainWrites: false });
    expect(write(f, { kind: 'capsule.create', content: content() }).report).toMatchObject({ ok: true, domainWrites: true });
    expect(fs.existsSync(path.join(f.root, '.hadara/store/recovery'))).toBe(false);
    expect(fs.existsSync(path.join(f.root, '.hadara/backups'))).toBe(false);
  });

  it('captures prior state once per configured operating day, including its time-zone midnight boundary', () => {
    time('2026-11-28T14:59:00.000Z'); const f = fixture();
    expect(configure(f, { timeZone: 'Asia/Seoul' }).ok).toBe(true);
    const first = write(f, { kind: 'capsule.create', content: content() }).report;
    expect(first).toMatchObject({ ok: true, recovery: [{ kind: 'daily', created: true, reused: false, ok: true }] });
    const firstPath = first.recovery![0].backupPath!;
    const initial = inspectOperationalBackupSnapshot(path.join(f.root, firstPath), { expectedProjectId: projectId });
    expect(initial.snapshot.counts.tasks).toBe(0);
    vi.setSystemTime(new Date('2026-11-28T14:59:59.000Z'));
    const second = write(f, { kind: 'capsule.create', content: content() }).report;
    expect(second).toMatchObject({ ok: true, recovery: [{ backupPath: firstPath, created: false, reused: true, manifestDigest: first.recovery![0].manifestDigest }] });
    vi.setSystemTime(new Date('2026-11-28T15:00:00.000Z'));
    const third = write(f, { kind: 'capsule.create', content: content() }).report;
    expect(third).toMatchObject({ ok: true, recovery: [{ created: true, reused: false }] });
    expect(third.recovery![0].backupPath).not.toBe(firstPath);
    expect(inspectOperationalBackupSnapshot(path.join(f.root, third.recovery![0].backupPath!), { expectedProjectId: projectId }).snapshot.counts.tasks).toBe(2);
    expect(state(f).backups.map((entry) => entry.key)).toEqual(['daily:Asia/Seoul:2026-11-28', 'daily:Asia/Seoul:2026-11-29']);
  });

  it('guards explicit policy replacement by digest and preserves identical retries without rewriting policy state', () => {
    const f = fixture(); const initial = configure(f); expect(initial).toMatchObject({ ok: true, policyWrites: true, configured: true });
    const before = fs.readFileSync(statePath(f));
    expect(configure(f)).toMatchObject({ ok: true, policyWrites: false, policy: initial.policy });
    expect(configure(f, { retain: 1 })).toMatchObject({ ok: false, policyWrites: false, issues: [{ code: 'RECOVERY_POLICY_CONFLICT' }] });
    expect(fs.readFileSync(statePath(f))).toEqual(before);
    const changed = configure(f, { retain: 1, expectedPolicyDigest: initial.policy!.digest });
    expect(changed).toMatchObject({ ok: true, policyWrites: true, policy: { retain: 1 } });
    expect(changed.policy!.digest).not.toBe(initial.policy!.digest);
    expect(configure(f, { retain: 2, expectedPolicyDigest: initial.policy!.digest })).toMatchObject({ ok: false, issues: [{ code: 'RECOVERY_POLICY_CONFLICT' }] });
  });

  it.each([{ includePrivate: false }, { retain: 0 }, { retain: 31 }, { retain: 1.5 }, { timeZone: 'Unknown/Invalid' }, { generation: 'stale' }])('rejects invalid policy choices without publishing policy data: %j', (extra) => {
    const f = fixture(); expect(configure(f, extra)).toMatchObject({ ok: false, policyWrites: false, issues: [{ code: 'RECOVERY_POLICY_INVALID' }] });
    expect(fs.existsSync(path.join(f.root, '.hadara/store/recovery'))).toBe(false);
    expect(fs.existsSync(path.join(f.root, '.hadara/backups'))).toBe(false);
  });

  it('captures the actual committed close proof separately and retains its receipt when post-close backup fails', () => {
    const f = fixture(); expect(configure(f, { daily: false, postClose: true }).ok).toBe(true);
    const first = finish(f); expect(first.report.ok, JSON.stringify(first.report.issues)).toBe(true);
    expect(first.report).toMatchObject({ domainWrites: true, receipt: { commandKind: 'capsule.close' }, recovery: [{ phase: 'after-close', kind: 'post-close', created: true, ok: true }] });
    const backup = inspectOperationalBackupSnapshot(path.join(f.root, first.report.recovery![0].backupPath!), { expectedProjectId: projectId });
    expect(backup.snapshot.tables.close_proofs.some((row) => row.proof_id === first.report.receipt!.proofId)).toBe(true);
    const link = fs.linkSync;
    vi.spyOn(fs, 'linkSync').mockImplementation((source, target) => { if (path.basename(String(target)) === 'manifest.json') throw new Error('Injected post-close backup failure'); link(source, target); });
    const second = finish(f).report;
    expect(second).toMatchObject({ ok: false, domainWrites: true, receipt: { commandKind: 'capsule.close' }, recovery: [{ phase: 'after-close', ok: false }] });
    expect(second.receipt!.proofId).toBeDefined();
    const persisted = readOperationalStoreReport(f.root, { dbPath, projectId, taskId: second.receipt!.taskId });
    expect(persisted).toMatchObject({ ok: true, snapshot: { lifecycle: { recordedStatus: 'Done' }, proof: { id: second.receipt!.proofId }, proofApplicability: 'current' } });
  });

  it('retains each automatic backup kind independently and preserves manual and foreign outputs', () => {
    time('2026-11-28T12:00:00.000Z'); const f = fixture(); expect(configure(f, { retain: 1, postClose: true }).ok).toBe(true);
    expect(finish(f).report.ok).toBe(true); const old = state(f).backups.map((entry) => entry.path); expect(old).toHaveLength(2);
    const manual = '.hadara/backups/manual-keep'; expect(createOperationalBackupReport(f.root, { dbPath, projectId, output: manual, includePrivate: true }).ok).toBe(true);
    const foreign = path.join(f.root, '.hadara/backups/auto-unowned-output'); fs.mkdirSync(foreign); fs.writeFileSync(path.join(foreign, 'keep.txt'), 'Owned by the user.');
    vi.setSystemTime(new Date('2026-11-29T12:00:00.000Z')); const second = finish(f).report; expect(second.ok, JSON.stringify(second.issues)).toBe(true);
    const remaining = state(f).backups; expect(remaining.filter((entry) => entry.kind === 'daily')).toHaveLength(1); expect(remaining.filter((entry) => entry.kind === 'post-close')).toHaveLength(1);
    for (const previous of old) expect(fs.existsSync(path.join(f.root, previous))).toBe(false);
    expect(inspectOperationalBackupSnapshot(path.join(f.root, manual), { expectedProjectId: projectId }).snapshot.counts.proofs).toBe(1);
    expect(fs.readFileSync(path.join(foreign, 'keep.txt'), 'utf8')).toBe('Owned by the user.');
  });

  it('preserves unexpected user files inside an old automatic output and reports a cleanup warning', () => {
    time('2026-11-28T12:00:00.000Z'); const f = fixture(); expect(configure(f, { retain: 1 }).ok).toBe(true);
    const first = write(f, { kind: 'capsule.create', content: content() }).report; const original = path.join(f.root, first.recovery![0].backupPath!);
    fs.writeFileSync(path.join(original, 'user-note.txt'), 'Keep all unexpected material.');
    vi.setSystemTime(new Date('2026-11-29T12:00:00.000Z')); const second = write(f, { kind: 'capsule.create', content: content() }).report;
    expect(second.ok, JSON.stringify(second.issues)).toBe(true);
    expect(second.recovery![0].issues).toContainEqual(expect.objectContaining({ severity: 'warning', code: 'BACKUP_INCOMPLETE' }));
    expect(fs.readdirSync(original).sort()).toEqual(['manifest.json', 'store.sqlite3', 'user-note.txt']);
  });

  it('blocks new writes for malformed policy but returns an original committed write receipt on retry', () => {
    const f = fixture(); expect(configure(f).ok).toBe(true);
    const first = write(f, { kind: 'capsule.create', content: content() }); expect(first.report.ok).toBe(true);
    fs.writeFileSync(statePath(f), '{ broken policy');
    const fresh = write(f, { kind: 'capsule.create', content: content() }).report;
    expect(fresh).toMatchObject({ ok: false, domainWrites: false, issues: [{ code: 'RECOVERY_POLICY_INVALID' }] }); expect(fresh.receipt).toBeUndefined();
    const retry = writeOperationalStoreReport(f.root, { dbPath, requestFile: first.requestFile });
    expect(retry).toMatchObject({ ok: true, replayed: true, domainWrites: false, receipt: first.report.receipt });
    expect(readOperationalStoreReport(f.root, { dbPath, projectId }).inspection!.counts.tasks).toBe(1);
  });

  it('requires successful directory synchronization before an original or reused daily snapshot authorizes new work', () => {
    const f = fixture(); expect(configure(f).ok).toBe(true); const sync = runtime.syncOperationalDirectory;
    const failure = vi.spyOn(runtime, 'syncOperationalDirectory').mockImplementation((directory) => {
      if (path.basename(directory).startsWith('auto-') && fs.existsSync(path.join(directory, 'manifest.json'))) throw new Error('Injected completed-backup durability failure');
      return sync(directory);
    });
    const first = write(f, { kind: 'capsule.create', content: content() });
    expect(first.report).toMatchObject({ ok: false, domainWrites: false, recovery: [{ ok: false, created: true, reused: false }], issues: [{ code: 'RECOVERY_BACKUP_DURABILITY_FAILED' }] });
    const observation = first.report.recovery![0]; expect(observation.manifestDigest).toMatch(/^sha256:/);
    expect(inspectOperationalBackupSnapshot(path.join(f.root, observation.backupPath!), { expectedProjectId: projectId }).manifestDigest).toBe(observation.manifestDigest);
    const again = writeOperationalStoreReport(f.root, { dbPath, requestFile: first.requestFile });
    expect(again).toMatchObject({ ok: false, domainWrites: false, recovery: [{ ok: false, created: false, reused: true, manifestDigest: observation.manifestDigest }] });
    expect(readOperationalStoreReport(f.root, { dbPath, projectId }).inspection!.counts.tasks).toBe(0);
    failure.mockRestore();
    const completed = writeOperationalStoreReport(f.root, { dbPath, requestFile: first.requestFile });
    expect(completed).toMatchObject({ ok: true, domainWrites: true, recovery: [{ ok: true, reused: true, manifestDigest: observation.manifestDigest }] });
    expect(state(f).backups).toHaveLength(1);
  });

  it('does not treat a readable unchanged policy as durable after its publication flush failed', () => {
    const f = fixture(); const sync = runtime.syncOperationalDirectory;
    const failure = vi.spyOn(runtime, 'syncOperationalDirectory').mockImplementation((directory) => {
      if (directory === path.join(f.root, '.hadara/store/recovery') && fs.readdirSync(directory).some((name) => name.endsWith('.json'))) throw new Error('Injected policy directory flush failure');
      return sync(directory);
    });
    const first = configure(f); expect(first).toMatchObject({ ok: false, policyWrites: true, configured: true, issues: [{ code: 'RECOVERY_POLICY_PUBLISHED_WITH_WARNING' }] });
    const second = configure(f); expect(second).toMatchObject({ ok: false, policyWrites: false, configured: true, policy: first.policy, issues: [{ code: 'RECOVERY_POLICY_DURABILITY_FAILED' }] });
    const writeAttempt = write(f, { kind: 'capsule.create', content: content() });
    expect(writeAttempt.report).toMatchObject({ ok: false, domainWrites: false, issues: [{ code: 'RECOVERY_POLICY_PUBLISHED_WITH_WARNING' }] });
    expect(readOperationalStoreReport(f.root, { dbPath, projectId }).inspection!.counts.tasks).toBe(0);
    failure.mockRestore();
    expect(configure(f).ok).toBe(true);
    expect(writeOperationalStoreReport(f.root, { dbPath, requestFile: writeAttempt.requestFile })).toMatchObject({ ok: true, domainWrites: true });
  });

  it.each([false, true])('records actual execution honestly across an operating-day change (backup failure: %s)', (failBackup) => {
    time('2026-11-28T23:59:00.000Z'); const f = fixture(); expect(configure(f).ok).toBe(true);
    const argv = [process.execPath, '-e', 'require("node:fs").appendFileSync(".hadara/local/executions.log","executed\\n");console.log("actual validation passed");'];
    const created = write(f, { kind: 'capsule.create', content: content(argv) }).report; expect(created.ok).toBe(true);
    const requestFile = request(f, { kind: 'validation.begin', taskId: created.receipt!.taskId, expectedRevision: 1, checkId: 'CHECK-1' });
    const execute = execution.executeValidationObservation;
    vi.spyOn(execution, 'executeValidationObservation').mockImplementation((root, options) => {
      const observed = execute(root, options); vi.setSystemTime(new Date('2026-11-29T00:00:01.000Z')); return observed;
    });
    const link = fs.linkSync;
    if (failBackup) vi.spyOn(fs, 'linkSync').mockImplementation((source, target) => {
      if (path.basename(String(target)) === 'manifest.json' && new Date().getUTCDate() === 29) throw new Error('Injected next-day snapshot failure');
      link(source, target);
    });
    const first = validateOperationalStoreReport(f.root, { dbPath, requestFile, argv, timeoutMs: 5000 });
    expect(first.validation).toMatchObject({ commandExecuted: true, status: 'Passed', state: failBackup ? 'result-unrecorded' : 'completed' });
    expect(first.receipt).toMatchObject({ commandKind: 'validation.begin' }); expect(first.domainWrites).toBe(true);
    if (failBackup) {
      expect(first.ok).toBe(false); expect(first.resultReceipt).toBeUndefined();
      expect(first.issues).toContainEqual(expect.objectContaining({ code: 'RECOVERY_BACKUP_FAILED' }));
      expect(readOperationalStoreReport(f.root, { dbPath, projectId }).inspection!.counts).toMatchObject({ attempts: 1, pendingAttempts: 1, evidence: 0 });
    } else {
      expect(first.ok, JSON.stringify(first.issues)).toBe(true); expect(first.resultReceipt!.commandKind).toBe('validation.result');
      expect(first.recovery).toHaveLength(2); expect(first.recovery![1]).toMatchObject({ kind: 'daily', created: true });
      const secondDay = inspectOperationalBackupSnapshot(path.join(f.root, first.recovery![1].backupPath!), { expectedProjectId: projectId });
      expect(secondDay.snapshot.counts).toMatchObject({ attempts: 1, pendingAttempts: 1, evidence: 0 });
      // A malformed optional policy cannot hide the already committed begin/result receipts.
      fs.writeFileSync(statePath(f), '{ malformed after result');
    }
    const retry = validateOperationalStoreReport(f.root, { dbPath, requestFile, argv, timeoutMs: 5000 });
    expect(retry).toMatchObject({ replayed: true, domainWrites: false, receipt: first.receipt, validation: { commandExecuted: false, state: failBackup ? 'pending' : 'completed' } });
    if (!failBackup) expect(retry).toMatchObject({ ok: true, resultReceipt: first.resultReceipt });
    expect(fs.readFileSync(path.join(f.root, '.hadara/local/executions.log'), 'utf8')).toBe('executed\n');
  });
});
