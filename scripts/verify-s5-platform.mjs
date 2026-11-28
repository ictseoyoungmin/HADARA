import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Run after npm run build. Hosted jobs exchange only this synthetic fixture,
// never a user's store. Examples:
//   node scripts/verify-s5-platform.mjs produce /tmp/hadara-s5-produced
//   node scripts/verify-s5-platform.mjs consume /tmp/hadara-s5-downloaded
// HADARA_S5_REQUIRE_CROSS_PLATFORM=1 also rejects a same-OS consume run.
const require = createRequire(import.meta.url);
const { createOperationalStoreReport, readOperationalStoreReport, writeOperationalStoreReport,
  validateOperationalStoreReport } = require('../dist/services/operational-store.js');
const { createOperationalBackupReport, inspectOperationalBackupReport,
  restoreOperationalBackupReport } = require('../dist/services/operational-recovery.js');
const { openOperationalSqliteStore } = require('../dist/storage/sqlite-operational-store.js');
const { inspectOperationalBackupSnapshot } = require('../dist/storage/sqlite-operational-recovery.js');
const { captureValidationSubject } = require('../dist/services/validation-subject.js');
const { argvReportFields, executeValidationObservation } = require('../dist/services/validation-execution.js');
const { VALIDATION_OPERATIONAL_SOURCE_POLICY } = require('../dist/evidence/validation-attempt.js');
const { operationalDigest } = require('../dist/storage/operational-domain.js');
const { sha256 } = require('../dist/storage/sqlite-runtime.js');

const projectId = 'project:s5-platform-qualification';
const sourceDb = '.hadara/store/development/source.sqlite3';
const restoredDb = '.hadara/store/development/restored.sqlite3';
const backupPath = '.hadara/backups/platform-fixture';
const requestPath = '.hadara/store/platform-request.json';
const counterPath = '.hadara/platform-execution-count';
const argv = ['node', 'check.cjs'];
const argvHash = argvReportFields(argv, false).argvHash;
const privateText = 'Synthetic private recovery object: 한글 café 🚀\n';
const sourceText = 'Portable UTF-8 source: 한글 café 🚀\n';
const sourceFiles = {
  '.gitattributes': '* -text\n',
  '.gitignore': '.hadara/\n',
  'fixture.txt': sourceText,
  'check.cjs': `const assert = require('node:assert/strict');
const fs = require('node:fs');
assert.equal(fs.readFileSync('fixture.txt', 'utf8'), ${JSON.stringify(sourceText)});
fs.mkdirSync('.hadara', { recursive: true });
const counter = ${JSON.stringify(counterPath)};
const previous = fs.existsSync(counter) ? Number(fs.readFileSync(counter, 'utf8')) : 0;
assert.ok(Number.isSafeInteger(previous) && previous >= 0);
fs.writeFileSync(counter, String(previous + 1));
console.log('Portable UTF-8 check passed.');
`
};
const verifierDigest = sha256(fs.readFileSync(fileURLToPath(import.meta.url)));
const sourceFilesDigest = operationalDigest(sourceFiles);
const directorySync = process.platform === 'win32' ? 'not-supported' : 'synced';

function git(root, args, extra = {}) {
  const env = { ...process.env, ...extra };
  for (const key of Object.keys(env)) if (key.toUpperCase().startsWith('GIT_') && !Object.hasOwn(extra, key)) delete env[key];
  return execFileSync('git', ['-C', root, '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args],
    { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000, windowsHide: true });
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara s5 platform '));
  try {
    git(root, ['init', '--quiet', '--initial-branch=platform-fixture', '--object-format=sha1']);
    for (const [name, text] of Object.entries(sourceFiles)) fs.writeFileSync(path.join(root, name), text, { mode: 0o600 });
    git(root, ['add', '--', ...Object.keys(sourceFiles)]);
    git(root, ['-c', 'user.name=S5 Fixture', '-c', 'user.email=s5-fixture@example.invalid', 'commit', '--quiet', '-m', 'S5 portable source'], {
      GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z'
    });
    return root;
  } catch (error) { fs.rmSync(root, { recursive: true, force: true }); throw error; }
}

function subject(root) {
  const value = captureValidationSubject(root, { policy: VALIDATION_OPERATIONAL_SOURCE_POLICY });
  assert.equal(value.state, 'available', `Source capture failed: ${JSON.stringify(value)}`);
  return value;
}

function context(identity, key) {
  return { projectId, storeId: identity.storeId, storeGeneration: identity.generation,
    actorId: 's5-platform-qualifier', workspaceId: `s5-platform:${process.platform}`, runId: 's5-platform-run',
    operationId: `s5-platform:${key}`, requestKey: `s5-platform:${key}` };
}

function content(title) {
  return { title, goalMarkdown: 'Preserve independently verified capsule history across native platforms.',
    scopeMarkdown: 'Synthetic local-filesystem fixture; explicit development store.',
    planMarkdown: 'Execute a real UTF-8 check, record completion, back up, restore and continue.', notesMarkdown: '',
    acceptance: [{ id: 'AC-1', criterion: 'The portable UTF-8 check executes successfully.', origin: 'original',
      required: true, deferrable: false, status: 'Pending', rawStatus: 'Pending', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] }],
    validationChecks: [{ id: 'check:portable', label: 'Portable UTF-8 validation', required: true,
      argvHash, requiredProvenance: 'executed', evidenceRefs: [] }], risks: [],
    handoff: [{ id: 'handoff:complete', phase: 'pre-close', action: 'The declared fixture work is complete.',
      disposition: 'terminal', createTaskAllowed: false, reason: 'No remaining work for this fixture capsule.', requiredReading: [], resolutionRefs: [] }] };
}

