import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Run after npm run build. Every lifecycle/authority mutation below uses the
// actual built CLI. Artifact exchange contains only synthetic sealed snapshots
// and declared source files, never live DB sidecars, bindings or Git metadata.
const packageRoot = process.env.HADARA_S6_PACKAGE_ROOT
  ? path.resolve(process.env.HADARA_S6_PACKAGE_ROOT) : fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(path.join(packageRoot, 'package.json'));
const { argvReportFields } = require('./dist/services/validation-execution.js');
const { captureValidationSubject } = require('./dist/services/validation-subject.js');
const { VALIDATION_OPERATIONAL_SOURCE_POLICY } = require('./dist/evidence/validation-attempt.js');
const { inspectOperationalBackupSnapshot } = require('./dist/storage/sqlite-operational-recovery.js');
const { operationalDigest } = require('./dist/storage/operational-domain.js');
const { sha256 } = require('./dist/storage/sqlite-runtime.js');
const cliPath = path.join(packageRoot, 'dist/cli/main.js');
const verifierDigest = sha256(fs.readFileSync(fileURLToPath(import.meta.url)));
const cliDigest = sha256(fs.readFileSync(cliPath));
const schemaCases = [];
let cliInvocations = 0;
const counterPath = '.hadara/local/platform-counter';
const contentPath = '.hadara/local/platform-content.json';
const backupPath = '.hadara/backups/platform-closed';
const argv = ['node', 'check.cjs'];
const argvHash = argvReportFields(argv, false).argvHash;
const privateText = 'Synthetic S6 private object: 한글 café 🚀\n';
const sourceText = 'Synthetic S6 UTF-8 source: 한글 café 🚀\n';
const sourcePaths = ['.gitattributes', '.gitignore', '.hadara/project.json', '.hadara/documents.json',
  '.hadara/context/READ_MAP.md', 'AGENTS.md', 'docs/HADARA_WORKFLOW.md', 'docs/PROJECT_OVERVIEW.md',
  'check.cjs', 'fixture.txt'].sort();
const sourceFiles = {
  '.gitattributes': '* -text\n',
  'fixture.txt': sourceText,
  'check.cjs': `const assert = require('node:assert/strict');
const fs = require('node:fs');
assert.equal(fs.readFileSync('fixture.txt', 'utf8'), ${JSON.stringify(sourceText)});
fs.mkdirSync('.hadara/local', { recursive: true });
const counter = ${JSON.stringify(counterPath)};
const before = fs.existsSync(counter) ? Number(fs.readFileSync(counter, 'utf8')) : 0;
assert.ok(Number.isSafeInteger(before) && before >= 0);
fs.writeFileSync(counter, String(before + 1));
console.log('S6 portable UTF-8 check passed.');
`
};

