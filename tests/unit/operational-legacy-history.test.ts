import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { validateSchema } from '../../src/core/schema';
import { captureLegacySources } from '../../src/storage/legacy-import-capture';
import { projectLegacyImport } from '../../src/storage/legacy-import-project';
import { createMigratedOperationalStore, createOperationalSqliteStore, openOperationalSqliteStore } from '../../src/storage/sqlite-operational-store';
import { createOperationalBackupSnapshot, inspectOperationalBackupSnapshot, restoreOperationalBackupSnapshot } from '../../src/storage/sqlite-operational-recovery';
import { readOperationalTransfer, selectOperationalTransfer, importOperationalTransfer } from '../../src/storage/sqlite-operational-exchange';
import { validateOperationalTransferData } from '../../src/storage/sqlite-operational-transfer';
import { validateStoredLegacyHistory } from '../../src/storage/sqlite-operational-history';
import { operationalDigest, type OperationalCapsuleContent } from '../../src/storage/operational-domain';
import type { OperationalCapsuleStore, OperationalMutationContext, OperationalStoreIdentity, OperationalValidationIntent } from '../../src/storage/sqlite-operational-types';
import { VALIDATION_OPERATIONAL_SOURCE_POLICY, validationSourceScopeForPolicy, type ValidationAttemptMetadata, type ValidationSubjectSnapshot } from '../../src/evidence/validation-attempt';
import { sha256 } from '../../src/storage/sqlite-runtime';
import { exportOperationalBundleReport, inspectOperationalBundleReport, loadOperationalBundle } from '../../src/services/operational-exchange';
import { readOperationalReadModel } from '../../src/services/operational-read-model';
import { readOperationalStoreReport } from '../../src/services/operational-store';

