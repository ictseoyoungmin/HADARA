#!/usr/bin/env node
// Read-only verification of retained observations; never runs a benchmark or appends evidence.
// --source-manifest is the explicit v1 SHA256. --source-root is the clean retained build checkout.
// Required path inputs: --project-root --source-root --candidate-manifest --artifact
// --installed-package --baseline --fixture-manifest --report --execution --preservation-report --preservation-execution;
// also --source-commit and --source-manifest. Safe reduced JSON is written only to stdout.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual as same } from 'node:util';
import { digest, fileInventory, hostIdentity, options, packageIdentity, summarizeSamples } from '../../../../scripts/measurement-support.mjs';

const require = createRequire(import.meta.url);
const { verifyInstalledPackageContents } = require('../../../../tools/dev-surface/package-artifact-content.cjs');
const TASK = 'T-0808', VERSION = '0.6.0-alpha.2', CHECK = 'Read performance qualification';
const CAPSULE = 'tasks/T-0808-accelerate-imported-history-reads-and-qualify-the-sqlite-prerele';
const BASELINE = 'sha256:88418a4f191ac14b435c480754435846ad2201db5da4a026c4dc46eadb40c9f5';
const FIXTURE = 'sha256:6787c89baa75e7e324e6642178fd9512e310cb6583cca8da8584db4d18866b74';
const FIXTURE_TREE = 'sha256:8186974482c05cd8432eb71483a850243dd58b098ac80dc0d99bf56a17f9a70b';
const ALPHA1 = 'sha256:e2fad397f82e8bedf06b6407689cd56a443043c6731d06ff3321fcbac4a33055';
const V1 = 'hadara.validation.git-inputs.v1', V2 = 'hadara.validation.git-inputs.v2';
const SHA = /^sha256:[a-f0-9]{64}$/, COMMIT = /^[a-f0-9]{40}$/;
const INPUTS = ['project-root', 'source-root', 'source-commit', 'source-manifest', 'candidate-manifest', 'artifact',
  'installed-package', 'baseline', 'fixture-manifest', 'report', 'execution', 'preservation-report', 'preservation-execution'];
const STATS = ['count', 'successful', 'failed', 'p50Ms', 'p95Ms', 'minMs', 'maxMs', 'meanMs', 'percentileMethod', 'sufficientForP95'];
const HOST = ['node', 'executableSha256', 'platform', 'architecture', 'osRelease', 'cpuModel',
  'logicalCpus', 'availableParallelism', 'totalMemoryBytes', 'hostFingerprint'];
const need = (condition, code) => { if (!condition) { const error = new Error(); error.safeCode = code; throw error; } };
const pick = (value, keys) => Object.fromEntries(keys.map(key => [key, value?.[key]]));
const inputs = new Map();
let stage = 'arguments';

function read(filename, expected) {
  const absolute = path.resolve(filename), before = fs.lstatSync(absolute, { bigint: true });
  need(before.isFile() && before.size <= 64n * 1024n * 1024n, 'INPUT_FILE_PROFILE');
  const bytes = fs.readFileSync(absolute), after = fs.lstatSync(absolute, { bigint: true }), hash = digest(bytes);
  need(['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'].every(key => before[key] === after[key])
    && BigInt(bytes.length) === before.size, 'INPUT_CHANGED');
  need((!expected || hash === expected) && (!inputs.has(absolute) || inputs.get(absolute) === hash), 'INPUT_DIGEST_MISMATCH');
  inputs.set(absolute, hash);
  return { bytes, hash };
}
function json(filename, expected) { const input = read(filename, expected); return { ...input, value: JSON.parse(input.bytes) }; }

