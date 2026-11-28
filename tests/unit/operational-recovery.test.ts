import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VALIDATION_OPERATIONAL_SOURCE_POLICY, validationSourceScopeForPolicy, type ValidationAttemptMetadata, type ValidationSubjectSnapshot } from '../../src/evidence/validation-attempt';
import { createOperationalBackupReport, inspectOperationalBackupReport, restoreOperationalBackupReport } from '../../src/services/operational-recovery';
import { createOperationalStoreReport } from '../../src/services/operational-store';
import { canonicalOperationalJson, type OperationalCapsuleContent } from '../../src/storage/operational-domain';
import { createOperationalBackupSnapshot, inspectOperationalBackupSnapshot, restoreOperationalBackupSnapshot, OperationalRecoveryPublicationError } from '../../src/storage/sqlite-operational-recovery';
import { operationalImmutableTriggers, OPERATIONAL_SQLITE_SCHEMA_V2 } from '../../src/storage/sqlite-operational-schema';
import { createOperationalSqliteStore, openOperationalSqliteStore } from '../../src/storage/sqlite-operational-store';
import type { OperationalCapsuleStore, OperationalMutationContext, OperationalStoreIdentity, OperationalValidationIntent } from '../../src/storage/sqlite-operational-types';
import { configureSqlite, sha256 } from '../../src/storage/sqlite-runtime';
import * as runtime from '../../src/storage/sqlite-runtime';
import { SQLITE_STORE_APPLICATION_ID } from '../../src/storage/sqlite-schema';

const roots: string[] = [];
const stores: OperationalCapsuleStore[] = [];
const projectId = 'project:recovery';
const argvHash = sha256('node\0check.js');
const selectedDb = '.hadara/store/development/source.sqlite3';
const backupPath = '.hadara/backups/complete';
let serial = 0;

