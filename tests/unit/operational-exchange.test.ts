import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VALIDATION_OPERATIONAL_SOURCE_POLICY, type ValidationAttemptMetadata, type ValidationSubjectSnapshot } from '../../src/evidence/validation-attempt';
import { exportOperationalBundleReport, importOperationalBundleReport, inspectOperationalBundleReport, loadOperationalBundle, verifyOperationalBundleReport, type OperationalImportRequest } from '../../src/services/operational-exchange';
import { captureValidationSubject } from '../../src/services/validation-subject';
import { canonicalOperationalJson, operationalDigest, type OperationalCapsuleContent } from '../../src/storage/operational-domain';
import { createOperationalBackupSnapshot, restoreOperationalBackupSnapshot } from '../../src/storage/sqlite-operational-recovery';
import { importOperationalTransfer, readOperationalTransfer, selectOperationalTransfer } from '../../src/storage/sqlite-operational-exchange';
import { createOperationalSqliteStore, openOperationalSqliteStore } from '../../src/storage/sqlite-operational-store';
import { validateOperationalTransferData } from '../../src/storage/sqlite-operational-transfer';
import type { OperationalCapsuleStore, OperationalMutationContext, OperationalStoreIdentity, OperationalValidationIntent } from '../../src/storage/sqlite-operational-types';
import { sha256 } from '../../src/storage/sqlite-runtime';
import * as sqliteRuntime from '../../src/storage/sqlite-runtime';

