import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleStoreCommand } from '../../src/cli/store';
import { validateSchema } from '../../src/core/schema';
import { VALIDATION_OPERATIONAL_SOURCE_POLICY } from '../../src/evidence/validation-attempt';
import { createOperationalStoreReport } from '../../src/services/operational-store';
import { captureValidationSubject } from '../../src/services/validation-subject';
import type { OperationalCapsuleContent } from '../../src/storage/operational-domain';
import { openOperationalSqliteStore } from '../../src/storage/sqlite-operational-store';
import type { OperationalStoreIdentity } from '../../src/storage/sqlite-operational-types';
import { sha256 } from '../../src/storage/sqlite-runtime';

const roots: string[] = [];
const dbPath = '.hadara/store/development/transfer.sqlite3';
const projectId = 's5-cli-contract';
let sequence = 0;
afterEach(() => { vi.restoreAllMocks(); process.exitCode = 0; for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function git(root: string, args: string[]) { const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' }); expect(result.status, result.stderr).toBe(0); return result.stdout.trim(); }
function context(identity: OperationalStoreIdentity, workspaceId = 'cli-workspace') {
  const id = ++sequence;
  return { projectId, storeId: identity.storeId, storeGeneration: identity.generation, actorId: 'cli-test', workspaceId, operationId: `operation-${id}`, requestKey: `request-${id}` };
}
function request(root: string, value: unknown) {
  const file = `.hadara/local/request-${++sequence}.json`;
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), JSON.stringify(value)); return file;
}
function invoke(root: string, args: string[]) {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  try {
    expect(handleStoreCommand({ projectRoot: root, args: ['store', ...args, '--json'], jsonOutput: true })).toBe(true);
    const value = JSON.parse(String(log.mock.calls.at(-1)![0]));
    const checked = validateSchema(value.schemaVersion, value);
    expect(checked.issues, JSON.stringify(value)).toEqual([]);
    return value;
  } finally { log.mockRestore(); process.exitCode = 0; }
}
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-s5-cli-')); roots.push(root);
  git(root, ['init', '--quiet']); git(root, ['config', 'user.email', 'fixture@example.invalid']); git(root, ['config', 'user.name', 'Fixture']);
  fs.writeFileSync(path.join(root, 'source.txt'), 'fixed source\n'); git(root, ['add', 'source.txt']); git(root, ['commit', '--quiet', '-m', 'Fixture']);
  const created = createOperationalStoreReport(root, { dbPath, projectId }); expect(created.ok).toBe(true);
  const identity = created.store!;
  const content: OperationalCapsuleContent = { title: 'Transfer CLI fixture', goalMarkdown: 'Inspect the bounded transfer.', scopeMarkdown: 'Selected capsule.', planMarkdown: '', notesMarkdown: '',
    acceptance: [{ id: 'AC-1', criterion: 'The fixture is inspected.', origin: 'original', required: true, deferrable: false, status: 'Pending', rawStatus: 'Pending', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] }],
    validationChecks: [{ id: 'check:inspection', label: 'Inspection', required: true, argvHash: sha256('inspect'), requiredProvenance: 'asserted', evidenceRefs: [] }], risks: [],
    handoff: [{ id: 'H-1', phase: 'post-close', action: 'No further scoped work.', disposition: 'terminal', createTaskAllowed: false, reason: 'Fixture complete.', requiredReading: [], resolutionRefs: [] }] };
  const store = openOperationalSqliteStore(path.join(root, dbPath), { expectedProjectId: projectId, readOnly: false });
  const taskId = store.mutate({ kind: 'capsule.create', content }, context(identity)).receipt.taskId; store.close();
  return { root, identity, content, taskId };
}

