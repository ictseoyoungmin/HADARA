import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { loadSchema, validateSchema } from '../../src/core/schema';
import { applyOperationalEditReport, exportOperationalStoreReport, prepareOperationalEditReport, renderOperationalStoreReport } from '../../src/services/operational-documents';
import { decodeOperationalEdit } from '../../src/services/operational-edit';
import { readOperationalReadModel } from '../../src/services/operational-read-model';
import { createOperationalStoreReport } from '../../src/services/operational-store';
import { openOperationalSqliteStore } from '../../src/storage/sqlite-operational-store';
import type { OperationalMutationContext, OperationalStoreIdentity } from '../../src/storage/sqlite-operational-types';
import { renderOperationalTuiSnapshot } from '../../src/tui/operational';

const roots: string[] = [];
const dbPath = '.hadara/store/development/schema.sqlite3';
const projectId = 's4-schema-fixture';
const editFile = '.hadara/local/edits/task.md';
const requestFile = '.hadara/local/edit-request.json';
let sequence = 0;

afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function context(store: OperationalStoreIdentity): OperationalMutationContext {
  const key = `schema-${++sequence}`;
  return { projectId: store.projectId, storeId: store.storeId, storeGeneration: store.generation,
    actorId: 'schema-operator', workspaceId: 'schema-workspace', operationId: key, requestKey: key };
}
function verify(value: { schemaVersion: string }): void {
  expect(validateSchema(value.schemaVersion, value).issues, JSON.stringify(value)).toEqual([]);
}
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-s4-schema-')); roots.push(root);
  expect(spawnSync('git', ['init', '--quiet', root]).status).toBe(0);
  const created = createOperationalStoreReport(root, { dbPath, projectId });
  expect(created.ok, JSON.stringify(created.issues)).toBe(true);
  const identity = created.store!;
  const store = openOperationalSqliteStore(path.join(root, dbPath), { expectedProjectId: projectId, readOnly: false });
  let taskId: string;
  try {
    taskId = store.mutate({ kind: 'capsule.create', content: { title: 'Schema-backed document', goalMarkdown: 'Original goal.',
      scopeMarkdown: 'Explicit store.', planMarkdown: 'Read, render, edit, apply.', notesMarkdown: '', acceptance: [], validationChecks: [], risks: [], handoff: [] } }, context(identity)).receipt.taskId;
    store.mutate({ kind: 'evidence.append', taskId, evidence: { category: 'note', outcome: 'recorded', visibility: 'public', summary: 'An inspected public note.' } }, context(identity));
  } finally { store.close(); }
  return { root, identity, taskId, selection: { dbPath, projectId, taskId } };
}
function prepare(f: ReturnType<typeof fixture>) {
  const prepared = prepareOperationalEditReport(f.root, { ...f.selection, output: editFile }); verify(prepared);
  expect(prepared.ok, JSON.stringify(prepared.issues)).toBe(true);
  const text = fs.readFileSync(path.join(f.root, editFile), 'utf8').replace('Original goal.', 'Revised goal.');
  fs.writeFileSync(path.join(f.root, editFile), text);
  const decoded = decodeOperationalEdit(text); verify(decoded);
  const request = { schemaVersion: 'hadara.store.edit.request.v1', context: context(f.identity), editFile };
  verify(request);
  fs.writeFileSync(path.join(f.root, requestFile), JSON.stringify(request));
  return { prepared, decoded, request };
}

