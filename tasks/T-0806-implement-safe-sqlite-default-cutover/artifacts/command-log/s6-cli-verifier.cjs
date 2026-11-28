'use strict';

// Run only after the source/build freeze and the full integration and repository
// preservation gates. Both input files must come from those fresh executions.
// Usage: node s6-cli-verifier.cjs [history-cases.json] [preservation-cases.json]
// Alternatives: HADARA_HISTORY_SCHEMA_CASES and HADARA_S6_PRESERVATION_SCHEMA_CASES.
// This gate creates synthetic temporary projects through the existing platform
// verifier. It never activates, restores or migrates the actual repository.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../../..');
const platformVerifier = path.join(root, 'scripts/verify-s6-platform.mjs');
const schemaVerifier = path.join(__dirname, 's6-history-standard-schema.py');
const builtCli = path.join(root, 'dist/cli/main.js');
const digest = bytes => 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');
const MAX_CASE_FILE_BYTES = 64 * 1024 * 1024;
const MAX_CASES = 10000;
const runtime = { nodeVersion: process.versions.node, platform: process.platform, arch: process.arch };
let artifactDirectory;
let stage = 'inputs';

function readRegularFile(filename, limit = MAX_CASE_FILE_BYTES) {
  const stat = fs.lstatSync(filename);
  assert.ok(stat.isFile() && !stat.isSymbolicLink(), 'Verification inputs must be regular files.');
  assert.ok(stat.size <= limit, 'Verification input exceeds its bounded size.');
  const bytes = fs.readFileSync(filename);
  assert.equal(bytes.length, stat.size, 'Verification input changed while being read.');
  return bytes;
}

function inputCases(label, filename) {
  assert.ok(typeof filename === 'string' && filename.length > 0, `Supply fresh ${label} schema cases from the preceding gate.`);
  const absolute = path.resolve(filename);
  const bytes = readRegularFile(absolute);
  const cases = JSON.parse(bytes.toString('utf8'));
  assert.ok(Array.isArray(cases) && cases.length > 0 && cases.length <= MAX_CASES, `${label} cases must be a bounded nonempty array.`);
  for (const entry of cases) {
    assert.ok(entry && typeof entry === 'object' && !Array.isArray(entry));
    assert.ok(typeof entry.name === 'string' && entry.name.length > 0 && entry.name.length <= 4096);
    assert.ok(typeof entry.schemaId === 'string' && entry.schemaId.length > 0 && entry.schemaId.length <= 256);
    assert.equal(typeof entry.valid, 'boolean');
    assert.ok(Object.hasOwn(entry, 'value'));
  }
  return { label, absolute, digest: digest(bytes), cases };
}

function authoritySnapshot() {
  const entries = ['.hadara/project.json', '.hadara/documents.json', '.hadara/docs-registry.json',
    '.hadara/store/binding.json', '.hadara/store/transition.json', '.hadara/store/attachment.json',
    '.hadara/store/authority-gate.json'];
  return entries.map(relative => {
    const filename = path.join(root, relative);
    try {
      const bytes = readRegularFile(filename, 32 * 1024 * 1024);
      return { path: relative, digest: digest(bytes), byteLength: bytes.length };
    } catch (error) {
      if (error && error.code === 'ENOENT') return { path: relative, absent: true };
      throw error;
    }
  });
}

function hashes() {
  return { cliVerifier: digest(readRegularFile(__filename)),
    platformVerifier: digest(readRegularFile(platformVerifier)),
    standardSchemaVerifier: digest(readRegularFile(schemaVerifier)),
    builtCli: digest(readRegularFile(builtCli)) };
}

function childEnvironment(extra = {}) {
  const env = { ...process.env };
  // Every child gets isolated fixture locations. Inherited platform outputs and
  // cross-platform flags must never overwrite earlier gate samples or alter this
  // explicitly same-platform local run.
  for (const key of Object.keys(env)) {
    if (key.toUpperCase().startsWith('GIT_') || key.startsWith('HADARA_S6_')
      || key === 'HADARA_HISTORY_SCHEMA_CASES' || key.toUpperCase() === 'PATH') delete env[key];
  }
  env.PATH = path.dirname(process.execPath) + path.delimiter + (process.env.PATH ?? process.env.Path ?? '');
  env.HADARA_HOME = path.join(artifactDirectory, 'portable-home');
  return { ...env, ...extra };
}