const roots: string[] = [];
const stores: OperationalCapsuleStore[] = [];
let ordinal = 0;
const argvHash = sha256('node\0test.js');
afterEach(() => { vi.restoreAllMocks(); for (const store of stores.splice(0)) store.close(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function authored(): OperationalCapsuleContent {
  return { title: 'Transfer capsule', goalMarkdown: 'Preserve original observations.', scopeMarkdown: 'Explicit native capsule.', planMarkdown: 'Validate and close.', notesMarkdown: '',
    acceptance: [{ id: 'AC-1', criterion: 'Checked behavior remains correct.', origin: 'original', required: true, deferrable: false, status: 'Pending', rawStatus: 'Pending', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] }],
    validationChecks: [{ id: 'check:unit', label: 'Unit validation', required: true, argvHash, requiredProvenance: 'executed', evidenceRefs: [] }], risks: [],
    handoff: [{ id: 'handoff:complete', phase: 'pre-close', action: 'All planned work is complete.', disposition: 'terminal', createTaskAllowed: false, reason: 'No pending continuation.', requiredReading: [], resolutionRefs: [] }] };
}
function context(identity: OperationalStoreIdentity): OperationalMutationContext { const id = ++ordinal; return { projectId: identity.projectId, storeId: identity.storeId, storeGeneration: identity.generation, actorId: 'actor:test', workspaceId: 'workspace:test', operationId: `operation:${id}`, requestKey: `request:${id}` }; }
function connect(filename: string, identity: OperationalStoreIdentity) { const store = openOperationalSqliteStore(filename, { expectedProjectId: identity.projectId, readOnly: false }); stores.push(store); return store; }
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-exchange-')); roots.push(root);
  const dbPath = '.hadara/store/development/origin.sqlite3'; const absolute = path.join(root, dbPath);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  const identity = createOperationalSqliteStore(absolute, { projectId: 'project:exchange' }); const store = connect(absolute, identity);
  const created = store.mutate({ kind: 'capsule.create', content: authored() }, context(identity));
  return { root, dbPath, absolute, identity, store, taskId: created.receipt.taskId, alias: created.receipt.alias, ctx: () => context(identity) };
}
function read(f: ReturnType<typeof fixture>) { return readOperationalTransfer(f.absolute, { expectedProjectId: f.identity.projectId }); }
function restore(f: ReturnType<typeof fixture>) {
  const directory = path.join(f.root, `backup-${++ordinal}`); createOperationalBackupSnapshot(f.absolute, directory, { expectedProjectId: f.identity.projectId });
  const dbPath = `.hadara/store/development/restored-${ordinal}.sqlite3`; const absolute = path.join(f.root, dbPath);
  const restored = restoreOperationalBackupSnapshot(directory, absolute, { expectedProjectId: f.identity.projectId, actorId: 'actor:restore', workspaceId: 'workspace:restore' });
  return { absolute, dbPath, identity: restored.store, store: connect(absolute, restored.store) };
}
function bundle(f: ReturnType<typeof fixture>, privateScope = true, taskIds = [f.taskId], name = `bundle-${++ordinal}`) {
  const output = privateScope ? `.hadara/local/exchange/${name}` : `.hadara/exports/${name}`;
  const report = exportOperationalBundleReport(f.root, { dbPath: f.dbPath, projectId: f.identity.projectId, taskIds, output, includePrivate: privateScope });
  expect(report.issues).toEqual([]); expect(report.ok).toBe(true); return { output, report };
}
function importRequest(f: ReturnType<typeof fixture>, destination: ReturnType<typeof restore>, exported: ReturnType<typeof bundle>) {
  const request: OperationalImportRequest = { schemaVersion: 'hadara.store.import.request.v1', context: context(destination.identity), bundlePath: exported.output,
    expectedBundleDigest: exported.report.manifest!.bundleDigest, expectedCommitSequence: destination.store.inspect().commitSequence };
  const requestFile = `.hadara/local/request-${++ordinal}.json`; fs.mkdirSync(path.dirname(path.join(f.root, requestFile)), { recursive: true }); fs.writeFileSync(path.join(f.root, requestFile), JSON.stringify(request));
  return { request, requestFile, run: () => importOperationalBundleReport(f.root, { dbPath: destination.dbPath, requestFile }) };
}
function git(root: string, args: string[]) { const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true }); expect(result.status, result.stderr).toBe(0); }
function gitSource(f: ReturnType<typeof fixture>) { git(f.root, ['init', '-q']); git(f.root, ['config', 'user.name', 'Exchange Test']); git(f.root, ['config', 'user.email', 'exchange@example.invalid']); fs.writeFileSync(path.join(f.root, 'source.txt'), 'source version one\n'); git(f.root, ['add', 'source.txt']); git(f.root, ['commit', '-qm', 'Source']); return captureValidationSubject(f.root, { policy: VALIDATION_OPERATIONAL_SOURCE_POLICY }); }
function execution(intent: OperationalValidationIntent, subject: ValidationSubjectSnapshot): ValidationAttemptMetadata {
  return { schemaVersion: 'hadara.validation.attempt.v1', id: intent.id, check: intent.checkLabel, checkKey: sha256(intent.checkLabel).slice(7, 23), observedAt: intent.startedAt, completedAt: new Date(Date.parse(intent.startedAt) + 1).toISOString(), argvHash: intent.argvHash,
    provenance: { kind: 'executed', executor: 'node-child-process', recorder: { nodeVersion: process.versions.node, platform: process.platform, arch: process.arch }, environment: 'inherited-not-captured' },
    execution: { exitCode: 0, signal: null, timedOut: false, durationMs: 1, stdoutHash: sha256(''), stderrHash: sha256(''), commandStarted: true, failureKind: 'none', failureClass: 'none' },
    subject: { state: 'stable', before: subject, after: subject } };
}
function close(f: ReturnType<typeof fixture>, subject: ValidationSubjectSnapshot) {
  const intent = f.store.beginValidation({ kind: 'validation.begin', taskId: f.taskId, expectedRevision: 1, checkId: 'check:unit' }, f.ctx(), { argvHash, timeoutMs: 1000, sourcePolicy: VALIDATION_OPERATIONAL_SOURCE_POLICY }).intent;
  const result = f.store.recordValidation({ attemptId: intent.id, status: 'Passed', summary: 'Executed check passed.', visibility: 'public', validation: execution(intent, subject), attachments: [{ text: 'passing log\n', visibility: 'private', artifactType: 'test-log' }] }, f.ctx());
  const content = authored(); content.acceptance[0] = { ...content.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [result.receipt.evidenceId!] }; content.validationChecks[0].evidenceRefs = [result.receipt.evidenceId!];
  f.store.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: 1, content }, f.ctx());
  return f.store.mutate({ kind: 'capsule.close', taskId: f.taskId, expectedRevision: 2 }, f.ctx(), { currentSubject: subject });
}
function rewriteManifest(root: string, bundlePath: string, change: (manifest: any) => void) { const file = path.join(root, bundlePath, 'manifest.json'); const value = JSON.parse(fs.readFileSync(file, 'utf8')); change(value); const { bundleDigest: _, ...basis } = value; value.bundleDigest = operationalDigest(basis); fs.writeFileSync(file, canonicalOperationalJson(value) + '\n'); }

