import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { createOperationalStoreReport, readOperationalStoreReport } from '../../src/services/operational-store';
import { readOperationalReadModel } from '../../src/services/operational-read-model';
import { exportOperationalStoreReport } from '../../src/services/operational-documents';
import { OPERATIONAL_DOCUMENT_VIEWS, renderOperationalDocument } from '../../src/services/operational-render';
import type { OperationalCapsuleContent } from '../../src/storage/operational-domain';
import { OperationalSqliteReader, type OperationalTaskState } from '../../src/storage/sqlite-operational-reader';
import { openOperationalSqliteStore } from '../../src/storage/sqlite-operational-store';
import type { OperationalCapsuleStore, OperationalMutationContext, OperationalStoreIdentity } from '../../src/storage/sqlite-operational-types';

const roots: string[] = [];
const connections: Array<{ close(): void }> = [];
const dbPath = '.hadara/store/development/read-model.sqlite3';
const projectId = 'S4-read-fixture';
let sequence = 0;

afterEach(() => {
  for (const connection of connections.splice(0)) connection.close();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function authored(title = 'A coherent capsule'): OperationalCapsuleContent {
  return { title, goalMarkdown: 'A single selected state.', scopeMarkdown: 'DB read and document surfaces.',
    planMarkdown: 'Inspect then render.', notesMarkdown: '', acceptance: [], validationChecks: [], risks: [], handoff: [] };
}
function context(identity: OperationalStoreIdentity): OperationalMutationContext {
  const key = `read-test-${++sequence}`;
  return { projectId: identity.projectId, storeId: identity.storeId, storeGeneration: identity.generation,
    actorId: 'test-operator', workspaceId: 'test-workspace', operationId: key, requestKey: key };
}
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-s4-read-'));
  roots.push(root);
  expect(spawnSync('git', ['init', '--quiet', root]).status).toBe(0);
  fs.writeFileSync(path.join(root, 'source.txt'), 'Stable source.\n');
  const created = createOperationalStoreReport(root, { dbPath, projectId });
  expect(created.ok, JSON.stringify(created.issues)).toBe(true);
  const identity = created.store!;
  const store = openOperationalSqliteStore(path.join(root, dbPath), { expectedProjectId: projectId, readOnly: false });
  connections.push(store);
  return { root, identity, store, ctx: () => context(identity) };
}
function create(f: ReturnType<typeof fixture>, content = authored()) {
  return f.store.mutate({ kind: 'capsule.create', content }, f.ctx()).receipt;
}

describe('shared operational snapshots', () => {
  it('keeps Board, count and selected detail in one real WAL snapshot across a competing committed write', () => {
    const f = fixture();
    const first = create(f);
    let competingCommit = false;
    class CompetingReader extends OperationalSqliteReader {
      protected summary(state: OperationalTaskState) {
        const result = super.summary(state);
        if (!competingCommit) {
          competingCommit = true;
          f.store.mutate({ kind: 'capsule.update', taskId: first.taskId, expectedRevision: 1,
            content: authored('A concurrently committed title') }, f.ctx());
        }
        return result;
      }
    }
    const reader = new CompetingReader(path.join(f.root, dbPath), { expectedProjectId: projectId, readOnly: true });
    connections.push(reader);
    const view = reader.readView({ taskId: first.taskId, limit: 20 });
    expect(competingCommit).toBe(true);
    expect(view.inspection).toMatchObject({ commitSequence: 1, counts: { revisions: 1, operations: 1 },
      tasks: [{ title: 'A coherent capsule', contentRevision: { revision: 1 } }] });
    expect(view.snapshot).toMatchObject({ title: 'A coherent capsule', contentRevision: { revision: 1 } });
    const next = reader.readView({ taskId: first.taskId });
    expect(next.inspection).toMatchObject({ commitSequence: 2, counts: { revisions: 2, operations: 2 } });
    expect(next.snapshot).toMatchObject({ title: 'A concurrently committed title', contentRevision: { revision: 2 } });
  });

  it('provides bounded Board navigation and an out-of-page selected task without invented file paths', () => {
    const f = fixture();
    const first = create(f);
    const second = create(f, authored('Second capsule'));
    const before = f.store.inspect();
    const model = readOperationalReadModel(f.root, { dbPath, projectId, taskId: second.alias, limit: 1 });
    expect(model).toMatchObject({ ok: true, schemaVersion: 'hadara.store.read.v1', domainWrites: false, activationChanged: false,
      readEffects: 'sqlite-wal-coordination', inspection: { taskCount: 2, truncated: true, tasks: [{ identity: { id: first.taskId } }] },
      snapshot: { identity: { id: second.taskId }, contentRevision: { revision: 1 } },
      references: [{ taskId: first.taskId, alias: first.alias, revision: 1, reference: `capsule:${first.taskId}@1` }] });
    expect(model.snapshot).not.toHaveProperty('dir');
    expect(model.snapshot).not.toHaveProperty('files');
    expect(model.snapshot).not.toHaveProperty('legacy');
    expect(f.store.inspect()).toEqual(before);
    expect(fs.existsSync(path.join(f.root, 'tasks'))).toBe(false);
    expect(fs.existsSync(path.join(f.root, 'docs'))).toBe(false);
    const legacyEnvelope = readOperationalStoreReport(f.root, { dbPath, projectId, taskId: second.alias, limit: 1 });
    expect(legacyEnvelope.inspection).toMatchObject({ taskCount: 1, truncated: false, tasks: [{ identity: { id: second.taskId } }] });
  });

  it('verifies immutable historical authored revisions after an apply has advanced the current revision', () => {
    const f = fixture();
    const original = authored();
    const created = create(f, original);
    f.store.mutate({ kind: 'capsule.update', taskId: created.taskId, expectedRevision: 1, content: authored('After edit') }, f.ctx());
    const past = f.store.readAuthoredRevision(created.alias, 1);
    expect(past).toMatchObject({ identity: { id: created.taskId, alias: created.alias }, contentRevision: { revision: 1, digest: created.revisionDigest },
      lifecycle: { recordedStatus: 'Draft' }, content: original });
    expect(past).not.toHaveProperty('evidence');
    expect(past).not.toHaveProperty('proof');
    expect(f.store.readAuthoredRevision(created.taskId, 2).content.title).toBe('After edit');
    expect(() => f.store.readAuthoredRevision(created.taskId, 3)).toThrow(expect.objectContaining({ code: 'REVISION_NOT_FOUND' }));
    expect(() => f.store.readAuthoredRevision(created.taskId, 0)).toThrow(expect.objectContaining({ code: 'REVISION_INVALID' }));
    expect(() => f.store.readAuthoredRevision('absent', 1)).toThrow(expect.objectContaining({ code: 'TASK_NOT_FOUND' }));
  });

  it('fails missing, wrong-project, unknown-task and invalid query selections without file fallback or initialization', () => {
    const f = fixture();
    create(f);
    fs.mkdirSync(path.join(f.root, 'tasks'), { recursive: true });
    fs.writeFileSync(path.join(f.root, 'tasks/T-9999.md'), 'Legacy content must not satisfy the selected DB.\n');
    for (const [options, code] of [
      [{ dbPath: '.hadara/store/development/missing.sqlite3', projectId }, 'STORE_MISSING'],
      [{ dbPath, projectId: 'another-project' }, 'STORE_PROJECT_MISMATCH'],
      [{ dbPath, projectId, taskId: 'T-9999' }, 'TASK_NOT_FOUND'],
      [{ dbPath, projectId, limit: 101 }, 'STORE_INSPECTION_LIMIT_INVALID'],
      [{ dbPath, projectId, taskId: '' }, 'STORE_TASK_ID_INVALID']
    ] as const) {
      const model = readOperationalReadModel(f.root, options);
      expect(model).toMatchObject({ ok: false, domainWrites: false, references: [], issues: [{ code }] });
      expect(model.snapshot).toBeUndefined();
    }
    expect(fs.existsSync(path.join(f.root, '.hadara/store/development/missing.sqlite3'))).toBe(false);
  });
});

describe('deterministic public operational documents', () => {
  it('sanitizes authored prose and excludes private evidence and per-reference private attachments from every view', () => {
    const f = fixture();
    const content = authored('Title | <em>literal</em>');
    content.goalMarkdown = 'Keep this goal.\r\npassword=never-public';
    content.acceptance = [{ id: 'AC-1', criterion: 'Pipe | and <script> & `code`\nnext row', origin: 'original', required: true,
      deferrable: false, status: 'Pending', rawStatus: 'Pending', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] }];
    content.handoff = [{ id: 'H-1', phase: 'post-close', action: 'Review | together', disposition: 'actionable', createTaskAllowed: false,
      reason: 'Cross-surface continuity.', requiredReading: ['Read <this> | next'], resolutionRefs: [] }];
    const created = create(f, content);
    f.store.mutate({ kind: 'evidence.append', taskId: created.taskId, evidence: { category: 'note', outcome: 'recorded', visibility: 'private',
      summary: 'UNIQUE PRIVATE RECORD', attachments: [{ text: 'PRIVATE BYTES', visibility: 'private', artifactType: 'note' }] } }, f.ctx());
    f.store.mutate({ kind: 'evidence.append', taskId: created.taskId, evidence: { category: 'note', outcome: 'recorded', visibility: 'public',
      summary: 'Public note.', attachments: [{ text: 'PUBLIC OBJECT', visibility: 'public', artifactType: 'note' },
        { text: 'UNIQUE PRIVATE ATTACHMENT', visibility: 'private', artifactType: 'note' }] } }, f.ctx());
    const model = readOperationalReadModel(f.root, { dbPath, projectId, taskId: created.taskId });
    expect(model.ok, JSON.stringify(model.issues)).toBe(true);
    expect(model.snapshot!.content.goalMarkdown).toContain('[REDACTED]');
    expect(model.snapshot!.evidence).toHaveLength(1);
    expect(model.snapshot!.evidence[0].artifacts).toHaveLength(1);
    const before = f.store.inspect();
    for (const view of OPERATIONAL_DOCUMENT_VIEWS) {
      const a = renderOperationalDocument(model, view);
      const b = renderOperationalDocument(readOperationalReadModel(f.root, { dbPath, projectId, taskId: created.taskId }), view);
      expect(a).toEqual(b);
      expect(a.content).not.toContain('\r');
      expect(a.content).not.toContain('never-public');
      expect(a.content).not.toContain('UNIQUE PRIVATE');
      expect(a.content).not.toContain('PRIVATE BYTES');
      expect(a.content).not.toContain('.sqlite3');
      expect(a.content).not.toContain(f.root);
      expect(a.byteLength).toBe(Buffer.byteLength(a.content, 'utf8'));
      expect(a.sha256).toBe(`sha256:${crypto.createHash('sha256').update(a.content, 'utf8').digest('hex')}`);
      expect(a.content).toContain('Template | hadara.markdown.v1');
      expect(a.content.endsWith('\n')).toBe(true);
    }
    const task = renderOperationalDocument(model, 'TASK');
    expect(task.content).toContain('Pipe &#124; and &lt;script&gt; &amp; \\`code\\`<br>next row');
    const evidence = renderOperationalDocument(model, 'EVIDENCE');
    expect(evidence.content).toContain('Public records shown: 1');
    expect(evidence.content).toContain('Public note.');
    expect(evidence.content).toContain('verified');
    expect(f.store.inspect()).toEqual(before);
  });

  it('keeps selected documents stable after unrelated task writes while the Board reflects its own changed snapshot', () => {
    const f = fixture();
    const selected = create(f);
    const other = create(f, authored('Another task'));
    const a = readOperationalReadModel(f.root, { dbPath, projectId, taskId: selected.taskId });
    f.store.mutate({ kind: 'capsule.update', taskId: other.taskId, expectedRevision: 1, content: authored('Other task changed') }, f.ctx());
    const b = readOperationalReadModel(f.root, { dbPath, projectId, taskId: selected.taskId });
    expect(a.inspection!.commitSequence).not.toBe(b.inspection!.commitSequence);
    expect(a.snapshotDigest).toBe(b.snapshotDigest);
    for (const view of ['TASK', 'HANDOFF', 'EVIDENCE'] as const) expect(renderOperationalDocument(a, view)).toEqual(renderOperationalDocument(b, view));
    expect(renderOperationalDocument(a, 'BOARD').content).not.toBe(renderOperationalDocument(b, 'BOARD').content);
    expect(renderOperationalDocument(b, 'BOARD').content).toContain('Other task changed');
  });

  it('publishes and reuses the exact rendered UTF-8 bytes even when authored JSON contains a lone surrogate', () => {
    const f = fixture();
    const original = authored();
    original.notesMarkdown = 'Preserved in JSON: \ud800';
    const created = create(f, original);
    const options = { dbPath, projectId, taskId: created.taskId, view: 'TASK' as const, output: '.hadara/exports/unicode.md' };
    const first = exportOperationalStoreReport(f.root, options);
    expect(first.ok, JSON.stringify(first.issues)).toBe(true);
    const text = fs.readFileSync(path.join(f.root, options.output), 'utf8');
    expect(first.document!.content).toBe(text);
    expect(text).toContain('Preserved in JSON: \ufffd');
    expect(exportOperationalStoreReport(f.root, options)).toMatchObject({ ok: true, output: { created: false, reused: true } });
    expect(f.store.readAuthoredRevision(created.taskId, 1).content.notesMarkdown).toBe(original.notesMarkdown);
  });

  it('bounds generated UTF-8 bytes even when a large evidence ledger stays below the character limit', () => {
    const f = fixture();
    const created = create(f);
    f.store.mutate({ kind: 'evidence.append', taskId: created.taskId, evidence: { category: 'note', outcome: 'recorded', visibility: 'public', summary: 'Seed public record.' } }, f.ctx());
    const model = readOperationalReadModel(f.root, { dbPath, projectId, taskId: created.taskId });
    const record = model.snapshot!.evidence[0];
    model.snapshot!.evidence = Array.from({ length: 260 }, (_, index) => ({ ...record, id: `ev:large:${index}`, sequence: index + 1, summary: 'é'.repeat(32768) }));
    expect(() => renderOperationalDocument(model, 'EVIDENCE')).toThrow(expect.objectContaining({ code: 'DOCUMENT_TOO_LARGE' }));
    model.snapshot!.evidence = [record];
    expect(renderOperationalDocument(model, 'EVIDENCE').byteLength).toBeLessThan(16 * 1024 * 1024);
  });

  it('renders an honest empty/truncated Board and refuses a task document without a selected snapshot', () => {
    const f = fixture();
    const empty = readOperationalReadModel(f.root, { dbPath, projectId });
    expect(renderOperationalDocument(empty, 'BOARD').content).toContain('Showing 0 of 0 capsules.');
    expect(() => renderOperationalDocument(empty, 'TASK')).toThrow(expect.objectContaining({ code: 'STORE_DOCUMENT_TASK_REQUIRED' }));
    expect(() => renderOperationalDocument(empty, 'INVALID' as any)).toThrow(expect.objectContaining({ code: 'STORE_DOCUMENT_VIEW_INVALID' }));
    const failed = readOperationalReadModel(f.root, { dbPath, projectId: 'invalid-project' });
    expect(() => renderOperationalDocument(failed, 'BOARD')).toThrow(expect.objectContaining({ code: 'STORE_DOCUMENT_READ_FAILED' }));
    create(f); create(f);
    const limited = readOperationalReadModel(f.root, { dbPath, projectId, limit: 1 });
    expect(renderOperationalDocument(limited, 'BOARD').content).toContain('Showing 1 of 2 capsules. This Board is truncated');
  });
});