function completedContent(authored, evidenceId) {
  const complete = structuredClone(authored);
  complete.acceptance[0] = { ...complete.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [evidenceId] };
  complete.validationChecks[0].evidenceRefs = [evidenceId];
  return complete;
}

function request(root, identity, key, command) {
  const value = { schemaVersion: 'hadara.store.request.v1', context: context(identity, key), command };
  fs.mkdirSync(path.dirname(path.join(root, requestPath)), { recursive: true });
  fs.writeFileSync(path.join(root, requestPath), JSON.stringify(value) + '\n', { mode: 0o600 });
  return value;
}

function ok(report, operation) {
  assert.equal(report.ok, true, `${operation} failed: ${JSON.stringify(report.issues)}`);
  assert.equal(report.authority, 'development-only');
  assert.equal(report.activationChanged, false);
  return report;
}

function write(root, identity, dbPath, key, command) {
  const sent = request(root, identity, key, command);
  return { request: sent, report: ok(writeOperationalStoreReport(root, { dbPath, requestFile: requestPath }), key) };
}

function read(root, dbPath, taskId) {
  return ok(readOperationalStoreReport(root, { dbPath, projectId, taskId }), 'read capsule');
}

function validate(root, identity, dbPath, key, taskId, expectedRevision) {
  request(root, identity, key, { kind: 'validation.begin', taskId, expectedRevision, checkId: 'check:portable' });
  const report = ok(validateOperationalStoreReport(root, { dbPath, requestFile: requestPath, argv, timeoutMs: 15000 }), key);
  assert.equal(report.validation.commandExecuted, true);
  assert.equal(report.validation.state, 'completed');
  assert.equal(report.validation.status, 'Passed');
  return report;
}

function copyBackup(source, destination) {
  assert.deepEqual(fs.readdirSync(source).sort(), ['manifest.json', 'store.sqlite3']);
  fs.mkdirSync(destination, { recursive: true });
  for (const name of ['manifest.json', 'store.sqlite3']) {
    const input = path.join(source, name);
    assert.ok(fs.lstatSync(input).isFile() && !fs.lstatSync(input).isSymbolicLink());
    fs.copyFileSync(input, path.join(destination, name), fs.constants.COPYFILE_EXCL);
  }
}

function backupFingerprint(directory) {
  return { files: fs.readdirSync(directory).sort(), manifest: sha256(fs.readFileSync(path.join(directory, 'manifest.json'))),
    database: sha256(fs.readFileSync(path.join(directory, 'store.sqlite3'))) };
}

function noFallback(root) {
  assert.equal(fs.existsSync(path.join(root, 'tasks')), false);
  assert.equal(fs.existsSync(path.join(root, '.hadara/store/binding.json')), false);
}

function baseReport(mode) {
  return { schemaVersion: 'hadara.s5.platform.qualification.v1', mode, ok: true,
    runtime: { nodeVersion: process.versions.node, platform: process.platform, arch: process.arch },
    verifierDigest, sourceFilesDigest, wslQualification: 'not-executed', liveCrossEnvironmentSharing: 'unsupported',
    windowsDirectorySync: 'not-supported', qualificationScope: 'synthetic-native-local-filesystem-recovery' };
}

