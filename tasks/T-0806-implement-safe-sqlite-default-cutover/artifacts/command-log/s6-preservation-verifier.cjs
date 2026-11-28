'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const root = path.resolve(__dirname, '../../../..');
const baseline = '93da4ae4249bd5b1bd5e816a070ccabc8ff71ace';
const digest = bytes => 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');
const git = args => execFileSync('git', ['-C', root, ...args], { maxBuffer: 64 * 1024 * 1024, timeout: 30000 });
const { captureLegacySources } = require(path.join(root, 'dist/storage/legacy-import-capture.js'));
const { projectLegacyImport } = require(path.join(root, 'dist/storage/legacy-import-project.js'));
const { validateStoredLegacyHistory } = require(path.join(root, 'dist/storage/sqlite-operational-history.js'));
const { inspectOperationalBackupSnapshot, restoreOperationalBackupSnapshot } = require(path.join(root, 'dist/storage/sqlite-operational-recovery.js'));
const { assertSchema } = require(path.join(root, 'dist/core/schema.js'));
const { canonicalOperationalJson } = require(path.join(root, 'dist/storage/operational-domain.js'));
const { createStoreInspectReport } = require(path.join(root, 'dist/services/store-inspect.js'));
const observed = [];
function cli(project, args) {
  const value = JSON.parse(execFileSync(process.execPath, [path.join(root, 'dist/cli/main.js'), ...args, '--project', project, '--json'], {
    cwd: root, encoding: 'utf8', timeout: 180000, maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, HADARA_HOME: frozen.privateRoot }
  }));
  assert.equal(value.ok, true, JSON.stringify(value.issues));
  assertSchema(value.schemaVersion, value);
  observed.push({ name: args.join(' '), schemaId: value.schemaVersion, value, valid: true });
  return value;
}
const preserved = [];
for (const entry of git(['ls-tree', '-r', '-z', baseline, '--', 'tasks/']).toString('utf8').split('\0').filter(Boolean)) {
  const match = /^(\d+) blob ([0-9a-f]+)\t(.+)$/.exec(entry); assert.ok(match);
  const [, mode, expected, relative] = match;
  const target = path.join(root, relative), stat = fs.lstatSync(target);
  assert.ok(stat.isFile() && !stat.isSymbolicLink());
  assert.equal((stat.mode & 0o111) !== 0, mode === '100755');
  const bytes = fs.readFileSync(target);
  const actual = crypto.createHash('sha1').update(Buffer.from(`blob ${bytes.length}\0`)).update(bytes).digest('hex');
  assert.equal(actual, expected, `Historical bytes changed: ${relative}`);
  preserved.push([relative, expected, bytes.length]);
}
for (const relative of ['package.json', 'package-lock.json', '.hadara/docs-registry.json']) {
  assert.deepEqual(fs.readFileSync(path.join(root, relative)), git(['show', `${baseline}:${relative}`]), `${relative} changed`);
}
const commonGit = path.resolve(root, git(['rev-parse', '--git-common-dir']).toString('utf8').trim());
const primaryRoot = path.dirname(commonGit);
const relativeDb = '.hadara/store/staging/s2-repository-20261128.sqlite3';
const sealedDb = path.join(primaryRoot, relativeDb);
const expectedSealedDigest = 'sha256:09fffee4eb754444ccd5c84be52d590894c713b3f5b1b31de8ffe3cf70b21965';
assert.equal(digest(fs.readFileSync(sealedDb)), expectedSealedDigest);
const sealedDirectory = fs.readdirSync(path.dirname(sealedDb)).sort();
assert.equal(createStoreInspectReport(primaryRoot, { dbPath: relativeDb, limit: 1 }).ok, true);
assert.equal(digest(fs.readFileSync(sealedDb)), expectedSealedDigest);
assert.deepEqual(fs.readdirSync(path.dirname(sealedDb)).sort(), sealedDirectory);
for (const suffix of ['-wal', '-shm', '-journal']) assert.equal(fs.existsSync(sealedDb + suffix), false);