describe('S4 public schema contracts', () => {
  it('validates actual read/render/export/edit/apply/replay and TUI reports with shared native definitions', () => {
    const f = fixture();
    const read = readOperationalReadModel(f.root, f.selection); verify(read);
    verify(readOperationalReadModel(f.root, { dbPath, projectId }));
    for (const view of ['TASK', 'HANDOFF', 'EVIDENCE', 'BOARD'] as const) {
      const rendered = renderOperationalStoreReport(f.root, { ...f.selection, view }); verify(rendered); verify(rendered.document!);
      const exported = exportOperationalStoreReport(f.root, { ...f.selection, view, output: `.hadara/exports/${view}.md` }); verify(exported);
      verify(exportOperationalStoreReport(f.root, { ...f.selection, view, output: `.hadara/exports/${view}.md` }));
      verify(renderOperationalTuiSnapshot(read, { view, width: 80, height: 24 }));
    }
    prepare(f);
    const applied = applyOperationalEditReport(f.root, { dbPath, requestFile }); verify(applied);
    expect(applied).toMatchObject({ ok: true, replayed: false, domainWrites: true });
    const replayed = applyOperationalEditReport(f.root, { dbPath, requestFile }); verify(replayed);
    expect(replayed).toMatchObject({ ok: true, replayed: true, domainWrites: false, receipt: applied.receipt });
  });

  it('validates genuine failure reports while rejecting invented successful outputs or mutated read authority', () => {
    const f = fixture();
    const missing = { ...f.selection, dbPath: '.hadara/store/development/missing.sqlite3' };
    const failedRead = readOperationalReadModel(f.root, missing); verify(failedRead);
    verify(renderOperationalTuiSnapshot(failedRead));
    const failures = [
      renderOperationalStoreReport(f.root, { ...missing, view: 'TASK' }),
      exportOperationalStoreReport(f.root, { ...f.selection, view: 'TASK', output: '../outside.md' }),
      prepareOperationalEditReport(f.root, { ...missing, output: editFile }),
      applyOperationalEditReport(f.root, { dbPath, requestFile: 'missing.json' })
    ];
    for (const report of failures) {
      expect(report.ok).toBe(false); verify(report);
      expect(validateSchema(report.schemaVersion, { ...report, ok: true }).ok).toBe(false);
    }
    const read = readOperationalReadModel(f.root, f.selection);
    expect(validateSchema(read.schemaVersion, { ...read, domainWrites: true }).ok).toBe(false);
    expect(validateSchema(read.schemaVersion, { ...read, activationChanged: true }).ok).toBe(false);
    const privateEvidence = structuredClone(read); privateEvidence.snapshot!.evidence[0].visibility = 'private';
    expect(validateSchema(read.schemaVersion, privateEvidence).ok).toBe(false);
    const privateLocator = structuredClone(read) as any; privateLocator.snapshot.evidence[0].privateManifest = 'secret-location';
    expect(validateSchema(read.schemaVersion, privateLocator).ok).toBe(false);
    const reference = structuredClone(read); reference.references[0].revision = 0;
    expect(validateSchema(read.schemaVersion, reference).ok).toBe(false);
  });

  it('enforces apply provenance/replay facts, publication completeness, and task-versus-Board identity', () => {
    const f = fixture(); prepare(f);
    const applied = applyOperationalEditReport(f.root, { dbPath, requestFile }); verify(applied);
    expect(validateSchema(applied.schemaVersion, { ...applied, replayed: true }).ok).toBe(false);
    expect(validateSchema(applied.schemaVersion, { ...applied, receipt: { ...applied.receipt, commandKind: 'capsule.close' } }).ok).toBe(false);
    expect(validateSchema(applied.schemaVersion, { ...applied, receipt: undefined }).ok).toBe(false);
    const exported = exportOperationalStoreReport(f.root, { ...f.selection, view: 'BOARD', output: '.hadara/exports/board.md' }); verify(exported);
    expect(validateSchema(exported.schemaVersion, { ...exported, output: { ...exported.output, complete: false } }).ok).toBe(false);
    expect(validateSchema(exported.schemaVersion, { ...exported, output: { ...exported.output, reused: true } }).ok).toBe(false);
    expect(validateSchema(exported.document!.schemaVersion, { ...exported.document, taskId: f.taskId, revision: 1 }).ok).toBe(false);
    const selected = renderOperationalStoreReport(f.root, { ...f.selection, view: 'TASK' }).document!;
    const noIdentity = { ...selected }; delete noIdentity.taskId;
    expect(validateSchema(selected.schemaVersion, noIdentity).ok).toBe(false);
    expect(validateSchema(selected.schemaVersion, { ...selected, sha256: 'sha256:wrong' }).ok).toBe(false);
    expect(validateSchema(selected.schemaVersion, { ...selected, byteLength: -1 }).ok).toBe(false);
    const tui = renderOperationalTuiSnapshot(readOperationalReadModel(f.root, f.selection));
    expect(validateSchema(tui.schemaVersion, { ...tui, ok: false }).ok).toBe(false);
    expect(validateSchema(tui.schemaVersion, { ...tui, scroll: -1 }).ok).toBe(false);
  });

  it('bounds editable inputs and forbids derived fields in imported authored content', () => {
    const f = fixture(); const { decoded, request } = prepare(f);
    for (const revision of [0, Number.MAX_SAFE_INTEGER + 1, 1.5]) expect(validateSchema(decoded.schemaVersion, { ...decoded, base: { ...decoded.base, revision } }).ok).toBe(false);
    expect(validateSchema(decoded.schemaVersion, { ...decoded, base: { ...decoded.base, lifecycle: 'closed-valid' } }).ok).toBe(false);
    expect(validateSchema(decoded.schemaVersion, { ...decoded, content: { ...decoded.content, lifecycle: 'Done' } }).ok).toBe(false);
    expect(validateSchema(decoded.schemaVersion, { ...decoded, content: { ...decoded.content, goalMarkdown: 'x'.repeat(65537) } }).ok).toBe(false);
    expect(validateSchema(request.schemaVersion, { ...request, context: { ...request.context, runId: '' } }).ok).toBe(false);
    expect(validateSchema(request.schemaVersion, { ...request, context: { ...request.context, fencingEpoch: 10 } }).ok).toBe(false);
    for (const file of ['../escape.md', '.hadara/local/edits/../escape.md', '.hadara/local/edits/' + 'x'.repeat(98) + '.md']) {
      expect(validateSchema(request.schemaVersion, { ...request, editFile: file }).ok, file).toBe(false);
    }
    verify({ ...request, editFile: '.hadara/local/edits/' + 'x'.repeat(97) + '.md' });
  });
});

