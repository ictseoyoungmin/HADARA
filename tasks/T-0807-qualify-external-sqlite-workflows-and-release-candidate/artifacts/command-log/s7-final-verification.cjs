#!/usr/bin/env node
'use strict';

// Read-only aggregation of retained S7 observations. It does not run tests,
// benchmark commands, publish packages, or append evidence. Private input paths,
// command previews, environment data and exception messages are never emitted.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { execFileSync } = require('node:child_process');

const TASK = 'T-0807';
const CANDIDATE_COMMIT = '13d403c903bed2503194a47e36d8806d3a12795b';
const CORRECTED_COMMIT = '21f9d0cd57e0f41e01882ba65d32deabf87f41d0';
const BASELINE_COMMIT = 'daf144a69692235e5f422d1b39af2751f9307b16';
const V1 = 'hadara.validation.git-inputs.v1';
const V2 = 'hadara.validation.git-inputs.v2';
const SOURCE_V1 = 'sha256:a9350e7226af52e5b3c7e1c2b0e17ef233a936d8e545c484ccf768d5c13a560a';
const SOURCE_V2 = 'sha256:dec86714b9f8a37bc2de318ed7ca9654b6d883fd66e6a68e1f4ef599e98d31bf';
const VERSION = '0.6.0-alpha.1';
const TARBALL = 'sha256:e2fad397f82e8bedf06b6407689cd56a443043c6731d06ff3321fcbac4a33055';
const BASELINE_TARBALL = 'sha256:71e647f7a32bd02312dbdac3d193d21f84d95e8928380f905df748338fdae922';
const CONTENT = 'sha256:5c068b6b64186bfdcc7c1a756e7dc5fba1a653861e4a0b1c966845510629a7ac';
const RELEASE_INPUT = 'sha256:e3a6f975d985b912a1fb6b8c23b54c0847da9d31c42141b986d9bf544f56f8c2';
const CORRECTED_FILES = ['docs/CLI_JSON_CONTRACT.md', 'docs/TASK_WORKFLOW_COMMANDS.md', 'tests/unit/task-workflow-docs.test.ts'];
const SHA = /^sha256:[a-f0-9]{64}$/;
const MAX_INPUT = 128 * 1024 * 1024;
const digest = bytes => `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
const safeInteger = value => Number.isSafeInteger(value) && value >= 0;
const same = (left, right) => isDeepStrictEqual(left, right);
const inputs = new Map();
const evidenceUsed = new Map();
let stage = 'arguments';
let outputPath;

function need(condition, code) {
  if (!condition) { const error = new Error(); error.safeCode = code; throw error; }
}
function read(file) {
  const absolute = path.resolve(file);
  const stat = fs.lstatSync(absolute);
  need(stat.isFile() && stat.size <= MAX_INPUT, 'INPUT_FILE_PROFILE');
  const bytes = fs.readFileSync(absolute);
  need(bytes.length <= MAX_INPUT, 'INPUT_FILE_PROFILE');
  const hash = digest(bytes);
  need(!inputs.has(absolute) || inputs.get(absolute) === hash, 'INPUT_CHANGED');
  inputs.set(absolute, hash);
  return { bytes, hash, value: undefined };
}
function json(file) { const result = read(file); result.value = JSON.parse(result.bytes.toString('utf8')); return result; }
function parseArguments() {
  const options = { project: path.resolve(__dirname, '../../../..'), 'source-execution': [], measurements: [] };
  const repeated = new Set(['source-execution', 'measurements']);
  const allowed = new Set(['project', 'attachments', 'source-execution', 'artifact', 'installed-package', 'ci-root', 'measurements', 'output',
    'frozen-source', 'current-source-execution', 'current-preservation-execution', 'rebuilt-source', 'rebuilt-artifact', 'rebuild-journal',
    'baseline-artifact', 'baseline-installed-package']);
  const seen = new Set();
  for (let index = 2; index < process.argv.length; index += 2) {
    const key = process.argv[index]?.replace(/^--/, '');
    const value = process.argv[index + 1];
    need(process.argv[index]?.startsWith('--') && allowed.has(key) && typeof value === 'string' && !value.startsWith('--'), 'ARGUMENTS_INVALID');
    need(repeated.has(key) || !seen.has(key), 'ARGUMENTS_REPEATED');
    seen.add(key);
    if (repeated.has(key)) options[key].push(value); else options[key] = value;
  }
  options.project = path.resolve(options.project);
  options.attachments ??= path.join(options.project, '.hadara/local/s7-root/final-attachments.json');
  for (const key of ['artifact', 'installed-package', 'ci-root', 'frozen-source', 'current-source-execution',
    'current-preservation-execution', 'rebuilt-source', 'rebuilt-artifact', 'rebuild-journal',
    'baseline-artifact', 'baseline-installed-package']) need(options[key], 'RETAINED_INPUT_REQUIRED');
  need(options['source-execution'].length === 3, 'THREE_SOURCE_EXECUTIONS_REQUIRED');
  outputPath = options.output ? path.resolve(options.output) : undefined;
  return options;
}
function subject(value, policy, hash) {
  need(value?.state === 'available' && value.policy === policy && value.manifestHash === hash && value.fileCount === 828, 'SOURCE_SUBJECT_MISMATCH');
  return { policy: value.policy, manifestHash: value.manifestHash, fileCount: value.fileCount, headCommit: value.headCommit };
}
function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 10000, maxBuffer: 16 * 1024 * 1024, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
}
function cleanCommit(root, expected) {
  need(git(root, ['status', '--porcelain=v1', '--untracked-files=all']).trim() === '', 'CLEAN_SOURCE_REQUIRED');
  const head = git(root, ['rev-parse', '--verify', 'HEAD']).trim();
  need(/^[a-f0-9]{40}$/.test(head) && (!expected || head === expected), 'CLEAN_SOURCE_COMMIT');
  need(git(root, ['rev-parse', '--show-object-format']).trim() === 'sha1', 'GIT_OBJECT_FORMAT');
  return head;
}
function sourceInventory(root, snapshot) {
  need(snapshot?.state === 'available' && snapshot.fileCount === 828, 'SOURCE_INVENTORY_SUBJECT');
  const files = [...new Set(git(root, ['ls-files', '--cached', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean))]
    .filter(file => !snapshot.scope.excludedPrefixes.some(prefix => file.startsWith(prefix)) && !snapshot.scope.excludedPaths.includes(file)).sort();
  need(files.length === 828, 'SOURCE_INVENTORY_COUNT');
  const rows = files.map(file => {
    const absolute = path.resolve(root, file);
    need(absolute.startsWith(path.resolve(root) + path.sep) && fs.realpathSync(absolute) === absolute, 'SOURCE_INVENTORY_PATH');
    const stat = fs.lstatSync(absolute);
    const input = read(absolute);
    return { path: file, executableBits: stat.mode & 0o111, byteLength: input.bytes.length, sha256: input.hash,
      gitBlob: crypto.createHash('sha1').update(`blob ${input.bytes.length}\0`).update(input.bytes).digest('hex') };
  });
  const manifest = crypto.createHash('sha256').update(`${snapshot.policy}\0${JSON.stringify(snapshot.scope)}\0`);
  for (const row of rows) manifest.update(JSON.stringify([row.path, 'file', row.executableBits, row.byteLength, row.sha256.slice(7)]) + '\n');
  need(`sha256:${manifest.digest('hex')}` === snapshot.manifestHash, 'SOURCE_INVENTORY_MANIFEST');
  return rows;
}
function committedInventory(root, rows) {
  const committed = new Map(git(root, ['ls-tree', '-rz', 'HEAD']).split('\0').filter(Boolean).map(line => {
    const tab = line.indexOf('\t');
    return [line.slice(tab + 1), line.slice(0, tab)];
  }));
  for (const row of rows) {
    const expectedMode = row.executableBits === 0 ? '100644' : row.executableBits === 0o111 ? '100755' : null;
    need(expectedMode && committed.get(row.path) === `${expectedMode} blob ${row.gitBlob}`, 'SOURCE_COMMITTED_BYTES');
  }
}
function releaseInputIdentities(project, roots) {
  // Reuse the unchanged release-input owner; this verifier does not invent a
  // narrower source policy or substitute a new release/package boundary.
  const script = "const owner=require('./tools/dev-surface/release-input.ts');process.stdout.write(JSON.stringify(JSON.parse(process.argv[1]).map(root=>({sha256:owner.computeReleaseInputHash(root),...owner.inspectReleaseInputInventory(root)}))));";
  const values = JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', '-e', script, JSON.stringify(roots)], {
    cwd: project, encoding: 'utf8', timeout: 30000, maxBuffer: 16 * 1024 * 1024, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
  }));
  need(Array.isArray(values) && values.length === roots.length, 'RELEASE_INPUT_IDENTITIES');
  for (const value of values) need(value.sha256 === RELEASE_INPUT && Array.isArray(value.files)
    && Array.isArray(value.relevantUntrackedFiles) && value.relevantUntrackedFiles.length === 0, 'RELEASE_INPUT_IDENTITY');
  need(values.every(value => same(value.files, values[0].files)), 'RELEASE_INPUT_INVENTORY');
  need(CORRECTED_FILES.every(file => !values[0].files.includes(file)), 'CORRECTION_IN_RELEASE_INPUT');
  return { sha256: RELEASE_INPUT, fileCount: values[0].files.length, relevantUntrackedFiles: 0 };
}
function measurementPackageIdentities(project, packages) {
  const script = "import {packageIdentity} from './scripts/measurement-support.mjs';process.stdout.write(JSON.stringify(JSON.parse(process.argv[1]).map(args=>packageIdentity(...args))));";
  const args = packages.map(value => [path.join(value.root, 'dist/cli/main.js'), value.artifactPath]);
  const identities = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script, JSON.stringify(args)], {
    cwd: project, encoding: 'utf8', timeout: 30000, maxBuffer: 16 * 1024 * 1024, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
  }));
  need(Array.isArray(identities) && identities.length === packages.length, 'MEASUREMENT_PACKAGE_IDENTITIES');
  return identities;
}
function allTrue(object, keys, code) { for (const key of keys) need(object?.[key] === true, code); }
function noMutation(object) {
  for (const key of ['publishExecuted', 'githubReleaseCreated', 'dockerImageBuilt', 'releaseMutationExecuted', 'publicationPerformed']) {
    if (Object.hasOwn(object ?? {}, key)) need(object[key] === false, 'PUBLICATION_MUTATION_RECORDED');
  }
}
function passedSteps(report, required) {
  for (const id of required) {
    const step = report.steps?.find(value => value.id === id);
    need(step?.status === 'passed' && (step.exitCode === undefined || step.exitCode === 0), 'REQUIRED_STEP_NOT_PASSED');
  }
}
function nativeLifecycle(report) {
  need(report?.schemaVersion === 'hadara.publicLifecycleAcceptance.v1' && report.ok === true && report.storageBackend === 'sqlite', 'NATIVE_LIFECYCLE_REPORT');
  allTrue(report.assertions, ['initialClose', 'stalePlanFencing', 'freshPlanIdempotency', 'finalAudit', 'freshRouting', 'executedValidation', 'validationRetry', 'namedCloseRetry', 'noCapsuleFiles'], 'NATIVE_ASSERTIONS');
  need(report.validation?.executed === true && report.validation.executions === 1 && report.validation.retryCommandExecuted === false && report.validation.retryReceiptMatches === true, 'VALIDATION_RETRY');
  const native = report.native;
  need(native?.initialRevision === 5 && native.finalRevision === 5 && native.initialProofCount === 1 && native.finalProofCount === 1, 'REVISION_PROOF_COUNTS');
  need(typeof native.initialProofId === 'string' && native.initialProofId === native.finalProofId && native.namedCloseRetryMatches === true && native.namedCloseRetryWrites === false && native.noCapsuleFiles === true, 'NATIVE_PROOF_RETRY');
  return { assertions: 9, actualValidationExecutions: 1, retryExecutions: 0, finalRevision: 5, finalProofCount: 1, capsuleMarkdownFiles: 0 };
}
function candidatePackage(value) {
  need(value?.source === 'tarball' && value.tarballSha256 === TARBALL && value.tarballByteLength === 662676, 'CANDIDATE_PACKAGE_BYTES');
  for (const key of ['expectedVersion', 'observedVersion', 'installedVersion']) need(value[key] === VERSION, 'CANDIDATE_PACKAGE_VERSION');
  need(value.installedOriginVerified === true && value.installedContentVerified === true && value.installedContentDigest === CONTENT && value.installedFileCount === 352, 'CANDIDATE_INSTALLED_CONTENT');
}
function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])]));
  return value;
}
function issueMultiset(codes) {
  need(Array.isArray(codes) && codes.every(code => typeof code === 'string' && /^[A-Z0-9_]+$/.test(code)), 'READ_ISSUE_CODES');
  const counts = {};
  for (const code of codes) counts[code] = (counts[code] ?? 0) + 1;
  return ordered(counts);
}
function normalizedOutcome(outcome) {
  issueMultiset(outcome?.issueCodes);
  return ordered({ ...outcome, issueCodes: [...outcome.issueCodes].sort() });
}
function outcomeSummary(outcome) {
  return { schemaVersion: outcome.schemaVersion, command: outcome.command, phase: outcome.phase,
    totalTasks: outcome.totalTasks, returnedTasks: outcome.returnedTasks, truncated: outcome.truncated,
    commitSequence: outcome.commitSequence, selectedAlias: outcome.selectedAlias, selectedRevision: outcome.selectedRevision,
    proofApplicability: outcome.proofApplicability, counts: outcome.counts, issueCodeCounts: issueMultiset(outcome.issueCodes) };
}
function verifyFullReadOutcome(group, outcome) {
  const identity = group.fixtureIdentity;
  const selected = group.workload === 'status';
  need(Array.isArray(group.argv) && group.argv[0] === 'task' && group.argv[1] === group.workload
    && outcome?.ok === true && outcome.command === `task.${group.workload}`, 'READ_COMMAND_OUTCOME');
  const taskOption = group.argv.indexOf('--task');
  const alias = selected && taskOption >= 0 ? group.argv[taskOption + 1] : null;
  if (selected) need(typeof alias === 'string' && /^T-\d{4}$/.test(alias), 'READ_SELECTED_ARGUMENT');
  else need(outcome.selectedAlias === null && outcome.selectedRevision === null, 'READ_LIST_SELECTION');
  const issues = issueMultiset(outcome.issueCodes);
  if (identity.kind === 'synthetic-native-scale') {
    const total = identity.nativeCapsules;
    need([1000, 10000].includes(total) && identity.historicalCapsules === 0 && identity.evidence === 0 && identity.proofs === 0
      && outcome.schemaVersion === 'hadara.project.workflow.v1', 'READ_NATIVE_FIXTURE');
    need(outcome.totalTasks === total && outcome.counts?.tasks === total && outcome.counts.evidence === 0 && outcome.counts.proofs === 0
      && outcome.returnedTasks === 100 && outcome.truncated === true && outcome.commitSequence === total, 'READ_NATIVE_COUNTS');
    need(Object.keys(issues).length === 0, 'READ_NATIVE_ISSUES');
    if (selected) need(outcome.selectedAlias === alias && outcome.selectedRevision === 1 && outcome.phase === 'work'
      && outcome.proofApplicability === 'not-evaluated', 'READ_NATIVE_SELECTED_STATE');
    else need(outcome.phase === 'select-task' && outcome.proofApplicability === null, 'READ_NATIVE_LIST_STATE');
  } else if (identity.kind === 'historical-migrated') {
    need(identity.historicalCapsules === 804 && identity.nativeCapsules === 0 && identity.sourceCommit === BASELINE_COMMIT
      && outcome.schemaVersion === 'hadara.project.workflow.v1', 'READ_MIGRATED_FIXTURE');
    need(outcome.totalTasks === 804 && outcome.counts?.tasks === 804 && outcome.counts.evidence === 4443 && outcome.counts.proofs === 0
      && outcome.returnedTasks === 100 && outcome.truncated === true && outcome.commitSequence === 0, 'READ_MIGRATED_COUNTS');
    need(outcome.proofApplicability === null, 'READ_MIGRATED_PROOF_STATE');
    if (selected) need(alias === 'T-0806' && outcome.selectedAlias === alias && outcome.selectedRevision === 1 && outcome.phase === 'historical'
      && same(issues, { IMPORT_NEEDS_RESOLUTION: 1 }), 'READ_MIGRATED_SELECTED_STATE');
    else need(outcome.phase === 'select-task' && Object.keys(issues).length === 0, 'READ_MIGRATED_LIST_STATE');
  } else if (identity.kind === 'historical-files') {
    need(identity.historicalCapsules === 804 && identity.nativeCapsules === 0 && identity.sourceCommit === BASELINE_COMMIT, 'READ_LEGACY_FIXTURE');
    need(outcome.counts === null && outcome.commitSequence === null && outcome.selectedRevision === null && outcome.proofApplicability === null
      && outcome.truncated === false, 'READ_LEGACY_OUTCOME_SHAPE');
    if (selected) {
      need(alias === 'T-0806' && outcome.selectedAlias === alias && outcome.schemaVersion === 'hadara.task.status.v2'
        && outcome.phase === 'repair-evidence' && outcome.totalTasks === null && outcome.returnedTasks === null, 'READ_LEGACY_REPAIR_STATE');
      need(same(issues, { PROTOCOL_DOCS_TASK_STRUCTURED_EVIDENCE_REF_MALFORMED: 14,
        PROTOCOL_DOCS_TASK_STRUCTURED_EVIDENCE_REF_MISSING: 10, PROTOCOL_PROFILE_PROFILE_REQUIRED_READING_DRIFT: 1 }), 'READ_LEGACY_ISSUE_MULTISET');
    } else need(outcome.schemaVersion === 'hadara.task.list.v1' && outcome.totalTasks === 804 && outcome.returnedTasks === 804
      && outcome.phase === null && Object.keys(issues).length === 0, 'READ_LEGACY_LIST_COUNTS');
  } else need(false, 'READ_FIXTURE_KIND');
  return normalizedOutcome(outcome);
}
function verifyDefaultContext(group, fullOutcome, side) {
  const context = group.defaultStatusContext;
  if (group.workload !== 'status') { need(context === null, 'LIST_DEFAULT_CONTEXT_SCOPE'); return null; }
  if (side === 'candidate') need(context !== null && context !== undefined, 'CANDIDATE_DEFAULT_CONTEXT_REQUIRED');
  if (!context) return null;
  const value = context.outcome;
  need(safeInteger(context.stdoutBytes) && context.stdoutBytes > 0 && value?.ok === true && value.command === 'task.status'
    && value.schemaVersion === fullOutcome.schemaVersion && value.phase === fullOutcome.phase
    && value.selectedAlias === fullOutcome.selectedAlias && value.selectedRevision === fullOutcome.selectedRevision
    && value.proofApplicability === fullOutcome.proofApplicability, 'DEFAULT_CONTEXT_SELECTED_STATE');
  if (group.fixtureIdentity.kind === 'historical-files') {
    // The retained file fast projection omits detailed repair issues. Its phase
    // remains repair-evidence; it is not a close-grade or closed-valid result.
    need(value.totalTasks === null && value.returnedTasks === null && value.phase === 'repair-evidence', 'LEGACY_DEFAULT_CONTEXT_SCOPE');
  } else if (side === 'candidate') {
    need(value.totalTasks === fullOutcome.totalTasks && value.returnedTasks === 1 && value.truncated === false
      && value.counts === null && value.commitSequence === null
      && same(issueMultiset(value.issueCodes), issueMultiset(fullOutcome.issueCodes)), 'COMPACT_CONTEXT_SCOPE');
  } else need(same(verifyFullReadOutcome(group, value), normalizedOutcome(fullOutcome)), 'BASELINE_DEFAULT_CONTEXT_SCOPE');
  return { stdoutBytes: context.stdoutBytes, outcomeSha256: digest(JSON.stringify(normalizedOutcome(value))), ...outcomeSummary(value) };
}
function absolutePathString(value) {
  return typeof value === 'string' && (path.posix.isAbsolute(value) || path.win32.isAbsolute(value));
}
function containsPrivatePath(value) {
  if (typeof value === 'string') return absolutePathString(value) || /(^|\s)\/(?:tmp|workspace|home|Users|private|mnt|root)\//.test(value);
  if (Array.isArray(value)) return value.some(containsPrivatePath);
  return value !== null && typeof value === 'object' && Object.values(value).some(containsPrivatePath);
}
function verifyMeasurementProjection(rawInput, projection, projectRoot) {
  need(projection.schemaVersion === 'hadara.s7.measurement-public-projection.v1'
    && projection.raw?.schemaVersion === rawInput.value.schemaVersion && projection.raw.sha256 === rawInput.hash
    && projection.raw.byteLength === rawInput.bytes.length, 'MEASUREMENT_PROJECTION_RAW_BINDING');
  const child = projection.childExecution;
  need(child?.commandStarted === true && child.exitCode === 0 && child.signal === null && child.timedOut === false
    && child.stdoutSha256 === rawInput.hash && child.stdoutByteLength === rawInput.bytes.length && SHA.test(child.stderrSha256)
    && safeInteger(child.stderrByteLength), 'MEASUREMENT_PROJECTION_CHILD');
  need(Array.isArray(projection.substitutions) && SHA.test(projection.projectorSha256), 'MEASUREMENT_PROJECTION_METADATA');
  const transformed = JSON.parse(rawInput.bytes.toString('utf8'));
  const seen = new Set();
  for (const substitution of projection.substitutions) {
    const pointer = substitution.pointer;
    need(typeof pointer === 'string' && !seen.has(pointer)
      && (/^\/calls\/\d+\/argv\/\d+$/.test(pointer) || /^\/actions\/\d+\/receipt\/.+/.test(pointer) || /^\/closeReceipt\/.+/.test(pointer)), 'MEASUREMENT_PROJECTION_POINTER');
    seen.add(pointer);
    const parts = pointer.slice(1).split('/').map(part => part.replace(/~1/g, '/').replace(/~0/g, '~'));
    need(parts.every(part => !['__proto__', 'constructor', 'prototype'].includes(part)), 'MEASUREMENT_PROJECTION_POINTER');
    const locate = root => {
      let value = root;
      for (const part of parts) { need(value !== null && typeof value === 'object' && Object.hasOwn(value, part), 'MEASUREMENT_PROJECTION_POINTER'); value = value[part]; }
      return value;
    };
    const before = locate(rawInput.value);
    const after = locate(projection.report);
    need(absolutePathString(before) && typeof after === 'string' && digest(before) === substitution.beforeSha256 && digest(after) === substitution.afterSha256, 'MEASUREMENT_PROJECTION_VALUE_HASH');
    const replacement = /^<(node-executable|fixture-root|installed-package)>(.*)$/.exec(after);
    need(replacement && (!replacement[2] || replacement[2].startsWith('/')), 'MEASUREMENT_PROJECTION_PLACEHOLDER');
    const portableBefore = before.replace(/\\/g, '/');
    if (replacement[1] === 'node-executable') {
      need(!replacement[2] && ['node', 'node.exe'].includes(path.posix.basename(portableBefore)), 'MEASUREMENT_PROJECTION_NODE_PATH');
    } else {
      need(!replacement[2] || portableBefore.endsWith(replacement[2]), 'MEASUREMENT_PROJECTION_PATH_SUFFIX');
    }
    let target = transformed;
    for (const part of parts.slice(0, -1)) target = target[part];
    target[parts.at(-1)] = after;
  }
  need(same(transformed, projection.report) && !containsPrivatePath(projection.report), 'MEASUREMENT_PROJECTION_ONLY_PATH_SUBSTITUTIONS');
  const capsuleScripts = fs.readdirSync(__dirname).filter(name => name.endsWith('.cjs'));
  need(capsuleScripts.some(name => read(path.join(__dirname, name)).hash === projection.projectorSha256), 'MEASUREMENT_PROJECTOR_IDENTITY');
  need(read(path.join(projectRoot, 'scripts/primary-workflow-measurement.mjs')).hash === projection.harnessSha256, 'MEASUREMENT_FROZEN_HARNESS_IDENTITY');
  return projection.substitutions.length;
}

const report = {
  schemaVersion: 'hadara.s7.final-verification.v1', ok: false, taskId: TASK,
  verifierSha256: digest(fs.readFileSync(__filename)), checks: [], supportingEvidence: [], inputs: {}, issues: [],
  limits: [
    'This verifies retained observations and their byte bindings; it does not repeat qualification commands.',
    'The original executions retain their frozen 13d403c source subjects. Current full-source and preservation executions plus an exact three-file documentation/test transition and byte-identical rebuild qualify the corrected source; the old measurements are not relabeled as new executions.',
    'Candidate source identity and public registry package identity are separate. The candidate is retained locally and publication was not executed.',
    'Native Linux and Windows observations do not qualify WSL, macOS, network live stores, or removable-device durability.',
    'External-original preservation covers exact HEAD, tracked Git status, and changed-owner source SHA-256. Untracked and private assets were not inventoried.',
    'Process-cold means a fresh Node process, not a cold operating-system cache. Shared-host timings do not establish hardware-general performance.',
    'Historical file reads retain repair-evidence findings, and migrated historical reads retain IMPORT_NEEDS_RESOLUTION. Successful read measurements do not claim closed-valid work.',
    'Synthetic native scale and scripted bookkeeping observations do not replace executed external work or human usability evidence.'
  ]
};

function main() {
  const options = parseArguments();
  const project = options.project;
  const taskRoot = path.join(project, 'tasks/T-0807-qualify-external-sqlite-workflows-and-release-candidate');
  const validationTypes = require(path.join(project, 'dist/evidence/validation-attempt.js'));
  const { captureValidationSubject } = require(path.join(project, 'dist/services/validation-subject.js'));
  const { verifyInstalledPackageContents } = require(path.join(project, 'tools/dev-surface/package-artifact-content.cjs'));
  const done = (name, value) => { report.checks.push({ name, passed: true }); report[name] = value; };

  stage = 'canonical-ledger';
  const ledgerInput = read(path.join(taskRoot, 'evidence.jsonl'));
  const records = ledgerInput.bytes.toString('utf8').split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line));
  const byId = new Map();
  const artifacts = [];
  for (const record of records) {
    need(record.schemaVersion === 'hadara.evidence.v2' && record.taskId === TASK && /^ev:T-0807:[a-f0-9]+$/.test(record.id) && !byId.has(record.id), 'CANONICAL_RECORD_ID');
    need(record.idSource === 'persisted' && record.idStability === 'durable' && SHA.test(record.fingerprint) && Number.isFinite(Date.parse(record.time)), 'CANONICAL_RECORD_IDENTITY');
    need(Array.isArray(record.artifacts) && Array.isArray(record.tags), 'CANONICAL_RECORD_SHAPE');
    if (record.validation) need(validationTypes.isValidationAttemptMetadata(record.validation), 'CANONICAL_VALIDATION_SHAPE');
    byId.set(record.id, record);
    for (const reference of record.artifacts) {
      need(record.visibility === 'public' && reference.visibility === 'public' && SHA.test(reference.sha256) && safeInteger(reference.byteLength), 'PUBLIC_ARTIFACT_BINDING_REQUIRED');
      const absolute = path.resolve(taskRoot, reference.path);
      need(absolute.startsWith(path.join(taskRoot, 'artifacts') + path.sep), 'PUBLIC_ARTIFACT_PATH');
      need(fs.realpathSync(absolute) === absolute, 'PUBLIC_ARTIFACT_SYMLINK');
      const input = read(absolute);
      need(input.hash === reference.sha256 && input.bytes.length === reference.byteLength, 'PUBLIC_ARTIFACT_BYTES');
      let value;
      if (reference.path.endsWith('.json')) value = JSON.parse(input.bytes.toString('utf8'));
      artifacts.push({ record, reference, value, hash: input.hash, bytes: input.bytes.length });
    }
  }
  done('ledger', { sha256: ledgerInput.hash, records: records.length, publicArtifactsVerified: artifacts.length });
  const use = item => {
    evidenceUsed.set(item.record.id, { id: item.record.id, fingerprint: item.record.fingerprint,
      artifacts: artifacts.filter(value => value.record.id === item.record.id).map(value => ({ sha256: value.hash, byteLength: value.bytes, schemaVersion: value.value?.schemaVersion ?? null })) });
    return item;
  };
  const choose = (schema, predicate = () => true, id) => {
    const matches = artifacts.filter(item => item.record.outcome === 'passed' && item.value?.schemaVersion === schema && (!id || item.record.id === id) && predicate(item.value));
    need(matches.length > 0, 'REQUIRED_BOUND_REPORT_MISSING');
    return use(matches.at(-1));
  };
  const attachmentMap = json(options.attachments).value;
  need(Array.isArray(attachmentMap), 'ATTACHMENTS_SHAPE');
  const attachedId = name => {
    const item = attachmentMap.find(value => value.source === name);
    const id = item?.response?.evidence?.id;
    need(item?.response?.ok === true && byId.has(id), 'ATTACHMENT_NOT_IN_LEDGER');
    return id;
  };
  const execution = (check, stdoutHash, expectedSource = SOURCE_V1) => {
    const matches = records.filter(row => row.outcome === 'passed' && row.validation?.check === check
      && row.validation.subject?.after?.manifestHash === expectedSource && (!stdoutHash || row.validation.execution.stdoutHash === stdoutHash));
    need(matches.length > 0, 'EXECUTED_EVIDENCE_MISSING');
    const record = matches.at(-1);
    const value = record.validation;
    need(value.provenance.kind === 'executed' && value.provenance.executor === 'node-child-process' && value.provenance.environment === 'inherited-not-captured', 'EXECUTION_PROVENANCE');
    need(value.execution.commandStarted === true && value.execution.exitCode === 0 && value.execution.signal === null && value.execution.timedOut === false && value.execution.failureKind === 'none' && value.execution.failureClass === 'none', 'EXECUTION_OUTCOME');
    need(value.subject.state === 'stable', 'EXECUTION_SOURCE_UNSTABLE');
    subject(value.subject.before, V1, expectedSource); subject(value.subject.after, V1, expectedSource);
    need(SHA.test(value.argvHash) && SHA.test(value.execution.stdoutHash) && SHA.test(value.execution.stderrHash), 'EXECUTION_HASH');
    evidenceUsed.set(record.id, { id: record.id, fingerprint: record.fingerprint, validation: {
      check: value.check, argvHash: value.argvHash, stdoutHash: value.execution.stdoutHash, stderrHash: value.execution.stderrHash,
      sourcePolicy: V1, sourceManifestHash: expectedSource, sourceFileCount: 828, commandStarted: true, exitCode: 0,
      sourceRole: expectedSource === SOURCE_V1 ? 'frozen-candidate-observation' : 'current-source-verification' } });
    return record;
  };

  const executionWrapper = (file, expectedSource, expectedCheck) => {
    const input = json(file);
    const value = input.value;
    need(value.schemaVersion === 'hadara.validation.run.v2' && value.ok === true && value.check === expectedCheck, 'EXECUTION_WRAPPER');
    const record = execution(value.check, value.execution?.stdoutHash, expectedSource);
    need(record.id === value.evidence?.id && record.validation.id === value.attempt?.id && record.validation.argvHash === value.argvHash, 'EXECUTION_WRAPPER_LEDGER_LINK');
    const capture = value.execution.capture;
    need(capture?.stdoutTruncated === false && capture.redacted === false && typeof capture.stdoutPreview === 'string', 'EXECUTION_STDOUT_INCOMPLETE');
    need(Buffer.byteLength(capture.stdoutPreview) === capture.stdoutBytes && digest(capture.stdoutPreview) === record.validation.execution.stdoutHash, 'EXECUTION_STDOUT_BYTES');
    return { input, value, record, capture };
  };
  const sourceTestCounts = capture => [...capture.stdoutPreview.matchAll(/^\s*Tests\s+(\d+)\s+passed\s+\((\d+)\)\s*$/gm)].map(match => {
    need(match[1] === match[2], 'SOURCE_TEST_TOTAL'); return Number(match[1]);
  });

  stage = 'source-transition';
  const frozenRoot = path.resolve(options['frozen-source']);
  const rebuiltRoot = path.resolve(options['rebuilt-source']);
  need(new Set([project, frozenRoot, rebuiltRoot]).size === 3, 'SOURCE_ROLES_MUST_BE_SEPARATE');
  const frozenHead = cleanCommit(frozenRoot, CANDIDATE_COMMIT);
  const rebuiltHead = cleanCommit(rebuiltRoot, CORRECTED_COMMIT);
  const frozenV1 = captureValidationSubject(frozenRoot, { policy: V1 });
  const frozenV2 = captureValidationSubject(frozenRoot, { policy: V2 });
  subject(frozenV1, V1, SOURCE_V1); subject(frozenV2, V2, SOURCE_V2);
  const currentV1 = captureValidationSubject(project, { policy: V1 });
  const currentV2 = captureValidationSubject(project, { policy: V2 });
  for (const [current, frozen] of [[currentV1, frozenV1], [currentV2, frozenV2]]) {
    need(current.state === 'available' && current.fileCount === 828 && SHA.test(current.manifestHash)
      && current.manifestHash !== frozen.manifestHash && same(current.scope, frozen.scope), 'CURRENT_SOURCE_TRANSITION');
  }
  const rebuiltV1 = captureValidationSubject(rebuiltRoot, { policy: V1 });
  const rebuiltV2 = captureValidationSubject(rebuiltRoot, { policy: V2 });
  subject(rebuiltV1, V1, currentV1.manifestHash); subject(rebuiltV2, V2, currentV2.manifestHash);
  const frozenRows = sourceInventory(frozenRoot, frozenV1);
  const currentRows = sourceInventory(project, currentV1);
  const rebuiltRows = sourceInventory(rebuiltRoot, rebuiltV1);
  need(same(sourceInventory(frozenRoot, frozenV2), frozenRows) && same(sourceInventory(project, currentV2), currentRows)
    && same(sourceInventory(rebuiltRoot, rebuiltV2), rebuiltRows), 'SOURCE_POLICY_INVENTORY');
  need(same(frozenRows.map(row => row.path), currentRows.map(row => row.path)) && same(currentRows, rebuiltRows), 'SOURCE_TRANSITION_INVENTORY');
  committedInventory(frozenRoot, frozenRows); committedInventory(rebuiltRoot, rebuiltRows);
  const changes = [];
  for (let index = 0; index < frozenRows.length; index += 1) {
    const before = frozenRows[index], after = currentRows[index];
    need(before.executableBits === after.executableBits, 'SOURCE_TRANSITION_MODE');
    if (before.sha256 !== after.sha256) changes.push({ path: before.path,
      before: { sha256: before.sha256, byteLength: before.byteLength, executableBits: before.executableBits },
      after: { sha256: after.sha256, byteLength: after.byteLength, executableBits: after.executableBits } });
    else need(before.byteLength === after.byteLength && before.gitBlob === after.gitBlob, 'SOURCE_TRANSITION_BYTES');
  }
  need(same(changes.map(value => value.path), CORRECTED_FILES), 'SOURCE_TRANSITION_ALLOWLIST');
  const releaseInputs = releaseInputIdentities(project, [frozenRoot, project, rebuiltRoot]);

  stage = 'source-execution';
  const expectedTests = new Map([['S7 source and contract validation', [1651, 189]], ['S7 focused release policy', [52]], ['S7 focused read and doctor boundaries', [47]]]);
  const sourceRuns = [];
  for (const file of options['source-execution']) {
    const input = json(file);
    const value = input.value;
    need(value.schemaVersion === 'hadara.validation.run.v2' && value.ok === true && expectedTests.has(value.check), 'SOURCE_WRAPPER');
    need(!sourceRuns.some(run => run.check === value.check), 'SOURCE_WRAPPER_DUPLICATE');
    const record = execution(value.check, value.execution?.stdoutHash);
    need(record.id === value.evidence?.id && record.validation.id === value.attempt?.id && record.validation.argvHash === value.argvHash, 'SOURCE_WRAPPER_LEDGER_LINK');
    const capture = value.execution.capture;
    need(capture?.stdoutTruncated === false && capture.redacted === false && typeof capture.stdoutPreview === 'string', 'SOURCE_STDOUT_INCOMPLETE');
    need(Buffer.byteLength(capture.stdoutPreview) === capture.stdoutBytes && digest(capture.stdoutPreview) === record.validation.execution.stdoutHash, 'SOURCE_STDOUT_BYTES');
    const counts = [...capture.stdoutPreview.matchAll(/^\s*Tests\s+(\d+)\s+passed\s+\((\d+)\)\s*$/gm)].map(match => {
      need(match[1] === match[2], 'SOURCE_TEST_TOTAL'); return Number(match[1]);
    });
    need(same(counts, expectedTests.get(value.check)), 'SOURCE_TEST_COUNTS');
    sourceRuns.push({ check: value.check, evidenceId: record.id, wrapperSha256: input.hash, stdoutSha256: record.validation.execution.stdoutHash,
      stdoutByteLength: capture.stdoutBytes, passingGroups: counts, totalPassed: counts.reduce((sum, count) => sum + count, 0) });
  }
  const currentSourceRun = executionWrapper(options['current-source-execution'], currentV1.manifestHash, 'S7 source and contract validation');
  const currentCounts = sourceTestCounts(currentSourceRun.capture);
  need(same(currentCounts, [1651, 189]), 'CURRENT_SOURCE_TEST_COUNTS');
  done('source', {
    frozenQualification: { sourceCommit: frozenHead, validationSubject: subject(frozenV1, V1, SOURCE_V1),
      operationalSubject: subject(frozenV2, V2, SOURCE_V2), runs: sourceRuns, fullSourcePassed: 1840 },
    currentQualification: { validationSubject: subject(currentV1, V1, currentV1.manifestHash),
      operationalSubject: subject(currentV2, V2, currentV2.manifestHash), cleanRebuildCommit: rebuiltHead,
      sourceExecutionEvidenceId: currentSourceRun.record.id, sourceExecutionWrapperSha256: currentSourceRun.input.hash,
      stdoutSha256: currentSourceRun.record.validation.execution.stdoutHash, stdoutByteLength: currentSourceRun.capture.stdoutBytes,
      passingGroups: currentCounts, fullSourcePassed: 1840 },
    transition: { totalSourceFiles: 828, changedFiles: changes, unchangedFiles: 825, executableBitsUnchanged: true,
      inputPathsUnchanged: true, sourcePoliciesUnchanged: true, cleanCommittedRebuildInputsMatch: true,
      frozenSourceClean: true, rebuildSourceClean: true, releaseInputs }
  });

  stage = 'retained-candidate';
  const localArtifact = read(options.artifact);
  need(localArtifact.hash === TARBALL && localArtifact.bytes.length === 662676, 'RETAINED_CANDIDATE_BYTES');
  const content = verifyInstalledPackageContents(localArtifact.bytes, path.resolve(options['installed-package']));
  need(content.digest === CONTENT && content.files === 352, 'RETAINED_INSTALL_CONTENT');
  const candidateEntry = choose('hadara.s7.final-package-qualification.v1', value => value.artifact?.sha256 === TARBALL);
  const candidate = candidateEntry.value;
  need(candidate.ok === true && candidate.sourceCommit === CANDIDATE_COMMIT && candidate.artifact.byteLength === 662676 && candidate.sourceWorktreeClean === true && candidate.tarballUnchanged === true, 'FINAL_PACKAGE_REPORT');
  subject(candidate.sourceSubject, V2, SOURCE_V2);
  need(candidate.installedOriginVerified === true && candidate.installedContentVerified === true && candidate.installedContentDigest === CONTENT && candidate.installedFileCount === 352, 'FINAL_PACKAGE_CONTENT');
  need(candidate.runtime.node === '22.23.5' && candidate.runtime.npm === '11.19.1' && candidate.publicationPerformed === false, 'FINAL_PACKAGE_RUNTIME');
  candidatePackage(candidate.packageRecycle?.package);
  const lifecycle = nativeLifecycle(candidate.packageRecycle.terminalLifecycle);
  passedSteps(candidate.cleanCheckout, ['copy-source', 'npm-ci', 'build', 'check', 'doctor', 'task-status', 'cleanup']);
  passedSteps(candidate.packageSmoke, ['install-cli', 'generated-init-docs', 'doctor', 'command-surface-drift', 'cleanup']);
  const recycleEntry = choose('hadara.packageRecycle.v1', value => value.package?.tarballSha256 === TARBALL);
  need(recycleEntry.hash === candidate.reportHashes['package-recycle.json'], 'FINAL_RECYCLE_BYTES');
  candidatePackage(recycleEntry.value.package); nativeLifecycle(recycleEntry.value.terminalLifecycle);
  const releaseEntry = choose('hadara.releaseArtifact.v1', value => value.source?.gitCommit === CANDIDATE_COMMIT && value.artifacts?.some(artifact => artifact.hash === TARBALL));
  const release = releaseEntry.value;
  need(release.ok === true && release.mode === 'execute' && release.source.releaseInputHash === releaseInputs.sha256, 'RELEASE_ARTIFACT_SOURCE');
  allTrue(release.execution, ['sourceBuildExecuted', 'builtCliVersionVerified', 'stagingCreated', 'npmPackExecuted', 'checksumGenerated', 'manifestGenerated', 'packageContentsVerified'], 'RELEASE_ARTIFACT_EXECUTION');
  noMutation(release.execution);
  need(release.package.version === VERSION && release.packageContents.verified === true && release.packageContents.fileCount === 352 && release.packageContents.forbiddenMatches.length === 0, 'RELEASE_PACKAGE_CONTENTS');
  need(release.artifacts.find(value => value.kind === 'tarball')?.byteLength === 662676, 'RELEASE_TARBALL_LENGTH');
  const smokeEntry = choose('hadara.smokeEvidenceSummary.v1', value => value.category === 'package-smoke' && value.sourceReport?.source?.tarballSha256 === TARBALL);
  const cleanEntry = choose('hadara.smokeEvidenceSummary.v1', value => value.category === 'clean-checkout-smoke' && value.sourceReport?.source?.releaseInputHash === release.source.releaseInputHash);
  for (const item of [smokeEntry, cleanEntry]) {
    need(item.value.sourceReport.ok === true && item.value.sourceReport.source.releaseInputHash === release.source.releaseInputHash, 'TYPED_SMOKE_SOURCE');
    noMutation(item.value.execution);
  }
  allTrue(cleanEntry.value.execution, ['sourceCopied', 'dependencyInstallExecuted', 'buildExecuted', 'checkExecuted', 'builtCliSmokeExecuted'], 'CLEAN_CHECKOUT_EXECUTION');
  passedSteps(cleanEntry.value, ['copy-source', 'npm-ci', 'build', 'check', 'doctor', 'task-status', 'cleanup']);
  need(smokeEntry.value.execution.packageInstallExecuted === true, 'SMOKE_INSTALL_EXECUTION');
  passedSteps(smokeEntry.value, ['install-cli', 'generated-init-docs', 'doctor', 'command-surface-drift', 'cleanup']);
  done('candidate', { packageVersion: VERSION, sourceCommit: CANDIDATE_COMMIT, sha256: TARBALL, byteLength: 662676,
    installedContentDigest: CONTENT, installedFileCount: 352, releaseInputHash: release.source.releaseInputHash, lifecycle,
    evidenceIds: [candidateEntry, recycleEntry, releaseEntry, smokeEntry, cleanEntry].map(value => value.record.id) });

  stage = 'corrected-source-rebuild';
  const rebuildJournal = json(options['rebuild-journal']);
  const rebuild = rebuildJournal.value;
  need(rebuild.schemaVersion === 'hadara.releaseArtifact.v1' && rebuild.ok === true && rebuild.mode === 'execute'
    && rebuild.source?.gitCommit === rebuiltHead && rebuild.source.releaseInputHash === releaseInputs.sha256, 'REBUILD_SOURCE');
  const rebuildEntry = choose('hadara.releaseArtifact.v1', value => value.source?.gitCommit === rebuiltHead
    && value.artifacts?.some(artifact => artifact.hash === TARBALL));
  const { evidence: rebuildAttachment, ...attachedRebuild } = rebuildEntry.value;
  need(rebuildAttachment?.taskId === TASK && rebuildAttachment.gitCommit === rebuiltHead
    && same(attachedRebuild, rebuild), 'REBUILD_JOURNAL_ATTACHMENT');
  allTrue(rebuild.execution, ['sourceBuildExecuted', 'builtCliVersionVerified', 'stagingCreated', 'npmPackExecuted',
    'checksumGenerated', 'manifestGenerated', 'packageContentsVerified'], 'REBUILD_EXECUTION');
  noMutation(rebuild.execution);
  need(rebuild.package?.version === VERSION && same(rebuild.packageContents, release.packageContents)
    && !rebuild.issues.some(value => value.severity === 'error'), 'REBUILD_PACKAGE_CONTENTS');
  const rebuiltTarball = rebuild.artifacts.find(value => value.kind === 'tarball');
  need(rebuiltTarball?.hash === TARBALL && rebuiltTarball.byteLength === 662676, 'REBUILD_RECORDED_TARBALL');
  const rebuiltArtifact = read(options['rebuilt-artifact']);
  need(rebuiltArtifact.hash === TARBALL && rebuiltArtifact.bytes.length === 662676
    && rebuiltArtifact.bytes.equals(localArtifact.bytes), 'REBUILD_EXACT_BYTES');
  const rebuiltContent = verifyInstalledPackageContents(rebuiltArtifact.bytes, path.resolve(options['installed-package']));
  need(rebuiltContent.digest === CONTENT && rebuiltContent.files === 352, 'REBUILD_ALL_PACKAGE_FILES');
  done('correctedPackage', { sourceCommit: rebuiltHead, evidenceId: rebuildEntry.record.id,
    journalSha256: rebuildJournal.hash, attachedReportSha256: rebuildEntry.hash,
    releaseInputHash: releaseInputs.sha256, retainedCandidateSha256: localArtifact.hash, rebuiltSha256: rebuiltArtifact.hash,
    byteLength: rebuiltArtifact.bytes.length, exactTarballBytesEqual: true, installedContentDigest: rebuiltContent.digest,
    verifiedPackageFiles: rebuiltContent.files, publicationPerformed: false });

  stage = 'remote-ci';
  const ciEntry = choose('hadara.s7.remote-ci-public.v1', value => value.sourceHead === CANDIDATE_COMMIT);
  const ci = ciEntry.value;
  need(ci.ok === true && ci.repository === 'ictseoyoungmin/HADARA' && ci.pullRequest === 11 && ci.runs.length === 8, 'CI_SCOPE');
  need(ci.ciMergeCommit.parents.includes(CANDIDATE_COMMIT) && ci.ciMergeCommit.parents.includes(BASELINE_COMMIT), 'CI_MERGE_LINEAGE');
  const requiredWorkflows = ['CI', 'S5 native storage qualification', 'S6 default authority qualification', 'S7 installed candidate qualification'];
  const runKeys = new Set();
  let jobs = 0;
  for (const run of ci.runs) {
    need(run.headSha === CANDIDATE_COMMIT && run.status === 'completed' && run.conclusion === 'success' && ['push', 'pull_request'].includes(run.event), 'CI_RUN_RESULT');
    need(requiredWorkflows.includes(run.name) && !runKeys.has(`${run.name}:${run.event}`), 'CI_WORKFLOW_COVERAGE');
    runKeys.add(`${run.name}:${run.event}`);
    need(run.jobs.length > 0, 'CI_JOBS_MISSING');
    for (const job of run.jobs) {
      jobs += 1;
      need(job.status === 'completed' && job.conclusion === 'success' && job.allReportedStepsSuccessful === true, 'CI_JOB_RESULT');
      need(job.requiredSteps.every(value => value.status === 'completed' && value.conclusion === 'success'), 'CI_REQUIRED_STEPS');
    }
  }
  need(jobs === 24 && ci.candidate.artifact.sha256 === TARBALL && ci.candidate.artifact.byteLength === 662676 && ci.candidate.localTarballExactMatch === true, 'CI_CANDIDATE_PARITY');
  subject(ci.candidate.sourceSubject, V2, SOURCE_V2);
  const ciRoot = path.resolve(options['ci-root']);
  const rawCi = read(path.join(ciRoot, 'remote-ci-summary.json'));
  need(rawCi.hash === ci.rawSummary.sha256 && rawCi.bytes.length === ci.rawSummary.byteLength, 'CI_RAW_SUMMARY_BYTES');
  const candidateTransport = ci.artifacts.find(value => value.name === 's7-candidate');
  need(candidateTransport && candidateTransport.headSha === CANDIDATE_COMMIT, 'CI_CANDIDATE_ARTIFACT');
  const downloadedCandidate = read(path.join(ciRoot, `${candidateTransport.id}-${candidateTransport.name}`, 'hadara-0.6.0-alpha.1.tgz'));
  need(downloadedCandidate.bytes.equals(localArtifact.bytes), 'CI_LOCAL_TARBALL_BYTE_PARITY');
  const platforms = [];
  for (const platform of ci.platforms) {
    need(['linux', 'win32'].includes(platform.platform) && !platforms.some(value => value.platform === platform.platform), 'CI_PLATFORM_COVERAGE');
    const transportName = platform.platform === 'linux' ? 's7-installed-ubuntu-latest' : 's7-installed-windows-latest';
    const transport = ci.artifacts.find(value => value.name === transportName);
    need(transport?.headSha === CANDIDATE_COMMIT, 'CI_PLATFORM_ARTIFACT');
    const downloaded = {};
    for (const reference of platform.reports) {
      need(['qualification.json', 'recycle.json', 'package-smoke.json'].includes(reference.name), 'CI_REPORT_NAME');
      const input = json(path.join(ciRoot, `${transport.id}-${transport.name}`, reference.name));
      need(input.hash === reference.sha256 && input.bytes.length === reference.bytes, 'CI_REPORT_BYTES');
      downloaded[reference.name] = input.value;
    }
    const installed = downloaded['qualification.json'];
    need(installed?.ok === true && installed.platform === platform.platform && installed.cliInvocations === 53 && installed.installedOriginVerified === true && installed.installedContentVerified === true, 'CI_INSTALLED_QUALIFICATION');
    need(installed.artifact.sha256 === TARBALL && installed.observedArtifact.sha256 === TARBALL && installed.artifact.byteLength === 662676 && installed.observedArtifact.byteLength === 662676, 'CI_INSTALLED_BYTES');
    need(installed.installedContentDigest === CONTENT && installed.installedFileCount === 352 && installed.runtime.node === '22.23.5', 'CI_INSTALLED_CONTENT');
    need(installed.scenarios.length === 2 && installed.scenarios.every(value => value.ok === true), 'CI_PRODUCE_CONSUME');
    need(downloaded['recycle.json']?.ok === true && downloaded['package-smoke.json']?.ok === true, 'CI_HELPER_RESULT');
    candidatePackage(downloaded['recycle.json'].package); nativeLifecycle(downloaded['recycle.json'].terminalLifecycle);
    need(downloaded['package-smoke.json'].source.tarballSha256 === TARBALL, 'CI_SMOKE_BYTES');
    passedSteps(downloaded['package-smoke.json'], ['install-cli', 'generated-init-docs', 'doctor', 'command-surface-drift']);
    platforms.push({ platform: platform.platform, actualCliInvocations: 53, helperTerminalAssertions: 9, installedFileCount: 352,
      reportHashes: platform.reports.map(value => ({ name: value.name, sha256: value.sha256, byteLength: value.bytes })) });
  }
  need(platforms.length === 2, 'CI_PLATFORM_COVERAGE');
  done('ci', { evidenceId: ciEntry.record.id, sourceHead: ci.sourceHead, rawSummarySha256: rawCi.hash, rawSummaryByteLength: rawCi.bytes.length,
    runs: ci.runs.map(value => ({ id: value.id, event: value.event, name: value.name })),
    successfulRuns: 8, successfulJobs: jobs, candidateByteParity: true, platforms });

  stage = 'standard-schemas';
  const schemaEntry = choose('hadara.s7.standard-schema-verification.v1', () => true, attachedId('final-standard-schemas.json'));
  const schemas = schemaEntry.value;
  need(schemas.validator === 'jsonschema.Draft202012Validator', 'STANDARD_VALIDATOR');
  for (const [key, value] of Object.entries({ actualCases: 254, boundaryCases: 31, checks: 285, passed: 285, failed: 0, inputErrors: 0, inputChanges: 0, coverageErrors: 0 })) need(schemas.counts[key] === value, 'STANDARD_SCHEMA_COUNTS');
  need(schemas.counts.compactReports > 0 && schemas.counts.registryReports > 0 && schemas.observations.length === 285 && schemas.observations.every(value => value.counts.passed === 1), 'STANDARD_SCHEMA_COVERAGE');
  for (const id of ['hadara.project.workflow.v1', 'hadara.publicLifecycleAcceptance.v1', 'hadara.packageRecycle.v1']) need(schemas.schemaIds.includes(id), 'STANDARD_SCHEMA_IDS');
  const schemaExecution = execution('S7 independent standard schemas', schemaEntry.hash);
  need(schemaExecution.tags.includes('resolves:ev:T-0807:68919f45a4734236a3a9f097') && byId.get('ev:T-0807:68919f45a4734236a3a9f097')?.outcome === 'failed', 'SCHEMA_FIRST_FAILURE_PRESERVED');
  need(read(path.join(__dirname, 's7-standard-schema.py')).hash === schemas.verifierSha256, 'STANDARD_VERIFIER_IDENTITY');
  const inventory = {};
  for (const name of fs.readdirSync(path.join(project, 'src/schemas')).filter(value => value.endsWith('.schema.json')).sort()) {
    const input = json(path.join(project, 'src/schemas', name));
    for (const id of [input.value.$id, input.value['x-hadara-schema-id']]) if (id) inventory[id] = input.hash;
  }
  const orderedInventory = Object.fromEntries(Object.entries(inventory).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  need(digest(JSON.stringify(orderedInventory)) === schemas.schemaInventorySha256, 'STANDARD_SCHEMA_INVENTORY');
  done('schemas', { evidenceId: schemaEntry.record.id, executionEvidenceId: schemaExecution.id, actualCases: 254, boundaryCases: 31, passed: 285,
    verifierSha256: schemas.verifierSha256, schemaInventorySha256: schemas.schemaInventorySha256, schemaIds: schemas.schemaIds,
    preservedFailureEvidenceId: 'ev:T-0807:68919f45a4734236a3a9f097' });

  stage = 'preservation';
  const preservationEntry = choose('hadara.s7.preservation.v1', () => true, attachedId('final-preservation.json'));
  const preservation = preservationEntry.value;
  need(preservation.ok === true && preservation.baseline === BASELINE_COMMIT && preservation.priorCapsuleFiles === 6827 && preservation.priorCapsules === 804 && preservation.failures.length === 0, 'PRESERVATION_COUNTS');
  need(preservation.sealedS2?.byteLength === 46690304 && preservation.sealedS2.sha256 === 'sha256:09fffee4eb754444ccd5c84be52d590894c713b3f5b1b31de8ffe3cf70b21965' && preservation.sealedS2.sidecars.length === 0 && preservation.repositoryAuthority === 'legacy-files', 'PRESERVATION_S2_AUTHORITY');
  subject(preservation.sourceSubject, V2, SOURCE_V2);
  need(read(path.join(__dirname, 's7-preservation-verifier.cjs')).hash === preservation.verifierDigest, 'PRESERVATION_VERIFIER');
  const preservationExecution = execution('S7 preservation', preservationEntry.hash);
  done('preservation', { evidenceId: preservationEntry.record.id, executionEvidenceId: preservationExecution.id,
    baseline: BASELINE_COMMIT, priorCapsuleFiles: 6827, priorCapsules: 804, gitInventoryDigest: preservation.gitInventoryDigest, sealedS2: preservation.sealedS2, repositoryAuthority: 'legacy-files' });
  const currentPreservationRun = executionWrapper(options['current-preservation-execution'], currentV1.manifestHash, 'S7 preservation');
  const currentPreservation = JSON.parse(currentPreservationRun.capture.stdoutPreview);
  const { sourceSubject: priorPreservationSubject, ...priorPreservationContent } = preservation;
  const { sourceSubject: currentPreservationSubject, ...currentPreservationContent } = currentPreservation;
  need(same(currentPreservationContent, priorPreservationContent), 'CURRENT_PRESERVATION_CONTENT');
  subject(currentPreservationSubject, V2, currentV2.manifestHash);
  done('currentPreservation', { executionEvidenceId: currentPreservationRun.record.id,
    wrapperSha256: currentPreservationRun.input.hash, stdoutSha256: currentPreservationRun.record.validation.execution.stdoutHash,
    stdoutByteLength: currentPreservationRun.capture.stdoutBytes, validationSource: subject(currentV1, V1, currentV1.manifestHash),
    operationalSource: subject(currentPreservationSubject, V2, currentV2.manifestHash),
    priorCapsuleFiles: 6827, priorCapsules: 804, gitInventoryDigest: currentPreservation.gitInventoryDigest,
    sealedS2: currentPreservation.sealedS2, repositoryAuthority: currentPreservation.repositoryAuthority });

  stage = 'external-workflows';
  const externalEntry = choose('hadara.s7.external-workflows.v1', () => true, attachedId('final-external-workflows.json'));
  const external = externalEntry.value;
  need(external.ok === true && external.failures.length === 0 && external.projects.length === 2 && external.cliInvocations === 76, 'EXTERNAL_SCOPE');
  need(external.candidate?.tarballDigest === TARBALL && external.candidate.tarballByteLength === 662676 && external.candidate.installedContentVerified === true && external.candidate.installedContentDigest === CONTENT && external.candidate.installedFileCount === 352, 'EXTERNAL_CANDIDATE');
  const externalExecution = execution('S7 installed external workflows and recovery', externalEntry.hash);
  let invocations = 0;
  const externalCases = external.projects.map((value, index) => {
    need(value.cliInvocations === 38 && value.regressionTests > 0 && value.existingFocusedTests > 0, 'EXTERNAL_EXECUTION_COUNTS');
    allTrue(value, ['regressionFailedBeforeFix', 'failedEvidenceRetainedAndResolved', 'restoredGenerationChanged', 'restoredSnapshotMatches', 'inheritedRetryRejected', 'originalPreserved'], 'EXTERNAL_REQUIRED_ASSERTIONS');
    need(value.passingCheckAutoAuthoredAcceptance === false && value.validationRetryExecuted === false && value.physicalCapsuleMarkdownFiles === 0 && value.machineOwnedMetadataEdits === 0 && value.ordinaryTrackedMarkdownChurn === 0, 'EXTERNAL_AUTHORING_BOUNDARY');
    need(value.firstClosedRevision === 5 && value.reopenedRevision === 6 && value.reclosedRevision === 9 && value.retainedProofs === 2 && value.finalProofApplicability === 'current', 'EXTERNAL_REVISION_PROOF');
    need(SHA.test(value.originalBeforeDigest) && value.originalBeforeDigest === value.originalAfterDigest && value.originalPreservationScope.includes('Untracked/private assets are not inventoried.'), 'EXTERNAL_ORIGINAL_SCOPE');
    if (value.visibility === 'private') for (const field of ['origin', 'originalCommit', 'selectedPaths', 'sourcePath', 'localBaselineCommit']) need(!Object.hasOwn(value, field), 'EXTERNAL_PRIVATE_IDENTITY');
    invocations += value.cliInvocations;
    return { case: index + 1, cliInvocations: value.cliInvocations, regressionTests: value.regressionTests, existingFocusedTests: value.existingFocusedTests,
      finalRevision: value.reclosedRevision, retainedProofs: value.retainedProofs, finalProofApplicability: value.finalProofApplicability,
      physicalCapsuleMarkdownFiles: 0, ordinaryTrackedMarkdownChurn: 0, originalPreservedWithinDeclaredScope: true };
  });
  need(invocations === 76 && read(path.join(project, 'scripts/verify-s7-external-workflows.mjs')).hash === external.verifierDigest && read(path.join(project, 'tools/dev-surface/package-artifact-content.cjs')).hash === external.contentVerifierDigest, 'EXTERNAL_VERIFIER_IDENTITY');
  done('external', { evidenceId: externalEntry.record.id, executionEvidenceId: externalExecution.id, cliInvocations: 76, cases: externalCases, commandIndexDigest: external.commandIndexDigest });

  stage = 'release-gates';
  const gateEntry = choose('hadara.releaseGate.v1', () => true, attachedId('final-release-gate.json'));
  const preparationEntry = choose('hadara.releaseDryRun.v1', () => true, attachedId('final-release-dry-run.json'));
  const publishEntry = choose('hadara.releasePublish.v1', () => true, attachedId('final-publish-dry-run.json'));
  need(gateEntry.value.ok === true && gateEntry.value.mode === 'strict' && gateEntry.value.checks.length === 18 && gateEntry.value.checks.every(value => value.status === 'passed'), 'STRICT_RELEASE_GATE');
  const prep = preparationEntry.value;
  need(prep.ok === true && prep.mode === 'dry-run' && prep.current.packageVersion === VERSION && prep.current.releaseInputHash === release.source.releaseInputHash && prep.readiness.status === 'ready' && prep.readiness.blockers === 0, 'RELEASE_PREPARATION');
  need(prep.checks.every(value => value.status === 'passed') && prep.plannedSteps.every(value => value.willExecute === false), 'RELEASE_PLANNING_NONMUTATION');
  noMutation(prep.privacy);
  const publication = publishEntry.value;
  need(publication.ok === true && publication.mode === 'dry-run' && publication.current.packageVersion === VERSION && publication.approval.required === true && publication.releaseTargets.every(value => value.willExecute === false), 'PUBLICATION_DRY_RUN');
  noMutation(publication.privacy);
  need(!publication.issues.some(value => value.severity === 'error'), 'PUBLICATION_DRY_RUN_ERRORS');
  const prepExecution = execution('S7 release preparation dry-run', preparationEntry.hash);
  const publishExecution = execution('S7 publication readiness dry-run', publishEntry.hash);
  done('release', { strictChecksPassed: 18, evidenceIds: [gateEntry.record.id, preparationEntry.record.id, publishEntry.record.id],
    executionEvidenceIds: [prepExecution.id, publishExecution.id], preparationMode: 'dry-run', publicationMode: 'dry-run', publicationPerformed: false });

  stage = 'public-registry-consumer';
  const publicEntry = choose('hadara.packageRecycle.v1', value => value.package?.source === 'registry' && value.package?.tarballSha256 === 'sha256:f078d6edc4529943dd0842b787a6dc98fb04e4bdbefbd7e138dbcfe6c4202e1f');
  const publicConsumer = publicEntry.value;
  need(publicConsumer.ok === true && publicConsumer.package.registryUrl === 'https://registry.npmjs.org/' && publicConsumer.package.installedOriginVerified === true && publicConsumer.package.installedContentVerified === true && publicConsumer.package.installedFileCount === 265, 'PUBLIC_REGISTRY_IDENTITY');
  for (const key of ['expectedVersion', 'observedVersion', 'installedVersion']) need(publicConsumer.package[key] === '0.5.0-rc.6', 'PUBLIC_REGISTRY_VERSION');
  allTrue(publicConsumer.execution, ['registryIdentityExecuted', 'npmPackExecuted', 'packageInstallExecuted', 'installedVersionExecuted', 'terminalLifecycleExecuted'], 'PUBLIC_REGISTRY_EXECUTION');
  need(publicConsumer.terminalLifecycle.ok === true && Object.values(publicConsumer.terminalLifecycle.assertions).every(value => value === true), 'PUBLIC_REGISTRY_LIFECYCLE');
  noMutation(publicConsumer.execution);
  done('publicConsumer', { evidenceId: publicEntry.record.id, version: '0.5.0-rc.6', registry: 'https://registry.npmjs.org/',
    tarballSha256: publicConsumer.package.tarballSha256, tarballByteLength: publicConsumer.package.tarballByteLength, installedFileCount: 265 });

  stage = 'measurement-installation-bindings';
  const baselineArtifact = read(options['baseline-artifact']);
  need(baselineArtifact.hash === BASELINE_TARBALL && baselineArtifact.bytes.length === 652727, 'BASELINE_RETAINED_ARTIFACT');
  const installedMeasurementPackages = [
    { side: 'baseline', root: path.resolve(options['baseline-installed-package']), artifactPath: path.resolve(options['baseline-artifact']), artifact: baselineArtifact },
    { side: 'candidate', root: path.resolve(options['installed-package']), artifactPath: path.resolve(options.artifact), artifact: localArtifact }
  ];
  need(installedMeasurementPackages[0].root !== installedMeasurementPackages[1].root, 'MEASUREMENT_INSTALLATION_ROLES');
  for (const value of installedMeasurementPackages) {
    value.content = verifyInstalledPackageContents(value.artifact.bytes, value.root);
    need(SHA.test(value.content.digest) && safeInteger(value.content.files) && value.content.files > 0, 'MEASUREMENT_INSTALLATION_CONTENT');
    if (value.side === 'candidate') need(value.content.digest === CONTENT && value.content.files === 352, 'CANDIDATE_INSTALLATION_CONTENT');
  }
  const measuredPackageIdentities = measurementPackageIdentities(project, installedMeasurementPackages);
  installedMeasurementPackages.forEach((value, index) => {
    value.identity = measuredPackageIdentities[index];
    need(value.identity.name === 'hadara' && value.identity.version === (value.side === 'candidate' ? VERSION : '0.5.0-rc.6')
      && value.identity.cliEntry === 'dist/cli/main.js' && value.identity.artifact?.sha256 === value.artifact.hash
      && value.identity.artifact.byteLength === value.artifact.bytes.length && SHA.test(value.identity.distDigest)
      && safeInteger(value.identity.distFiles) && value.identity.distFiles > 0, 'MEASUREMENT_INSTALLATION_OWNER_IDENTITY');
  });
  done('measurementInstallations', Object.fromEntries(installedMeasurementPackages.map(value => [value.side, {
    artifactSha256: value.artifact.hash, artifactByteLength: value.artifact.bytes.length,
    installedContentDigest: value.content.digest, installedFileCount: value.content.files,
    packageVersion: value.identity.version, cliSha256: value.identity.cliSha256, distDigest: value.identity.distDigest,
    distFiles: value.identity.distFiles, packageJsonSha256: value.identity.packageJsonSha256
  }])));

  stage = 'measurements';
  const measurementInputs = [];
  for (const supplied of options.measurements) {
    const absolute = path.resolve(supplied);
    if (fs.lstatSync(absolute).isDirectory()) {
      for (const name of fs.readdirSync(absolute).filter(value => value.endsWith('.json')).sort()) measurementInputs.push(json(path.join(absolute, name)));
    } else measurementInputs.push(json(absolute));
  }
  if (!measurementInputs.length) for (const item of artifacts) if (['hadara.readWorkflow.measurement.v1', 'hadara.primaryWorkflow.measurement.v3'].includes(item.value?.schemaVersion)) {
    measurementInputs.push({ value: item.value, hash: item.hash, bytes: { length: item.bytes } });
  }
  need(measurementInputs.length > 0, 'MEASUREMENTS_PENDING');
  const distinct = [...new Map(measurementInputs.map(value => [value.hash, value])).values()];
  const hostKeys = new Set();
  const readGroups = [];
  const workflows = [];
  const measurementReports = [];
  for (const input of distinct) {
    const value = input.value;
    need(['hadara.readWorkflow.measurement.v1', 'hadara.primaryWorkflow.measurement.v3'].includes(value.schemaVersion) && value.ok === true, 'MEASUREMENT_REPORT');
    const artifact = value.package?.artifact;
    need([BASELINE_TARBALL, TARBALL].includes(artifact?.sha256), 'MEASUREMENT_PACKAGE_IDENTITY');
    const side = artifact.sha256 === TARBALL ? 'candidate' : 'baseline';
    need(same(value.package, installedMeasurementPackages.find(value => value.side === side).identity), 'MEASUREMENT_COMPLETE_INSTALLED_IDENTITY');
    need(value.package.version === (side === 'candidate' ? VERSION : '0.5.0-rc.6'), 'MEASUREMENT_PACKAGE_VERSION');
    need(artifact.byteLength === (side === 'candidate' ? 662676 : 652727) && SHA.test(value.package.distDigest) && SHA.test(value.package.packageJsonSha256), 'MEASUREMENT_PACKAGE_BYTES');
    if (side === 'candidate') {
      need(value.package.cliSha256 === ci.candidate.cliSha256 && value.package.packageJsonSha256 === read(path.join(options['installed-package'], 'package.json')).hash, 'MEASUREMENT_INSTALLED_IDENTITY');
    }
    need(value.host?.node === 'v22.23.5' && value.host.platform === 'linux' && SHA.test(value.host.hostFingerprint) && SHA.test(value.host.executableSha256), 'MEASUREMENT_HOST');
    hostKeys.add(`${value.host.hostFingerprint}:${value.host.executableSha256}`);
    const bound = artifacts.filter(item => item.hash === input.hash);
    bound.forEach(use);
    const projectionEntries = artifacts.filter(item => item.record.outcome === 'passed'
      && item.value?.schemaVersion === 'hadara.s7.measurement-public-projection.v1' && item.value.raw?.sha256 === input.hash);
    need(bound.length > 0 || projectionEntries.length > 0, 'BOUND_MEASUREMENT_REPORT_REQUIRED');
    const privateRaw = containsPrivatePath(value);
    need(!privateRaw || bound.length === 0, 'PRIVATE_MEASUREMENT_RAW_PUBLISHED');
    need(!privateRaw || projectionEntries.length > 0, 'BOUND_MEASUREMENT_PROJECTION_REQUIRED');
    const projectionEntry = projectionEntries.length ? use(projectionEntries.at(-1)) : undefined;
    const substitutions = projectionEntry ? verifyMeasurementProjection(input, projectionEntry.value, project) : 0;
    const executionHash = projectionEntry?.hash ?? input.hash;
    const executions = records.filter(row => row.outcome === 'passed' && row.validation?.execution?.stdoutHash === executionHash);
    const executionRecord = executions.length ? execution(executions.at(-1).validation.check, executionHash) : undefined;
    need(!projectionEntry || executionRecord, 'MEASUREMENT_PROJECTION_EXECUTION');
    measurementReports.push({ schemaVersion: value.schemaVersion, side, sha256: input.hash, byteLength: input.bytes.length,
      evidenceIds: bound.map(item => item.record.id), executionEvidenceId: executionRecord?.id ?? null,
      projection: projectionEntry ? { evidenceId: projectionEntry.record.id, sha256: projectionEntry.hash,
        byteLength: projectionEntry.bytes, substitutions, projectorSha256: projectionEntry.value.projectorSha256,
        rawStdoutSha256: projectionEntry.value.childExecution.stdoutSha256 } : null,
      provenance: projectionEntry ? 'canonical-executed-public-projection-of-private-child-output'
        : executionRecord ? 'canonical-executed-validation' : 'standalone-harness-observation' });
    if (value.schemaVersion === 'hadara.readWorkflow.measurement.v1') {
      need(value.workerError === null && Array.isArray(value.results) && value.results.length > 0 && value.statusDetail === 'full', 'READ_MEASUREMENT_REPORT');
      for (const group of value.results) {
        need(['status', 'list'].includes(group.workload) && typeof group.fixtureIdentity?.kind === 'string', 'READ_MEASUREMENT_GROUP');
        need(group.excludedWarmups.length === value.excludedWarmupsPerWorkload, 'READ_WARMUP_COUNT');
        need(group.excludedWarmups.every(sample => sample.exitCode === 0 && sample.outcome?.ok === true && !sample.processError && !sample.parseError), 'READ_WARMUP_OUTCOME');
        const modes = {};
        for (const mode of ['processCold', 'processWarm']) {
          const observation = group[mode];
          need(Array.isArray(observation?.rawSamples) && observation.rawSamples.length === value.samplesPerWorkloadAndMode, 'READ_RAW_SAMPLES');
          const successful = observation.rawSamples.filter(sample => sample.exitCode === 0 && sample.outcome?.ok === true && !sample.processError && !sample.parseError);
          const times = successful.map(sample => sample.durationMs).sort((a, b) => a - b);
          need(times.every(number => Number.isFinite(number) && number >= 0) && times.length === observation.rawSamples.length && observation.failed === 0 && observation.successful === times.length && observation.count === times.length, 'READ_FUNCTIONAL_SAMPLES');
          const p50 = times[Math.ceil(times.length * 0.5) - 1];
          const p95 = times.length >= 30 ? times[Math.ceil(times.length * 0.95) - 1] : null;
          need(times.length > 0 && observation.p50Ms === p50 && observation.p95Ms === p95 && observation.sufficientForP95 === (times.length >= 30) && observation.minMs === times[0] && observation.maxMs === times.at(-1), 'READ_PERCENTILES');
          modes[mode] = { count: times.length, failed: 0, p50Ms: p50, p95Ms: p95, sufficientForP95: times.length >= 30 };
        }
        const identity = group.fixtureIdentity;
        const fullSamples = [...group.processCold.rawSamples, ...group.processWarm.rawSamples, ...group.excludedWarmups];
        const fullOutcome = verifyFullReadOutcome(group, fullSamples[0].outcome);
        for (const sample of fullSamples) need(same(verifyFullReadOutcome(group, sample.outcome), fullOutcome), 'READ_OUTCOME_CHANGED_BETWEEN_SAMPLES');
        if (group.diagnosticReadPass) need(same(verifyFullReadOutcome(group, group.diagnosticReadPass.outcome), fullOutcome), 'DIAGNOSTIC_READ_OUTCOME_CHANGED');
        const defaultContext = verifyDefaultContext(group, fullSamples[0].outcome, side);
        readGroups.push({ side, inputSha256: input.hash, workload: group.workload, statusDetail: value.statusDetail,
          fixtureKind: identity.kind, nativeCapsules: identity.nativeCapsules, historicalCapsules: identity.historicalCapsules,
          fixtureIdentitySha256: digest(JSON.stringify(identity)), excludedWarmups: group.excludedWarmups.length,
          functionalSamplesVerified: fullSamples.length, fullOutcomeSha256: digest(JSON.stringify(fullOutcome)),
          fullOutcome: outcomeSummary(fullSamples[0].outcome), defaultContext,
          separateDiagnosticAndDefaultInvocations: Number(Boolean(group.diagnosticReadPass)) + Number(Boolean(group.defaultStatusContext)),
          defaultStatusContextBytes: group.defaultStatusContext?.stdoutBytes ?? null, ...modes });
      }
    } else {
      need(['legacy', 'sqlite'].includes(value.backend) && value.finalState === 'closed-valid' && value.issues.length === 0 && value.metrics.executionCount === 1, 'WORKFLOW_MEASUREMENT');
      // The retained legacy owner may return a reviewed-plan continuation as
      // exit 6. Its harness deliberately accepts that close-review response.
      need(value.metrics.cliCallsToCleanClose === value.calls.length && value.calls.every(call => !call.processError && !call.parseError
        && (call.exitCode === 0 || value.backend === 'legacy' && call.step === 'close-review' && call.exitCode === 6)), 'WORKFLOW_ACTUAL_CALLS');
      need(value.metrics.recommendationBehavior.observedHumanDecisions === 0 && value.metrics.recommendationBehavior.acceptanceRate === null, 'WORKFLOW_HUMAN_SCOPE');
      const authors = value.actions.filter(action => action.actor === 'scripted-author');
      need(value.metrics.manualBookkeepingWrites === authors.filter(action => action.category === 'manual-bookkeeping').length && value.metrics.authoredContentWrites === authors.filter(action => action.category === 'domain-authoring').length, 'WORKFLOW_ACTION_COUNTS');
      need(value.metrics.primaryInvocations === 6 && value.calls.filter(call => call.kind === 'primary').length === 6
        && value.metrics.authoredContentWrites === 3, 'WORKFLOW_PRIMARY_AND_AUTHORED_COUNTS');
      const churn = value.metrics.markdownChurn;
      need(churn && safeInteger(churn.trackedChangedCount) && ['trackedAdded', 'trackedModified', 'trackedDeleted', 'untrackedMarkdownCreated',
        'operationalMarkdownChangedOrCreated'].every(key => Array.isArray(churn[key])), 'WORKFLOW_MARKDOWN_COUNTS');
      need(churn.trackedChangedCount === churn.trackedAdded.length + churn.trackedModified.length + churn.trackedDeleted.length, 'WORKFLOW_TRACKED_MARKDOWN_TOTAL');
      if (value.backend === 'sqlite') {
        need(value.calls.length === 12 && value.metrics.manualBookkeepingWrites === 0 && churn.trackedChangedCount === 0
          && churn.untrackedMarkdownCreated.length === 0 && churn.operationalMarkdownChangedOrCreated.length === 0, 'SQLITE_BOOKKEEPING_BOUNDARY');
      } else {
        const bookkeeping = authors.filter(action => action.category === 'manual-bookkeeping');
        need(value.calls.length === 6 && value.metrics.manualBookkeepingWrites === 1 && bookkeeping.length === 1
          && /^tasks\/T-\d{4}-[^/]+\/TASK\.md$/.test(bookkeeping[0].path)
          && bookkeeping[0].reason === 'The retained file close contract requires an authored Done History row; command-owned Identity is preserved.'
          && SHA.test(bookkeeping[0].before) && SHA.test(bookkeeping[0].after) && bookkeeping[0].before !== bookkeeping[0].after,
        'LEGACY_AUTHORED_HISTORY_BOUNDARY');
        need(churn.trackedAdded.length === 0 && churn.trackedModified.length === 1 && churn.trackedDeleted.length === 0
          && churn.trackedChangedCount === 1 && churn.untrackedMarkdownCreated.length === 3
          && churn.operationalMarkdownChangedOrCreated.length === 4, 'LEGACY_MARKDOWN_CHURN');
      }
      workflows.push({ side, backend: value.backend, inputSha256: input.hash, actualCliInvocations: value.calls.length,
        primaryInvocations: 6, finalState: value.finalState, actualValidationExecutions: 1, authoredContentWrites: value.metrics.authoredContentWrites,
        manualBookkeepingWrites: value.metrics.manualBookkeepingWrites, trackedMarkdownChanged: churn.trackedChangedCount,
        untrackedMarkdownCreated: churn.untrackedMarkdownCreated.length,
        operationalMarkdownChangedOrCreated: churn.operationalMarkdownChangedOrCreated.length,
        responseBytes: value.metrics.responseBytes, observedHumanDecisions: 0 });
    }
  }
  need(hostKeys.size === 1, 'MEASUREMENT_MATCHED_HOST');
  need(measurementReports.length === 10 && measurementReports.filter(value => value.schemaVersion === 'hadara.readWorkflow.measurement.v1').length === 6,
    'FINAL_MEASUREMENT_REPORT_COUNT');
  const groupKeys = readGroups.map(value => JSON.stringify([value.side, value.fixtureKind, value.nativeCapsules, value.historicalCapsules, value.workload]));
  need(readGroups.length === 16 && new Set(groupKeys).size === 16 && ['baseline', 'candidate'].every(side => readGroups.filter(value => value.side === side).length === 8),
    'READ_GROUP_UNIQUE_COVERAGE');
  for (const side of ['baseline', 'candidate']) for (const size of [1000, 10000]) for (const workload of ['status', 'list']) {
    const group = readGroups.find(value => value.side === side && value.fixtureKind === 'synthetic-native-scale' && value.nativeCapsules === size && value.workload === workload);
    need(group, 'NATIVE_MEASUREMENT_COVERAGE');
    const minimum = side === 'baseline' && size === 10000 ? 3 : 30;
    need(group.processCold.count >= minimum && group.processWarm.count >= minimum, 'NATIVE_MEASUREMENT_SAMPLE_COUNT');
  }
  for (const side of ['baseline', 'candidate']) for (const kind of ['historical-files', 'historical-migrated']) for (const workload of ['status', 'list']) {
    const group = readGroups.find(value => value.side === side && value.fixtureKind === kind && value.historicalCapsules > 0 && value.workload === workload);
    const pilot = side === 'baseline' && kind === 'historical-migrated';
    const minimum = pilot ? 3 : 30;
    need(group && group.processCold.count >= minimum && group.processWarm.count >= minimum, 'HISTORY_MEASUREMENT_COVERAGE');
    if (pilot) need(group.processCold.p95Ms === null && group.processWarm.p95Ms === null, 'HISTORY_PILOT_HAS_NO_P95');
  }
  for (const candidateGroup of readGroups.filter(value => value.side === 'candidate')) {
    const baseline = readGroups.find(value => value.side === 'baseline' && value.fixtureKind === candidateGroup.fixtureKind && value.nativeCapsules === candidateGroup.nativeCapsules && value.historicalCapsules === candidateGroup.historicalCapsules && value.workload === candidateGroup.workload);
    need(baseline && baseline.fixtureIdentitySha256 === candidateGroup.fixtureIdentitySha256 && baseline.statusDetail === candidateGroup.statusDetail, 'MEASUREMENT_MATCHED_FIXTURE');
    need(baseline.fullOutcomeSha256 === candidateGroup.fullOutcomeSha256, 'MEASUREMENT_MATCHED_FULL_OUTCOME');
  }
  need(workflows.length === 4 && ['baseline', 'candidate'].every(side => ['sqlite', 'legacy'].every(backend =>
    workflows.filter(value => value.side === side && value.backend === backend).length === 1)), 'WORKFLOW_MEASUREMENT_COVERAGE');
  const recordedReadSamples = readGroups.reduce((sum, value) => sum + value.processCold.count + value.processWarm.count, 0);
  const excludedWarmups = readGroups.reduce((sum, value) => sum + value.excludedWarmups, 0);
  const separateDiagnosticAndDefaultInvocations = readGroups.reduce((sum, value) => sum + value.separateDiagnosticAndDefaultInvocations, 0);
  need(recordedReadSamples === 744 && excludedWarmups === 40 && separateDiagnosticAndDefaultInvocations === 18, 'FINAL_READ_OBSERVATION_COUNTS');
  done('measurements', { reports: measurementReports, matchedHost: true, readGroups, workflows,
    recordedReadSamples, excludedWarmups, separateDiagnosticAndDefaultInvocations,
    primaryScenarios: 4, primaryCliInvocations: workflows.reduce((sum, value) => sum + value.actualCliInvocations, 0),
    actualWorkflowValidationExecutions: workflows.reduce((sum, value) => sum + value.actualValidationExecutions, 0),
    insufficientP95Groups: readGroups.filter(value => !value.processCold.sufficientForP95 || !value.processWarm.sufficientForP95).length });

  stage = 'input-stability';
  subject(captureValidationSubject(project, { policy: V1 }), V1, currentV1.manifestHash);
  subject(captureValidationSubject(project, { policy: V2 }), V2, currentV2.manifestHash);
  subject(captureValidationSubject(frozenRoot, { policy: V1 }), V1, SOURCE_V1);
  subject(captureValidationSubject(frozenRoot, { policy: V2 }), V2, SOURCE_V2);
  subject(captureValidationSubject(rebuiltRoot, { policy: V1 }), V1, currentV1.manifestHash);
  subject(captureValidationSubject(rebuiltRoot, { policy: V2 }), V2, currentV2.manifestHash);
  cleanCommit(frozenRoot, CANDIDATE_COMMIT); cleanCommit(rebuiltRoot, CORRECTED_COMMIT);
  for (const value of installedMeasurementPackages) {
    const finalContent = verifyInstalledPackageContents(value.artifact.bytes, value.root);
    need(finalContent.digest === value.content.digest && finalContent.files === value.content.files, 'MEASUREMENT_INSTALLATION_CHANGED');
  }
  for (const [file, expected] of inputs) need(digest(fs.readFileSync(file)) === expected, 'INPUT_CHANGED');
  done('stability', { inputFilesUnchanged: inputs.size, currentSourceUnchanged: true, frozenSourceUnchanged: true, rebuildSourceUnchanged: true,
    measurementInstallationsUnchanged: installedMeasurementPackages.length });
  report.ok = true;
}

try { main(); } catch (error) {
  report.issues.push({ stage, code: typeof error.safeCode === 'string' ? error.safeCode : 'VERIFICATION_INPUT_INVALID' });
}
report.supportingEvidence = [...evidenceUsed.values()];
const inputHashes = [...new Set(inputs.values())].sort();
report.inputs = { files: inputs.size, uniqueHashes: inputHashes.length, hashInventorySha256: digest(JSON.stringify(inputHashes)) };
if (outputPath) {
  try {
    need(!inputs.has(outputPath), 'OUTPUT_ALIASES_INPUT');
    fs.writeFileSync(outputPath, JSON.stringify(report, null, 2) + '\n');
  } catch (error) {
    report.ok = false;
    report.issues.push({ stage: 'output', code: typeof error.safeCode === 'string' ? error.safeCode : 'OUTPUT_WRITE_FAILED' });
  }
}
process.stdout.write(JSON.stringify(report, null, 2) + '\n');
process.exitCode = report.ok ? 0 : 1;