describe('S5 public CLI and JSON contracts', () => {
  it('backs up, inspects, restores, exports and imports compatible history through explicit CLI inputs', () => {
    const f = fixture(); const backup = '.hadara/backups/before';
    const backed = invoke(f.root, ['backup', '--db', dbPath, '--project-id', projectId, '--output', backup, '--include-private']);
    expect(backed).toMatchObject({ ok: true, sourceDomainWrites: false, backup: { complete: true } });
    expect(validateSchema('hadara.store.backup.manifest.v1', backed.backup.manifest).issues).toEqual([]);
    const inspected = invoke(f.root, ['backup-inspect', '--backup', backup, '--project-id', projectId]); expect(inspected.verified.manifestDigest).toBe(backed.backup.manifestDigest);
    const target = '.hadara/store/development/restored.sqlite3';
    const restored = invoke(f.root, ['restore', '--backup', backup, '--project-id', projectId, '--db', target, '--actor-id', 'cli-test', '--workspace-id', 'cli-workspace']);
    expect(restored).toMatchObject({ ok: true, domainWrites: true, restore: { generationChanged: true, store: { schemaVersion: 3 } } });
    const writer = openOperationalSqliteStore(path.join(f.root, dbPath), { expectedProjectId: projectId, readOnly: false });
    writer.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: 1, content: { ...f.content, goalMarkdown: 'New compatible revision.' } }, context(f.identity)); writer.close();
    const bundlePath = '.hadara/local/exchange/private';
    const exported = invoke(f.root, ['bundle', '--db', dbPath, '--project-id', projectId, '--task', f.taskId, '--output', bundlePath, '--include-private']);
    expect(exported).toMatchObject({ ok: true, manifest: { completeness: 'restorable' } });
    expect(validateSchema('hadara.store.exchange.v1', exported.manifest).issues).toEqual([]);
    expect(invoke(f.root, ['bundle-inspect', '--bundle', bundlePath, '--project-id', projectId, '--bundle-digest', exported.manifest.bundleDigest]).ok).toBe(true);
    const value = { schemaVersion: 'hadara.store.import.request.v1', context: context(restored.restore.store), bundlePath, expectedBundleDigest: exported.manifest.bundleDigest, expectedCommitSequence: 1 };
    expect(validateSchema(value.schemaVersion, value).issues).toEqual([]);
    const file = request(f.root, value);
    const imported = invoke(f.root, ['import', '--db', target, '--request-file', file]); expect(imported).toMatchObject({ ok: true, replayed: false, domainWrites: true });
    expect(validateSchema('hadara.store.import.operation.v1', imported.receipt).issues).toEqual([]);
    expect(invoke(f.root, ['import', '--db', target, '--request-file', file])).toMatchObject({ ok: true, replayed: true, receipt: imported.receipt });
  });

  it('requires private recovery scope, keeps default bundles report-only, and refuses their proof verification', () => {
    const f = fixture();
    expect(invoke(f.root, ['backup', '--db', dbPath, '--project-id', projectId, '--output', '.hadara/backups/denied'])).toMatchObject({ ok: false, issues: [{ code: 'BACKUP_PRIVATE_SCOPE_REQUIRED' }] });
    expect(fs.existsSync(path.join(f.root, '.hadara/backups/denied'))).toBe(false);
    const bundle = '.hadara/exports/public';
    const exported = invoke(f.root, ['bundle', '--db', dbPath, '--project-id', projectId, '--task', f.taskId, '--output', bundle]);
    expect(exported).toMatchObject({ ok: true, manifest: { visibility: 'public', completeness: 'report-only' } });
    expect(invoke(f.root, ['verify-bundle', '--bundle', bundle, '--project-id', projectId, '--task', f.taskId, '--revision', '1', '--bundle-digest', exported.manifest.bundleDigest, '--source-hash', sha256('wrong')])).toMatchObject({ ok: false, issues: [{ code: 'STORE_BUNDLE_REPORT_ONLY' }] });
  });

  it('verifies exact complete bundle/revision/source and rejects a changed expected subject', () => {
    const f = fixture(); const store = openOperationalSqliteStore(path.join(f.root, dbPath), { expectedProjectId: projectId, readOnly: false });
    const currentSubject = captureValidationSubject(f.root, { policy: VALIDATION_OPERATIONAL_SOURCE_POLICY });
    const evidence = store.mutate({ kind: 'evidence.append', taskId: f.taskId, evidence: { category: 'validation', outcome: 'passed', visibility: 'public', summary: 'Inspected.', checkId: 'check:inspection' } }, context(f.identity), { currentSubject });
    f.content.acceptance[0] = { ...f.content.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [evidence.receipt.evidenceId!] };
    f.content.validationChecks[0].evidenceRefs = [evidence.receipt.evidenceId!];
    store.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: 1, content: f.content }, context(f.identity));
    const closed = store.mutate({ kind: 'capsule.close', taskId: f.taskId, expectedRevision: 2 }, context(f.identity), { currentSubject }); store.close();
    const bundle = '.hadara/local/exchange/closed';
    const exported = invoke(f.root, ['bundle', '--db', dbPath, '--project-id', projectId, '--task', f.taskId, '--output', bundle, '--include-private']);
    const args = ['verify-bundle', '--bundle', bundle, '--project-id', projectId, '--task', f.taskId, '--revision', String(closed.receipt.revision), '--bundle-digest', exported.manifest.bundleDigest, '--source-hash', currentSubject.manifestHash!];
    expect(invoke(f.root, args)).toMatchObject({ ok: true, verification: { proofId: closed.receipt.proofId, applicability: 'current' } });
    expect(invoke(f.root, [...args.slice(0, -1), sha256('wrong source')])).toMatchObject({ ok: false, issues: [{ code: 'STORE_BUNDLE_SOURCE_MISMATCH' }] });
  });

  it('inspects and configures a versioned identity-bound recovery policy', () => {
    const f = fixture();
    expect(invoke(f.root, ['recovery-policy', '--db', dbPath, '--project-id', projectId])).toMatchObject({ ok: true, configured: false, policyWrites: false });
    const value = { schemaVersion: 'hadara.store.recovery.policy.request.v1', projectId, storeId: f.identity.storeId, generation: f.identity.generation, includePrivate: true, daily: false, postClose: false, retain: 2, timeZone: 'Asia/Seoul' };
    expect(validateSchema(value.schemaVersion, value).issues).toEqual([]);
    expect(validateSchema(value.schemaVersion, { ...value, retain: 31 }).ok).toBe(false);
    expect(invoke(f.root, ['recovery-policy', '--db', dbPath, '--project-id', projectId, '--request-file', request(f.root, value)])).toMatchObject({ ok: true, configured: true, policyWrites: true });
  });

  it('attaches a real registered worktree, reads with @attached, and detaches only the observed digest', () => {
    const f = fixture(); const linked = path.join(f.root, 'linked'); git(f.root, ['worktree', 'add', '--quiet', '--detach', linked]);
    const attached = invoke(linked, ['attach', '--primary-root', f.root, '--db', dbPath, '--project-id', projectId]);
    expect(attached).toMatchObject({ ok: true, attachmentStatus: 'attached', attachmentWrites: true });
    expect(invoke(linked, ['attachment'])).toMatchObject({ ok: true, attachmentStatus: 'attached', attachment: { digest: attached.attachment.digest } });
    expect(invoke(linked, ['read', '--db', '@attached', '--project-id', projectId, '--task', f.taskId])).toMatchObject({ ok: true, snapshot: { identity: { id: f.taskId } } });
    expect(invoke(linked, ['detach', '--attachment-digest', sha256('wrong')]).ok).toBe(false);
    expect(invoke(linked, ['detach', '--attachment-digest', attached.attachment.digest])).toMatchObject({ ok: true, action: 'detached' });
    expect(invoke(linked, ['read', '--db', '@attached', '--project-id', projectId])).toMatchObject({ ok: false, domainWrites: false });
  });

  it.each([
    ['backup', '--db', dbPath, '--db', dbPath], ['bundle', '--unknown', 'x'], ['restore', '--backup'],
    ['attachment', '--', 'node'], ['detach', '--attachment-digest', sha256('a'), '--attachment-digest', sha256('b')]
  ])('rejects ambiguous or unsupported CLI arguments %j', (...args) => {
    expect(() => handleStoreCommand({ projectRoot: process.cwd(), args: ['store', ...args], jsonOutput: true })).toThrow();
  });
});