describe('registered JSON Schema references and bounded validation', () => {
  const id = 'hadara.store.edit.request.v1';
  const value = { schemaVersion: id, context: { projectId: 'P', storeId: 'S', storeGeneration: 'G', actorId: 'A', workspaceId: 'W', operationId: 'O', requestKey: 'R' }, editFile };
  function withContextSchema(schema: Record<string, unknown>, run: () => void) {
    const loaded = loadSchema(id) as Record<string, any>; const previous = loaded.properties.context;
    loaded.properties.context = schema;
    try { run(); } finally { loaded.properties.context = previous; }
  }

  it('resolves registered URNs and native local fragments while enforcing sibling constraints', () => {
    verify(value);
    withContextSchema({ $ref: 'hadara.store.request.v1#/$defs/context', properties: { actorId: { const: 'operator-only' } } }, () => {
      expect(validateSchema(id, value).ok).toBe(false);
      verify({ ...value, context: { ...value.context, actorId: 'operator-only' } });
    });
    const f = fixture();
    const rendered = renderOperationalStoreReport(f.root, { ...f.selection, view: 'TASK' });
    expect((loadSchema('hadara.store.render.v1') as any).properties.document.$ref).toBe('urn:hadara:schema:store.document.v1');
    verify(rendered);
    expect(validateSchema(rendered.schemaVersion, { ...rendered, unexpected: true }).issues).toContainEqual(expect.objectContaining({ code: 'SCHEMA_ADDITIONAL_PROPERTY', path: '$.unexpected' }));
  });

  it.each(['https://example.invalid/schema.json', 'file:///private/schema.json', '__proto__', 'urn:unknown:schema', 'hadara.store.request.v1#/$defs/absent'])('rejects unregistered or missing references without external access: %s', (ref) => {
    withContextSchema({ $ref: ref }, () => {
      expect(validateSchema(id, value).issues).toContainEqual(expect.objectContaining({ code: 'SCHEMA_REFERENCE_INVALID', path: '$.context' }));
    });
  });

  it('detects local and cross-schema reference cycles without overflowing the stack', () => {
    const loaded = loadSchema(id) as Record<string, any>;
    const other = loadSchema('hadara.capsule.edit.v1') as Record<string, any>;
    const originalDefs = loaded.$defs; const otherLoop = other.$defs.loop;
    loaded.$defs = { loop: { $ref: '#/$defs/loop' } };
    try {
      withContextSchema({ $ref: '#/$defs/loop' }, () => expect(validateSchema(id, value).issues).toContainEqual(expect.objectContaining({ code: 'SCHEMA_REFERENCE_CYCLE' })));
      loaded.$defs.loop = { $ref: 'urn:hadara:schema:capsule.edit.v1#/$defs/loop' };
      other.$defs.loop = { $ref: 'urn:hadara:schema:store.edit.request.v1#/$defs/loop' };
      withContextSchema({ $ref: '#/$defs/loop' }, () => expect(validateSchema(id, value).issues).toContainEqual(expect.objectContaining({ code: 'SCHEMA_REFERENCE_CYCLE' })));
    } finally {
      if (originalDefs === undefined) delete loaded.$defs; else loaded.$defs = originalDefs;
      if (otherLoop === undefined) delete other.$defs.loop; else other.$defs.loop = otherLoop;
    }
  });

  it('bounds deep recursive input but accepts a finite recursive structure and escaped JSON pointers', () => {
    const loaded = loadSchema(id) as Record<string, any>; const originalDefs = loaded.$defs;
    loaded.$defs = { 'node/type~': { type: 'object', additionalProperties: false, properties: { next: { $ref: '#/$defs/node~1type~0' } } } };
    try {
      withContextSchema({ $ref: '#/$defs/node~1type~0' }, () => {
        verify({ ...value, context: { next: { next: {} } } });
        let nested: Record<string, unknown> = {};
        for (let i = 0; i < 200; i += 1) nested = { next: nested };
        expect(validateSchema(id, { ...value, context: nested }).issues).toContainEqual(expect.objectContaining({ code: 'SCHEMA_DEPTH_LIMIT' }));
      });
    } finally { if (originalDefs === undefined) delete loaded.$defs; else loaded.$defs = originalDefs; }
  });
});