function produce(output) {
  const root = fixture();
  try {
    const beforeSubject = subject(root);
    const created = ok(createOperationalStoreReport(root, { dbPath: sourceDb, projectId }), 'create store');
    const identity = created.store;
    const authored = content('Completed portable capsule');
    const task = write(root, identity, sourceDb, 'create-closed', { kind: 'capsule.create', content: authored }).report.receipt;
    const executed = validate(root, identity, sourceDb, 'execute-closed', task.taskId, 1);
    const replay = ok(validateOperationalStoreReport(root, { dbPath: sourceDb, requestFile: requestPath, argv, timeoutMs: 15000 }), 'replay validation');
    assert.equal(replay.replayed, true); assert.equal(replay.validation.commandExecuted, false);
    assert.deepEqual(replay.resultReceipt, executed.resultReceipt);
    assert.equal(fs.readFileSync(path.join(root, counterPath), 'utf8'), '1');
    write(root, identity, sourceDb, 'private-object', { kind: 'evidence.append', taskId: task.taskId,
      evidence: { category: 'note', outcome: 'recorded', visibility: 'private', summary: 'Synthetic private UTF-8 recovery object.',
        attachments: [{ text: privateText, visibility: 'private', artifactType: 'test-log' }] } });
    const updated = write(root, identity, sourceDb, 'complete-authorship', { kind: 'capsule.update', taskId: task.taskId,
      expectedRevision: 1, content: completedContent(authored, executed.resultReceipt.evidenceId) }).report.receipt;
    const closed = write(root, identity, sourceDb, 'close-original', { kind: 'capsule.close', taskId: task.taskId, expectedRevision: updated.revision });
    const closedView = read(root, sourceDb, task.taskId);
    assert.equal(closedView.snapshot.proofApplicability, 'current');
    assert.equal(closedView.snapshot.proof.id, closed.report.receipt.proofId);

    const pendingContent = content('Interrupted portable capsule');
    const pendingTask = write(root, identity, sourceDb, 'create-pending', { kind: 'capsule.create', content: pendingContent }).report.receipt;
    const pendingCommand = { kind: 'validation.begin', taskId: pendingTask.taskId, expectedRevision: 1, checkId: 'check:portable' };
    const pendingContext = context(identity, 'unrecorded-execution');
    const pendingInput = { argvHash, timeoutMs: 15000, sourcePolicy: VALIDATION_OPERATIONAL_SOURCE_POLICY };
    const store = openOperationalSqliteStore(path.join(root, sourceDb), { expectedProjectId: projectId, readOnly: false });
    let pending;
    try { pending = store.beginValidation(pendingCommand, pendingContext, pendingInput); }
    finally { store.close(); }
    assert.equal(pending.shouldExecute, true);
    // This is a real execution whose result is intentionally left unrecorded,
    // representing loss of the recorder between child exit and result commit.
    const late = executeValidationObservation(root, { check: pending.intent.checkLabel, argv, timeoutMs: 15000,
      attemptId: pending.intent.id, sourcePolicy: VALIDATION_OPERATIONAL_SOURCE_POLICY });
    assert.equal(late.status, 'Passed'); assert.equal(late.execution.commandStarted, true);
    assert.equal(fs.readFileSync(path.join(root, counterPath), 'utf8'), '2');
    assert.deepEqual(subject(root), beforeSubject);
    const backup = ok(createOperationalBackupReport(root, { dbPath: sourceDb, projectId, output: backupPath, includePrivate: true }), 'backup');
    assert.equal(backup.backup.directorySync, directorySync);
    const inspected = ok(inspectOperationalBackupReport(root, { backup: backupPath, projectId }), 'cold backup inspection');
    assert.equal(inspected.verified.manifestDigest, backup.backup.manifestDigest);
    assert.equal(backup.backup.manifest.snapshot.counts.proofs, 1);
    assert.equal(backup.backup.manifest.snapshot.counts.pendingAttempts, 1);
    noFallback(root);

    fs.mkdirSync(output, { recursive: false });
    copyBackup(path.join(root, backupPath), path.join(output, 'backup'));
    const descriptor = { schemaVersion: 'hadara.s5.platform.fixture.v1', verifierDigest, sourceFilesDigest,
      sourcePlatform: process.platform, runtime: closedView.inspection.runtime, origin: identity, sourceSubject: beforeSubject,
      backupManifestDigest: backup.backup.manifestDigest, originalCloseRequest: closed.request,
      closedSnapshot: closedView.snapshot, privateObject: { sha256: sha256(privateText), byteLength: Buffer.byteLength(privateText) },
      pending: { command: pendingCommand, context: pendingContext, input: pendingInput, intent: pending.intent,
        result: { attemptId: pending.intent.id, status: late.status, summary: late.summary, visibility: 'public', validation: late.validation } } };
    fs.writeFileSync(path.join(output, 'qualification.json'), JSON.stringify(descriptor, null, 2) + '\n', { flag: 'wx' });
    const report = { ...baseReport('produce'), sqliteVersion: closedView.inspection.runtime.sqliteVersion,
      backupManifestDigest: backup.backup.manifestDigest, directorySync: backup.backup.directorySync,
      sourceManifestHash: beforeSubject.manifestHash, closedProofId: closedView.snapshot.proof.id,
      counts: backup.backup.manifest.snapshot.counts, actualExecutions: 2, identicalValidationReplayExecuted: false };
    fs.writeFileSync(path.join(output, 'produce-report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    return report;
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

function consume(input) {
  const filename = path.join(input, 'qualification.json');
  assert.ok(fs.statSync(filename).size < 1024 * 1024);
  const descriptor = JSON.parse(fs.readFileSync(filename, 'utf8'));
  assert.equal(descriptor.schemaVersion, 'hadara.s5.platform.fixture.v1');
  assert.equal(descriptor.verifierDigest, verifierDigest);
  assert.equal(descriptor.sourceFilesDigest, sourceFilesDigest);
  assert.equal(descriptor.privateObject.byteLength, Buffer.byteLength(privateText));
  assert.ok(['linux', 'win32'].includes(descriptor.sourcePlatform));
  assert.equal(descriptor.runtime.platform, descriptor.sourcePlatform);
  assert.equal(descriptor.origin.projectId, projectId);
  if (process.env.HADARA_S5_SOURCE_PLATFORM) assert.equal(descriptor.sourcePlatform, process.env.HADARA_S5_SOURCE_PLATFORM);
  if (process.env.HADARA_S5_REQUIRE_CROSS_PLATFORM === '1') assert.notEqual(descriptor.sourcePlatform, process.platform);
  const originalArtifact = backupFingerprint(path.join(input, 'backup'));
  const root = fixture();
  try {
    assert.deepEqual(subject(root), descriptor.sourceSubject);
    copyBackup(path.join(input, 'backup'), path.join(root, backupPath));
    const localBackup = backupFingerprint(path.join(root, backupPath));
    const inspected = ok(inspectOperationalBackupReport(root, { backup: backupPath, projectId }), 'cold transferred backup inspection');
    assert.equal(inspected.readEffects, 'none');
    assert.equal(inspected.verified.manifestDigest, descriptor.backupManifestDigest);
    assert.deepEqual(inspected.verified.manifest.origin, descriptor.origin);
    const verified = inspectOperationalBackupSnapshot(path.join(root, backupPath), { expectedProjectId: projectId });
    assert.ok(verified.snapshot.objects.some(object => sha256(object.bytes) === descriptor.privateObject.sha256
      && Buffer.from(object.bytes).equals(Buffer.from(privateText))));
    assert.deepEqual(backupFingerprint(path.join(root, backupPath)), localBackup);
    const restored = ok(restoreOperationalBackupReport(root, { backup: backupPath, projectId, dbPath: restoredDb,
      actorId: 's5-platform-restorer', workspaceId: `s5-restored:${process.platform}` }), 'restore transferred backup');
    const identity = restored.restore.store;
    assert.equal(identity.storeId, descriptor.origin.storeId);
    assert.notEqual(identity.generation, descriptor.origin.generation);
    assert.deepEqual([identity.schemaVersion, identity.minReaderVersion, identity.minWriterVersion], [3, 3, 3]);
    assert.equal(restored.restore.directorySync, directorySync);
    assert.equal(restored.restore.interruptedAttempts, 1);
    assert.equal(restored.restore.runtimeAuthority, 'not-transferred');
    assert.deepEqual(backupFingerprint(path.join(root, backupPath)), localBackup);
    assert.deepEqual(read(root, restoredDb, descriptor.closedSnapshot.identity.id).snapshot, descriptor.closedSnapshot);
    assert.equal(fs.existsSync(path.join(root, counterPath)), false, 'Restore or inspection must not execute validation.');
    assert.throws(() => openOperationalSqliteStore(path.join(root, restoredDb), { expectedProjectId: projectId,
      expectedGeneration: descriptor.origin.generation }), { code: 'STORE_GENERATION_MISMATCH' });
    const writer = openOperationalSqliteStore(path.join(root, restoredDb), { expectedProjectId: projectId, readOnly: false });
    try {
      const before = writer.inspect().counts;
      const old = descriptor.originalCloseRequest;
      assert.throws(() => writer.mutate(old.command, old.context), { code: 'STORE_GENERATION_MISMATCH' });
      assert.throws(() => writer.mutate(old.command, { ...old.context, storeGeneration: identity.generation }), { code: 'REQUEST_GENERATION_MISMATCH' });
      assert.throws(() => writer.beginValidation(descriptor.pending.command,
        { ...descriptor.pending.context, storeGeneration: identity.generation }, descriptor.pending.input), { code: 'REQUEST_GENERATION_MISMATCH' });
      assert.throws(() => writer.recordValidation(descriptor.pending.result,
        { ...descriptor.pending.context, storeGeneration: identity.generation, operationId: 's5-platform:late-result', requestKey: 's5-platform:late-result' }),
      { code: 'VALIDATION_GENERATION_MISMATCH' });
      assert.deepEqual(writer.inspect().counts, before);
      const pending = writer.readSnapshot({ kind: 'task', taskId: descriptor.pending.command.taskId, includePrivate: true }).snapshot;
      assert.equal(pending.attempts.find(attempt => attempt.id === descriptor.pending.intent.id).state, 'interrupted');
    } finally { writer.close(); }

    const taskId = descriptor.pending.command.taskId;
    const executed = validate(root, identity, restoredDb, 'execute-resumed', taskId, 1);
    assert.equal(fs.readFileSync(path.join(root, counterPath), 'utf8'), '1');
    const authored = read(root, restoredDb, taskId).snapshot.content;
    const changed = write(root, identity, restoredDb, 'complete-resumed', { kind: 'capsule.update', taskId, expectedRevision: 1,
      content: completedContent(authored, executed.resultReceipt.evidenceId) }).report.receipt;
    const closed = write(root, identity, restoredDb, 'close-resumed', { kind: 'capsule.close', taskId, expectedRevision: changed.revision }).report.receipt;
    const resumed = read(root, restoredDb, taskId);
    assert.equal(resumed.snapshot.proofApplicability, 'current');
    assert.equal(resumed.snapshot.proof.id, closed.proofId);
    assert.equal(resumed.inspection.counts.proofs, 2);
    assert.deepEqual(read(root, restoredDb, descriptor.closedSnapshot.identity.id).snapshot, descriptor.closedSnapshot);
    assert.deepEqual(backupFingerprint(path.join(input, 'backup')), originalArtifact);
    assert.deepEqual(subject(root), descriptor.sourceSubject);
    noFallback(root);
    return { ...baseReport('consume'), sqliteVersion: resumed.inspection.runtime.sqliteVersion,
      sourcePlatform: descriptor.sourcePlatform, destinationPlatform: process.platform,
      crossPlatform: descriptor.sourcePlatform !== process.platform, backupManifestDigest: descriptor.backupManifestDigest,
      sourceManifestHash: descriptor.sourceSubject.manifestHash, directorySync: restored.restore.directorySync,
      preservedClosedProof: true, verifiedPrivateObject: descriptor.privateObject,
      generationChanged: true, historicalRequestReplayRejected: true, oldRecorderResultRejected: true,
      interruptedAttempts: restored.restore.interruptedAttempts, automaticExecutions: 0, resumedExecutions: 1,
      resumedProofId: closed.proofId, resultingProofCount: resumed.inspection.counts.proofs };
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

try {
  assert.ok(['linux', 'win32'].includes(process.platform), 'This qualifier covers native Linux and Windows only.');
  assert.equal(process.versions.node, '22.23.5', 'Use the pinned Node 22.23.5 qualification runtime.');
  assert.equal(process.platform === 'linux' && /microsoft/i.test(os.release()), false, 'WSL is not qualified by this native-platform workflow.');
  const [mode, argument, ...extra] = process.argv.slice(2);
  assert.ok(['produce', 'consume'].includes(mode) && extra.length === 0, 'Usage: verify-s5-platform.mjs produce|consume [artifact-directory]');
  const selected = argument ?? process.env.HADARA_S5_ARTIFACT_DIR;
  assert.ok(selected, 'Select an explicit fixture artifact directory.');
  const report = mode === 'produce' ? produce(path.resolve(selected)) : consume(path.resolve(selected));
  if (process.env.HADARA_S5_REPORT_PATH) fs.writeFileSync(process.env.HADARA_S5_REPORT_PATH, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} catch (error) {
  process.stderr.write(`S5 platform qualification failed: ${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
}
