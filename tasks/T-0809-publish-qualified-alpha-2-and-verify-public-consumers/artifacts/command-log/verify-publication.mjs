#!/usr/bin/env node
// Read-only verification of the original successful publication, never publication/reconciliation.
// Required: --request <project-relative path> --retained <five-file directory> --reports
// --run --jobs --artifact-metadata --archive --installed-package. JSON only on stdout.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { isDeepStrictEqual as same } from 'node:util';
import { validateReleaseRequest, validateRetainedArtifact, verifyPublicConsumer,
  createOperatorPublication, createPublicVerification } from '../../../../scripts/release/publish-retained-prerelease.mjs';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const require = createRequire(import.meta.url);
const { verifyInstalledPackageContents } = require('../../../../tools/dev-surface/package-artifact-content.cjs');
const TASK = 'T-0809', VERSION = '0.6.0-alpha.2', REPOSITORY = 'ictseoyoungmin/HADARA';
const REQUEST = 'tasks/T-0809-publish-qualified-alpha-2-and-verify-public-consumers/release-request.json';
const MAIN = '536bc3d386cf060789dbd9a373795b0c0072b72b';
const TARBALL = 'sha256:131e5ef7c20bae6a9d2bc6ffb6cdfefb59a759dd013e538ecb45cb3d39c9c43f';
const POLICY = 'hadara.validation.git-inputs.v2', SHA = /^sha256:[a-f0-9]{64}$/, COMMIT = /^[a-f0-9]{40}$/;
const REPORTS = ['operator-publication.json', 'public-recycle.json', 'public-verification.json',
  'publication.json', 'request-validation.json', 'retained-identity.json'].sort();
const STEPS = ['Check the committed approval and successful main qualification',
  'Publish the exact approved bytes and verify public assets',
  'Exercise the independently downloaded public npm consumer',
  'Bind public lifecycle success to the retained bytes', 'Preserve publication and failure reports'];
const digest = bytes => `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
const identity = bytes => ({ sha256: digest(bytes), byteLength: bytes.length });
const positive = value => Number.isSafeInteger(value) && value > 0;
const need = (condition, code) => { if (!condition) { const error = new Error(); error.safeCode = code; throw error; } };
const inputs = new Map();
let stage = 'arguments';
function read(filename) {
  const absolute = path.resolve(filename), before = fs.lstatSync(absolute, { bigint: true });
  need(before.isFile() && before.size <= 64n * 1024n * 1024n, 'INPUT_FILE_PROFILE');
  const bytes = fs.readFileSync(absolute), after = fs.lstatSync(absolute, { bigint: true }), hash = digest(bytes);
  need(['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'].every(key => before[key] === after[key])
    && BigInt(bytes.length) === before.size && (!inputs.has(absolute) || inputs.get(absolute) === hash), 'INPUT_CHANGED');
  inputs.set(absolute, hash); return bytes;
}
function directory(root, names) {
  need(fs.lstatSync(root).isDirectory() && same(fs.readdirSync(root).sort(), [...names].sort()), 'DIRECTORY_FILE_SET');
  return Object.fromEntries(names.map(name => [name, read(path.join(root, name))]));
}
function archiveFiles(bytes) {
  // Read bounded entries in memory. No extraction, paths, symlinks, encrypted or extra entries.
  const program = String.raw`
import base64, io, json, stat, sys, zipfile
data = sys.stdin.buffer.read(64 * 1024 * 1024 + 1)
assert len(data) <= 64 * 1024 * 1024
archive = zipfile.ZipFile(io.BytesIO(data)); entries = archive.infolist()
expected = json.loads(sys.argv[1])
assert len(entries) == len(expected) and sorted(e.filename for e in entries) == sorted(expected)
assert sum(e.file_size for e in entries) <= 16 * 1024 * 1024
result = {}
for entry in entries:
    assert not entry.is_dir() and stat.S_IFMT(entry.external_attr >> 16) in (0, stat.S_IFREG)
    assert 0 < entry.file_size <= 16 * 1024 * 1024 and entry.flag_bits & 1 == 0
    value = archive.read(entry); assert len(value) == entry.file_size
    result[entry.filename] = base64.b64encode(value).decode('ascii')
