'use strict';
// Run after a fresh build: node <this-file> <baseline-commit> <staging-name>
// Source is retained with its result so this ignored execution input is reviewable.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const root = process.cwd();
const baselineCommit = process.argv[2];
const stagingName = process.argv[3];
assert.match(baselineCommit || '', /^[a-f0-9]{40}$/);
assert.match(stagingName || '', /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/);
const { captureLegacySources } = require(path.join(root, 'dist/storage/legacy-import-capture.js'));
const { projectLegacyImport } = require(path.join(root, 'dist/storage/legacy-import-project.js'));
const { planLegacyImport, executeLegacyImport } = require(path.join(root, 'dist/storage/legacy-import.js'));
const { openSqliteCapsuleReader } = require(path.join(root, 'dist/storage/sqlite-reader.js'));
const { createLegacyFileReader } = require(path.join(root, 'dist/storage/legacy-file-reader.js'));
const { createStoreInspectReport } = require(path.join(root, 'dist/services/store-inspect.js'));
const { validateSchema } = require(path.join(root, 'dist/core/schema.js'));
const sha = (bytes) => 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');
const baseline = execFileSync('git', ['ls-tree', '-rz', '--full-tree', baselineCommit, '--', 'tasks'], { cwd: root, maxBuffer: 16 * 1024 * 1024 }).toString().split('\0').filter(Boolean).map((line) => {
  const [mode, type, objectId, filename] = /^(\d+) (\S+) ([a-f0-9]+)\t([\s\S]+)$/.exec(line).slice(1);
  assert.equal(type, 'blob');
  assert.notEqual(mode, '120000');
  return { mode, objectId, filename };
});
function preserveBaseline() {
  for (const item of baseline) {
    const bytes = fs.readFileSync(path.join(root, item.filename));
    const objectId = crypto.createHash('sha1').update(Buffer.from(`blob ${bytes.length}\0`)).update(bytes).digest('hex');
    assert.equal(objectId, item.objectId, `Pre-existing capsule changed: ${item.filename}`);
  }
}
function stageFiles() {
  const base = path.join(root, '.hadara/store/staging');
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base).sort().map((filename) => {
    const value = path.join(base, filename);
    const stat = fs.lstatSync(value);
    assert.equal(stat.isSymbolicLink(), false);
    return [filename, stat.isFile() ? sha(fs.readFileSync(value)) : 'directory'];
  });
}
const dbPath = `.hadara/store/staging/${stagingName}.sqlite3`;
const options = { projectId: 'HADARA', dbPath };
preserveBaseline();
const captured = captureLegacySources(root);
const input = projectLegacyImport(captured, options.projectId);
const beforePlanFiles = stageFiles();
const planned = planLegacyImport(root, options);
assert.equal(planned.ok, true, JSON.stringify(planned.issues));
assert.equal(validateSchema(planned.schemaVersion, planned).ok, true);
assert.equal(planned.inventoryDigest, captured.inventoryDigest);
assert.deepEqual(stageFiles(), beforePlanFiles, 'Planning mutated the staging directory');
const imported = executeLegacyImport(root, { ...options, planHash: planned.planHash });
assert.equal(imported.ok, true, JSON.stringify(imported.issues));
assert.equal(validateSchema(imported.schemaVersion, imported).ok, true);
assert.equal(imported.reused, false);
assert.deepEqual(imported.writes, [dbPath]);
const sealedFiles = stageFiles();
const reader = openSqliteCapsuleReader(path.join(root, dbPath), { expectedProjectId: options.projectId });
const db = new DatabaseSync(path.join(root, dbPath), { readOnly: true });
let projectedEvidence = 0;
let parityTasks = 0;
let rawSources = 0;
let rawEvidenceRows = 0;
try {
  const sources = new Map(input.sources.map((item) => [item.sourceKey, item]));
  for (const row of db.prepare('SELECT source_key, sha256, byte_length, bytes FROM import_sources ORDER BY source_key').iterate()) {
    const original = sources.get(row.source_key);
    assert.ok(original);
    assert.equal(row.sha256, original.sha256);
    assert.equal(row.byte_length, original.bytes.byteLength);
    assert.deepEqual(Buffer.from(row.bytes), Buffer.from(original.bytes));
    rawSources++;
  }
  assert.equal(rawSources, sources.size);
  const records = new Map(input.evidence.map((item) => [item.recordId, item]));
  for (const row of db.prepare('SELECT record_id, legacy_id, source_key, physical_line, parser_line, raw_json FROM evidence_records').iterate()) {
    const original = records.get(row.record_id);
    assert.ok(original);
    assert.equal(row.legacy_id, original.legacyId);
    assert.equal(row.source_key, original.sourceKey);
    assert.equal(row.physical_line, original.physicalLine);
    assert.equal(row.parser_line, original.parserLine);
    assert.equal(row.raw_json, original.rawJson);
    rawEvidenceRows++;
  }
  assert.equal(rawEvidenceRows, records.size);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM evidence_relations').get().count, input.relations.length);
  const legacy = createLegacyFileReader(root);
  const materialWithoutAvailability = ({ availability, ...material }) => material;
  const comparableEvidence = (item, alias) => ({ ...item, taskId: alias, artifacts: item.artifacts.map(materialWithoutAvailability) });
  for (const original of input.capsules) {
    const file = legacy.readSnapshot({ kind: 'task', taskId: original.alias, includePrivate: true }).snapshot;
    const stored = reader.readSnapshot({ kind: 'task', taskId: original.alias, includePrivate: true }).snapshot;
    assert.ok(file);
    assert.ok(stored);
    assert.equal(stored.identity.alias, file.identity.alias);
    assert.equal(stored.identity.kind, 'permanent');
    assert.equal(stored.identity.id, original.taskId);
    assert.equal(stored.contentRevision.persisted, true);
    assert.equal(stored.contentRevision.revision, 1);
    assert.equal(stored.title, file.title);
    assert.deepEqual(stored.lifecycle, file.lifecycle);
    assert.deepEqual(stored.authored, file.authored);
    assert.deepEqual(stored.derived.acceptanceReadiness, file.derived.acceptanceReadiness);
    assert.deepEqual(stored.derived.proof, file.derived.proof);
    assert.deepEqual(stored.evidence.map((item) => comparableEvidence(item, original.alias)), file.evidence.map((item) => comparableEvidence(item, original.alias)), original.alias);
    const revision = db.prepare('SELECT legacy_content_digest, board_rows_json FROM capsule_revisions WHERE task_id = ?').get(original.taskId);
    assert.equal(revision.legacy_content_digest, file.contentRevision.digest);
    assert.deepEqual(JSON.parse(revision.board_rows_json), original.boardRows);
    projectedEvidence += file.evidence.length;
    parityTasks++;
  }
  const all = reader.readSnapshot({ kind: 'list' });
  assert.equal(all.capsules.length, input.capsules.length);
  assert.equal(all.capsules.some((item) => item.legacy !== undefined), false);
  const inspected = createStoreInspectReport(root, { dbPath, projectId: options.projectId });
  assert.equal(inspected.ok, true, JSON.stringify(inspected.issues));
  assert.equal(validateSchema(inspected.schemaVersion, inspected).ok, true);
  assert.equal(inspected.store.tasks.length, Math.min(20, input.capsules.length));
  assert.equal(inspected.store.historicalProof, 'not-reverified');
  assert.deepEqual(inspected.writes, []);
  for (const alias of ['T-0001', 'T-0003', 'T-0006', 'T-0007']) {
    const selected = reader.inspect({ taskId: alias });
    assert.equal(selected.tasks[0].migrationState, 'needs-resolution');
  }
} finally { db.close(); reader.close(); }
assert.deepEqual(stageFiles(), sealedFiles, 'Read-only inspection changed staging files');
const retry = executeLegacyImport(root, { ...options, planHash: planned.planHash });
assert.equal(retry.ok, true, JSON.stringify(retry.issues));
assert.equal(retry.reused, true);
assert.deepEqual(retry.writes, []);
assert.deepEqual(retry.receipt, imported.receipt);
assert.deepEqual(stageFiles(), sealedFiles, 'Retry changed the sealed import');
assert.equal(captureLegacySources(root).inventoryDigest, captured.inventoryDigest, 'Original source inventory changed');
preserveBaseline();
assert.equal(fs.existsSync(path.join(root, '.hadara/store/binding.json')), false);
const runtimeProbe = new DatabaseSync(':memory:');
const sqliteVersion = runtimeProbe.prepare('SELECT sqlite_version() AS version').get().version;
runtimeProbe.close();
const report = {
  scriptDigest: sha(fs.readFileSync(__filename)),
  schemaVersion: 'hadara.dev.s2_repository_verification.v1',
  ok: true,
  observedAt: new Date().toISOString(),
  runtime: { node: process.versions.node, sqlite: sqliteVersion, platform: process.platform },
  baseline: { commit: baselineCommit, unchangedTrackedCapsuleFiles: baseline.length, manifestDigest: sha(JSON.stringify(baseline)) },
  inventory: { digest: captured.inventoryDigest, counts: planned.counts, resolutionState: planned.resolutionState, issues: planned.issues },
  checks: { rawSources, rawEvidenceRows, parityTasks, parityEvidence: projectedEvidence, originalCompatibilityIdsAndOrdinals: true, boardRowsAndExtraColumns: true, sourceBytesIdentical: true, independentPermanentIds: true, fourMissingIndexesPreserved: true, readOnlyZeroWrites: true, sameInputRetryReceiptAndBytes: true, originalFilesUnchanged: true, activationUnchanged: true },
  receipt: imported.receipt,
  artifact: { path: dbPath, digest: sha(fs.readFileSync(path.join(root, dbPath))), publicExport: false, restoreQualified: false },
  scope: 'Actual local repository snapshot; no DB cutover, no fresh close claims, no backup/restore or power-loss qualification.'
};
console.log(JSON.stringify(report, null, 2));