afterEach(() => {
  vi.restoreAllMocks();
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function rootDirectory(): string { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-recovery-')); roots.push(root); return root; }
function connect(filename: string, identity: OperationalStoreIdentity): OperationalCapsuleStore {
  const store = openOperationalSqliteStore(filename, { expectedProjectId: projectId, expectedStoreId: identity.storeId, expectedGeneration: identity.generation, readOnly: false });
  stores.push(store); return store;
}
function context(identity: OperationalStoreIdentity, extra: Partial<OperationalMutationContext> = {}): OperationalMutationContext {
  const key = `recovery-${++serial}`;
  return { projectId, storeId: identity.storeId, storeGeneration: identity.generation, actorId: 'recorder', workspaceId: 'source-workspace', runId: 'source-run', operationId: key, requestKey: key, ...extra };
}
function subject(): ValidationSubjectSnapshot {
  return { state: 'available', kind: 'git-worktree-input-manifest', policy: VALIDATION_OPERATIONAL_SOURCE_POLICY, manifestHash: sha256('source retained independently'), fileCount: 1, headCommit: null, scope: validationSourceScopeForPolicy(VALIDATION_OPERATIONAL_SOURCE_POLICY) };
}
function content(): OperationalCapsuleContent {
  return { title: 'Recoverable capsule', goalMarkdown: 'Continue work from a verified backup.', scopeMarkdown: 'Independent history and generation.', planMarkdown: 'Verify, restore, and resume.', notesMarkdown: '',
    acceptance: [{ id: 'AC-1', criterion: 'The check passes.', origin: 'original', required: true, deferrable: false, status: 'Pending', rawStatus: 'Pending', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] }],
    validationChecks: [{ id: 'check:unit', label: 'Unit validation', required: true, argvHash, requiredProvenance: 'executed', evidenceRefs: [] }], risks: [],
    handoff: [{ id: 'handoff:terminal', phase: 'pre-close', action: 'The required work is complete.', disposition: 'terminal', createTaskAllowed: false, reason: 'No remaining pre-close work.', requiredReading: [], resolutionRefs: [] }] };
}
function execution(intent: OperationalValidationIntent): ValidationAttemptMetadata {
  return { schemaVersion: 'hadara.validation.attempt.v1', id: intent.id, check: intent.checkLabel, checkKey: sha256(intent.checkLabel).slice(7, 23), observedAt: intent.startedAt, completedAt: new Date(Date.parse(intent.startedAt) + 1).toISOString(), argvHash: intent.argvHash,
    provenance: { kind: 'executed', executor: 'node-child-process', recorder: { nodeVersion: process.versions.node, platform: process.platform, arch: process.arch }, environment: 'inherited-not-captured' },
    execution: { exitCode: 0, signal: null, timedOut: false, durationMs: 1, stdoutHash: sha256(''), stderrHash: sha256(''), commandStarted: true, failureKind: 'none', failureClass: 'none' },
    subject: { state: 'stable', before: subject(), after: subject() } };
}
function begin(store: OperationalCapsuleStore, identity: OperationalStoreIdentity, taskId: string, revision = 1) {
  const command = { kind: 'validation.begin' as const, taskId, expectedRevision: revision, checkId: 'check:unit' };
  const input = { argvHash, timeoutMs: 5000, sourcePolicy: VALIDATION_OPERATIONAL_SOURCE_POLICY };
  const ctx = context(identity); return { command, input, context: ctx, ...store.beginValidation(command, ctx, input) };
}
function resultInput(intent: OperationalValidationIntent) {
  return { attemptId: intent.id, status: 'Passed' as const, summary: 'The restored check passed.', visibility: 'public' as const, validation: execution(intent),
    attachments: [{ text: 'check passed\n', visibility: 'public' as const, artifactType: 'test-log' as const }] };
}
function fixture(version: 2 | 3 = 3) {
  const root = rootDirectory(); const filename = path.join(root, 'source.sqlite3');
  let identity: OperationalStoreIdentity;
  if (version === 3) identity = createOperationalSqliteStore(filename, { projectId });
  else {
    identity = { projectId, storeId: crypto.randomUUID(), generation: crypto.randomUUID(), schemaVersion: 2, minReaderVersion: 2, minWriterVersion: 2, createdAt: new Date().toISOString() };
    const db = new DatabaseSync(filename);
    try {
      configureSqlite(db, 'import'); db.exec(`PRAGMA application_id=${SQLITE_STORE_APPLICATION_ID}; PRAGMA user_version=2;`);
      db.exec(OPERATIONAL_SQLITE_SCHEMA_V2);
      db.prepare('INSERT INTO store_meta VALUES (1, ?, ?, ?, 2, 2, 2, ?, ?, 0, 1)').run(projectId, identity.storeId, identity.generation, 'development-only', identity.createdAt);
      db.exec(operationalImmutableTriggers(2));
    } finally { db.close(); }
  }
  const store = connect(filename, identity); const authored = content(); const ctx = context(identity);
  const command = { kind: 'capsule.create' as const, content: authored }; const created = store.mutate(command, ctx);
  const privateEvidence = store.mutate({ kind: 'evidence.append', taskId: created.receipt.taskId,
    evidence: { category: 'note', outcome: 'recorded', visibility: 'private', summary: 'Private recovery note.', attachments: [{ text: 'private recovery fixture bytes', visibility: 'private', artifactType: 'note' }] } }, context(identity));
  return { root, filename, identity, store, authored, taskId: created.receipt.taskId, created, createContext: ctx, createCommand: command, privateEvidence,
    backup: path.join(root, 'backup'), restored: path.join(root, 'restored.sqlite3') };
}
function git(root: string, args: string[]): string {
  const env = { ...process.env }; for (const key of Object.keys(env)) if (key.toUpperCase().startsWith('GIT_')) delete env[key];
  return execFileSync('git', ['-C', root, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
function serviceFixture() {
  const root = rootDirectory(); git(root, ['init', '--quiet']); fs.writeFileSync(path.join(root, 'source.txt'), 'Independent source.\n');
  const created = createOperationalStoreReport(root, { dbPath: selectedDb, projectId }); expect(created.ok, JSON.stringify(created.issues)).toBe(true);
  const store = connect(path.join(root, selectedDb), created.store!);
  store.mutate({ kind: 'capsule.create', content: content() }, context(created.store!));
  return { root, identity: created.store!, store };
}
function backupService(root: string, output = backupPath) { return createOperationalBackupReport(root, { dbPath: selectedDb, projectId, output, includePrivate: true }); }
function restoreOptions() { return { expectedProjectId: projectId, actorId: 'restorer', workspaceId: 'restored-workspace' }; }
function rewriteManifestDatabaseHash(directory: string): void {
  const filename = path.join(directory, 'manifest.json'); const manifest = JSON.parse(fs.readFileSync(filename, 'utf8'));
  const bytes = fs.readFileSync(path.join(directory, 'store.sqlite3')); manifest.snapshot.sha256 = sha256(bytes); manifest.snapshot.byteLength = bytes.length;
  fs.writeFileSync(filename, JSON.stringify(JSON.parse(canonicalOperationalJson(manifest)), null, 2) + '\n');
}

describe('consistent sealed operational backups', () => {
  it('takes a committed snapshot while another process holds an uncommitted writer transaction', async () => {
    const f = fixture(); const waiting = path.join(f.root, 'before-commit'); const release = path.join(f.root, 'release-commit');
    const module = path.resolve('src/storage/sqlite-operational-store.ts');
    const script = `const fs=require('node:fs'); const {DatabaseSync}=require('node:sqlite'); const {openOperationalSqliteStore}=require(${JSON.stringify(module)}); const original=DatabaseSync.prototype.exec; DatabaseSync.prototype.exec=function(sql){if(sql==='COMMIT'){fs.writeFileSync(process.argv[2],'ready');const start=Date.now();while(!fs.existsSync(process.argv[3])){if(Date.now()-start>10000)throw new Error('parent release timed out');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10);}}return original.call(this,sql);}; const store=openOperationalSqliteStore(process.argv[1],{expectedProjectId:${JSON.stringify(projectId)},readOnly:false});store.mutate({kind:'capsule.create',content:${JSON.stringify(content())}},${JSON.stringify(context(f.identity))});store.close();`;
    const child = spawn(process.execPath, ['--import', 'tsx', '-e', script, f.filename, waiting, release], { cwd: path.resolve('.'), stdio: ['ignore', 'ignore', 'pipe'] });
    let diagnostic = ''; child.stderr.on('data', (data) => { diagnostic += String(data); });
    const ended = new Promise<number | null>((resolve, reject) => { child.once('exit', resolve); child.once('error', reject); });
    try {
      const deadline = Date.now() + 10000;
      while (!fs.existsSync(waiting) && Date.now() < deadline && child.exitCode === null) await new Promise((resolve) => setTimeout(resolve, 10));
      expect(fs.existsSync(waiting), diagnostic).toBe(true);
      const report = createOperationalBackupSnapshot(f.filename, f.backup, { expectedProjectId: projectId });
      expect(report.manifest.snapshot.counts.tasks).toBe(1);
      fs.writeFileSync(release, 'continue'); expect(await ended, diagnostic).toBe(0);
      expect(f.store.inspect().counts.tasks).toBe(2);
      expect(inspectOperationalBackupSnapshot(f.backup, { expectedProjectId: projectId }).snapshot.counts.tasks).toBe(1);
    } finally { if (child.exitCode === null) child.kill('SIGKILL'); }
  }, 20000);

  it('captures committed WAL state and private object closure without changing source facts or requiring capsule files', () => {
    const f = fixture(); const attempt = begin(f.store, f.identity, f.taskId);
    const before = f.store.inspect(); expect(fs.statSync(`${f.filename}-wal`).size).toBeGreaterThan(0);
    const result = createOperationalBackupSnapshot(f.filename, f.backup, { expectedProjectId: projectId });
    expect(result).toMatchObject({ complete: true, manifest: { completeness: 'restorable', visibility: 'including-private', origin: f.identity, snapshot: { counts: before.counts, commitSequence: before.commitSequence } } });
    expect(f.store.inspect()).toEqual(before);
    const bytes = fs.readFileSync(path.join(f.backup, 'store.sqlite3'));
    expect([...bytes.subarray(18, 20)]).toEqual([1, 1]);
    const verified = inspectOperationalBackupSnapshot(f.backup, { expectedProjectId: projectId });
    expect(verified.snapshot.objects.some((object) => Buffer.from(object.bytes).toString('utf8') === 'private recovery fixture bytes')).toBe(true);
    expect(verified.snapshot.tables.validation_intents[0].attempt_id).toBe(attempt.intent.id);
    expect(fs.readdirSync(f.backup).sort()).toEqual(['manifest.json', 'store.sqlite3']);
    expect(fs.readFileSync(path.join(f.backup, 'store.sqlite3'))).toEqual(bytes);
    if (process.platform !== 'win32') expect(fs.statSync(path.join(f.backup, 'store.sqlite3')).mode & 0o777).toBe(0o600);
    expect(fs.existsSync(path.join(f.root, 'tasks'))).toBe(false);
  });

  it('preserves existing complete and incomplete targets and rejects unsafe directory paths', () => {
    const f = fixture(); createOperationalBackupSnapshot(f.filename, f.backup, { expectedProjectId: projectId });
    const before = fs.readFileSync(path.join(f.backup, 'manifest.json'));
    expect(() => createOperationalBackupSnapshot(f.filename, f.backup, { expectedProjectId: projectId })).toThrow(expect.objectContaining({ code: 'BACKUP_TARGET_EXISTS' }));
    expect(fs.readFileSync(path.join(f.backup, 'manifest.json'))).toEqual(before);
    const incomplete = path.join(f.root, 'incomplete'); fs.mkdirSync(incomplete);
    expect(() => createOperationalBackupSnapshot(f.filename, incomplete, { expectedProjectId: projectId })).toThrow(expect.objectContaining({ code: 'BACKUP_TARGET_EXISTS' }));
    expect(() => inspectOperationalBackupSnapshot(incomplete, { expectedProjectId: projectId })).toThrow(expect.objectContaining({ code: 'BACKUP_INCOMPLETE' }));
    const link = path.join(f.root, 'linked'); fs.symlinkSync(f.backup, link, process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => inspectOperationalBackupSnapshot(link, { expectedProjectId: projectId })).toThrow(expect.objectContaining({ code: 'BACKUP_PATH_UNSAFE' }));
  });

  it.each(['missing-object', 'bad-object', 'extra-schema', 'newer-header', 'changed-manifest'] as const)('rejects %s even when outer database hashes are recomputed and never creates a restore target', (kind) => {
    const f = fixture(); createOperationalBackupSnapshot(f.filename, f.backup, { expectedProjectId: projectId });
    const filename = path.join(f.backup, 'store.sqlite3');
    if (kind === 'changed-manifest') {
      const manifest = JSON.parse(fs.readFileSync(path.join(f.backup, 'manifest.json'), 'utf8')); manifest.origin.projectId = 'different-project';
      fs.writeFileSync(path.join(f.backup, 'manifest.json'), JSON.stringify(JSON.parse(canonicalOperationalJson(manifest)), null, 2) + '\n');
    } else {
      const raw = new DatabaseSync(filename, { enableForeignKeyConstraints: false });
      try {
        if (kind === 'missing-object') { raw.exec('DROP TRIGGER evidence_objects_no_delete; DELETE FROM evidence_objects;'); raw.exec(operationalImmutableTriggers(3).match(/CREATE TRIGGER evidence_objects_no_delete[^;]*; END;/)![0]); }
        if (kind === 'bad-object') { raw.exec('DROP TRIGGER evidence_objects_no_update;'); raw.prepare('UPDATE evidence_objects SET bytes=?, byte_length=?').run(Buffer.from('tampered'), 8); raw.exec(operationalImmutableTriggers(3).match(/CREATE TRIGGER evidence_objects_no_update[^;]*; END;/)![0]); }
        if (kind === 'extra-schema') raw.exec('CREATE TABLE injected (value TEXT)');
        if (kind === 'newer-header') raw.exec('PRAGMA user_version=99');
      } finally { raw.close(); }
      rewriteManifestDatabaseHash(f.backup);
    }
    expect(() => restoreOperationalBackupSnapshot(f.backup, f.restored, restoreOptions())).toThrow();
    expect(fs.existsSync(f.restored)).toBe(false);
    expect(f.store.inspect().counts).toMatchObject({ tasks: 1, objects: 1, operations: 2 });
  });
});

describe('independent restored generations', () => {
  it.each([2, 3] as const)('restores schema %i history, interrupts pending authority and resumes new execution and close', (version) => {
    const f = fixture(version); const pending = begin(f.store, f.identity, f.taskId);
    const sourceBefore = f.store.inspect(); createOperationalBackupSnapshot(f.filename, f.backup, { expectedProjectId: projectId });
    const result = restoreOperationalBackupSnapshot(f.backup, f.restored, restoreOptions());
    expect(result).toMatchObject({ origin: f.identity, store: { projectId, storeId: f.identity.storeId, schemaVersion: 3, minReaderVersion: 3, minWriterVersion: 3 }, generationChanged: true, runtimeAuthority: 'not-transferred', interruptedAttempts: 1, counts: { tasks: 1, revisions: 1, pendingAttempts: 0, attempts: 1, evidence: 2 } });
    expect(result.store.generation).not.toBe(f.identity.generation);
    const restored = connect(f.restored, result.store);
    expect(restored.hasCommittedRequest({ ...f.createContext, storeGeneration: result.store.generation })).toBe(false);
    const view = restored.readSnapshot({ kind: 'task', taskId: f.taskId, includePrivate: true }).snapshot!;
    expect(view.attempts).toMatchObject([{ id: pending.intent.id, state: 'interrupted' }]);
    expect(view.content).toEqual(f.authored); expect(view.evidence[0].id).toBe(f.privateEvidence.receipt.evidenceId);
    expect(() => restored.mutate(f.createCommand, f.createContext)).toThrow(expect.objectContaining({ code: 'STORE_GENERATION_MISMATCH' }));
    expect(() => restored.mutate(f.createCommand, { ...f.createContext, storeGeneration: result.store.generation })).toThrow(expect.objectContaining({ code: 'REQUEST_GENERATION_MISMATCH' }));
    expect(() => restored.beginValidation(pending.command, { ...pending.context, storeGeneration: result.store.generation }, pending.input)).toThrow(expect.objectContaining({ code: 'REQUEST_GENERATION_MISMATCH' }));
    expect(() => restored.recordValidation(resultInput(pending.intent), context(result.store))).toThrow(expect.objectContaining({ code: 'VALIDATION_GENERATION_MISMATCH' }));
    const fresh = begin(restored, result.store, f.taskId); expect(fresh.shouldExecute).toBe(true);
    const completed = restored.recordValidation(resultInput(fresh.intent), context(result.store));
    const authored = content(); authored.acceptance[0] = { ...authored.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [completed.receipt.evidenceId!] };
    authored.validationChecks[0].evidenceRefs = [completed.receipt.evidenceId!];
    restored.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: 1, content: authored }, context(result.store));
    const close = restored.mutate({ kind: 'capsule.close', taskId: f.taskId, expectedRevision: 2 }, context(result.store), { currentSubject: subject() });
    expect(restored.readSnapshot({ kind: 'task', taskId: f.taskId, includePrivate: true, currentSubject: subject() }).snapshot).toMatchObject({ lifecycle: { recordedStatus: 'Done' }, proofApplicability: 'current', proof: { id: close.receipt.proofId } });
    expect(f.store.inspect()).toEqual(sourceBefore);
    expect(f.store.beginValidation(pending.command, pending.context, pending.input)).toMatchObject({ shouldExecute: false, intent: { state: 'pending' } });
    expect(f.store.recordValidation(resultInput(pending.intent), context(f.identity)).receipt.evidenceId).toBeDefined();
    expect(restored.inspect().counts.proofs).toBe(1);
    const rebackup = path.join(f.root, 'restored-backup');
    expect(createOperationalBackupSnapshot(f.restored, rebackup, { expectedProjectId: projectId }).manifest.snapshot.counts.proofs).toBe(1);
    expect(inspectOperationalBackupSnapshot(rebackup, { expectedProjectId: projectId }).snapshot.tables.operations.some((row) => row.generation === f.identity.generation)).toBe(true);
  });

  it('preserves an existing close proof byte-for-byte and requires explicit reopen for further authorship', () => {
    const f = fixture(); const attempt = begin(f.store, f.identity, f.taskId);
    const passed = f.store.recordValidation(resultInput(attempt.intent), context(f.identity));
    f.authored.acceptance[0] = { ...f.authored.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [passed.receipt.evidenceId!] };
    f.authored.validationChecks[0].evidenceRefs = [passed.receipt.evidenceId!];
    f.store.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: 1, content: f.authored }, context(f.identity));
    f.store.mutate({ kind: 'capsule.close', taskId: f.taskId, expectedRevision: 2 }, context(f.identity), { currentSubject: subject() });
    const before = f.store.readSnapshot({ kind: 'task', taskId: f.taskId, includePrivate: true, currentSubject: subject() }).snapshot!;
    createOperationalBackupSnapshot(f.filename, f.backup, { expectedProjectId: projectId });
    const result = restoreOperationalBackupSnapshot(f.backup, f.restored, restoreOptions()); const restored = connect(f.restored, result.store);
    const after = restored.readSnapshot({ kind: 'task', taskId: f.taskId, includePrivate: true, currentSubject: subject() }).snapshot!;
    expect(after.proof).toEqual(before.proof); expect(after.evidence).toEqual(before.evidence); expect(after.contentRevision).toEqual(before.contentRevision);
    expect(after.proofApplicability).toBe('current'); expect(result.interruptedAttempts).toBe(0);
    expect(() => restored.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: 3, content: f.authored }, context(result.store))).toThrow(expect.objectContaining({ code: 'CAPSULE_NOT_EDITABLE' }));
    restored.mutate({ kind: 'capsule.reopen', taskId: f.taskId, expectedRevision: 3, reason: 'New follow-up work.' }, context(result.store));
    expect(restored.readSnapshot({ kind: 'task', taskId: f.taskId, currentSubject: subject() }).snapshot).toMatchObject({ lifecycle: { recordedStatus: 'In Progress' }, proofApplicability: 'stale' });
    const destinationBefore = fs.readFileSync(f.restored);
    expect(() => restoreOperationalBackupSnapshot(f.backup, f.restored, restoreOptions())).toThrow(expect.objectContaining({ code: 'STORE_ALREADY_EXISTS' }));
    expect(fs.readFileSync(f.restored)).toEqual(destinationBefore);
  });
});

