import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { operationalRecoveryPolicyReport } from '../../src/services/operational-recovery-policy';
import { createOperationalStoreReport, validateOperationalStoreReport, writeOperationalStoreReport, type OperationalRequest } from '../../src/services/operational-store';
import { argvReportFields } from '../../src/services/validation-execution';
import { inspectOperationalBackupSnapshot } from '../../src/storage/sqlite-operational-recovery';
import type { OperationalCapsuleContent } from '../../src/storage/operational-domain';
import type { OperationalMutationContext } from '../../src/storage/sqlite-operational-types';
import { sha256 } from '../../src/storage/sqlite-runtime';

const roots: string[] = [];
const projectId = 'project:recovery-boundaries';
const dbPath = '.hadara/store/development/boundaries.sqlite3';
let serial = 0;
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function content(argvHash = sha256('unbound')): OperationalCapsuleContent {
  return { title: 'Recovery boundary fixture', goalMarkdown: 'Preserve committed observations and recovery ownership.', scopeMarkdown: 'Explicit recovery policy.', planMarkdown: 'Exercise a bounded failure.', notesMarkdown: '', acceptance: [], risks: [], handoff: [],
    validationChecks: [{ id: 'check:boundary', label: 'Boundary check', required: true, requiredProvenance: 'executed', argvHash, evidenceRefs: [] }] };
}
function fixture(retain = 1) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-recovery-boundaries-')); roots.push(root);
  const env = { ...process.env }; for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
  execFileSync('git', ['init', '--quiet', root], { env }); fs.writeFileSync(path.join(root, 'source.txt'), 'Stable source.\n'); fs.mkdirSync(path.join(root, '.hadara/local'), { recursive: true });
  const created = createOperationalStoreReport(root, { dbPath, projectId }); expect(created.ok).toBe(true); const identity = created.store!;
  const requestFile = '.hadara/local/config.json'; fs.writeFileSync(path.join(root, requestFile), JSON.stringify({ schemaVersion: 'hadara.store.recovery.policy.request.v1', projectId,
    storeId: identity.storeId, generation: identity.generation, includePrivate: true, daily: true, postClose: false, retain, timeZone: 'UTC' }));
  expect(operationalRecoveryPolicyReport(root, { dbPath, projectId, requestFile }).ok).toBe(true);
  const policy = path.join(root, '.hadara/store/recovery', fs.readdirSync(path.join(root, '.hadara/store/recovery')).find((name) => name.endsWith('.json'))!);
  return { root, identity, policy };
}
function request(f: ReturnType<typeof fixture>, command: OperationalRequest['command']) {
  const value = ++serial; const context: OperationalMutationContext = { projectId, storeId: f.identity.storeId, storeGeneration: f.identity.generation,
    actorId: 'actor:boundary', workspaceId: 'workspace:boundary', requestKey: `request:${value}`, operationId: `operation:${value}` };
  const requestFile = `.hadara/local/request-${value}.json`; fs.writeFileSync(path.join(f.root, requestFile), JSON.stringify({ schemaVersion: 'hadara.store.request.v1', context, command }));
  return requestFile;
}
function create(f: ReturnType<typeof fixture>) { const requestFile = request(f, { kind: 'capsule.create', content: content() }); return { requestFile, report: writeOperationalStoreReport(f.root, { dbPath, requestFile }) }; }