// Exported only for focused in-memory rejection checks; synthetic checks are never measurements.
export function verifyMeasurements(candidate, baseline, manifest) {
  need(candidate.schemaVersion === 'hadara.readWorkflow.measurement.v1' && candidate.ok === true && candidate.workerError === null
    && candidate.label === 't0808-alpha2-final-historical-migrated', 'REPORT_IDENTITY');
  need(candidate.fixtureManifestSha256 === FIXTURE && candidate.samplesPerWorkloadAndMode === 30
    && candidate.excludedWarmupsPerWorkload === 3 && candidate.statusDetail === 'full' && candidate.diagnostics === 'include'
    && same(candidate.definitions, baseline.definitions), 'MEASUREMENT_DEFINITIONS');
  need(Array.isArray(candidate.results) && candidate.results.length === 2
    && same(candidate.results.map(row => row.workload).sort(), ['list', 'status']), 'MEASUREMENT_GROUPS');
  const target = manifest.targets.find(row => row.label === 'historical-migrated'), groups = [];
  need(target?.taskId === 'T-0806' && target.identity.historicalCapsules === 804, 'FIXTURE_SELECTION');
  for (const row of candidate.results) {
    const prior = baseline.results.find(item => item.fixture === 'historical-migrated' && item.workload === row.workload);
    need(prior && row.fixture === 'historical-migrated' && same(row.argv, prior.argv)
      && same(row.fixtureIdentity, target.identity) && same(prior.fixtureIdentity, target.identity), 'WORKLOAD_PARITY');
    const reference = prior.processCold.rawSamples[0];
    const sample = (value, index, shape) => {
      need(same(Object.keys(value).sort(), Object.keys(shape).sort()) && value.sample === index + 1
        && Number.isFinite(value.durationMs) && value.durationMs > 0 && value.exitCode === 0
        && value.processError === null && value.parseError === null && value.signal == null
        && (value.stderrBytes === undefined || Number.isSafeInteger(value.stderrBytes) && value.stderrBytes >= 0)
        && value.outcome?.ok === true, 'RAW_SAMPLE_INVALID');
      need(value.stdoutSha256 === reference.stdoutSha256 && value.stdoutBytes === reference.stdoutBytes
        && same(value.outcome, reference.outcome), 'FULL_OUTPUT_PARITY');
    };
    for (const mode of ['processCold', 'processWarm']) {
      for (const group of [prior[mode], row[mode]]) {
        need(Array.isArray(group?.rawSamples) && group.rawSamples.length === 30, 'THIRTY_SAMPLES_REQUIRED');
        group.rawSamples.forEach((value, index) => sample(value, index, prior[mode].rawSamples[0]));
        need(same(pick(group, STATS), pick(summarizeSamples(group.rawSamples), STATS)), 'QUANTILE_RECOMPUTATION');
        need(group.successful === 30 && group.failed === 0 && group.sufficientForP95 === true, 'READ_FAILURE');
      }
      need(row[mode].p95Ms <= 8000, 'P95_BUDGET_EXCEEDED');
      groups.push({ workload: row.workload, mode, samples: 30, p50Ms: row[mode].p50Ms, p95Ms: row[mode].p95Ms,
        reusedAlpha1P50Ms: prior[mode].p50Ms, reusedAlpha1P95Ms: prior[mode].p95Ms,
        stdoutSha256: reference.stdoutSha256, stdoutByteLength: reference.stdoutBytes });
    }
    need(Array.isArray(row.excludedWarmups) && row.excludedWarmups.length === 3, 'WARMUPS_REQUIRED');
    row.excludedWarmups.forEach((value, index) => sample(value, index, prior.excludedWarmups[0]));
    need(row.diagnosticReadPass && same(row.diagnosticReadPass.outcome, reference.outcome)
      && Object.entries(row.diagnosticReadPass).every(([key, value]) => key === 'outcome' || Number.isSafeInteger(value) && value >= 0),
    'DIAGNOSTIC_OUTCOME');
    need(same(row.defaultStatusContext, prior.defaultStatusContext), 'DEFAULT_CONTEXT_PARITY');
  }
  return groups;
}

export function verifyInvocation(argv, cwd, entry, paths, values, extra = []) {
  need(Array.isArray(argv) && argv.length >= 2 && fs.realpathSync(argv[0]) === fs.realpathSync(process.execPath)
    && path.resolve(cwd, argv[1]) === entry, 'EXECUTION_ENTRYPOINT');
  const flags = [...paths, ...values].map(([flag]) => flag).concat(extra), command = options(argv.slice(2), flags);
  need(flags.every(flag => command.has(flag)), 'EXECUTION_ARGUMENTS_REQUIRED');
  for (const [flag, expected] of paths) need(path.resolve(cwd, command.get(flag)) === expected, 'EXECUTION_PATH_BINDING');
  for (const [flag, expected] of values) need(command.get(flag) === expected, 'EXECUTION_ARGUMENT_BINDING');
  return command;
}