describe('bounded operational transfer integrity', () => {
  it('validates a complete consistent store and rejects relaxed or added executable schema', () => {
    const f = fixture(); const snapshot = read(f); expect(snapshot.counts).toMatchObject({ tasks: 1, revisions: 1, operations: 1, auditEvents: 1 });
    expect(validateOperationalTransferData(snapshot).logicalDigest).toBe(snapshot.logicalDigest);
    const raw = new DatabaseSync(f.absolute); raw.exec('CREATE TRIGGER unexpected AFTER INSERT ON tasks BEGIN SELECT 1; END'); raw.close();
    expect(() => read(f)).toThrow(expect.objectContaining({ code: 'STORE_TRANSFER_INVALID' }));
  });
  it('rejects changed immutable content, mismatched receipts, missing object bytes and state frontiers', () => {
    const f = fixture(); f.store.mutate({ kind: 'evidence.append', taskId: f.taskId, evidence: { category: 'note', outcome: 'recorded', visibility: 'private', summary: 'Private context.', attachments: [{ text: 'original object', visibility: 'private', artifactType: 'note' }] } }, f.ctx());
    const snapshot = read(f);
    for (const change of [
      (value: typeof snapshot) => { value.tables.capsule_revisions[0].title = 'Changed'; },
      (value: typeof snapshot) => { value.tables.operations[0].receipt_digest = sha256('different'); },
      (value: typeof snapshot) => { value.objects = []; },
      (value: typeof snapshot) => { value.tables.tasks[0].state_version = 100; }
    ]) { const value = structuredClone(snapshot); change(value); expect(() => validateOperationalTransferData(value)).toThrow(); }
  });
  it('requires explicit historical task-reference closure instead of silently expanding private scope', () => {
    const f = fixture(); const other = f.store.mutate({ kind: 'capsule.create', content: authored() }, f.ctx()).receipt.taskId;
    const content = authored(); content.acceptance[0].followUpRefs = [other]; f.store.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: 1, content }, f.ctx());
    expect(() => selectOperationalTransfer(read(f), [f.taskId])).toThrow(expect.objectContaining({ code: 'STORE_BUNDLE_SCOPE_INCOMPLETE' }));
    expect(selectOperationalTransfer(read(f), [f.taskId, other]).counts.tasks).toBe(2);
  });
  it('rejects synthesized execution authority that is not owned by the original begin/result/close operations', () => {
    const f = fixture(); close(f, gitSource(f)); const original = read(f);
    const corruptions = [
      (value: typeof original) => {
        const intent = value.tables.validation_intents[0]; const beginId = intent.operation_id;
        intent.operation_id = value.tables.capsule_revisions.find((row) => row.revision === 1)!.operation_id;
        value.tables.operations = value.tables.operations.filter((row) => row.operation_id !== beginId);
        value.tables.audit_events = value.tables.audit_events.filter((row) => row.operation_id !== beginId);
      },
      (value: typeof original) => {
        const result = value.tables.validation_results[0]; const operation = value.tables.operations.find((row) => row.operation_id === result.operation_id)!;
        const receipt = JSON.parse(String(operation.receipt_json)); receipt.commandKind = 'evidence.append'; delete receipt.attemptId;
        operation.receipt_json = canonicalOperationalJson(receipt); operation.receipt_digest = operationalDigest(receipt);
        value.tables.audit_events.find((row) => row.operation_id === result.operation_id)!.kind = 'evidence.append';
      },
      (value: typeof original) => { value.tables.validation_intents[0].actor_id = 'actor:not-the-recorder'; },
      (value: typeof original) => { value.tables.close_proofs[0].operation_id = value.tables.capsule_revisions.find((row) => row.revision === 2)!.operation_id; }
    ];
    for (const corrupt of corruptions) { const value = structuredClone(original); corrupt(value); expect(() => validateOperationalTransferData(value)).toThrow(expect.objectContaining({ code: 'STORE_TRANSFER_INVALID' })); }
  });
});