function runJson(label, executable, args, env, timeoutMs) {
  stage = label;
  const result = spawnSync(executable, args, { cwd: root, env, encoding: 'utf8',
    timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, windowsHide: true });
  fs.writeFileSync(path.join(artifactDirectory, `${label}.stdout.json`), result.stdout ?? '', { flag: 'wx', mode: 0o600 });
  fs.writeFileSync(path.join(artifactDirectory, `${label}.stderr.txt`), result.stderr ?? '', { flag: 'wx', mode: 0o600 });
  assert.equal(result.error, undefined, `${label} did not complete within its execution/output bounds: ${result.error?.message ?? ''}`);
  assert.equal(result.signal, null, `${label} terminated by ${result.signal}.`);
  assert.equal(result.status, 0, `${label} failed; retained stdout/stderr identify the exact assertion or schema case.`);
  return JSON.parse(result.stdout);
}

function verifyCliSamples(input, expectedInvocations, expectedFailures) {
  assert.ok(input.cases.every(entry => entry.valid === true), 'Actual CLI/configuration samples must be valid instances, including expected refusal reports.');
  const topLevel = input.cases.filter(entry => /^\d+:[^:]+$/.test(entry.name));
  assert.equal(topLevel.length, expectedInvocations, 'Every actual CLI invocation must have one top-level schema sample.');
  assert.deepEqual(topLevel.map(entry => Number(entry.name.split(':', 1)[0])),
    Array.from({ length: expectedInvocations }, (_, index) => index + 1));
  const failures = [];
  for (const entry of topLevel) {
    assert.equal(typeof entry.value.ok, 'boolean');
    if (entry.value.ok) continue;
    const codes = [...(entry.value.issues ?? []).map(issue => issue.code), entry.value.error?.code].filter(Boolean);
    const expected = codes.find(code => expectedFailures.includes(code));
    assert.ok(expected, `Unexpected refusal in ${entry.name}.`);
    failures.push(expected);
  }
  assert.deepEqual(failures.sort(), [...expectedFailures].sort());
  return { invocations: expectedInvocations, successful: expectedInvocations - failures.length, expectedRefusals: failures.length };
}

function producerSummary(report) {
  return { cliInvocations: report.cliInvocations, sqliteVersion: report.sqliteVersion,
    initialSchemaVersion: report.initialSchemaVersion, finalRevision: report.finalRevision,
    actualExecutions: report.actualExecutions, validationRetryExecuted: report.validationRetryExecuted,
    staleEditRejected: report.staleEditRejected, renderCleanupPreservedProof: report.renderCleanupPreservedProof,
    restoredGenerationChanged: report.restoredGenerationChanged, restoredProofApplicability: report.restoredProofApplicability,
    sourceManifestHash: report.sourceManifestHash, sourceFilesDigest: report.sourceFilesDigest,
    backupManifestDigest: report.backupManifestDigest, closeProofId: report.closeProofId, migration: report.migration };
}

function consumerSummary(report) {
  return { cliInvocations: report.cliInvocations, sourcePlatform: report.sourcePlatform, destinationPlatform: report.destinationPlatform,
    schemaVersionRestored: report.schemaVersionRestored, generationChanged: report.generationChanged,
    originalProofId: report.originalProofId, originalProofApplicability: report.originalProofApplicability,
    privateObjectPreserved: report.privateObjectPreserved, historicalRequestFenced: report.historicalRequestFenced,
    actualExecutions: report.actualExecutions, newNativeTaskCreated: report.newNativeTaskCreated,
    sourceManifestHash: report.sourceManifestHash, backupManifestDigest: report.backupManifestDigest };
}