function main() {
  const args = options(process.argv.slice(2), INPUTS.map(name => '--' + name));
  need(INPUTS.every(name => args.has('--' + name)), 'ARGUMENTS_REQUIRED');
  const value = name => args.get('--' + name), absolute = name => path.resolve(value(name));
  const project = absolute('project-root'), source = absolute('source-root'), installed = absolute('installed-package');
  const commit = value('source-commit'), manifestHash = value('source-manifest');
  need(COMMIT.test(commit) && SHA.test(manifestHash), 'SOURCE_ARGUMENTS');
  const own = read(fileURLToPath(import.meta.url));
  stage = 'baseline-and-fixture';
  const baselineInput = json(absolute('baseline'), BASELINE), fixtureInput = json(absolute('fixture-manifest'), FIXTURE);
  const baseline = baselineInput.value, fixture = fixtureInput.value;
  need(baseline.schemaVersion === 'hadara.readWorkflow.measurement.v1' && baseline.ok === true
    && baseline.package.version === '0.6.0-alpha.1' && baseline.package.artifact.sha256 === ALPHA1
    && fixture.schemaVersion === 'hadara.readMeasurement.fixtures.v1', 'BASELINE_IDENTITY');

  stage = 'installed-package';
  const artifact = read(absolute('artifact')), contents = verifyInstalledPackageContents(artifact.bytes, installed);
  const cli = path.join(installed, 'dist/cli/main.js'), identity = packageIdentity(cli, absolute('artifact'));
  const candidateManifestInput = json(absolute('candidate-manifest')), candidateManifest = candidateManifestInput.value;
  need(identity.name === 'hadara' && identity.version === VERSION && candidateManifest.schemaVersion === 'hadara.s7.installed-candidate.v1'
    && candidateManifest.packageName === 'hadara' && candidateManifest.packageVersion === VERSION
    && same(candidateManifest.artifact, { name: path.basename(absolute('artifact')), sha256: artifact.hash, byteLength: artifact.bytes.length })
    && candidateManifest.cliSha256 === identity.cliSha256, 'CANDIDATE_IDENTITY');

  stage = 'source-binding';
  const { captureValidationSubject } = require(path.join(installed, 'dist/services/validation-subject.js'));
  const { isValidationAttemptMetadata } = require(path.join(installed, 'dist/evidence/validation-attempt.js'));
  const { isValidV2Record } = require(path.join(installed, 'dist/services/evidence-lint.js'));
  const { createEvidenceV2Fingerprint } = require(path.join(installed, 'dist/evidence/evidence.js'));
  const git = argv => execFileSync('git', ['-C', source, ...argv], { encoding: 'utf8', timeout: 10000, maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  need(git(['status', '--porcelain=v1', '--untracked-files=all']).trim() === ''
    && git(['rev-parse', 'HEAD']).trim() === commit, 'CLEAN_FROZEN_SOURCE_REQUIRED');
  const subject = policy => captureValidationSubject(source, { policy });
  const v1 = subject(V1), v2 = subject(V2);
  need(v1.state === 'available' && v1.headCommit === commit && v1.manifestHash === manifestHash
    && v2.state === 'available' && v2.headCommit === commit && same(candidateManifest.sourceSubject, v2), 'SOURCE_MANIFEST');
  need(fileInventory(path.join(source, 'dist')).digest === identity.distDigest, 'SOURCE_BUILD_DIST_PARITY');
  const harness = path.join(project, 'scripts/read-workflow-measurement.mjs');
  const harnessHash = read(harness).hash;
  for (const relative of ['scripts/read-workflow-measurement.mjs', 'scripts/measurement-support.mjs', 'tools/dev-surface/package-artifact-content.cjs']) {
    need(read(path.join(project, relative)).hash === read(path.join(source, relative)).hash, 'VERIFIER_OWNER_SOURCE_PARITY');
  }

  stage = 'measurement-and-execution';
  const freshInput = json(absolute('report')), fresh = freshInput.value, wrapperInput = json(absolute('execution'));
  need(same(fresh.package, identity), 'MEASURED_PACKAGE_IDENTITY');
  const currentHost = hostIdentity();
  need(same(pick(fresh.host, HOST), pick(baseline.host, HOST)) && same(pick(fresh.host, HOST), pick(currentHost, HOST)), 'FIXED_HOST_RUNTIME');
  const groups = verifyMeasurements(fresh, baseline, fixture);
  const ledger = read(path.join(project, CAPSULE, 'evidence.jsonl')).bytes.toString('utf8').split(/\r?\n/).filter(line => line.trim()).map(JSON.parse);
  const execution = (hash, check, id) => {
    need(typeof id === 'string' && /^ev:T-0808:[a-f0-9]+$/.test(id), 'WRAPPER_EVIDENCE_REQUIRED');
    const records = ledger.filter(row => row.validation?.execution?.stdoutHash === hash && row.validation.check === check && row.id === id);
    need(records.length === 1, 'CANONICAL_EXECUTION_REQUIRED');
    const record = records[0], attempt = record.validation, observed = attempt.execution;
    need(isValidV2Record(record, TASK) && record.fingerprint === createEvidenceV2Fingerprint(record)
      && record.category === 'validation' && record.outcome === 'passed' && isValidationAttemptMetadata(attempt), 'EXECUTION_RECORD_INVALID');
    need(attempt.provenance.kind === 'executed' && attempt.provenance.executor === 'node-child-process'
      && attempt.provenance.recorder.nodeVersion === currentHost.node && observed.commandStarted === true && observed.exitCode === 0
      && observed.signal === null && observed.timedOut === false && observed.failureKind === 'none' && observed.failureClass === 'none',
    'EXECUTION_NOT_PASSED');
    need(attempt.subject.state === 'stable' && same(attempt.subject.before, v1) && same(attempt.subject.after, v1), 'EXECUTION_SOURCE_SUBJECT');
    return record;
  };
  const bindWrapper = (input, payload, check) => {
    const wrapper = input.value;
    need(wrapper.schemaVersion === 'hadara.validation.run.v2' && wrapper.ok === true && wrapper.taskId === TASK
      && wrapper.check === check && wrapper.status === 'Passed' && wrapper.result === 'Passed', 'WRAPPER_NOT_PASSED');
    const record = execution(payload.hash, check, wrapper.evidence?.id);
    need(record.validation.id === wrapper.attempt?.id && record.validation.argvHash === wrapper.argvHash
      && same(record.validation.subject, wrapper.attempt.subject) && same(record.validation.provenance, wrapper.attempt.provenance)
      && Object.entries(record.validation.execution).every(([key, entry]) => same(wrapper.execution[key], entry)), 'WRAPPER_LEDGER_PARITY');
    need(wrapper.execution.capture.stdoutBytes === payload.bytes.length && wrapper.execution.stdoutHash === payload.hash
      && wrapper.argvRedacted === false && wrapper.argvPreviewTruncated === false
      && digest(wrapper.argvPreview.join('\0')) === wrapper.argvHash, 'WRAPPER_PAYLOAD_BINDING');
    return { record, argv: wrapper.argvPreview };
  };
  const { record, argv } = bindWrapper(wrapperInput, freshInput, CHECK);
  verifyInvocation(argv, project, harness,
    [['--cli', cli], ['--artifact', absolute('artifact')], ['--manifest', absolute('fixture-manifest')], ['--output', absolute('report')]],
    [['--targets', 'historical-migrated'], ['--samples', '30'], ['--warmups', '3'], ['--status-detail', 'full'],
      ['--diagnostics', 'include'], ['--timeout-ms', '120000'], ['--label', 't0808-alpha2-final-historical-migrated']]);
  need(Date.parse(record.validation.observedAt) <= Date.parse(fresh.startedAt) && Date.parse(fresh.startedAt) > Date.parse(baseline.completedAt)
    && Date.parse(fresh.startedAt) <= Date.parse(fresh.completedAt) && Date.parse(fresh.completedAt) <= Date.parse(record.validation.completedAt), 'EXECUTION_TIME_BINDING');

  stage = 'fixture-preservation';
  const preservationInput = json(absolute('preservation-report')), preservation = preservationInput.value;
  const preservationWrapper = json(absolute('preservation-execution'));
  const { record: preservationRecord, argv: preservationArgv } = bindWrapper(preservationWrapper, preservationInput, 'Repository preservation');
  const preservationEntry = path.join(project, CAPSULE, 'artifacts/command-log/verify-preservation.cjs');
  const preservationOwner = read(preservationEntry), fixtureRoot = fixture.targets.find(row => row.label === 'historical-migrated').projectRoot;
  const preservationArgs = verifyInvocation(preservationArgv, project, preservationEntry,
    [['--project-root', project], ['--cli', cli], ['--fixture-root', fixtureRoot]], [],
    ['--baseline', '--sealed-db', '--fixture-baseline', '--fixture-copy']);
  read(path.resolve(project, preservationArgs.get('--fixture-baseline')), FIXTURE_TREE);
  need(preservation.verifier.sha256 === preservationOwner.hash && preservation.verifier.nodeVersion === process.versions.node
    && preservation.fileAuthority.ok === true && preservation.fileAuthority.cliSha256 === identity.cliSha256
    && fs.realpathSync(path.resolve(project, preservationArgs.get('--fixture-copy'))) !== fs.realpathSync(fixtureRoot),
  'PRESERVATION_EXECUTION_BINDING');
  need(preservation.schemaVersion === 'hadara.t0808.preservation.v1' && preservation.ok === true && preservation.issueCount === 0
    && preservation.fixtureBaselineSha256 === FIXTURE_TREE && preservation.measurementFixture.baselineProvenance === 'complete-tree-before-t0808-profiling'
    && preservation.measurementFixture.walShmExcluded === false && preservation.measurementFixture.gitExcluded === false
    && Date.parse(preservationRecord.validation.observedAt) >= Date.parse(fresh.completedAt), 'POST_MEASUREMENT_PRESERVATION');
  for (const side of ['source', 'preservedCopy']) {
    const item = preservation.measurementFixture[side];
    need(item.ok === true && item.expectedFiles === 14415 && item.observedFiles === 14415 && item.matchedFiles === 14415
      && item.missingFiles === 0 && item.changedFiles === 0 && item.addedFiles === 0
      && item.expectedInventorySha256 === item.observedInventorySha256, 'FIXTURE_BYTES_CHANGED');
  }
  stage = 'final-input-stability';
  for (const [filename, hash] of inputs) need(read(filename).hash === hash, 'INPUT_CHANGED');
  need(same(subject(V1), v1) && same(subject(V2), v2)
    && same(verifyInstalledPackageContents(artifact.bytes, installed), contents), 'SOURCE_OR_PACKAGE_CHANGED');
  return { schemaVersion: 'hadara.t0808.history-performance-verification.v1', ok: true, taskId: TASK, verifierSha256: own.hash,
    source: { commit, validationManifestHash: manifestHash, operationalManifestHash: v2.manifestHash, fileCount: v1.fileCount },
    candidate: { version: VERSION, artifactSha256: artifact.hash, artifactByteLength: artifact.bytes.length, installedContentDigest: contents.digest,
      installedFiles: contents.files, distDigest: identity.distDigest, cliSha256: identity.cliSha256, manifestSha256: candidateManifestInput.hash },
    baseline: { provenance: 'reused-S7-alpha.1-observations-not-rerun', reportSha256: BASELINE, artifactSha256: ALPHA1,
      originalExecutionEvidenceId: 'ev:T-0807:4146a88ae51045599cecab26' },
    measurement: { reportSha256: freshInput.hash, executionEvidenceId: record.id, wrapperSha256: wrapperInput.hash,
      harnessSha256: harnessHash, rawSamples: 120, excludedWarmups: 6, untimedDiagnosticAndContextCalls: 3,
      p95BudgetMs: 8000, allFourP95Passed: true, fullOutputParity: true, groups },
    preservation: { reportSha256: preservationInput.hash, wrapperSha256: preservationWrapper.hash, verifierSha256: preservationOwner.hash,
      executionEvidenceId: preservationRecord.id, fixtureFiles: 14415, walShmExcluded: false },
    limitations: ['Fresh alpha.2 observations are compared with retained S7 alpha.1 observations on one host.',
      'Process-cold does not mean OS-cache-cold; scheduler and OS cache are uncontrolled.',
      'This verifier reads retained results and executes no benchmark or package publication.'] };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let report;
  try { report = main(); }
  catch (error) { report = { schemaVersion: 'hadara.t0808.history-performance-verification.v1', ok: false, taskId: TASK,
    issues: [{ stage, code: /^[A-Z0-9_]+$/.test(error?.safeCode ?? '') ? error.safeCode : 'VERIFICATION_INPUT_OR_READ_FAILED' }] }; }
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  process.exitCode = report.ok ? 0 : 1;
}