describe('recovery integration failure boundaries', () => {
  it('preserves the actionable source-integrity failure when a required backup cannot complete', () => {
    const f = fixture(); const raw = new DatabaseSync(path.join(f.root, dbPath)); raw.exec('CREATE TABLE unexpected (value TEXT)'); raw.close();
    const result = create(f).report;
    expect(result).toMatchObject({ ok: false, domainWrites: false, recovery: [{ ok: false }] }); expect(result.receipt).toBeUndefined();
    expect(result.issues).toContainEqual(expect.objectContaining({ code: 'STORE_TRANSFER_INVALID' })); expect(result.issues).toContainEqual(expect.objectContaining({ code: 'RECOVERY_BACKUP_FAILED' }));
    expect(JSON.stringify(result.issues)).not.toContain(f.root);
  });
  it('retains completed recovery metadata and blocks a new write when policy lock cleanup fails', () => {
    const f = fixture(); const remove = fs.unlinkSync;
    const spy = vi.spyOn(fs, 'unlinkSync').mockImplementation((filename) => { if (String(filename) === f.policy + '.lock') throw new Error('Injected lock cleanup failure'); return remove(filename); });
    const first = create(f); spy.mockRestore(); expect(first.report).toMatchObject({ ok: false, domainWrites: false, recovery: [{ ok: false, created: true }] });
    const point = first.report.recovery![0]; expect(point.manifestDigest).toMatch(/^sha256:/); expect(inspectOperationalBackupSnapshot(path.join(f.root, point.backupPath!), { expectedProjectId: projectId }).manifestDigest).toBe(point.manifestDigest);
    expect(fs.existsSync(f.policy + '.lock')).toBe(true);
    const blocked = writeOperationalStoreReport(f.root, { dbPath, requestFile: first.requestFile }); expect(blocked.issues).toContainEqual(expect.objectContaining({ code: 'RECOVERY_POLICY_BUSY' }));
    // This test owns the injected interrupted lock and has just inspected its output.
    fs.unlinkSync(f.policy + '.lock');
    const retry = writeOperationalStoreReport(f.root, { dbPath, requestFile: first.requestFile }); expect(retry).toMatchObject({ ok: true, domainWrites: true, recovery: [{ ok: true, created: false, reused: true, manifestDigest: point.manifestDigest }] });
  });
  it('registers the new recovery point before retention cleanup and safely retries a failed removal', () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-28T12:00:00.000Z'));
    const f = fixture(); const first = create(f).report; expect(first.ok).toBe(true); const old = first.recovery![0].backupPath!;
    vi.setSystemTime(new Date('2026-11-29T12:00:00.000Z')); const remove = fs.unlinkSync;
    const spy = vi.spyOn(fs, 'unlinkSync').mockImplementation((filename) => { if (String(filename) === path.join(f.root, old, 'manifest.json')) throw new Error('Injected retention interruption'); return remove(filename); });
    const second = create(f).report; spy.mockRestore(); expect(second.ok).toBe(true); const newest = second.recovery![0].backupPath!;
    expect(second.recovery![0].issues).toContainEqual(expect.objectContaining({ severity: 'warning' }));
    const journal = JSON.parse(fs.readFileSync(f.policy, 'utf8')); expect(journal.backups.map((entry: { path: string }) => entry.path)).toEqual([old, newest]);
    expect(inspectOperationalBackupSnapshot(path.join(f.root, newest), { expectedProjectId: projectId }).snapshot.counts.tasks).toBe(1);
    expect(inspectOperationalBackupSnapshot(path.join(f.root, old), { expectedProjectId: projectId }).snapshot.counts.tasks).toBe(0);
    const retried = create(f).report; expect(retried.ok).toBe(true); expect(retried.recovery![0].pruned).toEqual([old]);
    expect(JSON.parse(fs.readFileSync(f.policy, 'utf8')).backups).toHaveLength(1); expect(fs.existsSync(path.join(f.root, newest))).toBe(true);
  });
  it('returns completed execution receipts without rerunning commands when the later policy is corrupt', () => {
    const f = fixture(); const argv = [process.execPath, '-e', "require('node:fs').appendFileSync('.hadara/local/ran.txt','once\\n')"];
    const createdFile = request(f, { kind: 'capsule.create', content: content(argvReportFields(argv, false).argvHash) });
    const created = writeOperationalStoreReport(f.root, { dbPath, requestFile: createdFile }); expect(created.ok).toBe(true);
    const requestFile = request(f, { kind: 'validation.begin', taskId: created.receipt!.taskId, expectedRevision: 1, checkId: 'check:boundary' });
    const first = validateOperationalStoreReport(f.root, { dbPath, requestFile, argv }); expect(first.ok, JSON.stringify(first.issues)).toBe(true); expect(first.validation!.commandExecuted).toBe(true);
    fs.writeFileSync(f.policy, '{ broken policy'); const replay = validateOperationalStoreReport(f.root, { dbPath, requestFile, argv });
    expect(replay).toMatchObject({ ok: true, domainWrites: false, replayed: true, receipt: first.receipt, resultReceipt: first.resultReceipt, validation: { state: 'completed', commandExecuted: false } });
    expect(fs.readFileSync(path.join(f.root, '.hadara/local/ran.txt'), 'utf8')).toBe('once\n');
  });
});