describe('private recovery reports and honest publication failures', () => {
  it('requires explicit private scope and keeps source checkout separate while making an inspectable private backup', () => {
    const f = serviceFixture();
    expect(createOperationalBackupReport(f.root, { dbPath: selectedDb, projectId, output: backupPath, includePrivate: false })).toMatchObject({ ok: false, issues: [{ code: 'BACKUP_PRIVATE_SCOPE_REQUIRED' }] });
    expect(fs.existsSync(path.join(f.root, backupPath))).toBe(false);
    const report = backupService(f.root); expect(report.ok, JSON.stringify(report.issues)).toBe(true);
    expect(report).toMatchObject({ domainWrites: false, sourceDomainWrites: false, activationChanged: false, backup: { manifest: { sourceCompleteness: { checkout: false, dependencies: false, toolchain: false } } } });
    expect(JSON.stringify(report)).not.toContain(f.root);
    expect(git(f.root, ['check-ignore', '--', `${backupPath}/manifest.json`, `${backupPath}/store.sqlite3`]).trim().split('\n')).toHaveLength(2);
    const inspection = inspectOperationalBackupReport(f.root, { backup: backupPath, projectId }); expect(inspection).toMatchObject({ ok: true, readEffects: 'none', verified: { complete: true, manifestDigest: report.backup!.manifestDigest } });
    const restore = restoreOperationalBackupReport(f.root, { backup: backupPath, projectId, dbPath: '.hadara/store/development/restored.sqlite3', actorId: 'restorer', workspaceId: 'restore-workspace' });
    expect(restore.ok, JSON.stringify(restore.issues)).toBe(true); expect(restore.domainWrites).toBe(true);
    expect(fs.readFileSync(path.join(f.root, 'source.txt'), 'utf8')).toBe('Independent source.\n');
    for (const output of ['../escape', '.hadara/backups/../escape', '/tmp/external', '.hadara/backups/nested/child']) expect(backupService(f.root, output)).toMatchObject({ ok: false, issues: [{ code: 'BACKUP_PATH_INVALID' }] });
  });

  it('rejects tracked destinations before exposing private data', () => {
    const f = serviceFixture(); const directory = path.join(f.root, backupPath); fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, 'manifest.json'), 'tracked placeholder'); git(f.root, ['add', `${backupPath}/manifest.json`]);
    expect(backupService(f.root)).toMatchObject({ ok: false, issues: [{ code: 'PRIVATE_PATH_NOT_IGNORED' }] });
    expect(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8')).toBe('tracked placeholder');
    expect(fs.existsSync(path.join(directory, 'store.sqlite3'))).toBe(false);
  });

  it('cleans an ordinary prepublication failure and leaves original source facts unchanged', () => {
    const f = fixture(); const before = f.store.inspect(); const link = fs.linkSync;
    vi.spyOn(fs, 'linkSync').mockImplementation((source, destination) => {
      if (String(destination) === path.join(f.backup, 'manifest.json')) throw new Error('Injected completion failure');
      link(source, destination);
    });
    expect(() => createOperationalBackupSnapshot(f.filename, f.backup, { expectedProjectId: projectId })).toThrow();
    expect(fs.existsSync(f.backup)).toBe(false); expect(f.store.inspect()).toEqual(before);
  });

  it('retains completed backup identity when a final directory flush fails', () => {
    const f = serviceFixture(); const sync = runtime.syncOperationalDirectory;
    vi.spyOn(runtime, 'syncOperationalDirectory').mockImplementation((directory) => {
      if (directory === path.join(f.root, backupPath) && fs.existsSync(path.join(directory, 'manifest.json'))) throw new Error('Injected directory flush failure');
      return sync(directory);
    });
    const report = backupService(f.root);
    expect(report).toMatchObject({ ok: false, domainWrites: false, backup: { complete: true, directorySync: 'failed' }, issues: [{ code: 'RECOVERY_PUBLISHED_WITH_WARNING' }] });
    expect(inspectOperationalBackupSnapshot(path.join(f.root, backupPath), { expectedProjectId: projectId }).manifestDigest).toBe(report.backup!.manifestDigest);
  });

  it('retains the independent restored identity when publication succeeds before a flush failure', () => {
    const f = fixture(); createOperationalBackupSnapshot(f.filename, f.backup, { expectedProjectId: projectId });
    const sync = runtime.syncOperationalDirectory;
    vi.spyOn(runtime, 'syncOperationalDirectory').mockImplementation((directory) => { if (fs.existsSync(f.restored)) throw new Error('Injected restore directory flush failure'); return sync(directory); });
    let failure: OperationalRecoveryPublicationError | undefined;
    try { restoreOperationalBackupSnapshot(f.backup, f.restored, restoreOptions()); } catch (error) { failure = error as OperationalRecoveryPublicationError; }
    expect(failure).toBeInstanceOf(OperationalRecoveryPublicationError); expect(failure!.result).toMatchObject({ kind: 'restore', complete: true, directorySync: 'failed' });
    if (failure!.result.kind !== 'restore') throw new Error('Expected retained restored identity');
    expect(connect(f.restored, failure!.result.store).inspect().counts.tasks).toBe(1);
  });

  it.skipIf(process.platform === 'win32')('rejects a real process death between database publication and completion-manifest publication', () => {
    const f = fixture();
    const module = path.resolve('src/storage/sqlite-operational-recovery.ts');
    const script = `const fs=require('node:fs'); const recovery=require(${JSON.stringify(module)}); const link=fs.linkSync; fs.linkSync=function(source,dest){if(String(dest).endsWith('/manifest.json'))process.kill(process.pid,'SIGKILL');return link(source,dest);}; recovery.createOperationalBackupSnapshot(process.argv[1],process.argv[2],{expectedProjectId:${JSON.stringify(projectId)}});`;
    const child = spawnSync(process.execPath, ['--import', 'tsx', '-e', script, f.filename, f.backup], { cwd: path.resolve('.'), encoding: 'utf8', timeout: 20000 });
    expect(child.signal, child.stderr).toBe('SIGKILL');
    expect(fs.readdirSync(f.backup)).toEqual(['store.sqlite3']);
    expect(() => inspectOperationalBackupSnapshot(f.backup, { expectedProjectId: projectId })).toThrow(expect.objectContaining({ code: 'BACKUP_INCOMPLETE' }));
    expect(() => restoreOperationalBackupSnapshot(f.backup, f.restored, restoreOptions())).toThrow(expect.objectContaining({ code: 'BACKUP_INCOMPLETE' }));
    expect(fs.existsSync(f.restored)).toBe(false); expect(f.store.inspect().counts.tasks).toBe(1);
  });

  it.skipIf(process.platform === 'win32')('recognizes a complete snapshot after process death immediately after its manifest is published', () => {
    const f = fixture(); const module = path.resolve('src/storage/sqlite-operational-recovery.ts');
    const script = `const fs=require('node:fs'); const recovery=require(${JSON.stringify(module)}); const link=fs.linkSync; fs.linkSync=function(source,dest){link(source,dest);if(String(dest).endsWith('/manifest.json'))process.kill(process.pid,'SIGKILL');}; recovery.createOperationalBackupSnapshot(process.argv[1],process.argv[2],{expectedProjectId:${JSON.stringify(projectId)}});`;
    const child = spawnSync(process.execPath, ['--import', 'tsx', '-e', script, f.filename, f.backup], { cwd: path.resolve('.'), encoding: 'utf8', timeout: 20000 });
    expect(child.signal, child.stderr).toBe('SIGKILL');
    expect(inspectOperationalBackupSnapshot(f.backup, { expectedProjectId: projectId }).snapshot.counts).toMatchObject({ tasks: 1, objects: 1 });
    expect(restoreOperationalBackupSnapshot(f.backup, f.restored, restoreOptions())).toMatchObject({ complete: true, interruptedAttempts: 0 });
  });

  it.skipIf(process.platform === 'win32').each(['before', 'after'] as const)('preserves old authority when a restore process dies %s destination publication', (phase) => {
    const f = fixture(); begin(f.store, f.identity, f.taskId);
    createOperationalBackupSnapshot(f.filename, f.backup, { expectedProjectId: projectId });
    const original = f.store.inspect(); const module = path.resolve('src/storage/sqlite-operational-recovery.ts');
    const script = `const fs=require('node:fs'); const recovery=require(${JSON.stringify(module)}); const link=fs.linkSync; fs.linkSync=function(source,dest){if(String(dest)===process.argv[2]){if(${JSON.stringify(phase)}==='before')process.kill(process.pid,'SIGKILL');link(source,dest);process.kill(process.pid,'SIGKILL');}return link(source,dest);}; recovery.restoreOperationalBackupSnapshot(process.argv[1],process.argv[2],${JSON.stringify(restoreOptions())});`;
    const child = spawnSync(process.execPath, ['--import', 'tsx', '-e', script, f.backup, f.restored], { cwd: path.resolve('.'), encoding: 'utf8', timeout: 20000 });
    expect(child.signal, child.stderr).toBe('SIGKILL'); expect(f.store.inspect()).toEqual(original);
    if (phase === 'before') expect(fs.existsSync(f.restored)).toBe(false);
    else {
      const restored = openOperationalSqliteStore(f.restored, { expectedProjectId: projectId, readOnly: false }); stores.push(restored);
      expect(restored.identity.generation).not.toBe(f.identity.generation);
      expect(restored.inspect().counts).toMatchObject({ tasks: 1, attempts: 1, pendingAttempts: 0 });
      expect(restored.readSnapshot({ kind: 'task', taskId: f.taskId }).snapshot!.attempts).toMatchObject([{ state: 'interrupted' }]);
      expect(() => restored.mutate(f.createCommand, f.createContext)).toThrow(expect.objectContaining({ code: 'STORE_GENERATION_MISMATCH' }));
    }
  });
});