describe('explicit public and private bundles', () => {
  it('publishes public allowlisted projections without private records, objects or recognized secrets', () => {
    const f = fixture(); const content = authored(); content.notesMarkdown = 'token=public-secret'; f.store.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: 1, content }, f.ctx());
    f.store.mutate({ kind: 'evidence.append', taskId: f.taskId, evidence: { category: 'note', outcome: 'recorded', visibility: 'private', summary: 'PRIVATE-RECORD-MARKER', attachments: [{ text: 'PRIVATE-OBJECT-MARKER', visibility: 'private', artifactType: 'note' }] } }, f.ctx());
    f.store.mutate({ kind: 'evidence.append', taskId: f.taskId, evidence: { category: 'note', outcome: 'recorded', visibility: 'public', summary: 'Safe public note.', attachments: [{ text: 'safe public object', visibility: 'public', artifactType: 'note' }] } }, f.ctx());
    const exported = bundle(f, false); const manifest = exported.report.manifest!;
    expect(manifest).toMatchObject({ visibility: 'public', completeness: 'report-only', records: { kind: 'public-projection', count: 1 } });
    const raw = fs.readFileSync(path.join(f.root, exported.output, 'records.jsonl'), 'utf8'); expect(raw).not.toMatch(/PRIVATE-RECORD|PRIVATE-OBJECT|public-secret/); expect(raw).toContain('[REDACTED]');
    expect(manifest.objects).toHaveLength(1); expect(manifest.omissions).toContainEqual({ kind: 'private-records', count: 1 });
    expect(inspectOperationalBundleReport(f.root, { bundlePath: exported.output, projectId: f.identity.projectId }).ok).toBe(true);
    expect(verifyOperationalBundleReport(f.root, { bundlePath: exported.output, projectId: f.identity.projectId, taskId: f.taskId, expectedRevision: 2, expectedBundleDigest: manifest.bundleDigest, expectedSourceManifestHash: sha256('source') }).issues[0].code).toBe('STORE_BUNDLE_REPORT_ONLY');
  });
  it('retains private bytes only in explicitly selected ignored private output and preserves the source', () => {
    const f = fixture(); gitSource(f);
    f.store.mutate({ kind: 'evidence.append', taskId: f.taskId, evidence: { category: 'note', outcome: 'recorded', visibility: 'private', summary: 'Private retained record.', attachments: [{ text: 'private exact UTF-8 한글\n', visibility: 'private', artifactType: 'note' }] } }, f.ctx());
    const before = read(f); const exported = bundle(f); const after = read(f); expect(after.logicalDigest).toBe(before.logicalDigest);
    const loaded = loadOperationalBundle(f.root, exported.output, f.identity.projectId, exported.report.manifest!.bundleDigest); expect(loaded.snapshot!.logicalDigest).toBe(before.logicalDigest);
    expect(Buffer.from(loaded.snapshot!.objects[0].bytes).toString('utf8')).toBe('private exact UTF-8 한글\n');
    expect(spawnSync('git', ['-C', f.root, 'check-ignore', '--quiet', '--', `${exported.output}/records.jsonl`]).status).toBe(0);
    expect(exportOperationalBundleReport(f.root, { dbPath: f.dbPath, projectId: f.identity.projectId, taskIds: [f.taskId], output: exported.output, includePrivate: true })).toMatchObject({ ok: true, created: false });
    expect(exportOperationalBundleReport(f.root, { dbPath: f.dbPath, projectId: f.identity.projectId, taskIds: [f.taskId], output: '.hadara/exports/leak', includePrivate: true }).issues[0].code).toBe('STORE_BUNDLE_PATH_INVALID');
  });
  it('rejects changed hashes, undeclared files, path traversal, duplicate JSON keys and missing object closure', () => {
    const f = fixture(); f.store.mutate({ kind: 'evidence.append', taskId: f.taskId, evidence: { category: 'note', outcome: 'recorded', visibility: 'private', summary: 'Private object.', attachments: [{ text: 'bytes', visibility: 'private', artifactType: 'note' }] } }, f.ctx());
    const changed = bundle(f); fs.appendFileSync(path.join(f.root, changed.output, 'records.jsonl'), ' '); expect(inspectOperationalBundleReport(f.root, { bundlePath: changed.output, projectId: f.identity.projectId }).issues[0].code).toBe('STORE_BUNDLE_RECORDS_MISMATCH');
    const extra = bundle(f); fs.writeFileSync(path.join(f.root, extra.output, 'unexpected'), 'extra'); expect(inspectOperationalBundleReport(f.root, { bundlePath: extra.output, projectId: f.identity.projectId }).issues[0].code).toBe('STORE_BUNDLE_INVENTORY_INVALID');
    const traversal = bundle(f); rewriteManifest(f.root, traversal.output, (manifest) => { manifest.objects[0].path = '../../outside'; }); expect(inspectOperationalBundleReport(f.root, { bundlePath: traversal.output, projectId: f.identity.projectId }).issues[0].code).toBe('STORE_BUNDLE_MANIFEST_INVALID');
    const duplicate = bundle(f); const file = path.join(f.root, duplicate.output, 'manifest.json'); fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('{', '{"format":"directory",')); expect(inspectOperationalBundleReport(f.root, { bundlePath: duplicate.output, projectId: f.identity.projectId }).issues[0].code).toBe('STORE_BUNDLE_JSON_INVALID');
    const missing = bundle(f); fs.unlinkSync(path.join(f.root, missing.output, missing.report.manifest!.objects[0].path)); expect(inspectOperationalBundleReport(f.root, { bundlePath: missing.output, projectId: f.identity.projectId }).ok).toBe(false);
  });
  it.skipIf(process.platform === 'win32')('refuses symlinked objects and output ancestors', () => {
    const f = fixture(); const exported = bundle(f); fs.rmdirSync(path.join(f.root, exported.output, 'objects')); fs.symlinkSync(f.root, path.join(f.root, exported.output, 'objects'));
    expect(inspectOperationalBundleReport(f.root, { bundlePath: exported.output, projectId: f.identity.projectId }).ok).toBe(false);
  });
  it('reports a complete published bundle after a final synchronization failure and retries its durability barrier', () => {
    const f = fixture(); const output = '.hadara/exports/sync-boundary'; const target = path.join(f.root, output);
    const synchronize = sqliteRuntime.syncOperationalDirectory;
    const spy = vi.spyOn(sqliteRuntime, 'syncOperationalDirectory').mockImplementation((directory) => { if (directory === target) throw new Error('Injected directory synchronization failure'); return synchronize(directory); });
    const options = { dbPath: f.dbPath, projectId: f.identity.projectId, taskIds: [f.taskId], output };
    const report = exportOperationalBundleReport(f.root, options); spy.mockRestore(); expect(report).toMatchObject({ ok: false, created: true, complete: true, directorySync: 'failed' });
    expect(report.issues[0].code).toBe('STORE_BUNDLE_PUBLISHED_WITH_WARNING'); expect(inspectOperationalBundleReport(f.root, { bundlePath: output, projectId: f.identity.projectId, expectedBundleDigest: report.manifest!.bundleDigest }).ok).toBe(true);
    expect(exportOperationalBundleReport(f.root, options)).toMatchObject({ ok: true, created: false, complete: true, directorySync: process.platform === 'win32' ? 'not-supported' : 'synced' });
  });
});