print(json.dumps(result))
`;
  const result = spawnSync('python3', ['-c', program, JSON.stringify(REPORTS)], {
    input: bytes, timeout: 30000, maxBuffer: 24 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] });
  need(result.status === 0, 'PUBLICATION_ZIP_INVALID');
  return Object.fromEntries(Object.entries(JSON.parse(result.stdout)).map(([name, value]) => [name, Buffer.from(value, 'base64')]));
}
function interval(value, start, end) {
  const stamp = Date.parse(value), lower = Date.parse(start), upper = Date.parse(end);
  // Actions step timestamps have whole-second precision; report clocks include milliseconds.
  return [stamp, lower, upper].every(Number.isFinite) && lower <= upper && stamp >= lower - 1000 && stamp <= upper + 1000;
}
function main() {
  const names = ['request', 'retained', 'reports', 'run', 'jobs', 'artifact-metadata', 'archive', 'installed-package'];
  const argv = process.argv.slice(2), args = new Map();
  need(argv.length === names.length * 2, 'ARGUMENTS_REQUIRED');
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i].slice(2);
    need(argv[i] === `--${name}` && names.includes(name) && !args.has(name) && argv[i + 1], 'ARGUMENTS_INVALID');
    args.set(name, argv[i + 1]);
  }
  need(args.get('request') === REQUEST && process.versions.node === '22.23.5', 'REQUEST_OR_RUNTIME_PROFILE');
  const absolute = name => path.resolve(args.get(name));
  const own = identity(read(fileURLToPath(import.meta.url)));
  const requestBytes = read(path.join(ROOT, REQUEST)), request = validateReleaseRequest(JSON.parse(requestBytes), REQUEST);
  need(request.taskId === TASK && request.package.version === VERSION && request.source.commit === MAIN
    && request.package.tarball.sha256 === TARBALL && request.package.tarball.byteLength === 663838, 'QUALIFIED_ALPHA2_REQUEST');
  const requestHash = digest(requestBytes), notes = read(path.join(ROOT, request.notes.path));
  need(digest(notes) === request.notes.sha256, 'APPROVED_NOTES_MISMATCH');
  const runBytes = read(absolute('run')), run = JSON.parse(runBytes);
  const jobBytes = read(absolute('jobs')), jobInput = JSON.parse(jobBytes), jobs = Array.isArray(jobInput) ? jobInput : jobInput.jobs;
  const metadataBytes = read(absolute('artifact-metadata')), metadata = JSON.parse(metadataBytes);

  stage = 'original-workflow-execution';
  need(positive(run.id) && positive(run.run_attempt) && COMMIT.test(run.head_sha)
    && run.repository?.full_name === REPOSITORY && run.head_repository?.full_name === REPOSITORY
    && run.event === 'push' && run.head_branch === 'main' && run.path === '.github/workflows/release-prerelease.yml'
    && run.status === 'completed' && run.conclusion === 'success', 'PUBLICATION_RUN_NOT_SUCCESSFUL_MAIN_PUSH');
  need(Array.isArray(jobs) && jobs.length === 1 && (Array.isArray(jobInput) || jobInput.total_count === 1), 'PUBLICATION_JOB_SET');
  const job = jobs[0];
  need(positive(job.id) && job.name === 'publish' && job.run_id === run.id && job.run_attempt === run.run_attempt
    && job.head_sha === run.head_sha && job.status === 'completed' && job.conclusion === 'success'
    && Array.isArray(job.steps) && new Set(job.steps.map(step => step.number)).size === job.steps.length
    && job.steps.every(step => step.status === 'completed' && ['success', 'skipped'].includes(step.conclusion)), 'PUBLICATION_JOB_INCOMPLETE');
  const steps = STEPS.map(name => {
    const found = job.steps.filter(step => step.name === name || step.name === `Run ${name}`);
    need(found.length === 1 && positive(found[0].number) && found[0].conclusion === 'success'
      && interval(found[0].started_at, job.started_at, job.completed_at)
      && interval(found[0].completed_at, found[0].started_at, job.completed_at), 'PUBLICATION_STEP_NOT_EXECUTED');
    return found[0];
  });
  need(steps.every((step, index) => index === 0 || step.number > steps[index - 1].number), 'PUBLICATION_STEP_ORDER');
  need(positive(metadata.id) && metadata.name === `prerelease-publication-${run.id}-${run.run_attempt}`
    && metadata.expired === false && positive(metadata.size_in_bytes) && SHA.test(metadata.digest)
    && metadata.workflow_run?.id === run.id && metadata.workflow_run?.head_sha === run.head_sha
    && interval(metadata.created_at, steps[4].started_at, steps[4].completed_at), 'PUBLICATION_ARTIFACT_ATTEMPT');
  const archive = read(absolute('archive'));
  need(archive.length === metadata.size_in_bytes && digest(archive) === metadata.digest, 'PUBLICATION_ZIP_TRANSPORT');
  const zipped = archiveFiles(archive), files = directory(absolute('reports'), REPORTS);
  for (const name of REPORTS) need(files[name].equals(zipped[name]), 'REPORT_NOT_FROM_DOWNLOADED_ZIP');
  const reports = Object.fromEntries(REPORTS.map(name => [name, JSON.parse(files[name])]));

  stage = 'committed-request-and-source';
  const git = argv => execFileSync('git', ['-C', ROOT, ...argv], { env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    timeout: 30000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  need(git(['show', `${run.head_sha}:${REQUEST}`]).equals(requestBytes)
    && git(['show', `${run.head_sha}:${request.notes.path}`]).equals(notes), 'OPERATOR_COMMITTED_APPROVAL');
  git(['merge-base', '--is-ancestor', request.source.commit, run.head_sha]);
  const sourceState = () => JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', '-e',
    "const a=require('./tools/dev-surface/release-input.ts'),b=require('./src/services/validation-subject.ts');process.stdout.write(JSON.stringify({releaseInputHash:a.computeReleaseInputHash(process.cwd()),subject:b.captureValidationSubject(process.cwd(),{policy:'hadara.validation.git-inputs.v2'})}));"],
  { cwd: ROOT, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', TSX_DISABLE_CACHE: '1' }, encoding: 'utf8',
    timeout: 30000, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }));
  const source = sourceState(), subject = source.subject;
  need(subject.state === 'available' && subject.policy === POLICY && subject.manifestHash === request.source.manifestHash
    && source.releaseInputHash === request.source.releaseInputHash, 'SOURCE_SUBJECT_MISMATCH');
  const changed = git(['diff', '--name-only', '--no-renames', request.source.commit, run.head_sha]).toString('utf8').split('\n').filter(Boolean);
  need(changed.every(file => subject.scope.excludedPaths.includes(file)
    || subject.scope.excludedPrefixes.some(prefix => file.startsWith(prefix))), 'OPERATOR_SOURCE_LINEAGE_CHANGED');
  for (const file of ['scripts/release/publish-retained-prerelease.mjs', '.github/workflows/release-prerelease.yml', 'tools/dev-surface/package-artifact-content.cjs'])
    need(git(['show', `${run.head_sha}:${file}`]).equals(read(path.join(ROOT, file))), 'EXECUTED_OWNER_BYTES_CHANGED');

  stage = 'retained-whole-package';
  const assetNames = ['tarball', 'checksum', 'manifest', 'candidateManifest'].map(key => request.package[key].name);
  const retainedFiles = directory(absolute('retained'), [...assetNames, 'artifact-report.json']);
  const tarball = retainedFiles[request.package.tarball.name], installed = absolute('installed-package');
  need(digest(tarball) === TARBALL && tarball.length === 663838, 'QUALIFIED_TARBALL_MISMATCH');
  const content = verifyInstalledPackageContents(tarball, installed);
  const { assertSchema } = require(path.join(installed, 'dist/core/schema.js'));
  const schema = (id, value) => { try { assertSchema(id, value); } catch { need(false, 'PUBLIC_REPORT_SCHEMA'); } };
  const retained = validateRetainedArtifact(request, absolute('retained'), schema);
  const cliHash = digest(read(path.join(installed, 'dist/cli/main.js')));
  const packageMetadata = JSON.parse(read(path.join(installed, 'package.json')));
  need(packageMetadata.name === 'hadara' && packageMetadata.version === VERSION && packageMetadata.private === false
    && packageMetadata.repository?.url === `git+https://github.com/${REPOSITORY}.git` && content.files === 352
    && retained.manifest.files.length === content.files && retained.candidate.cliSha256 === cliHash
    && retained.candidate.sourceSubject.fileCount === subject.fileCount, 'INSTALLED_PACKAGE_IDENTITY');
  for (const file of retained.manifest.files) {
    need(typeof file.path === 'string' && !file.path.includes('\\') && file.path.split('/').every(part => part && part !== '.' && part !== '..'), 'MANIFEST_PATH');
    const stat = fs.lstatSync(path.join(installed, file.path));
    need(stat.isFile() && stat.size === file.byteLength, 'MANIFEST_FILE_IDENTITY');
  }
  need(same(reports['request-validation.json'], { ok: true, requestSha256: requestHash, source: request.source,
    qualification: request.qualification, version: VERSION, operatorCommit: run.head_sha }), 'REQUEST_EXECUTION_BINDING');
  need(same(reports['retained-identity.json'], { source: request.source, artifact: request.package.tarball,
    content, cliSha256: cliHash }), 'EXECUTED_RETAINED_IDENTITY');

  stage = 'genuine-original-publication';
  const publication = reports['publication.json'], operator = reports['operator-publication.json'];
  const verification = reports['public-verification.json'], recycle = reports['public-recycle.json'];
  const assets = retained.assets, assetIdentities = assets.map(({ bytes, ...value }) => value);
  need(publication.schemaVersion === 'hadara.retainedPrereleaseExecution.v1' && publication.ok === true
    && publication.requestSha256 === requestHash && publication.taskId === TASK && publication.version === VERSION
    && same(publication.source, request.source) && same(publication.qualification, request.qualification)
    && same(publication.assets, assetIdentities) && same(publication.issues, []), 'PUBLICATION_EXECUTION_IDENTITY');
  const npm = publication.npm, github = publication.github;
  need(npm.status === 'published' && npm.publishAttempted === true && npm.publishPerformed === true
    && npm.execution?.exitCode === 0 && SHA.test(npm.execution.stdoutSha256) && SHA.test(npm.execution.stderrSha256)
    && ['stdoutByteLength', 'stderrByteLength'].every(key => Number.isSafeInteger(npm.execution[key]) && npm.execution[key] >= 0)
    && same(npm.publicTarball, { sha256: TARBALL, byteLength: 663838 }), 'ORIGINAL_NPM_MUTATION_NOT_PROVEN');
  const tags = (value, next) => value && value.latest === request.expectedDistTags.latest && value.next === next
    && Object.values(value).every(item => typeof item === 'string' && item.length > 0);
  need(tags(npm.distTagsBefore, request.expectedDistTags.next) && tags(npm.distTagsAfter, VERSION), 'DIST_TAG_BOUNDARY');
  need(['published', 'reconciled'].includes(github.status) && positive(github.releaseId)
    && github.tagName === request.targets.github.tagName && typeof github.mutationPerformed === 'boolean'
    && (github.status === 'published') === github.mutationPerformed && Array.isArray(github.uploadedAssets)
    && new Set(github.uploadedAssets).size === github.uploadedAssets.length
    && github.uploadedAssets.every(name => assets.some(asset => asset.name === name))
    && (!github.uploadedAssets.length || github.mutationPerformed), 'GITHUB_PUBLICATION_BOUNDARY');
  schema('hadara.releaseOperatorPublication.v1', operator);
  schema('hadara.releasePublicVerification.v1', verification);
  const expectedOperator = createOperatorPublication({ request, operatorCommit: run.head_sha }, publication, assets, schema);
  expectedOperator.generatedAt = operator.generatedAt;
  const expectedVerification = createPublicVerification(request, publication, assets, schema, 'passed');
  expectedVerification.verifiedAt = verification.verifiedAt;
  need(same(operator, expectedOperator) && interval(operator.generatedAt, steps[1].started_at, steps[1].completed_at), 'GENUINE_OPERATOR_REPORT');
  need(same(verification, expectedVerification) && interval(verification.verifiedAt, steps[3].started_at, steps[3].completed_at), 'FINAL_PUBLIC_VERIFICATION');

  stage = 'independent-public-consumer';
  verifyPublicConsumer(request, recycle, content, schema);
  need(recycle.command === 'package.recycle' && recycle.package.specifier === 'hadara@next'
    && recycle.package.latestVersion === request.expectedDistTags.latest && same(recycle.package.distTags, verification.package.distTags)
    && recycle.package.registryIntegrity === `sha512-${crypto.createHash('sha512').update(tarball).digest('base64')}`
    && recycle.package.registryShasum === crypto.createHash('sha1').update(tarball).digest('hex')
    && recycle.issues.every(issue => issue.severity !== 'error'), 'PUBLIC_REGISTRY_ORIGIN');
  for (const id of ['registry-identity', 'npm-view-version', 'npm-dist-tags', 'registry-artifact', 'install-package', 'installed-version'])
    need(recycle.steps.filter(step => step.id === id && step.status === 'passed' && step.exitCode === 0).length === 1, 'PUBLIC_CONSUMER_STEP');
  const lifecycle = recycle.terminalLifecycle;
  for (const [name, expected] of Object.entries({
    initialDryRun: { ok: true, exitCode: 0, closeState: 'ready', terminal: false, writesExecuted: 0, closeProofAppended: false },
    initialExecute: { ok: true, exitCode: 0, closeState: 'closed-valid', terminal: true, writesExecuted: 1, closeProofAppended: true },
    stalePlanProbe: { ok: false, exitCode: 6, reason: 'CLOSE_PLAN_STALE', expectedRefusal: true, writesExecuted: 0, closeProofAppended: false },
    freshTerminalDryRun: { ok: true, exitCode: 0, closeState: 'closed-valid', terminal: true, writesExecuted: 0, closeProofAppended: false },
    freshTerminalExecute: { ok: true, exitCode: 0, closeState: 'closed-valid', terminal: true, writesExecuted: 1, closeProofAppended: false }
  })) need(Object.entries(expected).every(([key, value]) => lifecycle[name][key] === value), 'PUBLIC_LIFECYCLE_OBSERVATIONS');
  need(lifecycle.audit.ok === true && lifecycle.audit.exitCode === 0 && lifecycle.audit.verdict === 'closed-valid'
    && lifecycle.freshStatus.ok === true && lifecycle.freshStatus.exitCode === 0 && lifecycle.freshStatus.phase === 'select-task'
    && lifecycle.freshStatus.noStaleContinuation === true, 'PUBLIC_TERMINAL_AUDIT');

  stage = 'final-input-stability';
  for (const [filename, hash] of inputs) need(digest(read(filename)) === hash, 'INPUT_CHANGED');
  need(same(sourceState(), source) && same(verifyInstalledPackageContents(tarball, installed), content), 'SOURCE_OR_INSTALLED_PACKAGE_CHANGED');
  directory(absolute('retained'), [...assetNames, 'artifact-report.json']); directory(absolute('reports'), REPORTS);
  return { schemaVersion: 'hadara.t0809.publication-verification.v1', ok: true, taskId: TASK, verifier: own,
    originalExecution: { runId: run.id, runAttempt: run.run_attempt, jobId: job.id, event: 'push', branch: 'main',
      operatorCommit: run.head_sha, status: 'completed', conclusion: 'success',
      steps: steps.map(step => ({ number: step.number, name: step.name, conclusion: 'success' })) },
    inputs: { run: identity(runBytes), jobs: identity(jobBytes), artifactMetadata: identity(metadataBytes),
      archive: { id: metadata.id, name: metadata.name, ...identity(archive) }, request: identity(requestBytes), notes: identity(notes) },
    approval: { actor: request.approval.actor, reasonSha256: digest(request.approval.reason) },
    qualifiedSource: request.source, qualification: request.qualification,
    package: { name: 'hadara', version: VERSION, tarball: request.package.tarball, cliSha256: cliHash,
      installedContentDigest: content.digest, installedFiles: content.files, registryIntegrity: recycle.package.registryIntegrity,
      registryShasum: recycle.package.registryShasum, distTags: { latest: request.expectedDistTags.latest, next: VERSION } },
    publication: { genuineNpmMutation: true, npmExecution: Object.fromEntries(
      ['exitCode', 'stdoutSha256', 'stderrSha256', 'stdoutByteLength', 'stderrByteLength'].map(key => [key, npm.execution[key]])), githubReleaseId: github.releaseId,
      githubTag: github.tagName, githubMutationPerformed: github.mutationPerformed, assets: assetIdentities },
    publicConsumer: { source: 'registry', registry: 'https://registry.npmjs.org/', fullInstalledContentVerified: true,
      terminalLifecyclePassed: true, actualValidationExecutions: 1, retryCommandExecuted: false,
      unchangedRevision: lifecycle.native.finalRevision, unchangedProofCount: 1, noCapsuleFiles: true },
    reports: REPORTS.map(name => ({ name, ...identity(files[name]) })),
    verificationOnly: { externalMutationExecuted: false, networkRequestsExecuted: false, publicationRerun: false },
    scope: 'Verifies saved original Actions execution and byte-bound reports; no fresh remote-state observation, publication, installation or lifecycle execution.' };
}
let report;
try { report = main(); } catch (error) { report = { schemaVersion: 'hadara.t0809.publication-verification.v1', ok: false,
  taskId: TASK, stage, issues: [{ code: /^[A-Z][A-Z0-9_]{2,100}$/.test(error.safeCode ?? '') ? error.safeCode : 'PUBLICATION_VERIFICATION_REFUSED' }],
  verificationOnly: { externalMutationExecuted: false, networkRequestsExecuted: false, publicationRerun: false } }; }
let output = `${JSON.stringify(report)}\n`;
if (Buffer.byteLength(output) >= 16384) { report = { schemaVersion: 'hadara.t0809.publication-verification.v1', ok: false, issues: [{ code: 'REPORT_SIZE_LIMIT' }] }; output = `${JSON.stringify(report)}\n`; }
process.stdout.write(output);
process.exitCode = report.ok ? 0 : 1;