const roots: string[] = [];
const stores: OperationalCapsuleStore[] = [];
let serial = 0;
afterEach(() => { for (const store of stores.splice(0)) store.close(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function write(root: string, filename: string, content: string | Buffer): void { const target = path.join(root, filename); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, content); }
function fixture(two = false, status = 'Done') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-native-history-')); roots.push(root);
  for (const alias of two ? ['T-0001', 'T-0002'] : ['T-0001']) {
    const base = `tasks/${alias}-historical`;
    write(root, `${base}/TASK.md`, `# Historical\n\n## Identity\n\n| Field | Value |\n|---|---|\n| Status | ${status} |\n\n## Goal\n\nRetain original intent.\n\n## Acceptance\n\n| ID | Criterion | State | Evidence |\n|---|---|---|---|\n| AC-1 | Historical check. | Pending | missing-reference |\n`);
    write(root, `${base}/HANDOFF.md`, '# Handoff\n\nOriginal unknown narrative.\n');
    write(root, `${base}/EVIDENCE.md`, '# Original evidence projection\n');
    write(root, `${base}/evidence.jsonl`, JSON.stringify({ schemaVersion: 'hadara.evidence.v1', time: '2020-01-01T00:00:00Z', taskId: alias, kind: 'test-log', summary: 'Historical failure.', result: 'failed', visibility: 'public', unknown: 'retained' }) + '\nnot-json\n');
    write(root, `${base}/PLAN.md`, '# Sidecar plan\r\nOriginal ordering.\r\n');
    write(root, `${base}/TESTS.md`, '# Original tests\n\n| Check | Gate | Status | Evidence | Unknown Column |\n|---|---|---|---|---|\n| Historical check | unknown | Pending | missing-reference | Retained text |\n');
    write(root, `${base}/extension/raw.bin`, Buffer.from([0, 255, 13, 10, 42]));
  }
  write(root, 'docs/TASK_BOARD.md', '# Board\n\n| ID | Title | Status | Capsule | Notes |\n|---|---|---|---|---|\n| T-0001 | Historical | Done | tasks/T-0001-historical | Exact note |\n');
  const captured = captureLegacySources(root);
  const input = projectLegacyImport(captured, 'project:history');
  const dbPath = path.join(root, '.hadara/store/development/history.sqlite3');
  const identity = createMigratedOperationalStore(dbPath, input);
  const store = connect(dbPath, identity);
  return { root, captured, input, dbPath, identity, store };
}
function connect(filename: string, identity: OperationalStoreIdentity): OperationalCapsuleStore { const store = openOperationalSqliteStore(filename, { expectedProjectId: identity.projectId, expectedStoreId: identity.storeId, expectedGeneration: identity.generation, readOnly: false }); stores.push(store); return store; }
function context(identity: OperationalStoreIdentity): OperationalMutationContext { const id = `op:${++serial}`; return { projectId: identity.projectId, storeId: identity.storeId, storeGeneration: identity.generation, actorId: 'recorder', workspaceId: 'workspace', operationId: id, requestKey: id }; }
const argvHash = sha256('node\0check.js');
function subject(seed = 'source'): ValidationSubjectSnapshot { return { state: 'available', kind: 'git-worktree-input-manifest', policy: VALIDATION_OPERATIONAL_SOURCE_POLICY, manifestHash: sha256(seed), fileCount: 1, headCommit: null, scope: validationSourceScopeForPolicy(VALIDATION_OPERATIONAL_SOURCE_POLICY) }; }
function content(): OperationalCapsuleContent { return { title: 'Explicitly resumed work', goalMarkdown: 'Perform current work.', scopeMarkdown: 'Verify current source.', planMarkdown: 'Run the declared check.', notesMarkdown: '',
  acceptance: [{ id: 'AC-1', criterion: 'The new check passes.', origin: 'original', required: true, deferrable: false, status: 'Pending', rawStatus: 'Pending', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] }],
  validationChecks: [{ id: 'check', label: 'Current check', required: true, argvHash, requiredProvenance: 'executed', evidenceRefs: [] }], risks: [],
  handoff: [{ id: 'done', phase: 'pre-close', action: 'Completed current work.', disposition: 'terminal', createTaskAllowed: false, reason: 'No remaining work.', requiredReading: [], resolutionRefs: [] }] }; }
function execution(intent: OperationalValidationIntent): ValidationAttemptMetadata { return { schemaVersion: 'hadara.validation.attempt.v1', id: intent.id, check: intent.checkLabel, checkKey: sha256(intent.checkLabel).slice(7, 23), observedAt: intent.startedAt, completedAt: new Date(Date.parse(intent.startedAt) + 1).toISOString(), argvHash: intent.argvHash,
  provenance: { kind: 'executed', executor: 'node-child-process', recorder: { nodeVersion: process.versions.node, platform: process.platform, arch: process.arch }, environment: 'inherited-not-captured' },
  execution: { exitCode: 0, signal: null, timedOut: false, durationMs: 1, stdoutHash: sha256(''), stderrHash: sha256(''), commandStarted: true, failureKind: 'none', failureClass: 'none' }, subject: { state: 'stable', before: subject(), after: subject() } }; }

