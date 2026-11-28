import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleStoreCommand } from '../../src/cli/store';
import { VALIDATION_OPERATIONAL_SOURCE_POLICY } from '../../src/evidence/validation-attempt';
import { applyOperationalEditReport, exportOperationalStoreReport, prepareOperationalEditReport, renderOperationalStoreReport, type OperationalDocumentReport } from '../../src/services/operational-documents';
import { decodeOperationalEdit } from '../../src/services/operational-edit';
import { readOperationalReadModel } from '../../src/services/operational-read-model';
import { createOperationalStoreReport } from '../../src/services/operational-store';
import { captureValidationSubject } from '../../src/services/validation-subject';
import type { OperationalCapsuleContent } from '../../src/storage/operational-domain';
import { openOperationalSqliteStore } from '../../src/storage/sqlite-operational-store';
import { OperationalCommitError } from '../../src/storage/sqlite-operational-runtime';
import type { OperationalCapsuleStore, OperationalMutationContext, OperationalStoreIdentity } from '../../src/storage/sqlite-operational-types';
import * as storeModule from '../../src/storage/sqlite-operational-store';
import { sha256 } from '../../src/storage/sqlite-runtime';

const roots: string[] = [];
const stores: OperationalCapsuleStore[] = [];
let sequence = 0;
const dbPath = '.hadara/store/development/documents.sqlite3';
const projectId = 's4-document-fixture';
const editPath = '.hadara/local/edits/T-0001.md';
const output = '.hadara/exports/T-0001-TASK.md';

afterEach(() => {
  vi.restoreAllMocks(); process.exitCode = 0;
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function context(identity: OperationalStoreIdentity): OperationalMutationContext {
  const id = ++sequence;
  return { projectId: identity.projectId, storeId: identity.storeId, storeGeneration: identity.generation,
    actorId: 'document-test', workspaceId: 'workspace-test', operationId: `operation-${id}`, requestKey: `request-${id}` };
}

function fixture(goal = 'Original goal.') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-s4-documents-')); roots.push(root);
  expect(spawnSync('git', ['init', '--quiet', root]).status).toBe(0);
  fs.writeFileSync(path.join(root, 'source.txt'), 'source fixture\n');
  const created = createOperationalStoreReport(root, { dbPath, projectId });
  expect(created.ok, JSON.stringify(created.issues)).toBe(true);
  const identity = created.store!;
  const store = openOperationalSqliteStore(path.join(root, dbPath), { expectedProjectId: projectId, readOnly: false }); stores.push(store);
  const content: OperationalCapsuleContent = {
    title: 'Shared document fixture', goalMarkdown: goal, scopeMarkdown: 'Local authored content.', planMarkdown: 'Inspect and edit.', notesMarkdown: '',
    acceptance: [{ id: 'AC-1', criterion: 'The local document behavior is inspected.', origin: 'original', required: true, deferrable: false,
      status: 'Pending', rawStatus: 'Pending', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] }],
    validationChecks: [{ id: 'check:inspection', label: 'Document inspection', required: true, argvHash: sha256('inspect-documents'),
      requiredProvenance: 'asserted', evidenceRefs: [] }], risks: [],
    handoff: [{ id: 'H-1', phase: 'post-close', action: 'No further work is queued.', disposition: 'terminal', createTaskAllowed: false,
      reason: 'The scoped work is complete after close.', requiredReading: [], resolutionRefs: [] }]
  };
  const capsule = store.mutate({ kind: 'capsule.create', content }, context(identity));
  const taskId = capsule.receipt.taskId;
  return { root, identity, store, content, taskId, selection: { dbPath, projectId, taskId }, ctx: () => context(identity) };
}

function request(f: ReturnType<typeof fixture>, selectedEdit = editPath) {
  const value = { schemaVersion: 'hadara.store.edit.request.v1', context: f.ctx(), editFile: selectedEdit };
  const relative = `.hadara/local/requests/${sequence}.json`;
  fs.mkdirSync(path.dirname(path.join(f.root, relative)), { recursive: true });
  fs.writeFileSync(path.join(f.root, relative), JSON.stringify(value));
  return { relative, value };
}