describe('same-lineage transactional exchange', () => {
  it('imports new capsules and verified fast forwards, preserves unrelated work, and durably replays without new facts', () => {
    const f = fixture(); const unrelated = f.store.mutate({ kind: 'capsule.create', content: { ...authored(), title: 'Unrelated retained task' } }, f.ctx()).receipt.taskId;
    const destination = restore(f); const kept = destination.store.readAuthoredRevision(unrelated, 1);
    const content = { ...authored(), notesMarkdown: 'Forward content.' }; f.store.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: 1, content }, f.ctx());
    const added = f.store.mutate({ kind: 'capsule.create', content: { ...authored(), title: 'New source task' } }, f.ctx()).receipt.taskId;
    const exported = bundle(f, true, [f.taskId, added]); const request = importRequest(f, destination, exported); const result = request.run();
    expect(result.issues).toEqual([]); expect(result).toMatchObject({ ok: true, replayed: false, domainWrites: true, receipt: { advancedTasks: 1 } });
    expect(destination.store.readAuthoredRevision(f.taskId, 2).content.notesMarkdown).toBe('Forward content.'); expect(destination.store.readAuthoredRevision(unrelated, 1)).toEqual(kept);
    expect(destination.store.inspect().counts.tasks).toBe(3); const first = readOperationalTransfer(destination.absolute, { expectedProjectId: f.identity.projectId });
    const replay = request.run(); expect(replay).toMatchObject({ ok: true, replayed: true, domainWrites: false, receipt: result.receipt });
    expect(readOperationalTransfer(destination.absolute, { expectedProjectId: f.identity.projectId }).logicalDigest).toBe(first.logicalDigest);
    expect(first.tables.transfer_imports).toHaveLength(1); expect(first.commitSequence).toBe(read(f).commitSequence);
    f.store.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: 2, content: { ...content, notesMarkdown: 'Second forward.' } }, f.ctx());
    const next = importRequest(f, destination, bundle(f)); expect(next.run().ok).toBe(true);
    expect(destination.store.readAuthoredRevision(f.taskId, 3).content.notesMarkdown).toBe('Second forward.');
  });
  it('rejects divergent immutable histories, alias/sequence collisions, different origin and stale destination frontier atomically', () => {
    const f = fixture(); const destination = restore(f);
    destination.store.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: 1, content: { ...authored(), notesMarkdown: 'Destination branch.' } }, context(destination.identity));
    f.store.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: 1, content: { ...authored(), notesMarkdown: 'Source branch.' } }, f.ctx());
    const before = readOperationalTransfer(destination.absolute, { expectedProjectId: f.identity.projectId }); const request = importRequest(f, destination, bundle(f)); expect(request.run().issues[0].code).toBe('STORE_IMPORT_DIVERGENT');
    expect(readOperationalTransfer(destination.absolute, { expectedProjectId: f.identity.projectId }).logicalDigest).toBe(before.logicalDigest);
    const independent = fixture(); const source = selectOperationalTransfer(read(independent), [independent.taskId]);
    expect(() => importOperationalTransfer(destination.absolute, { expectedProjectId: f.identity.projectId }, { context: context(destination.identity), snapshot: source, bundleDigest: sha256('bundle'), requestDigest: sha256('request'), expectedCommitSequence: before.commitSequence })).toThrow(expect.objectContaining({ code: 'STORE_IMPORT_ORIGIN_CONFLICT' }));
    request.request.expectedCommitSequence = before.commitSequence - 1; fs.writeFileSync(path.join(f.root, request.requestFile), JSON.stringify(request.request)); expect(request.run().issues[0].code).toBe('STORE_IMPORT_FRONTIER_CONFLICT');
  });
  it('rejects imported pending runtime and keeps unrelated destination execution intents pending', () => {
    const f = fixture(); const unrelated = f.store.mutate({ kind: 'capsule.create', content: authored() }, f.ctx()).receipt.taskId; const destination = restore(f);
    // Independent unrelated sequence 3 is outside the selected import scope on both sides.
    f.store.mutate({ kind: 'capsule.create', content: authored() }, f.ctx());
    const pending = destination.store.beginValidation({ kind: 'validation.begin', taskId: unrelated, expectedRevision: 1, checkId: 'check:unit' }, context(destination.identity), { argvHash, timeoutMs: 1000, sourcePolicy: VALIDATION_OPERATIONAL_SOURCE_POLICY });
    f.store.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: 1, content: { ...authored(), notesMarkdown: 'Compatible scoped forward.' } }, f.ctx());
    const successful = importRequest(f, destination, bundle(f)).run(); expect(successful.issues).toEqual([]); expect(successful.ok).toBe(true);
    const view = destination.store.readSnapshot({ kind: 'task', taskId: unrelated, includePrivate: true }).snapshot!; expect(view.attempts).toContainEqual(expect.objectContaining({ id: pending.intent.id, state: 'pending' }));
    f.store.beginValidation({ kind: 'validation.begin', taskId: f.taskId, expectedRevision: 2, checkId: 'check:unit' }, f.ctx(), { argvHash, timeoutMs: 1000, sourcePolicy: VALIDATION_OPERATIONAL_SOURCE_POLICY });
    const rejected = importRequest(f, destination, bundle(f)).run(); expect(rejected.issues[0].code).toBe('STORE_IMPORT_PENDING_INTENTS');
  });
  it('rejects alias, global sequence and permanent operation identity collisions without remapping', () => {
    for (const kind of ['alias', 'sequence', 'identity']) {
      const f = fixture(); const destination = restore(f); const destinationContext = context(destination.identity);
      if (kind === 'alias') destination.store.mutate({ kind: 'capsule.create', content: authored() }, destinationContext);
      else destination.store.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: 1, content: { ...authored(), notesMarkdown: 'Unselected destination history.' } }, destinationContext);
      if (kind === 'identity') f.store.mutate({ kind: 'capsule.create', content: authored() }, f.ctx());
      const sourceContext = f.ctx(); if (kind === 'identity') sourceContext.operationId = destinationContext.operationId;
      const added = f.store.mutate({ kind: 'capsule.create', content: authored() }, sourceContext).receipt.taskId;
      const before = readOperationalTransfer(destination.absolute, { expectedProjectId: f.identity.projectId });
      const imported = importRequest(f, destination, bundle(f, true, [added])).run();
      expect(imported.issues[0].code).toBe(kind === 'alias' ? 'STORE_IMPORT_ALIAS_CONFLICT' : kind === 'sequence' ? 'STORE_IMPORT_SEQUENCE_CONFLICT' : 'STORE_IMPORT_IDENTITY_CONFLICT');
      expect(readOperationalTransfer(destination.absolute, { expectedProjectId: f.identity.projectId }).logicalDigest).toBe(before.logicalDigest);
    }
  });
  it('rolls back all incoming records if the independent destination observation cannot commit', () => {
    const f = fixture(); const destination = restore(f); f.store.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: 1, content: { ...authored(), notesMarkdown: 'Must roll back.' } }, f.ctx());
    const request = importRequest(f, destination, bundle(f)); const before = readOperationalTransfer(destination.absolute, { expectedProjectId: f.identity.projectId });
    const prepare = DatabaseSync.prototype.prepare;
    const spy = vi.spyOn(DatabaseSync.prototype, 'prepare').mockImplementation(function (this: DatabaseSync, sql: string) {
      const statement = prepare.call(this, sql);
      if (sql.startsWith('INSERT INTO transfer_imports') && prepare.call(this, 'PRAGMA database_list').all().some((row) => row.file === destination.absolute)) {
        statement.run = () => { throw new Error('Injected destination observation failure'); };
      }
      return statement;
    });
    expect(request.run().ok).toBe(false); spy.mockRestore();
    expect(readOperationalTransfer(destination.absolute, { expectedProjectId: f.identity.projectId }).logicalDigest).toBe(before.logicalDigest);
  });
  it('retains committed import receipts after completion failure and retries even when the transport was removed', () => {
    const f = fixture(); const destination = restore(f); f.store.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: 1, content: { ...authored(), notesMarkdown: 'Committed before close failure.' } }, f.ctx());
    const exported = bundle(f); const request = importRequest(f, destination, exported);
    const closeConnection = DatabaseSync.prototype.close;
    const spy = vi.spyOn(DatabaseSync.prototype, 'close').mockImplementation(function (this: DatabaseSync) {
      const destinationConnection = this.prepare('PRAGMA database_list').all().some((row) => row.file === destination.absolute);
      const committed = destinationConnection && this.prepare('SELECT import_id FROM transfer_imports WHERE import_id=?').get(request.request.context.operationId);
      closeConnection.call(this); if (committed) throw new Error('Injected postcommit close failure');
    });
    const result = request.run(); spy.mockRestore(); expect(result).toMatchObject({ ok: false, domainWrites: true, receipt: { importId: request.request.context.operationId } }); expect(result.issues[0].code).toBe('STORE_IMPORT_COMMITTED_WITH_WARNING');
    fs.rmSync(path.join(f.root, exported.output), { recursive: true }); const replay = request.run(); expect(replay).toMatchObject({ ok: true, replayed: true, domainWrites: false, receipt: result.receipt });
    expect(destination.store.readAuthoredRevision(f.taskId, 2).content.notesMarkdown).toBe('Committed before close failure.');
    request.request.context.actorId = 'different-actor'; fs.writeFileSync(path.join(f.root, request.requestFile), JSON.stringify(request.request)); expect(request.run().issues[0].code).toBe('REQUEST_PAYLOAD_CONFLICT');
  });
  it('preserves destination import observations as immutable history through a later recovery generation', () => {
    const f = fixture(); const destination = restore(f); f.store.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: 1, content: { ...authored(), notesMarkdown: 'Imported history.' } }, f.ctx());
    const request = importRequest(f, destination, bundle(f)); const result = request.run(); expect(result.ok).toBe(true);
    const directory = path.join(f.root, 'post-import-backup'); createOperationalBackupSnapshot(destination.absolute, directory, { expectedProjectId: f.identity.projectId });
    const nextPath = '.hadara/store/development/recovered-again.sqlite3'; const restored = restoreOperationalBackupSnapshot(directory, path.join(f.root, nextPath), { expectedProjectId: f.identity.projectId, actorId: 'actor:restore', workspaceId: 'workspace:restore' });
    const snapshot = readOperationalTransfer(path.join(f.root, nextPath), { expectedProjectId: f.identity.projectId }); expect(snapshot.tables.transfer_imports).toHaveLength(1);
    expect(snapshot.identity.generation).not.toBe(result.receipt!.destinationGeneration); expect(restored.counts.revisions).toBe(2);
    expect(importOperationalBundleReport(f.root, { dbPath: nextPath, requestFile: request.requestFile }).issues[0].code).toBe('STORE_GENERATION_MISMATCH');
  });
});