describe('schema-4 imported history and native adoption', () => {
  it('retains original bytes, IDs, sidecars, failed/invalid rows and blockers without manufacturing a native proof', () => {
    const f = fixture();
    expect(f.identity.schemaVersion).toBe(4);
    expect(captureLegacySources(f.root).inventoryDigest).toBe(f.captured.inventoryDigest);
    const read = f.store.readSnapshot({ kind: 'task', taskId: 'T-0001' });
    expect(read.snapshot).toBeUndefined();
    expect(read.historical).toMatchObject({ identity: { id: f.input.capsules[0].taskId, alias: 'T-0001' }, lifecycle: { recordedStatus: 'Done' }, contentRevision: { revision: 1 }, importedHistory: { historicalProof: 'not-reverified' } });
    expect(read.historical!.authored.planMarkdown).toContain('Original ordering.');
    expect(read.historical!.evidence.some((record) => record.outcome === 'failed')).toBe(true);
    expect(read.historical!.importedHistory.unresolvedReferences.some((ref) => ref.reason === 'EVIDENCE_ROW_INVALID' && !ref.resolved)).toBe(true);
    expect(f.store.inspect().counts).toMatchObject({ tasks: 1, revisions: 1, evidence: 2, proofs: 0, operations: 0 });
    const db = new DatabaseSync(f.dbPath, { readOnly: true });
    try { expect(validateStoredLegacyHistory(db, f.identity.projectId)).toEqual(f.input); } finally { db.close(); }
    expect(() => f.store.mutate({ kind: 'capsule.create', alias: 'T-0001', content: content() }, context(f.identity))).toThrow(expect.objectContaining({ code: 'TASK_ALIAS_CONFLICT' }));
    expect(f.store.mutate({ kind: 'capsule.create', content: content() }, context(f.identity)).receipt.alias).toBe('T-0002');
  });

  it('backs up/restores full history in schema4 with a new generation and no dependency on original capsule files', () => {
    const f = fixture(); const backup = path.join(f.root, 'backup'); const restored = path.join(f.root, 'restored.sqlite3');
    const before = readOperationalTransfer(f.dbPath, { expectedProjectId: f.identity.projectId });
    createOperationalBackupSnapshot(f.dbPath, backup, { expectedProjectId: f.identity.projectId });
    expect(inspectOperationalBackupSnapshot(backup, { expectedProjectId: f.identity.projectId }).snapshot.logicalDigest).toBe(before.logicalDigest);
    fs.rmSync(path.join(f.root, 'tasks'), { recursive: true });
    const result = restoreOperationalBackupSnapshot(backup, restored, { expectedProjectId: f.identity.projectId, actorId: 'restore', workspaceId: 'destination' });
    expect(result.store).toMatchObject({ schemaVersion: 4, storeId: f.identity.storeId });
    expect(result.store.generation).not.toBe(f.identity.generation);
    expect(connect(restored, result.store).readSnapshot({ kind: 'task', taskId: 'T-0001' }).historical!.authored).toEqual(f.input.capsules[0].snapshot.authored);
    const after = readOperationalTransfer(restored, { expectedProjectId: f.identity.projectId });
    expect(after.tables.legacy_sources).toEqual(before.tables.legacy_sources);
    expect(after.tables.legacy_evidence).toEqual(before.tables.legacy_evidence);
  });

  it('adopts revision2 explicitly, keeps blockers until evidence-bound resolution and rejects stale source resolution', () => {
    const f = fixture(); const authored = content(); const adopt = context(f.identity);
    const adopted = f.store.mutate({ kind: 'capsule.adopt-legacy', taskId: 'T-0001', expectedRevision: 1, content: authored }, adopt);
    expect(adopted.receipt).toMatchObject({ taskId: f.input.capsules[0].taskId, alias: 'T-0001', revision: 2 });
    expect(f.store.mutate({ kind: 'capsule.adopt-legacy', taskId: 'T-0001', expectedRevision: 1, content: authored }, adopt).replayed).toBe(true);
    const begun = f.store.beginValidation({ kind: 'validation.begin', taskId: 'T-0001', expectedRevision: 2, checkId: 'check' }, context(f.identity), { argvHash, timeoutMs: 1000, sourcePolicy: VALIDATION_OPERATIONAL_SOURCE_POLICY });
    const result = f.store.recordValidation({ attemptId: begun.intent.id, status: 'Passed', summary: 'Current check passed.', visibility: 'public', validation: execution(begun.intent) }, context(f.identity));
    authored.acceptance[0] = { ...authored.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [result.receipt.evidenceId!] };
    authored.validationChecks[0].evidenceRefs = [result.receipt.evidenceId!];
    f.store.mutate({ kind: 'capsule.update', taskId: 'T-0001', expectedRevision: 2, content: authored }, context(f.identity));
    expect(() => f.store.mutate({ kind: 'capsule.close', taskId: 'T-0001', expectedRevision: 3 }, context(f.identity), { currentSubject: subject() })).toThrow(expect.objectContaining({ code: 'CAPSULE_CLOSE_BLOCKED' }));
    const refs = f.store.readSnapshot({ kind: 'task', taskId: 'T-0001', currentSubject: subject() }).snapshot!.importedHistory!.unresolvedReferences.map((ref) => ref.id);
    const resolution = { kind: 'capsule.resolve-legacy' as const, taskId: 'T-0001', expectedRevision: 3, referenceIds: refs, reason: 'Explicitly replaced missing legacy verification with the new current-source check.', evidenceRefs: [result.receipt.evidenceId!] };
    expect(() => f.store.mutate(resolution, context(f.identity), { currentSubject: subject('changed') })).toThrow(expect.objectContaining({ code: 'IMPORT_RESOLUTION_EVIDENCE_INVALID' }));
    f.store.mutate(resolution, context(f.identity), { currentSubject: subject() });
    expect(f.store.readSnapshot({ kind: 'task', taskId: 'T-0001', currentSubject: subject('changed') }).snapshot!.importedHistory!.unresolvedReferences.every((ref) => !ref.resolved)).toBe(true);
    expect(() => f.store.mutate({ kind: 'capsule.close', taskId: 'T-0001', expectedRevision: 4 }, context(f.identity), { currentSubject: subject(), expectedCloseBasisDigest: sha256('another reviewed basis') })).toThrow(expect.objectContaining({ code: 'CLOSE_PLAN_STALE' }));
    const closed = f.store.mutate({ kind: 'capsule.close', taskId: 'T-0001', expectedRevision: 4 }, context(f.identity), { currentSubject: subject() });
    expect(closed.receipt.revision).toBe(5);
    expect(f.store.readSnapshot({ kind: 'task', taskId: 'T-0001', currentSubject: subject() })).toMatchObject({ snapshot: { proofApplicability: 'current' }, historical: { importedHistory: { historicalProof: 'not-reverified' } } });
    expect(() => readOperationalTransfer(f.dbPath, { expectedProjectId: f.identity.projectId })).not.toThrow();
  });

  it('requires explicit full legacy provenance scope and rejects forged raw bytes', () => {
    const f = fixture(true); const snapshot = readOperationalTransfer(f.dbPath, { expectedProjectId: f.identity.projectId });
    expect(() => selectOperationalTransfer(snapshot, ['T-0001'])).toThrow(expect.objectContaining({ code: 'STORE_BUNDLE_SCOPE_INCOMPLETE' }));
    expect(selectOperationalTransfer(snapshot, ['T-0001', 'T-0002']).counts.tasks).toBe(2);
    const forged = structuredClone(snapshot); forged.tables.legacy_sources[0].bytes_base64 = Buffer.from('forged').toString('base64');
    expect(() => validateOperationalTransferData(forged)).toThrow(expect.objectContaining({ code: 'STORE_LEGACY_HISTORY_INVALID' }));
  });

  it('exchanges public selected history without raw bytes and private complete history with exact restore/import closure', () => {
    const f = fixture(true);
    execFileSync('git', ['init', '--quiet', f.root]); write(f.root, '.gitignore', '.hadara/store/\n.hadara/local/\n');
    const selection = { dbPath: '.hadara/store/development/history.sqlite3', projectId: f.identity.projectId };
    const publicReport = exportOperationalBundleReport(f.root, { ...selection, taskIds: ['T-0001'], output: '.hadara/exports/history-report' });
    expect(publicReport.ok, JSON.stringify(publicReport.issues)).toBe(true);
    expect(publicReport.manifest).toMatchObject({ completeness: 'report-only', tasks: [{ alias: 'T-0001', revision: 1 }] });
    const publicRows = fs.readFileSync(path.join(f.root, '.hadara/exports/history-report/records.jsonl'), 'utf8');
    expect(publicRows).toContain('historical-report'); expect(publicRows).not.toContain('bytes_base64'); expect(publicRows).not.toContain('T-0002');
    expect(inspectOperationalBundleReport(f.root, { bundlePath: '.hadara/exports/history-report', projectId: f.identity.projectId }).ok).toBe(true);
    const privateReport = exportOperationalBundleReport(f.root, { ...selection, taskIds: ['T-0001', 'T-0002'], includePrivate: true, output: '.hadara/local/exchange/history-complete' });
    expect(privateReport.ok, JSON.stringify(privateReport.issues)).toBe(true);
    const loaded = loadOperationalBundle(f.root, '.hadara/local/exchange/history-complete', f.identity.projectId, privateReport.manifest!.bundleDigest);
    expect(loaded.snapshot!.tables.legacy_evidence).toHaveLength(4);
    const backup = path.join(f.root, 'backup'); createOperationalBackupSnapshot(f.dbPath, backup, { expectedProjectId: f.identity.projectId });
    const restoredPath = path.join(f.root, 'restored.sqlite3');
    const restored = restoreOperationalBackupSnapshot(backup, restoredPath, { expectedProjectId: f.identity.projectId, actorId: 'restore', workspaceId: 'destination' });
    const request = { context: context(restored.store), bundleDigest: privateReport.manifest!.bundleDigest, expectedCommitSequence: 0, requestDigest: operationalDigest('same immutable history'), snapshot: loaded.snapshot! };
    const imported = importOperationalTransfer(restoredPath, { expectedProjectId: f.identity.projectId }, request);
    expect(imported.receipt.tasks.map((task) => task.alias).sort()).toEqual(['T-0001', 'T-0002']);
    expect(importOperationalTransfer(restoredPath, { expectedProjectId: f.identity.projectId }, request).replayed).toBe(true);
  });

  it('imports forward adopted native work without reclassifying its historical origin', () => {
    const f = fixture(); const backup = path.join(f.root, 'backup'); createOperationalBackupSnapshot(f.dbPath, backup, { expectedProjectId: f.identity.projectId });
    const restoredPath = path.join(f.root, 'restored.sqlite3');
    const restored = restoreOperationalBackupSnapshot(backup, restoredPath, { expectedProjectId: f.identity.projectId, actorId: 'restore', workspaceId: 'destination' });
    f.store.mutate({ kind: 'capsule.adopt-legacy', taskId: 'T-0001', expectedRevision: 1, content: content() }, context(f.identity));
    const transfer = selectOperationalTransfer(readOperationalTransfer(f.dbPath, { expectedProjectId: f.identity.projectId }), ['T-0001']);
    importOperationalTransfer(restoredPath, { expectedProjectId: f.identity.projectId }, { context: context(restored.store), bundleDigest: operationalDigest('adopted'), expectedCommitSequence: 0, requestDigest: operationalDigest('adopted request'), snapshot: transfer });
    const observed = connect(restoredPath, restored.store).readSnapshot({ kind: 'task', taskId: 'T-0001' });
    expect(observed.snapshot).toMatchObject({ contentRevision: { revision: 2 }, lifecycle: { recordedStatus: 'In Progress' }, importedHistory: { historicalProof: 'not-reverified' } });
    expect(observed.historical!.contentRevision.revision).toBe(1);
    expect(observed.snapshot!.evidence).toEqual([]);
  });

  it('journals a fully verified identity before publication and aborts creation or restore when that hook fails', () => {
    const f = fixture();
    const targets = ['fresh.sqlite3', 'migration.sqlite3'].map((filename) => path.join(f.root, filename));
    for (const [index, target] of targets.entries()) {
      let selected: OperationalStoreIdentity | undefined;
      const beforePublish = (identity: OperationalStoreIdentity) => {
        selected = identity;
        expect(fs.existsSync(target)).toBe(false);
        throw new Error('Journal is not durable.');
      };
      expect(() => index === 0
        ? createOperationalSqliteStore(target, { projectId: f.identity.projectId, schemaVersion: 4 }, { beforePublish })
        : createMigratedOperationalStore(target, f.input, { beforePublish })).toThrow();
      expect(selected).toMatchObject({ projectId: f.identity.projectId, schemaVersion: 4 });
      expect(fs.existsSync(target)).toBe(false);
    }
    const backup = path.join(f.root, 'backup');
    createOperationalBackupSnapshot(f.dbPath, backup, { expectedProjectId: f.identity.projectId });
    const target = path.join(f.root, 'restored.sqlite3');
    let selected: OperationalStoreIdentity | undefined;
    expect(() => restoreOperationalBackupSnapshot(backup, target, { expectedProjectId: f.identity.projectId, actorId: 'restore', workspaceId: 'destination',
      beforePublish(identity) { selected = identity; expect(fs.existsSync(target)).toBe(false); throw new Error('Journal is not durable.'); } })).toThrow();
    expect(selected).toMatchObject({ storeId: f.identity.storeId, schemaVersion: 4 });
    expect(selected!.generation).not.toBe(f.identity.generation);
    expect(fs.existsSync(target)).toBe(false);
  });

  it('validates real historical and adopted public reports without admitting private bytes or native proof claims', () => {
    const f = fixture(false, 'Original unknown state');
    const selection = { dbPath: '.hadara/store/development/history.sqlite3', projectId: f.identity.projectId, taskId: 'T-0001' };
    const historical = readOperationalReadModel(f.root, selection);
    const advanced = readOperationalStoreReport(f.root, selection);
    expect(historical.ok, JSON.stringify(historical.issues)).toBe(true);
    expect(historical.historical!.lifecycle.recordedStatus).toBe(null);
    expect(historical.historical!.authored.validation[0].cells['Unknown Column']).toBe('Retained text');
    f.store.mutate({ kind: 'capsule.adopt-legacy', taskId: 'T-0001', expectedRevision: 1, content: content() }, context(f.identity));
    const adopted = readOperationalReadModel(f.root, selection);
    const advancedAdopted = readOperationalStoreReport(f.root, selection);
    const cases: Array<{ name: string; schemaId: string; valid: boolean; value: unknown }> = [
      { name: 'historical shared read', schemaId: historical.schemaVersion, valid: true, value: historical },
      { name: 'historical advanced read', schemaId: advanced.schemaVersion, valid: true, value: advanced },
      { name: 'adopted shared read with retained history', schemaId: adopted.schemaVersion, valid: true, value: adopted },
      { name: 'adopted advanced read with retained history', schemaId: advancedAdopted.schemaVersion, valid: true, value: advancedAdopted }
    ];
    for (const attack of ['current-proof', 'raw-source', 'private-evidence', 'native-content', 'nontext-cell', 'unknown-resolution-field']) {
      const value = structuredClone(historical) as any;
      if (attack === 'current-proof') value.historical.derived.proof.assessment = 'current';
      if (attack === 'raw-source') value.historical.rawSourceBytes = 'private originals';
      if (attack === 'private-evidence') value.historical.evidence[0].visibility = 'private';
      if (attack === 'native-content') value.historical.content = content();
      if (attack === 'nontext-cell') value.historical.authored.validation[0].cells['Unknown Column'] = 42;
      if (attack === 'unknown-resolution-field') value.historical.importedHistory.unresolvedReferences[0].physicalLine = 1;
      cases.push({ name: attack, schemaId: value.schemaVersion, valid: false, value });
    }
    const longOriginal = structuredClone(historical);
    longOriginal.historical!.authored.planMarkdown = '🦊'.repeat(65537);
    cases.push({ name: 'preserved original text does not inherit native authoring bounds', schemaId: longOriginal.schemaVersion, valid: true, value: longOriginal });
    for (const item of cases) expect(validateSchema(item.schemaId, item.value).ok, item.name + ': ' + JSON.stringify(validateSchema(item.schemaId, item.value).issues)).toBe(item.valid);
    // An explicit local verification run can pass these exact reports to an independent JSON Schema implementation.
    if (process.env.HADARA_HISTORY_SCHEMA_CASES) fs.writeFileSync(process.env.HADARA_HISTORY_SCHEMA_CASES, JSON.stringify(cases));
  });

  it('retains exact native and import receipts when authority gate release fails after durable commit or replay', () => {
    const f = fixture(); const backup = path.join(f.root, 'backup');
    createOperationalBackupSnapshot(f.dbPath, backup, { expectedProjectId: f.identity.projectId });
    const destination = path.join(f.root, 'destination.sqlite3');
    const restored = restoreOperationalBackupSnapshot(backup, destination, { expectedProjectId: f.identity.projectId, actorId: 'restore', workspaceId: 'destination' });
    const request = context(f.identity);
    const command = { kind: 'capsule.adopt-legacy' as const, taskId: 'T-0001', expectedRevision: 1, content: content() };
    let failRelease = true;
    const guarded = openOperationalSqliteStore(f.dbPath, { expectedProjectId: f.identity.projectId, readOnly: false,
      acquireWriteAuthority: () => () => {
        const db = new DatabaseSync(f.dbPath, { readOnly: true });
        let committed: boolean;
        try { committed = !!db.prepare('SELECT 1 FROM operations WHERE operation_id=?').get(request.operationId); } finally { db.close(); }
        if (committed && failRelease) { failRelease = false; throw new Error('Gate release failed after commit.'); }
      } });
    stores.push(guarded);
    let committedReceipt: unknown;
    try { guarded.mutate(command, request); throw new Error('Expected completion warning.'); }
    catch (error) {
      expect(error).toMatchObject({ committed: true, code: 'STORE_COMMITTED_WITH_WARNING', receipt: { operationId: request.operationId, revision: 2 } });
      committedReceipt = (error as { receipt: unknown }).receipt;
    }
    expect(guarded.mutate(command, request)).toEqual({ replayed: true, receipt: committedReceipt });
    failRelease = true;
    expect(() => guarded.mutate(command, request)).toThrow(expect.objectContaining({ committed: true, receipt: committedReceipt }));
    expect(f.store.inspect().counts.operations).toBe(1);

    const snapshot = selectOperationalTransfer(readOperationalTransfer(f.dbPath, { expectedProjectId: f.identity.projectId }), ['T-0001']);
    const transfer = { context: context(restored.store), bundleDigest: operationalDigest('release failure bundle'), expectedCommitSequence: 0, requestDigest: operationalDigest('release failure import'), snapshot };
    let failImportRelease = true;
    const options = { expectedProjectId: f.identity.projectId, acquireWriteAuthority: () => () => {
      if (failImportRelease) { failImportRelease = false; throw new Error('Gate release failed after import commit.'); }
    } };
    let importReceipt: unknown;
    try { importOperationalTransfer(destination, options, transfer); throw new Error('Expected import completion warning.'); }
    catch (error) {
      expect(error).toMatchObject({ committed: true, code: 'STORE_IMPORT_COMMITTED_WITH_WARNING', receipt: { importId: transfer.context.operationId } });
      importReceipt = (error as { receipt: unknown }).receipt;
    }
    expect(importOperationalTransfer(destination, options, transfer)).toEqual({ replayed: true, receipt: importReceipt });
    failImportRelease = true;
    expect(() => importOperationalTransfer(destination, options, transfer)).toThrow(expect.objectContaining({ committed: true, receipt: importReceipt }));
  });
});