function edit(f: ReturnType<typeof fixture>, change = 'Updated goal.') {
  const prepared = prepareOperationalEditReport(f.root, { ...f.selection, output: editPath });
  expect(prepared.ok, JSON.stringify(prepared.issues)).toBe(true);
  const original = fs.readFileSync(path.join(f.root, editPath), 'utf8');
  fs.writeFileSync(path.join(f.root, editPath), original.replace('Original goal.', change));
  return request(f);
}

function closeReady(f: ReturnType<typeof fixture>) {
  const currentSubject = captureValidationSubject(f.root, { policy: VALIDATION_OPERATIONAL_SOURCE_POLICY });
  const evidence = f.store.mutate({ kind: 'evidence.append', taskId: f.taskId, evidence: { category: 'validation', outcome: 'passed',
    visibility: 'public', summary: 'The operator inspected the fixture.', checkId: 'check:inspection' } }, f.ctx(), { currentSubject });
  f.content.acceptance[0] = { ...f.content.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [evidence.receipt.evidenceId!] };
  f.content.validationChecks[0].evidenceRefs = [evidence.receipt.evidenceId!];
  const update = f.store.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: 1, content: f.content }, f.ctx());
  return f.store.mutate({ kind: 'capsule.close', taskId: f.taskId, expectedRevision: update.receipt.revision }, f.ctx(), { currentSubject });
}