describe('explicit CI bundle proof verification', () => {
  it('binds exact transport, task revision, evidence/proof and independently captured checkout source', () => {
    const f = fixture(); const subject = gitSource(f); expect(subject.state).toBe('available'); const closed = close(f, subject); const exported = bundle(f);
    const options = { bundlePath: exported.output, projectId: f.identity.projectId, taskId: f.taskId, expectedRevision: closed.receipt.revision, expectedBundleDigest: exported.report.manifest!.bundleDigest,
      expectedSourceManifestHash: (subject as Extract<ValidationSubjectSnapshot, { state: 'available' }>).manifestHash };
    const verified = verifyOperationalBundleReport(f.root, options); expect(verified.issues).toEqual([]); expect(verified).toMatchObject({ ok: true, verification: { proofId: closed.receipt.proofId, applicability: 'current', storeSchemaVersion: 3, verifier: { id: 'hadara.operational-close', version: 1 } } });
    expect(verified.verification!.qualifyingEvidenceIds).toHaveLength(1);
    expect(verifyOperationalBundleReport(f.root, { ...options, expectedBundleDigest: sha256('wrong') }).issues[0].code).toBe('STORE_BUNDLE_DIGEST_MISMATCH');
    expect(verifyOperationalBundleReport(f.root, { ...options, expectedRevision: 2 }).issues[0].code).toBe('STORE_BUNDLE_REVISION_MISMATCH');
    expect(verifyOperationalBundleReport(f.root, { ...options, expectedHeadCommit: 'a'.repeat(40) }).issues[0].code).toBe('STORE_BUNDLE_SOURCE_MISMATCH');
    fs.writeFileSync(path.join(f.root, 'source.txt'), 'different implementation\n');
    expect(verifyOperationalBundleReport(f.root, options).issues[0].code).toBe('STORE_BUNDLE_SOURCE_MISMATCH');
    const current = captureValidationSubject(f.root, { policy: VALIDATION_OPERATIONAL_SOURCE_POLICY }); expect(current.state).toBe('available');
    const stale = verifyOperationalBundleReport(f.root, { ...options, expectedSourceManifestHash: (current as Extract<ValidationSubjectSnapshot, { state: 'available' }>).manifestHash });
    expect(stale.issues[0].code).toBe('STORE_BUNDLE_PROOF_NOT_CURRENT'); expect(stale.verification!.applicability).toBe('stale');
  });
});
