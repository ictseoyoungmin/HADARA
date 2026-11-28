/* Reproducible final S4 contract gate. Run from the freshly built repository root. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const repo = process.cwd();
const load = (name) => require(path.join(repo, 'dist', name));
const { validateSchema } = load('core/schema.js');
const { createOperationalStoreReport } = load('services/operational-store.js');
const { readOperationalReadModel } = load('services/operational-read-model.js');
const { renderOperationalStoreReport, exportOperationalStoreReport, prepareOperationalEditReport, applyOperationalEditReport } = load('services/operational-documents.js');
const { decodeOperationalEdit } = load('services/operational-edit.js');
const { openOperationalSqliteStore } = load('storage/sqlite-operational-store.js');
const { renderOperationalTuiSnapshot } = load('tui/operational.js');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-s4-schema-gate-'));
const dbPath = '.hadara/store/development/contracts.sqlite3';
const projectId = 's4-schema-compatibility';
const editFile = '.hadara/local/edits/task.md';
const requestFile = '.hadara/local/apply.json';
const samples = [];
const clone = (value) => JSON.parse(JSON.stringify(value));
let identity, sequence = 0;
function context() {
  const key = `schema-gate-${++sequence}`;
  return { projectId, storeId: identity.storeId, storeGeneration: identity.generation,
    actorId: 'compatibility-verifier', workspaceId: 'isolated-fixture', operationId: key, requestKey: key };
}
function sample(label, value, expected = true) {
  const json = clone(value);
  const result = validateSchema(json.schemaVersion, json);
  assert.equal(result.ok, expected, `${label}: internal validator ${result.issues.map((item) => `${item.path}:${item.code}`).join(', ')}`);
  samples.push({ label, schemaId: json.schemaVersion, expected, value: json });
  return json;
}
try {
  assert.equal(spawnSync('git', ['init', '--quiet', root]).status, 0);
  fs.writeFileSync(path.join(root, 'source.txt'), 'Schema compatibility fixture.\n');
  const created = createOperationalStoreReport(root, { dbPath, projectId });
  assert.equal(created.ok, true, JSON.stringify(created.issues)); identity = created.store;
  const store = openOperationalSqliteStore(path.join(root, dbPath), { expectedProjectId: projectId, readOnly: false });
  let taskId;
  try {
    taskId = store.mutate({ kind: 'capsule.create', content: { title: 'Contract compatibility', goalMarkdown: 'Original goal.',
      scopeMarkdown: 'Explicit public reports and authored imports.', planMarkdown: 'Render, prepare, apply, retry.', notesMarkdown: 'Unicode: 한글 😀',
      acceptance: [], validationChecks: [], risks: [], handoff: [] } }, context()).receipt.taskId;
    store.mutate({ kind: 'evidence.append', taskId, evidence: { category: 'note', outcome: 'recorded', visibility: 'public',
      summary: 'An actual recorded observation.' } }, context());
  } finally { store.close(); }
  const selection = { dbPath, projectId, taskId };
  const read = sample('selected read', readOperationalReadModel(root, selection));
  sample('Board read', readOperationalReadModel(root, { dbPath, projectId }));
  sample('missing store read', readOperationalReadModel(root, { ...selection, dbPath: '.hadara/store/development/missing.sqlite3' }));
  let exported;
  for (const view of ['TASK', 'HANDOFF', 'EVIDENCE', 'BOARD']) {
    const rendered = sample(`render ${view}`, renderOperationalStoreReport(root, { ...selection, view }));
    sample(`document ${view}`, rendered.document);
    const output = `.hadara/exports/${view}.md`;
    exported = sample(`export ${view}`, exportOperationalStoreReport(root, { ...selection, view, output }));
    sample(`reuse ${view}`, exportOperationalStoreReport(root, { ...selection, view, output }));
    sample(`TUI ${view}`, renderOperationalTuiSnapshot(read, { view, width: 80, height: 24 }));
  }
  const prepared = sample('prepare edit', prepareOperationalEditReport(root, { ...selection, output: editFile }));
  assert.equal(prepared.ok, true);
  const text = fs.readFileSync(path.join(root, editFile), 'utf8').replace('Original goal.', 'Revised goal.');
  fs.writeFileSync(path.join(root, editFile), text);
  const decoded = sample('decoded edit', decodeOperationalEdit(text));
  const request = sample('apply request', { schemaVersion: 'hadara.store.edit.request.v1', context: context(), editFile });
  fs.writeFileSync(path.join(root, requestFile), JSON.stringify(request));
  const applied = sample('apply edit', applyOperationalEditReport(root, { dbPath, requestFile }));
  assert.equal(applied.ok, true);
  const replay = sample('replay edit', applyOperationalEditReport(root, { dbPath, requestFile }));
  assert.equal(replay.replayed, true); assert.deepEqual(replay.receipt, applied.receipt);
  fs.writeFileSync(path.join(root, requestFile), JSON.stringify({ ...request, context: context() }));
  const conflict = sample('stale edit conflict', applyOperationalEditReport(root, { dbPath, requestFile }));
  assert.equal(conflict.ok, false); assert(conflict.issues.some((issue) => issue.code === 'REVISION_CONFLICT'));
  sample('render missing', renderOperationalStoreReport(root, { ...selection, dbPath: '.hadara/store/development/missing.sqlite3', view: 'TASK' }));
  sample('export invalid path', exportOperationalStoreReport(root, { ...selection, view: 'TASK', output: '../outside.md' }));
  sample('TUI missing', renderOperationalTuiSnapshot(readOperationalReadModel(root, { ...selection, dbPath: '.hadara/store/development/missing.sqlite3' })));
  sample('read domain mutation rejected', { ...read, domainWrites: true }, false);
  sample('read identity omission rejected', { ...read, store: undefined }, false);
  const privateRecord = clone(read); privateRecord.snapshot.evidence[0].visibility = 'private'; sample('private evidence rejected', privateRecord, false);
  const locator = clone(read); locator.snapshot.evidence[0].privateManifest = 'forbidden-locator'; sample('private field rejected', locator, false);
  sample('apply wrong receipt kind rejected', { ...applied, receipt: { ...applied.receipt, commandKind: 'capsule.close' } }, false);
  sample('apply replay/write contradiction rejected', { ...applied, replayed: true }, false);
  sample('publication contradiction rejected', { ...exported, output: { ...exported.output, created: true, reused: true } }, false);
  sample('publication incomplete rejected', { ...exported, output: { ...exported.output, complete: false } }, false);
  sample('derived lifecycle edit rejected', { ...decoded, content: { ...decoded.content, lifecycle: 'Done' } }, false);
  sample('invalid base revision rejected', { ...decoded, base: { ...decoded.base, revision: 0 } }, false);
  sample('unsafe integer rejected', { ...decoded, base: { ...decoded.base, revision: Number.MAX_SAFE_INTEGER + 1 } }, false);
  sample('unknown lifecycle rejected', { ...decoded, base: { ...decoded.base, lifecycle: 'closed-valid' } }, false);
  sample('text maximum accepted', { ...decoded, content: { ...decoded.content, notesMarkdown: 'x'.repeat(65536) } });
  sample('text maximum exceeded', { ...decoded, content: { ...decoded.content, notesMarkdown: 'x'.repeat(65537) } }, false);
  sample('Unicode codepoint bound accepted', { ...decoded, content: { ...decoded.content, notesMarkdown: '😀'.repeat(65536) } });
  sample('Unicode codepoint bound exceeded', { ...decoded, content: { ...decoded.content, notesMarkdown: '😀'.repeat(65537) } }, false);
  sample('edit path maximum accepted', { ...request, editFile: '.hadara/local/edits/' + 'x'.repeat(97) + '.md' });
  sample('edit path maximum exceeded', { ...request, editFile: '.hadara/local/edits/' + 'x'.repeat(98) + '.md' }, false);
  sample('edit path traversal rejected', { ...request, editFile: '.hadara/local/edits/../escape.md' }, false);
  sample('context unknown capability rejected', { ...request, context: { ...request.context, fencingEpoch: 7 } }, false);
  const index = JSON.parse(fs.readFileSync(path.join(repo, 'dist/schemas/schema-index.json'), 'utf8'));
  const names = new Set(samples.map((item) => item.schemaId)); names.add('hadara.store.development.v1'); names.add('hadara.store.request.v1');
  const schemas = index.schemas.filter((entry) => names.has(entry.id)).map((entry) => ({ id: entry.id,
    value: JSON.parse(fs.readFileSync(path.join(repo, entry.path.replace(/^src\//, 'dist/')), 'utf8')) }));
  const python = String.raw`
import json,sys
from jsonschema import Draft202012Validator
from referencing import Registry,Resource
payload=json.load(sys.stdin)
resources=[]
schemas={}
for item in payload['schemas']:
    schema=item['value']
    Draft202012Validator.check_schema(schema)
    resource=Resource.from_contents(schema)
    resources.append((schema['$id'],resource))
    resources.append((item['id'],resource))
    schemas[item['id']]=schema
registry=Registry().with_resources(resources)
for sample in payload['samples']:
    validator=Draft202012Validator(schemas[sample['schemaId']],registry=registry)
    errors=list(validator.iter_errors(sample['value']))
    actual=not errors
    if actual!=sample['expected']:
        raise AssertionError(sample['label']+': standard/internal disagreement; '+', '.join(str(e.absolute_path) for e in errors[:3]))
print(json.dumps({'validator':'Draft202012Validator','registeredSchemas':len(schemas),'samples':len(payload['samples']),'valid':sum(s['expected'] for s in payload['samples']),'invalid':sum(not s['expected'] for s in payload['samples']),'agreement':True}))
`;
  const result = spawnSync(process.env.CODEX_PRIMARY_RUNTIME_PYTHON || 'python', ['-c', python], {
    input: JSON.stringify({ schemas, samples }), encoding: 'utf8', timeout: 30000, maxBuffer: 2 * 1024 * 1024
  });
  assert.equal(result.status, 0, `Standard validator failed: ${(result.stderr || result.error?.message || '').slice(0, 4000)}`);
  const summary = JSON.parse(result.stdout);
  console.log(JSON.stringify({ ok: true, nodeVersion: process.versions.node, ...summary }));
} finally { fs.rmSync(root, { recursive: true, force: true }); }