describe('S4 document materialization and source/proof independence', () => {
  it('renders/exports every view, reuses exact bytes and survives deletion without changing closed proof or any domain count', () => {
    const f = fixture(); closeReady(f);
    const before = readOperationalReadModel(f.root, f.selection);
    expect(before.snapshot?.proofApplicability).toBe('current');
    for (const view of ['TASK', 'HANDOFF', 'EVIDENCE', 'BOARD'] as const) {
      const output = `.hadara/exports/${view}.md`;
      const rendered = renderOperationalStoreReport(f.root, { ...f.selection, view });
      const exported = exportOperationalStoreReport(f.root, { ...f.selection, view, output });
      expect(exported).toMatchObject({ ok: true, domainWrites: false, output: { created: true, reused: false } });
      const bytes = fs.readFileSync(path.join(f.root, output), 'utf8');
      expect(bytes).toBe(rendered.document!.content);
      expect(exportOperationalStoreReport(f.root, { ...f.selection, view, output })).toMatchObject({ ok: true, output: { created: false, reused: true } });
      fs.unlinkSync(path.join(f.root, output));
      expect(exportOperationalStoreReport(f.root, { ...f.selection, view, output })).toMatchObject({ ok: true });
      expect(fs.readFileSync(path.join(f.root, output), 'utf8')).toBe(bytes);
    }
    const after = readOperationalReadModel(f.root, f.selection);
    expect(after.snapshot).toEqual(before.snapshot);
    expect(after.inspection?.counts).toEqual(before.inspection?.counts);
    expect(after.inspection?.commitSequence).toBe(before.inspection?.commitSequence);
    expect(after.snapshotDigest).toBe(before.snapshotDigest);
    expect(fs.existsSync(path.join(f.root, 'tasks'))).toBe(false);
    expect(fs.existsSync(path.join(f.root, 'docs'))).toBe(false);
  });

  it('preserves private original prose in an ignored draft without leaking it in reports or public exports', () => {
    const secret = 'sk-proj-' + 'q'.repeat(40);
    const f = fixture(`Keep the local credential ${secret} unchanged.`);
    const prepared = prepareOperationalEditReport(f.root, { ...f.selection, output: editPath });
    expect(prepared.ok, JSON.stringify(prepared.issues)).toBe(true);
    expect(JSON.stringify(prepared)).not.toContain(secret);
    const decoded = decodeOperationalEdit(fs.readFileSync(path.join(f.root, editPath), 'utf8'));
    expect(decoded.content).toEqual(f.content);
    expect(fs.statSync(path.join(f.root, editPath)).mode & 0o777).toBe(0o600);
    expect(spawnSync('git', ['-C', f.root, 'check-ignore', '--quiet', '--', editPath]).status).toBe(0);
    const rendered = renderOperationalStoreReport(f.root, { ...f.selection, view: 'TASK' });
    expect(rendered.ok).toBe(true);
    expect(rendered.document!.content).toContain('[REDACTED]');
    expect(JSON.stringify(rendered)).not.toContain(secret);
    const req = request(f);
    expect(applyOperationalEditReport(f.root, { dbPath, requestFile: req.relative }).ok).toBe(true);
    expect(f.store.readSnapshot({ kind: 'task', taskId: f.taskId }).snapshot!.content).toEqual(f.content);
  });

  it('never overwrites a different export or edited draft and reports missing/corrupt DBs without fallback', () => {
    const f = fixture();
    exportOperationalStoreReport(f.root, { ...f.selection, view: 'TASK', output });
    fs.writeFileSync(path.join(f.root, output), 'User-owned bytes.');
    expect(exportOperationalStoreReport(f.root, { ...f.selection, view: 'TASK', output })).toMatchObject({ ok: false, domainWrites: false,
      issues: expect.arrayContaining([expect.objectContaining({ code: 'DOCUMENT_TARGET_CONFLICT' })]) });
    edit(f);
    const retained = fs.readFileSync(path.join(f.root, editPath), 'utf8');
    expect(prepareOperationalEditReport(f.root, { ...f.selection, output: editPath })).toMatchObject({ ok: false });
    expect(fs.readFileSync(path.join(f.root, editPath), 'utf8')).toBe(retained);
    expect(fs.readFileSync(path.join(f.root, output), 'utf8')).toBe('User-owned bytes.');
    const missing = '.hadara/store/development/missing.sqlite3';
    expect(renderOperationalStoreReport(f.root, { ...f.selection, dbPath: missing, view: 'TASK' })).toMatchObject({ ok: false });
    expect(fs.existsSync(path.join(f.root, missing))).toBe(false);
    fs.writeFileSync(path.join(f.root, missing), 'broken');
    expect(renderOperationalStoreReport(f.root, { ...f.selection, dbPath: missing, view: 'TASK' })).toMatchObject({ ok: false });
    expect(fs.readFileSync(path.join(f.root, missing), 'utf8')).toBe('broken');
  });

  it.each(['../outside.md', '.hadara/exports/../source.md', 'tasks/T-0001/TASK.md', '.hadara/exports/x\\y.md', '.hadara/exports/.hidden.md'])('rejects export target %s', (target) => {
    const f = fixture();
    expect(exportOperationalStoreReport(f.root, { ...f.selection, view: 'TASK', output: target })).toMatchObject({ ok: false,
      issues: expect.arrayContaining([expect.objectContaining({ code: 'DOCUMENT_PATH_INVALID' })]) });
  });

  it('rejects symlink ancestors/targets and indexed private draft targets, even when the indexed file is missing', () => {
    const f = fixture();
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-s4-outside-')); roots.push(outside);
    fs.symlinkSync(outside, path.join(f.root, '.hadara/exports'));
    expect(exportOperationalStoreReport(f.root, { ...f.selection, view: 'TASK', output })).toMatchObject({ ok: false });
    expect(fs.readdirSync(outside)).toEqual([]);
    fs.mkdirSync(path.dirname(path.join(f.root, editPath)), { recursive: true });
    fs.writeFileSync(path.join(f.root, editPath), 'Indexed draft.');
    expect(spawnSync('git', ['-C', f.root, 'add', '--', editPath]).status).toBe(0);
    fs.unlinkSync(path.join(f.root, editPath));
    expect(prepareOperationalEditReport(f.root, { ...f.selection, output: editPath })).toMatchObject({ ok: false,
      issues: expect.arrayContaining([expect.objectContaining({ code: 'EDIT_TRACKED_TARGET_CONFLICT' })]) });
    expect(fs.existsSync(path.join(f.root, editPath))).toBe(false);
    fs.symlinkSync(path.join(f.root, 'source.txt'), path.join(f.root, editPath));
    expect(prepareOperationalEditReport(f.root, { ...f.selection, output: editPath })).toMatchObject({ ok: false });
    expect(fs.readFileSync(path.join(f.root, 'source.txt'), 'utf8')).toBe('source fixture\n');
  });

  it('retains committed publication after a directory fsync failure and reuses it on retry', () => {
    const f = fixture();
    const original = fs.fsyncSync;
    const injected = vi.spyOn(fs, 'fsyncSync').mockImplementation((fd) => {
      if (fs.fstatSync(fd).isDirectory()) throw Object.assign(new Error('Simulated fsync failure'), { code: 'EIO' });
      original(fd);
    });
    const report = exportOperationalStoreReport(f.root, { ...f.selection, view: 'TASK', output });
    injected.mockRestore();
    expect(report).toMatchObject({ ok: false, domainWrites: false, output: { path: output, created: true, complete: true },
      issues: expect.arrayContaining([expect.objectContaining({ code: 'DOCUMENT_PUBLISHED_WITH_WARNING' })]) });
    expect(sha256(fs.readFileSync(path.join(f.root, output)))).toBe(report.output!.sha256);
    expect(exportOperationalStoreReport(f.root, { ...f.selection, view: 'TASK', output })).toMatchObject({ ok: true, output: { reused: true } });
  });

  it('does not expose a partial document when publication fails before linking', () => {
    const f = fixture();
    const injected = vi.spyOn(fs, 'linkSync').mockImplementation(() => { throw Object.assign(new Error('Simulated link failure'), { code: 'EIO' }); });
    const report = exportOperationalStoreReport(f.root, { ...f.selection, view: 'TASK', output });
    injected.mockRestore();
    expect(report).toMatchObject({ ok: false, domainWrites: false });
    expect(report.output).toBeUndefined();
    expect(fs.existsSync(path.join(f.root, output))).toBe(false);
    expect(fs.readdirSync(path.dirname(path.join(f.root, output)))).toEqual([]);
  });
});