try {
  const [historyArgument, preservationArgument, ...extra] = process.argv.slice(2);
  assert.equal(extra.length, 0, 'Usage: s6-cli-verifier.cjs [history-cases.json] [preservation-cases.json]');
  const history = inputCases('history', historyArgument ?? process.env.HADARA_HISTORY_SCHEMA_CASES);
  const preservation = inputCases('preservation', preservationArgument ?? process.env.HADARA_S6_PRESERVATION_SCHEMA_CASES);
  assert.ok(history.cases.some(entry => entry.valid) && history.cases.some(entry => !entry.valid), 'History cases must include actual valid views and rejection-boundary cases.');
  assert.ok(preservation.cases.every(entry => entry.valid), 'Preservation inputs must contain the successful actual repository reports.');
  const beforeAuthority = authoritySnapshot();
  const verifierHashes = hashes();
  artifactDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-s6-cli-gate-'));
  fs.mkdirSync(path.join(artifactDirectory, 'portable-home'));
  const fixture = path.join(artifactDirectory, 'native-artifact');
  const producerCasesPath = path.join(artifactDirectory, 'produce-schema-cases.json');
  const consumerCasesPath = path.join(artifactDirectory, 'consume-schema-cases.json');
  const producerReportPath = path.join(artifactDirectory, 'produce-report.json');
  const consumerReportPath = path.join(artifactDirectory, 'consume-report.json');

  const producer = runJson('produce', process.execPath, [platformVerifier, 'produce'], childEnvironment({
    HADARA_S6_ARTIFACT_DIR: fixture, HADARA_S6_SCHEMA_CASES: producerCasesPath,
    HADARA_S6_REPORT_PATH: producerReportPath, HADARA_S6_REQUIRE_CROSS_PLATFORM: '0'
  }), 180000);
  assert.deepEqual(JSON.parse(readRegularFile(producerReportPath).toString('utf8')), producer);
  assert.equal(producer.ok, true); assert.equal(producer.mode, 'produce');
  assert.equal(producer.cliInvocations, 42); assert.deepEqual(producer.runtime, runtime);
  assert.equal(producer.verifierDigest, verifierHashes.platformVerifier); assert.equal(producer.cliDigest, verifierHashes.builtCli);
  assert.equal(producer.initialSchemaVersion, 4); assert.equal(producer.finalRevision, 5);
  assert.equal(producer.actualExecutions, 1); assert.equal(producer.validationRetryExecuted, false);
  assert.equal(producer.staleEditRejected, true); assert.equal(producer.renderCleanupPreservedProof, true);
  assert.equal(producer.restoredGenerationChanged, true); assert.equal(producer.restoredProofApplicability, 'current');
  assert.equal(producer.migration.failedHistoryRetained, true); assert.equal(producer.migration.historicalProofReverified, false);
  assert.equal(producer.migration.latestDatabaseWorkPreserved, true); assert.equal(producer.migration.restoredAuthority, 'legacy-files');
  const producerCases = inputCases('producer', producerCasesPath);
  const producerCounts = verifyCliSamples(producerCases, 42,
    ['REVISION_CONFLICT', 'REVISION_CONFLICT', 'REQUEST_GENERATION_MISMATCH', 'CAPSULE_NATIVE_REQUIRED']);
  const retainedFixture = ['fixture.json', 'backup/manifest.json', 'backup/store.sqlite3'].map(relative =>
    [relative, digest(readRegularFile(path.join(fixture, relative)))]);

  const consumer = runJson('consume', process.execPath, [platformVerifier, 'consume'], childEnvironment({
    HADARA_S6_ARTIFACT_DIR: fixture, HADARA_S6_SCHEMA_CASES: consumerCasesPath,
    HADARA_S6_REPORT_PATH: consumerReportPath, HADARA_S6_SOURCE_PLATFORM: process.platform, HADARA_S6_REQUIRE_CROSS_PLATFORM: '0'
  }), 120000);
  assert.deepEqual(JSON.parse(readRegularFile(consumerReportPath).toString('utf8')), consumer);
  assert.equal(consumer.ok, true); assert.equal(consumer.mode, 'consume');
  assert.equal(consumer.cliInvocations, 10); assert.deepEqual(consumer.runtime, runtime);
  assert.equal(consumer.verifierDigest, verifierHashes.platformVerifier); assert.equal(consumer.cliDigest, verifierHashes.builtCli);
  assert.equal(consumer.sourcePlatform, process.platform); assert.equal(consumer.destinationPlatform, process.platform);
  const crossPlatform = consumer.sourcePlatform !== consumer.destinationPlatform;
  assert.equal(crossPlatform, false, 'This gate qualifies local same-platform recovery only.');
  assert.equal(consumer.projectId, producer.projectId); assert.equal(consumer.schemaVersionRestored, 4);
  assert.equal(consumer.generationChanged, true); assert.equal(consumer.actualExecutions, 0);
  assert.equal(consumer.originalProofId, producer.closeProofId); assert.equal(consumer.originalProofApplicability, 'current');
  assert.equal(consumer.privateObjectPreserved, true); assert.equal(consumer.historicalRequestFenced, true);
  assert.equal(consumer.newNativeTaskCreated, true);
  for (const field of ['sourceFilesDigest', 'sourceManifestHash', 'backupManifestDigest']) assert.equal(consumer[field], producer[field]);
  for (const [relative, expected] of retainedFixture) assert.equal(digest(readRegularFile(path.join(fixture, relative))), expected, `Consumer changed retained fixture ${relative}.`);
  const consumerCases = inputCases('consumer', consumerCasesPath);
  const consumerCounts = verifyCliSamples(consumerCases, 10, ['STORE_MISSING', 'REVISION_CONFLICT', 'REQUEST_GENERATION_MISMATCH']);
  const cliInvocations = producerCounts.invocations + consumerCounts.invocations;
  assert.equal(cliInvocations, 52);

  const groups = [producerCases, consumerCases, history, preservation];
  const combined = groups.flatMap(group => group.cases.map(entry => ({ ...entry, name: `${group.label}: ${entry.name}` })));
  assert.ok(combined.length <= MAX_CASES);
  const combinedBytes = Buffer.from(JSON.stringify(combined, null, 2) + '\n', 'utf8');
  assert.ok(combinedBytes.length <= 128 * 1024 * 1024);
  const combinedPath = path.join(artifactDirectory, 'combined-schema-cases.json');
  fs.writeFileSync(combinedPath, combinedBytes, { flag: 'wx', mode: 0o600 });
  const python = process.env.HADARA_S6_SCHEMA_PYTHON || 'python3';
  const standard = runJson('standard-schema', python, [schemaVerifier, combinedPath], childEnvironment(), 120000);
  assert.equal(standard.validator, 'jsonschema.Draft202012Validator');
  assert.equal(standard.cases, combined.length); assert.equal(standard.passed, combined.length);
  assert.equal(standard.observations.length, combined.length);
  assert.ok(standard.observations.every(observation => observation.passed === true));
  for (const input of groups) assert.equal(digest(readRegularFile(input.absolute)), input.digest, `${input.label} samples changed during verification.`);
  assert.deepEqual(authoritySnapshot(), beforeAuthority, 'The repository authority changed during the synthetic CLI gate.');
  assert.deepEqual(hashes(), verifierHashes, 'Verifier or built CLI bytes changed during the gate.');

  const report = { schemaVersion: 'hadara.s6.cli-verification.v1', ok: true,
    qualificationScope: 'actual-built-cli-same-platform-local', crossPlatform, runtime, verifierHashes,
    cliInvocations, cli: { producer: producerCounts, consumer: consumerCounts,
      successful: producerCounts.successful + consumerCounts.successful,
      expectedRefusals: producerCounts.expectedRefusals + consumerCounts.expectedRefusals },
    producer: producerSummary(producer), consumer: consumerSummary(consumer),
    standardSchemas: { validator: standard.validator, version: standard.version, cases: standard.cases, passed: standard.passed,
      expectedValid: combined.filter(entry => entry.valid).length, expectedInvalid: combined.filter(entry => !entry.valid).length,
      byOrigin: Object.fromEntries(groups.map(group => [group.label, group.cases.length])),
      inputs: Object.fromEntries(groups.map(group => [group.label, group.digest])), combinedCasesDigest: digest(combinedBytes) },
    rootAuthorityUnchanged: true, existingSamplesUnchanged: true, retainedFixtureUnchanged: true,
    artifactsDirectory: artifactDirectory, windowsDirectorySync: producer.windowsDirectorySync,
    wslQualification: producer.wslQualification, liveCrossEnvironmentSharing: producer.liveCrossEnvironmentSharing };
  const output = JSON.stringify(report) + '\n';
  assert.ok(Buffer.byteLength(output, 'utf8') < 16 * 1024, 'The final verification report must stay below 16 KiB.');
  fs.writeFileSync(path.join(artifactDirectory, 'verification-report.json'), output, { flag: 'wx', mode: 0o600 });
  process.stdout.write(output);
} catch (error) {
  process.stdout.write(JSON.stringify({ schemaVersion: 'hadara.s6.cli-verification.v1', ok: false, stage,
    runtime, crossPlatform: false, ...(artifactDirectory ? { artifactsDirectory: artifactDirectory } : {}),
    error: { name: error instanceof Error ? error.name : 'Error', message: String(error instanceof Error ? error.message : error).slice(0, 4096) } }) + '\n');
  process.exitCode = 1;
}