// Capture once, then operate only on an isolated replica. Historical malformed
// records are preserved as unresolved history, never silently repaired.
const frozen = captureLegacySources(root);
const projectId = 'project:hadara-s6-frozen-repository';
const expected = projectLegacyImport(frozen, projectId);
const mirror = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-s6-full-migration-'));
try {
  for (const directory of frozen.directories.filter(value => value.startsWith('project:'))) fs.mkdirSync(path.join(mirror, directory.slice(8)), { recursive: true });
  for (const source of frozen.sources.filter(value => value.owner === 'project')) {
    const target = path.join(mirror, source.path); fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, source.bytes, { mode: fs.lstatSync(path.join(root, source.path)).mode & 0o777 });
  }
  const plan = cli(mirror, ['store', 'migrate', '--project-id', projectId]);
  assert.equal(plan.inventoryDigest, frozen.inventoryDigest);
  assert.equal(fs.existsSync(path.join(mirror, '.hadara/store')), false);
  const executionStartedAt = Date.now();
  const activated = cli(mirror, ['store', 'migrate', '--project-id', projectId, '--execute', '--plan-hash', plan.planHash, '--known-writers-stopped']);
  assert.equal(activated.counts.tasks, expected.capsules.length);
  assert.equal(activated.counts.unresolved, expected.unresolved.length);
  const dbPath = path.join(mirror, activated.dbPath);
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const actual = validateStoredLegacyHistory(db, projectId);
    assert.ok(Date.parse(actual.importedAt) >= executionStartedAt && Date.parse(actual.importedAt) <= Date.now(), 'Import timestamp belongs to the executed migration, not the earlier independent projection.');
    expected.importedAt = actual.importedAt;
    assert.deepEqual(actual, expected);
  } finally { db.close(); }
  const read = cli(mirror, ['task', 'read', '--task', 'T-0805']);
  assert.equal(read.readModel.historical.importedHistory.historicalProof, 'not-reverified');
  const binding = JSON.parse(fs.readFileSync(path.join(mirror, '.hadara/store/binding.json'), 'utf8'));
  const snapshot = inspectOperationalBackupSnapshot(path.join(mirror, binding.recovery.backupPath), { expectedProjectId: projectId });
  const restored = path.join(mirror, 'independently-restored.sqlite3');
  const recovery = restoreOperationalBackupSnapshot(path.join(mirror, binding.recovery.backupPath), restored, { expectedProjectId: projectId, actorId: 'preservation-verifier', workspaceId: 'replica' });
  assert.notEqual(recovery.store.generation, activated.store.generation);
  const restoredDb = new DatabaseSync(restored, { readOnly: true });
  try { assert.deepEqual(validateStoredLegacyHistory(restoredDb, projectId), expected); } finally { restoredDb.close(); }
  for (const source of frozen.sources.filter(value => value.owner === 'project' && value.path !== '.hadara/project.json')) {
    assert.deepEqual(fs.readFileSync(path.join(mirror, source.path)), source.bytes, `Migrated original changed: ${source.path}`);
  }
  const archive = JSON.parse(fs.readFileSync(path.join(mirror, binding.recovery.originalsPath, 'manifest.json'), 'utf8'));
  for (const source of frozen.sources) {
    const entry = archive.files.find(value => value.sourceKey === source.sourceKey); assert.ok(entry);
    assert.deepEqual(fs.readFileSync(path.join(mirror, binding.recovery.originalsPath, entry.object)), source.bytes);
  }
  if (process.env.HADARA_S6_SCHEMA_CASES) fs.writeFileSync(process.env.HADARA_S6_SCHEMA_CASES, JSON.stringify(observed, null, 2) + '\n');
  console.log(JSON.stringify({ schemaVersion: 'hadara.s6.preservation-verification.v1', ok: true, baseline, verifierDigest: digest(fs.readFileSync(__filename)),
    unchangedTrackedCapsuleFiles: preserved.length, trackedInventoryDigest: digest(JSON.stringify(preserved)),
    packageAndStaticRegistryPreserved: true, sealedS2Digest: expectedSealedDigest, sealedS2ReadNoSidecars: true,
    frozenInventoryDigest: frozen.inventoryDigest, frozenSourceFiles: frozen.sources.length,
    frozenSourceBytes: frozen.sources.reduce((sum, file) => sum + file.bytes.length, 0),
    migratedCapsules: expected.capsules.length, retainedEvidenceRows: expected.evidence.length,
    retainedUnresolvedReferences: expected.unresolved.length,
    exactHistoryDigest: digest(canonicalOperationalJson({ ...expected, sources: expected.sources.map(({ bytes, ...file }) => ({ ...file, bytes: Buffer.from(bytes).toString('base64') })) })),
    originalArchiveBytesEqual: true, restoredHistoryEqual: true, generationChanged: true,
    backupLogicalDigest: snapshot.snapshot.logicalDigest, actualCliReports: observed.length,
    rootAuthorityUnchanged: !fs.existsSync(path.join(root, '.hadara/store/binding.json')),
    nodeVersion: process.versions.node, platform: process.platform
  }, null, 2));
} finally { fs.rmSync(mirror, { recursive: true, force: true }); }