describe('S4 explicit edit import through the transactional owner', () => {
  it('applies one revision and replays the original receipt without rewriting the draft', () => {
    const f = fixture(); const req = edit(f);
    const submitted = fs.readFileSync(path.join(f.root, editPath), 'utf8');
    const first = applyOperationalEditReport(f.root, { dbPath, requestFile: req.relative });
    expect(first).toMatchObject({ ok: true, domainWrites: true, replayed: false, receipt: { revision: 2, commandKind: 'capsule.update' } });
    const after = f.store.inspect();
    const replay = applyOperationalEditReport(f.root, { dbPath, requestFile: req.relative });
    expect(replay).toMatchObject({ ok: true, domainWrites: false, replayed: true, receipt: first.receipt });
    expect(f.store.inspect()).toEqual(after);
    expect(fs.readFileSync(path.join(f.root, editPath), 'utf8')).toBe(submitted);
    expect(f.store.readSnapshot({ kind: 'task', taskId: f.taskId }).snapshot!.content.goalMarkdown).toBe('Updated goal.');
    fs.writeFileSync(path.join(f.root, editPath), submitted.replace('Updated goal.', 'Changed replay.'));
    expect(applyOperationalEditReport(f.root, { dbPath, requestFile: req.relative })).toMatchObject({ ok: false, domainWrites: false,
      issues: expect.arrayContaining([expect.objectContaining({ code: 'REQUEST_PAYLOAD_CONFLICT' })]) });
  });

  it('preserves a stale draft and competing stored revision without a silent merge', () => {
    const f = fixture(); const req = edit(f);
    const submitted = fs.readFileSync(path.join(f.root, editPath), 'utf8');
    f.store.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: 1, content: { ...f.content, notesMarkdown: 'Concurrent update.' } }, f.ctx());
    const before = f.store.inspect();
    const report = applyOperationalEditReport(f.root, { dbPath, requestFile: req.relative });
    expect(report).toMatchObject({ ok: false, domainWrites: false, edit: { inputPreserved: true, baseRevision: 1 },
      issues: expect.arrayContaining([expect.objectContaining({ code: 'REVISION_CONFLICT' })]) });
    expect(f.store.inspect()).toEqual(before);
    expect(f.store.readSnapshot({ kind: 'task', taskId: f.taskId }).snapshot!.content.notesMarkdown).toBe('Concurrent update.');
    expect(fs.readFileSync(path.join(f.root, editPath), 'utf8')).toBe(submitted);
  });

  it('rejects forged metadata, ordinary rendered documents, unknown sections and malformed UTF-8 without changing state', () => {
    const f = fixture(); const req = edit(f); const before = f.store.inspect();
    const submitted = fs.readFileSync(path.join(f.root, editPath), 'utf8');
    const invalid = [
      submitted.replace('"alias": "T-0001"', '"alias": "T-9999"'),
      submitted.replace('"lifecycle": "Draft"', '"lifecycle": "Done"'),
      submitted.replace('"generation": "', '"generation": "different-'),
      submitted + '\n## Unknown user section\nDo not silently drop me.\n',
      renderOperationalStoreReport(f.root, { ...f.selection, view: 'TASK' }).document!.content,
      Buffer.from([0xc3, 0x28])
    ];
    for (const bytes of invalid) {
      fs.writeFileSync(path.join(f.root, editPath), bytes);
      expect(applyOperationalEditReport(f.root, { dbPath, requestFile: req.relative })).toMatchObject({ ok: false, domainWrites: false });
      expect(fs.readFileSync(path.join(f.root, editPath))).toEqual(Buffer.from(bytes));
      expect(f.store.inspect()).toEqual(before);
    }
  });

  it('does not reopen a completed task or erase its proof through a text edit', () => {
    const f = fixture(); closeReady(f);
    const req = edit(f); const before = readOperationalReadModel(f.root, f.selection);
    expect(applyOperationalEditReport(f.root, { dbPath, requestFile: req.relative })).toMatchObject({ ok: false, domainWrites: false });
    expect(readOperationalReadModel(f.root, f.selection).snapshot).toEqual(before.snapshot);
  });

  it('retains an actual commit receipt when the writer reports a postcommit observation failure', () => {
    const f = fixture(); const req = edit(f);
    const open = storeModule.openOperationalSqliteStore;
    vi.spyOn(storeModule, 'openOperationalSqliteStore').mockImplementation((target, options) => {
      const store = open(target, options);
      const mutate = store.mutate.bind(store);
      store.mutate = (...args) => { const result = mutate(...args); throw new OperationalCommitError(result.receipt); };
      return store;
    });
    const report = applyOperationalEditReport(f.root, { dbPath, requestFile: req.relative });
    expect(report).toMatchObject({ ok: false, domainWrites: true, receipt: { revision: 2 } });
    expect(f.store.readSnapshot({ kind: 'task', taskId: f.taskId }).snapshot!.content.goalMarkdown).toBe('Updated goal.');
  });

  it('routes public document CLI arguments and rejects unknown/duplicate flags and child commands', () => {
    const f = fixture();
    const logged = vi.spyOn(console, 'log').mockImplementation(() => {});
    const args = ['store', 'render', '--db', dbPath, '--project-id', projectId, '--task', f.taskId, '--view', 'TASK', '--json'];
    expect(handleStoreCommand({ args, projectRoot: f.root, jsonOutput: true })).toBe(true);
    const report = JSON.parse(String(logged.mock.calls.at(-1)![0])) as OperationalDocumentReport;
    expect(report).toMatchObject({ schemaVersion: 'hadara.store.render.v1', command: 'store.render', ok: true, domainWrites: false });
    for (const tail of [['--unknown'], ['--view', 'BOARD'], ['--', 'echo', 'hello']]) {
      expect(() => handleStoreCommand({ args: [...args, ...tail], projectRoot: f.root, jsonOutput: true })).toThrow();
    }
    expect(() => handleStoreCommand({ args: args.map((arg) => arg === 'TASK' ? 'INVALID' : arg), projectRoot: f.root, jsonOutput: true })).toThrow();
  });
});