function environment(extra = {}) {
  const env = { ...process.env, ...extra };
  for (const key of Object.keys(env)) if (key.toUpperCase().startsWith('GIT_') && !Object.hasOwn(extra, key)) delete env[key];
  return env;
}
function git(root, args, extra = {}) {
  return execFileSync('git', ['-C', root, '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args],
    { env: environment(extra), encoding: 'utf8', timeout: 15000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
}
function temporaryProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara s6 native '));
  git(root, ['init', '--quiet', '--initial-branch=platform-fixture', '--object-format=sha1']);
  return root;
}
function write(root, relative, bytes) {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, bytes, { mode: 0o600 });
}
function commitSource(root, files) {
  git(root, ['add', '--', ...files]);
  git(root, ['-c', 'user.name=S6 Fixture', '-c', 'user.email=s6-fixture@example.invalid', 'commit', '--quiet', '-m', 'S6 portable source'],
    { GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z' });
}
function sample(name, value) {
  if (value && typeof value === 'object' && typeof value.schemaVersion === 'string') {
    schemaCases.push({ name, schemaId: value.schemaVersion, value, valid: true });
  }
}
function cli(root, args, expectedFailure) {
  const separator = args.indexOf('--');
  const head = separator < 0 ? args : args.slice(0, separator);
  const child = separator < 0 ? [] : args.slice(separator);
  const result = spawnSync(process.execPath, [cliPath, ...head, '--project', root, '--json', ...child],
    { cwd: root, env: environment(), encoding: 'utf8', timeout: 45000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
  assert.equal(result.error, undefined, `CLI ${head.join(' ')} did not execute: ${result.error}`);
  let report;
  try { report = JSON.parse(result.stdout); }
  catch { assert.fail(`CLI ${head.join(' ')} returned no complete JSON: ${result.stdout}\n${result.stderr}`); }
  const name = `${++cliInvocations}:${head.slice(0, 2).join('.')}`;
  sample(name, report);
  for (const field of ['operation', 'readModel', 'document']) sample(`${name}:${field}`, report[field]);
  if (expectedFailure) {
    assert.notEqual(result.status, 0, `${name} must reject the selected stale/unsupported input.`);
    assert.equal(report.ok, false, `${name} unexpectedly succeeded.`);
    const codes = [...(report.issues ?? []).map(issue => issue.code), report.error?.code].filter(Boolean);
    assert.ok(codes.includes(expectedFailure), `${name} expected ${expectedFailure}: ${JSON.stringify(report)}`);
  } else {
    assert.equal(result.status, 0, `${name} failed: ${JSON.stringify(report)}\n${result.stderr}`);
    assert.equal(report.ok, true, `${name} failed: ${JSON.stringify(report.issues)}`);
  }
  return report;
}
function subject(root) {
  const captured = captureValidationSubject(root, { policy: VALIDATION_OPERATIONAL_SOURCE_POLICY });
  assert.equal(captured.state, 'available', JSON.stringify(captured));
  return captured;
}
function read(root, taskId) { return cli(root, ['task', 'read', '--task', taskId]); }
function noCapsuleFiles(root) {
  assert.equal(fs.existsSync(path.join(root, 'tasks')), false);
  assert.equal(fs.existsSync(path.join(root, 'docs/TASK_BOARD.md')), false);
}
function content(title) {
  return { title, goalMarkdown: 'Complete a native SQLite capsule through the ordinary CLI.',
    scopeMarkdown: 'Synthetic native filesystem qualification.', planMarkdown: 'Author, validate, close and transfer a verified backup.',
    notesMarkdown: 'Edit before validation.',
    acceptance: [{ id: 'AC-1', criterion: 'The UTF-8 check executes once and passes.', origin: 'original', required: true,
      deferrable: false, status: 'Pending', rawStatus: 'Pending', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] }],
    validationChecks: [{ id: 'check:portable', label: 'S6 portable UTF-8 check', required: true, argvHash, requiredProvenance: 'executed', evidenceRefs: [] }], risks: [],
    handoff: [{ id: 'handoff:complete', phase: 'pre-close', action: 'The declared fixture work is complete.', disposition: 'terminal',
      createTaskAllowed: false, reason: 'No remaining work for this synthetic capsule.', requiredReading: [], resolutionRefs: [] }] };
}
function copyBackup(source, target) {
  assert.deepEqual(fs.readdirSync(source).sort(), ['manifest.json', 'store.sqlite3']);
  fs.mkdirSync(target, { recursive: true });
  for (const file of ['manifest.json', 'store.sqlite3']) {
    assert.ok(fs.lstatSync(path.join(source, file)).isFile());
    fs.copyFileSync(path.join(source, file), path.join(target, file), fs.constants.COPYFILE_EXCL);
  }
}
function fingerprint(directory) {
  return { files: fs.readdirSync(directory).sort(), manifest: sha256(fs.readFileSync(path.join(directory, 'manifest.json'))),
    database: sha256(fs.readFileSync(path.join(directory, 'store.sqlite3'))) };
}
function recover(root, backup) {
  const plan = cli(root, ['store', 'recover', '--backup', backup]);
  return cli(root, ['store', 'recover', '--backup', backup, '--execute', '--plan-hash', plan.planHash, '--known-writers-stopped']);
}
function verifyPreservedObject(directory, projectId) {
  const verified = inspectOperationalBackupSnapshot(directory, { expectedProjectId: projectId });
  assert.equal(verified.snapshot.identity.schemaVersion, 4);
  assert.ok(verified.snapshot.objects.some(object => Buffer.from(object.bytes).equals(Buffer.from(privateText))));
  return verified;
}

function migrationAndRollback() {
  const root = temporaryProject();
  const projectId = 'project:s6-synthetic-legacy';
  const taskBase = 'tasks/T-0001-original';
  const originals = {
    '.hadara/docs-registry.json': Buffer.from(JSON.stringify({ schemaVersion: 'hadara.docs.registry.v1', registryVersion: 1,
      projectProfile: 'basic', documents: [], extension: { retained: 'exact legacy metadata' } }, null, 3) + '\n'),
    [`${taskBase}/TASK.md`]: Buffer.from('# Historical 한글\r\n\r\n## Identity\r\n\r\n| Field | Value |\r\n|---|---|\r\n| Status | Done |\r\n\r\n## Goal\r\n\r\nPreserve original intent.\r\n\r\n## Acceptance\r\n\r\n| ID | Criterion | State | Evidence |\r\n|---|---|---|---|\r\n| AC-1 | Historical check | Pending | missing-reference |\r\n'),
    [`${taskBase}/HANDOFF.md`]: Buffer.from('# Handoff\nOriginal unresolved narrative.\n'),
    [`${taskBase}/EVIDENCE.md`]: Buffer.from('# Evidence\nOriginal failed result.\n'),
    [`${taskBase}/evidence.jsonl`]: Buffer.from(JSON.stringify({ schemaVersion: 'hadara.evidence.v1', time: '2000-01-01T00:00:00Z', taskId: 'T-0001',
      kind: 'test-log', summary: 'Synthetic historical failure', result: 'failed', visibility: 'public', extension: 'preserved' }) + '\nnot-json\n'),
    [`${taskBase}/unknown/raw.bin`]: Buffer.from([0, 255, 13, 10, 42]),
    'docs/TASK_BOARD.md': Buffer.from('# Board\n\n| ID | Title | Status | Capsule | Notes |\n|---|---|---|---|---|\n| T-0001 | Historical | Done | tasks/T-0001-original | Retained |\n')
  };
  try {
    write(root, '.gitattributes', '* -text\n');
    write(root, '.gitignore', '.hadara/local/\n.hadara/store/\n.hadara/backups/\n');
    for (const [name, bytes] of Object.entries(originals)) write(root, name, bytes);
    commitSource(root, ['.gitattributes', '.gitignore', ...Object.keys(originals)]);
    const plan = cli(root, ['store', 'migrate', '--project-id', projectId]);
    assert.equal(fs.existsSync(path.join(root, '.hadara/store')), false, 'Migration planning must not create a store.');
    const migrated = cli(root, ['store', 'migrate', '--project-id', projectId, '--execute', '--plan-hash', plan.planHash, '--known-writers-stopped']);
    assert.equal(migrated.store.schemaVersion, 4);
    const historical = read(root, 'T-0001');
    assert.equal(historical.phase, 'historical');
    assert.equal(historical.readModel.historical.importedHistory.historicalProof, 'not-reverified');
    assert.ok(historical.readModel.historical.evidence.some(record => record.outcome === 'failed'));
    assert.ok(historical.readModel.historical.importedHistory.unresolvedReferences.length > 0);
    assert.equal(historical.readModel.inspection.counts.proofs, 0);
    cli(root, ['task', 'close', '--task', 'T-0001'], 'CAPSULE_NATIVE_REQUIRED');
    const initial = inspectOperationalBackupSnapshot(path.join(root, migrated.recovery.backupPath), { expectedProjectId: projectId });
    for (const [name, bytes] of Object.entries(originals)) {
      assert.deepEqual(fs.readFileSync(path.join(root, name)), bytes);
      const archived = initial.snapshot.tables.legacy_sources.find(row => row.source_key === `project:${name}`);
      assert.ok(archived, `Missing archived original ${name}.`);
      assert.deepEqual(Buffer.from(archived.bytes_base64, 'base64'), bytes);
    }
    const newer = cli(root, ['task', 'create', 'Work created after migration', '--request-key', 'newer-db-work']).operation.receipt;
    const rollbackPlan = cli(root, ['store', 'rollback']);
    const rolledBack = cli(root, ['store', 'rollback', '--execute', '--plan-hash', rollbackPlan.planHash, '--known-writers-stopped', '--recovery-point', 'pre-cutover']);
    assert.equal(rolledBack.authority, 'legacy-files');
    assert.equal(cli(root, ['store', 'authority']).authority, 'legacy-files');
    assert.equal(fs.existsSync(path.join(root, '.hadara/project.json')), false);
    for (const [name, bytes] of Object.entries(originals)) assert.deepEqual(fs.readFileSync(path.join(root, name)), bytes);
    const latest = inspectOperationalBackupSnapshot(path.join(root, rolledBack.preservedBackup.path), { expectedProjectId: projectId });
    assert.ok(latest.snapshot.tables.capsule_revisions.some(row => row.task_id === newer.taskId && row.title === 'Work created after migration'));
    assert.equal(latest.snapshot.tables.legacy_sources.length, initial.snapshot.tables.legacy_sources.length);
    assert.ok(fs.existsSync(path.join(root, migrated.dbPath)), 'Rollback retains the newer database bytes.');
    return { schemaVersion: 4, rawOriginalFiles: Object.keys(originals).length, rawOriginalDigest: operationalDigest(Object.entries(originals).map(([name, bytes]) => [name, sha256(bytes)])),
      failedHistoryRetained: true, historicalProofReverified: false, latestDatabaseWorkPreserved: true,
      restoredAuthority: rolledBack.authority, preservedCounts: latest.snapshot.counts };
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

function produce(output) {
  const root = temporaryProject();
  try {
    const plan = cli(root, ['init']);
    assert.equal(plan.projectMode, 'greenfield');
    const initialized = cli(root, ['init', '--execute', '--plan-hash', plan.planHash]);
    assert.equal(initialized.mode, 'applied');
    noCapsuleFiles(root);
    for (const [name, text] of Object.entries(sourceFiles)) write(root, name, text);
    commitSource(root, sourcePaths);
    const version = cli(root, ['version']);
    assert.equal(version.storageProtocol, 1);
    assert.equal(path.resolve(version.cliEntry), path.resolve(cliPath));
    const authority = cli(root, ['store', 'authority']);
    const projectId = authority.projectId;
    assert.equal(authority.authority, 'project');
    assert.equal(authority.store.schemaVersion, 4);
    sample('actual project configuration', JSON.parse(fs.readFileSync(path.join(root, '.hadara/project.json'), 'utf8')));
    sample('actual document registry', JSON.parse(fs.readFileSync(path.join(root, '.hadara/documents.json'), 'utf8')));
    const beforeSubject = subject(root);
    const task = cli(root, ['task', 'create', 'Portable closed native capsule', '--request-key', 'portable-create']).operation.receipt;
    const authored = content('Portable closed native capsule');
    write(root, contentPath, JSON.stringify(authored));
    const update = cli(root, ['task', 'update', '--task', task.taskId, '--expected-revision', '1', '--content-file', contentPath, '--request-key', 'portable-author']).operation.receipt;
    const draft = '.hadara/local/edits/portable.md';
    cli(root, ['task', 'edit', '--task', task.taskId, '--output', draft]);
    const draftText = fs.readFileSync(path.join(root, draft), 'utf8');
    assert.ok(draftText.includes('Edit before validation.'));
    write(root, '.hadara/local/edits/stale.md', draftText);
    write(root, draft, draftText.replace('Edit before validation.', 'Edited through a revision-bound document.'));
    const edited = cli(root, ['task', 'apply-edit', '--edit-file', draft, '--request-key', 'portable-edit']).document.receipt;
    assert.equal(edited.revision, update.revision + 1);
    cli(root, ['task', 'apply-edit', '--edit-file', '.hadara/local/edits/stale.md', '--request-key', 'portable-stale-edit'], 'REVISION_CONFLICT');
    const validationArgs = ['validation', 'run', '--task', task.taskId, '--check', 'check:portable', '--expected-revision', String(edited.revision),
      '--request-key', 'portable-validation', '--timeout-ms', '15000', '--', ...argv];
    const executed = cli(root, validationArgs).operation;
    assert.equal(executed.validation.commandExecuted, true);
    const retry = cli(root, validationArgs).operation;
    assert.equal(retry.replayed, true);
    assert.equal(retry.validation.commandExecuted, false);
    assert.deepEqual(retry.resultReceipt, executed.resultReceipt);
    assert.equal(fs.readFileSync(path.join(root, counterPath), 'utf8'), '1');
    write(root, '.hadara/local/private-object.txt', privateText);
    cli(root, ['evidence', 'add-command', '--task', task.taskId, '--category', 'note', '--outcome', 'recorded', '--private',
      '--summary', 'Synthetic private UTF-8 object.', '--artifact-file', '.hadara/local/private-object.txt', '--request-key', 'portable-private-object']);
    const complete = read(root, task.taskId).readModel.snapshot.content;
    complete.acceptance[0] = { ...complete.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [executed.resultReceipt.evidenceId] };
    complete.validationChecks[0].evidenceRefs = [executed.resultReceipt.evidenceId];
    write(root, contentPath, JSON.stringify(complete));
    const completed = cli(root, ['task', 'update', '--task', task.taskId, '--expected-revision', String(edited.revision), '--content-file', contentPath, '--request-key', 'portable-completion']).operation.receipt;
    const closeArgs = ['task', 'close', '--task', task.taskId, '--expected-revision', String(completed.revision), '--request-key', 'portable-close'];
    const closed = cli(root, closeArgs).operation;
    const closeReplay = cli(root, closeArgs).operation;
    assert.equal(closeReplay.replayed, true);
    assert.deepEqual(closeReplay.receipt, closed.receipt);
    const closedView = read(root, task.taskId).readModel;
    assert.equal(closedView.snapshot.proofApplicability, 'current');
    assert.equal(closedView.snapshot.proof.id, closed.receipt.proofId);
    for (const view of ['TASK', 'HANDOFF', 'EVIDENCE', 'BOARD']) {
      const selection = view === 'BOARD' ? [] : ['--task', task.taskId];
      cli(root, ['task', 'render', '--view', view, ...selection]);
      cli(root, ['task', 'export', '--view', view, ...selection, '--output', `.hadara/exports/${view}.md`]);
    }
    fs.rmSync(path.join(root, '.hadara/exports'), { recursive: true });
    fs.rmSync(path.join(root, '.hadara/local/edits'), { recursive: true });
    assert.equal(read(root, task.taskId).readModel.snapshotDigest, closedView.snapshotDigest);
    assert.deepEqual(subject(root), beforeSubject);
    noCapsuleFiles(root);
    const backup = cli(root, ['store', 'backup', '--db', '@project', '--project-id', projectId, '--output', backupPath, '--include-private']);
    assert.equal(backup.backup.directorySync, process.platform === 'win32' ? 'not-supported' : 'synced');
    const inspected = cli(root, ['store', 'backup-inspect', '--backup', backupPath, '--project-id', projectId]);
    assert.equal(inspected.verified.manifestDigest, backup.backup.manifestDigest);
    verifyPreservedObject(path.join(root, backupPath), projectId);
    const portableSources = Object.fromEntries(sourcePaths.map(name => [name, fs.readFileSync(path.join(root, name), 'utf8')]));
    fs.mkdirSync(output, { recursive: false });
    copyBackup(path.join(root, backupPath), path.join(output, 'backup'));
    const descriptor = { schemaVersion: 'hadara.s6.platform.fixture.v1', verifierDigest, sourcePlatform: process.platform,
      projectId, origin: authority.store, sourceFiles: portableSources, sourceFilesDigest: operationalDigest(portableSources), sourceSubject: beforeSubject,
      backupManifestDigest: backup.backup.manifestDigest, closedSnapshot: closedView.snapshot, closeRevision: completed.revision, validationRevision: edited.revision,
      privateObjectDigest: sha256(privateText) };
    fs.writeFileSync(path.join(output, 'fixture.json'), JSON.stringify(descriptor, null, 2) + '\n', { flag: 'wx' });
    const recovered = recover(root, backupPath);
    assert.equal(recovered.store.storeId, authority.store.storeId);
    assert.notEqual(recovered.store.generation, authority.store.generation);
    assert.deepEqual(read(root, task.taskId).readModel.snapshot, closedView.snapshot);
    cli(root, closeArgs, 'REVISION_CONFLICT');
    cli(root, validationArgs, 'REQUEST_GENERATION_MISMATCH');
    assert.deepEqual(read(root, task.taskId).readModel.snapshot, closedView.snapshot);
    assert.equal(fs.readFileSync(path.join(root, counterPath), 'utf8'), '1');
    const report = { ...baseReport('produce'), projectId, sqliteVersion: closedView.inspection.runtime.sqliteVersion,
      sourceManifestHash: beforeSubject.manifestHash, sourceFilesDigest: descriptor.sourceFilesDigest, backupManifestDigest: backup.backup.manifestDigest,
      initialSchemaVersion: authority.store.schemaVersion, finalRevision: closedView.snapshot.contentRevision.revision, closeProofId: closed.receipt.proofId,
      actualExecutions: 1, validationRetryExecuted: false, staleEditRejected: true, renderCleanupPreservedProof: true,
      restoredGenerationChanged: true, restoredProofApplicability: 'current', migration: migrationAndRollback() };
    report.cliInvocations = cliInvocations;
    fs.writeFileSync(path.join(output, 'produce-report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    return report;
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

function consume(input) {
  const descriptorPath = path.join(input, 'fixture.json');
  assert.ok(fs.lstatSync(descriptorPath).isFile() && fs.statSync(descriptorPath).size < 2 * 1024 * 1024);
  const descriptor = JSON.parse(fs.readFileSync(descriptorPath, 'utf8'));
  assert.equal(descriptor.schemaVersion, 'hadara.s6.platform.fixture.v1');
  assert.equal(descriptor.verifierDigest, verifierDigest);
  assert.ok(['linux', 'win32'].includes(descriptor.sourcePlatform));
  assert.deepEqual(Object.keys(descriptor.sourceFiles).sort(), sourcePaths);
  assert.ok(Object.values(descriptor.sourceFiles).every(text => typeof text === 'string'));
  for (const [name, text] of Object.entries(sourceFiles)) assert.equal(descriptor.sourceFiles[name], text, `Unexpected executable fixture source: ${name}.`);
  assert.equal(operationalDigest(descriptor.sourceFiles), descriptor.sourceFilesDigest);
  assert.equal(descriptor.privateObjectDigest, sha256(privateText));
  assert.equal(descriptor.origin.schemaVersion, 4);
  if (process.env.HADARA_S6_SOURCE_PLATFORM) assert.equal(descriptor.sourcePlatform, process.env.HADARA_S6_SOURCE_PLATFORM);
  if (process.env.HADARA_S6_REQUIRE_CROSS_PLATFORM === '1') assert.notEqual(descriptor.sourcePlatform, process.platform);
  const sourceFingerprint = fingerprint(path.join(input, 'backup'));
  const root = temporaryProject();
  try {
    for (const [name, text] of Object.entries(descriptor.sourceFiles)) write(root, name, text);
    commitSource(root, sourcePaths);
    assert.deepEqual(subject(root), descriptor.sourceSubject);
    assert.equal(fs.existsSync(path.join(root, '.hadara/store')), false);
    cli(root, ['task', 'status'], 'STORE_MISSING');
    assert.equal(fs.existsSync(path.join(root, '.hadara/store')), false, 'Missing-store reads must not initialize an empty DB.');
    copyBackup(path.join(input, 'backup'), path.join(root, backupPath));
    const inspected = cli(root, ['store', 'backup-inspect', '--backup', backupPath, '--project-id', descriptor.projectId]);
    assert.equal(inspected.verified.manifestDigest, descriptor.backupManifestDigest);
    verifyPreservedObject(path.join(root, backupPath), descriptor.projectId);
    const restored = recover(root, backupPath);
    assert.equal(restored.store.storeId, descriptor.origin.storeId);
    assert.notEqual(restored.store.generation, descriptor.origin.generation);
    const view = read(root, descriptor.closedSnapshot.identity.id).readModel;
    assert.deepEqual(view.snapshot, descriptor.closedSnapshot);
    assert.equal(view.snapshot.proofApplicability, 'current');
    assert.equal(view.inspection.runtime.platform, process.platform);
    assert.deepEqual(subject(root), descriptor.sourceSubject);
    assert.equal(fs.existsSync(path.join(root, counterPath)), false, 'Backup inspection and recovery must not execute validation.');
    cli(root, ['task', 'close', '--task', descriptor.closedSnapshot.identity.id, '--expected-revision', String(descriptor.closeRevision), '--request-key', 'portable-close'], 'REVISION_CONFLICT');
    cli(root, ['validation', 'run', '--task', descriptor.closedSnapshot.identity.id, '--check', 'check:portable', '--expected-revision', String(descriptor.validationRevision),
      '--request-key', 'portable-validation', '--timeout-ms', '15000', '--', ...argv], 'REQUEST_GENERATION_MISMATCH');
    assert.deepEqual(read(root, descriptor.closedSnapshot.identity.id).readModel.snapshot, descriptor.closedSnapshot);
    cli(root, ['task', 'create', 'New work on restored native authority', '--request-key', 'restored-new-work']);
    assert.equal(read(root, descriptor.closedSnapshot.identity.id).readModel.snapshot.proof.id, descriptor.closedSnapshot.proof.id);
    noCapsuleFiles(root);
    assert.deepEqual(fingerprint(path.join(input, 'backup')), sourceFingerprint);
    return { ...baseReport('consume'), sourcePlatform: descriptor.sourcePlatform, destinationPlatform: process.platform,
      projectId: descriptor.projectId, sourceFilesDigest: descriptor.sourceFilesDigest, sourceManifestHash: descriptor.sourceSubject.manifestHash,
      backupManifestDigest: descriptor.backupManifestDigest, schemaVersionRestored: restored.store.schemaVersion,
      generationChanged: true, originalProofId: descriptor.closedSnapshot.proof.id, originalProofApplicability: view.snapshot.proofApplicability,
      privateObjectPreserved: true, historicalRequestFenced: true, actualExecutions: 0, newNativeTaskCreated: true };
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
function baseReport(mode) {
  return { schemaVersion: 'hadara.s6.platform.qualification.v1', mode, ok: true, verifierDigest, cliDigest,
    runtime: { nodeVersion: process.versions.node, platform: process.platform, arch: process.arch },
    qualificationScope: 'actual-built-cli-synthetic-native-local-filesystem', windowsDirectorySync: 'not-supported',
    wslQualification: 'not-executed', liveCrossEnvironmentSharing: 'unsupported' };
}

try {
  assert.ok(['linux', 'win32'].includes(process.platform));
  assert.equal(process.versions.node, '22.23.5', 'Use the pinned Node 22.23.5 qualification runtime.');
  assert.equal(process.platform === 'linux' && /microsoft/i.test(os.release()), false, 'WSL is not qualified by this native-platform workflow.');
  const [mode, argument, ...extra] = process.argv.slice(2);
  assert.ok(['produce', 'consume'].includes(mode) && extra.length === 0, 'Usage: verify-s6-platform.mjs produce|consume [artifact-directory]');
  const selected = argument ?? process.env.HADARA_S6_ARTIFACT_DIR;
  assert.ok(selected, 'Select an explicit synthetic fixture artifact directory.');
  const report = mode === 'produce' ? produce(path.resolve(selected)) : consume(path.resolve(selected));
  report.cliInvocations = cliInvocations;
  if (process.env.HADARA_S6_REPORT_PATH) fs.writeFileSync(process.env.HADARA_S6_REPORT_PATH, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} catch (error) {
  process.stderr.write(`S6 platform qualification failed: ${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
} finally {
  if (process.env.HADARA_S6_SCHEMA_CASES) fs.writeFileSync(process.env.HADARA_S6_SCHEMA_CASES, JSON.stringify(schemaCases, null, 2) + '\n', { flag: 'wx' });
}
