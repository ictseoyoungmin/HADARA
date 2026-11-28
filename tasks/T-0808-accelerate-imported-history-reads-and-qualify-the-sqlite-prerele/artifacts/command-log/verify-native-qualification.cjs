#!/usr/bin/env node
// Read-only, task-local verification of the frozen branch-push qualification.
// Required: --source-root --source-head --branch --local-artifact --installed-package
//           --observations --downloads. The download directory contains candidate.zip,
//           linux.zip and windows.zip. Only selected files are read, never extracted.
// Observations: {schemaVersion:'hadara.t0808.native-observations.v1',repository,
// sourceHead,branch,runs:{ci,s5,s6,s7},artifacts:{candidate,linux,windows}}.
// Each runs entry is {run:<raw Actions run>,jobs:[<raw jobs including steps/times>]}.
// Each artifacts entry is raw API metadata including digest, size and created_at.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');
const { isDeepStrictEqual: same } = require('node:util');
const ROOT = path.resolve(__dirname, '../../../..');
const { verifyInstalledPackageContents } = require(path.join(ROOT, 'tools/dev-surface/package-artifact-content.cjs'));
const REPOSITORY = 'ictseoyoungmin/HADARA', VERSION = '0.6.0-alpha.2', NODE = '22.23.5';
const POLICY = 'hadara.validation.git-inputs.v2', TARBALL = `hadara-${VERSION}.tgz`;
const SHA = /^sha256:[a-f0-9]{64}$/, inputs = new Map();
const digest = bytes => `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
const need = (condition, code) => { if (!condition) { const error = new Error(); error.safeCode = code; throw error; } };
const positive = value => Number.isSafeInteger(value) && value > 0;
const identity = bytes => ({ sha256: digest(bytes), byteLength: bytes.length });
let stage = 'arguments';
function read(filename) {
  const absolute = path.resolve(filename), before = fs.lstatSync(absolute, { bigint: true });
  need(before.isFile() && before.size <= 64n * 1024n * 1024n, 'INPUT_FILE_PROFILE');
  const bytes = fs.readFileSync(absolute), after = fs.lstatSync(absolute, { bigint: true }), hash = digest(bytes);
  need(['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'].every(key => before[key] === after[key])
    && BigInt(bytes.length) === before.size && (!inputs.has(absolute) || inputs.get(absolute) === hash), 'INPUT_CHANGED');
  inputs.set(absolute, hash); return bytes;
}
function selectedZip(bytes, names, exact) {
  const program = String.raw`
import base64, io, json, stat, sys, zipfile
data = sys.stdin.buffer.read(64 * 1024 * 1024 + 1)
assert len(data) <= 64 * 1024 * 1024
archive = zipfile.ZipFile(io.BytesIO(data))
entries = archive.infolist()
names = json.loads(sys.argv[1])
assert len(entries) == len(set(e.filename for e in entries))
assert sys.argv[2] != 'exact' or sorted(e.filename for e in entries) == sorted(names)
selected = [archive.getinfo(name) for name in names]
assert sum(e.file_size for e in selected) <= 16 * 1024 * 1024
result = {}
for entry in selected:
    assert not entry.is_dir() and stat.S_IFMT(entry.external_attr >> 16) in (0, stat.S_IFREG)
    assert 0 < entry.file_size <= 16 * 1024 * 1024 and entry.flag_bits & 1 == 0
    value = archive.read(entry)
    assert len(value) == entry.file_size
    result[entry.filename] = base64.b64encode(value).decode('ascii')
print(json.dumps(result))
`;
  const result = spawnSync('python3', ['-c', program, JSON.stringify(names), exact ? 'exact' : 'selected'],
    { input: bytes, timeout: 30000, maxBuffer: 32 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] });
  need(result.status === 0, 'ZIP_SELECTED_FILES_INVALID');
  return Object.fromEntries(Object.entries(JSON.parse(result.stdout)).map(([name, value]) => [name, Buffer.from(value, 'base64')]));
}
const NATIVE_S5 = ['Observe native Git path identities', 'Run native attachment, recovery, policy and exchange checks',
  'Produce a sealed fixture from real execution and close'];
const NATIVE_S6 = ['Exercise native Init, authority, history and interrupted transitions',
  'Exercise actual default CLI, recovery and retained file rollback'];
const INSTALLED = ['Install the retained candidate without lifecycle scripts', 'Qualify installed identity, actual lifecycle and independent recovery',
  'Exercise the maintainer installed consumer helper on the native OS', 'Exercise the maintainer package smoke helper on the native OS'];
const REQUIRED = {
  ci: { file: 'ci.yml', jobs: { check: ['npm run check'] } },
  s5: { file: 's5-platform.yml', jobs: { 'Native S5 (linux)': NATIVE_S5, 'Native S5 (windows)': NATIVE_S5,
    'Closed backup windows to linux': ['Cold inspect, restore, fence and resume on the other OS'],
    'Closed backup linux to windows': ['Cold inspect, restore, fence and resume on the other OS'] } },
  s6: { file: 's6-platform.yml', jobs: { 'Native S6 default CLI (linux)': NATIVE_S6, 'Native S6 default CLI (windows)': NATIVE_S6,
    'Schema 4 closed backup windows to linux': ['Restore exact declared source and sealed backup on the other OS'],
    'Schema 4 closed backup linux to windows': ['Restore exact declared source and sealed backup on the other OS'] } },
  s7: { file: 's7-candidate.yml', jobs: { package: ['Pin the candidate packer', 'Retain the candidate through the release artifact owner', 'candidate-manifest'],
    'Installed candidate (ubuntu-latest)': INSTALLED, 'Installed candidate (windows-latest)': INSTALLED } }
};
function verifyRuns(observed, sourceIdentity) {
  const result = [];
  need(same(Object.keys(observed.runs).sort(), Object.keys(REQUIRED).sort()), 'RUN_SET');
  for (const [key, expected] of Object.entries(REQUIRED)) {
    const { run, jobs } = observed.runs[key];
    need(positive(run.id) && positive(run.run_attempt) && run.repository?.full_name === REPOSITORY
      && run.head_repository?.full_name === REPOSITORY && run.event === 'push' && run.head_branch === sourceIdentity.branch
      && run.head_sha === sourceIdentity.commit && run.path === `.github/workflows/${expected.file}`
      && run.status === 'completed' && run.conclusion === 'success', 'RUN_NOT_QUALIFIED');
    need(Array.isArray(jobs) && jobs.length === Object.keys(expected.jobs).length && new Set(jobs.map(job => job.id)).size === jobs.length, 'JOB_SET');
    const reducedJobs = [];
    for (const [name, labels] of Object.entries(expected.jobs)) {
      const matches = jobs.filter(job => job.name === name), job = matches[0];
      need(matches.length === 1 && positive(job.id) && job.run_id === run.id && job.run_attempt === run.run_attempt
        && job.head_sha === sourceIdentity.commit && job.status === 'completed' && job.conclusion === 'success'
        && Array.isArray(job.steps) && job.steps.every(step => step.status === 'completed' && ['success', 'skipped'].includes(step.conclusion)), 'JOB_NOT_QUALIFIED');
      const requiredSteps = labels.map(label => {
        const steps = job.steps.filter(step => label === 'candidate-manifest'
          ? /^Run node scripts\/verify-s7-installed\.mjs manifest /.test(step.name)
          : step.name === label || step.name === `Run ${label}`);
        need(steps.length === 1 && positive(steps[0].number) && steps[0].status === 'completed' && steps[0].conclusion === 'success', 'REQUIRED_STEP_NOT_EXECUTED');
        return { number: steps[0].number, name: label, status: 'completed', conclusion: 'success' };
      });
      reducedJobs.push({ id: job.id, name, status: job.status, conclusion: job.conclusion, requiredSteps });
    }
    result.push({ workflow: key, id: run.id, attempt: run.run_attempt, event: 'push', headSha: run.head_sha,
      status: run.status, conclusion: run.conclusion, jobs: reducedJobs });
  }
  need(new Set(result.map(run => run.id)).size === result.length, 'DUPLICATE_RUN'); return result;
}
function windowsHelperCheckout(source, files, ownerHash) {
  // package-smoke hashes its native maintainer checkout even for --from <tgz>.
  // Reconstruct that checkout profile without writing a worktree or claiming
  // that the native runner logged its core.autocrlf configuration.
  need(Array.isArray(files) && files.length > 0 && files.every(file => /^[a-zA-Z0-9._/-]+$/.test(file)), 'CHECKOUT_PATH_PROFILE');
  const git = (args, input) => execFileSync('git', ['-C', source, '-c', 'core.autocrlf=true', '-c', 'core.safecrlf=false',
    '-c', `core.attributesFile=${require('node:os').devNull}`, ...args], { input, env: { ...process.env, GIT_ATTR_NOSYSTEM: '1' },
    timeout: 30000, maxBuffer: 64 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] });
  const localAttributes = path.resolve(source, git(['rev-parse', '--git-path', 'info/attributes']).toString('utf8').trim());
  need(!fs.existsSync(localAttributes) || read(localAttributes).length === 0, 'UNBOUND_LOCAL_ATTRIBUTES');
  const attributes = git(['check-attr', '-z', '--stdin', 'text', 'eol', 'filter', 'working-tree-encoding', 'ident'],
    Buffer.from(files.join('\0') + '\0')).toString('utf8').split('\0');
  need(attributes.length === files.length * 15 + 1 && attributes.at(-1) === '', 'CHECKOUT_ATTRIBUTES');
  for (let index = 0; index < attributes.length - 1; index += 3) {
    const [file, key, value] = attributes.slice(index, index + 3);
    need(files.includes(file) && (key === 'text' ? ['unspecified', 'set', 'unset', 'auto'].includes(value)
      : key === 'eol' ? ['unspecified', 'lf', 'crlf'].includes(value)
      : ['filter', 'working-tree-encoding', 'ident'].includes(key) && value === 'unspecified'), 'CHECKOUT_CONVERSION_PROFILE');
  }
  const parts = git(['cat-file', '--batch', '--filters', '-Z'], Buffer.from(files.map(file => `HEAD:${file} ${file}\0`).join('')))
    .toString('latin1').split('\0').map(value => Buffer.from(value, 'latin1'));
  need(parts.length === files.length * 2 + 1 && parts.at(-1).length === 0, 'FILTERED_GIT_OBJECTS');
  const original = crypto.createHash('sha256'), filtered = crypto.createHash('sha256');
  let transformedFiles = 0, sourceByteLength = 0, checkoutByteLength = 0;
  for (const [index, file] of files.entries()) {
    const before = read(path.join(source, file)), after = parts[index * 2 + 1], header = parts[index * 2].toString('utf8').split(' ');
    need(!before.includes(0) && header.length === 3 && header[1] === 'blob' && Number(header[2]) === before.length
      && header[0] === crypto.createHash('sha1').update(`blob ${before.length}\0`).update(before).digest('hex'), 'FROZEN_GIT_BLOB_MISMATCH');
    original.update(file).update('\0').update(before).update('\0'); filtered.update(file).update('\0').update(after).update('\0');
    transformedFiles += before.equals(after) ? 0 : 1; sourceByteLength += before.length; checkoutByteLength += after.length;
  }
  need(`sha256:${original.digest('hex')}` === ownerHash, 'RELEASE_INPUT_OWNER_INVENTORY');
  return { releaseInputHash: `sha256:${filtered.digest('hex')}`, provenance: 'reconstructed from frozen Git blobs with read-only Git filters',
    checkoutProfile: 'core.autocrlf=true with frozen repository attributes; global and system attributes excluded', configurationObserved: false,
    inventoryFiles: files.length, transformedFiles, sourceByteLength, checkoutByteLength,
    attributesSha256: digest(read(path.join(source, '.gitattributes'))) };
}
function main() {
  const flags = ['source-root', 'source-head', 'branch', 'local-artifact', 'installed-package', 'observations', 'downloads'];
  const options = new Map(), argv = process.argv.slice(2);
  need(argv.length === flags.length * 2, 'ARGUMENTS_REQUIRED');
  for (let index = 0; index < argv.length; index += 2) {
    need(flags.includes(argv[index].slice(2)) && argv[index].startsWith('--') && !options.has(argv[index]) && argv[index + 1], 'INVALID_ARGUMENT');
    options.set(argv[index], argv[index + 1]);
  }
  const value = name => options.get(`--${name}`), absolute = name => path.resolve(value(name));
  const sourceIdentity = { commit: value('source-head'), branch: value('branch') };
  need(/^[a-f0-9]{40}$/.test(sourceIdentity.commit) && /^[a-zA-Z0-9][a-zA-Z0-9._/-]+$/.test(sourceIdentity.branch)
    && process.versions.node === NODE, 'SOURCE_OR_RUNTIME_ARGUMENTS');
  const own = identity(read(__filename)), source = absolute('source-root'), installed = absolute('installed-package');
  stage = 'local-package';
  const artifact = read(absolute('local-artifact')), artifactIdentity = { name: TARBALL, ...identity(artifact) };
  need(path.basename(absolute('local-artifact')) === TARBALL, 'LOCAL_ARTIFACT_NAME');
  need(digest(read(path.join(ROOT, 'tools/dev-surface/package-artifact-content.cjs')))
    === digest(read(path.join(source, 'tools/dev-surface/package-artifact-content.cjs'))), 'CONTENT_OWNER_SOURCE_PARITY');
  const content = verifyInstalledPackageContents(artifact, installed);
  const metadata = JSON.parse(read(path.join(installed, 'package.json'))), cliHash = digest(read(path.join(installed, 'dist/cli/main.js')));
  need(metadata.name === 'hadara' && metadata.version === VERSION && metadata.private === false, 'LOCAL_PACKAGE_IDENTITY');
  const { assertSchema } = require(path.join(installed, 'dist/core/schema.js'));
  const { captureValidationSubject } = require(path.join(installed, 'dist/services/validation-subject.js'));
  const { isValidationSubjectSnapshot } = require(path.join(installed, 'dist/evidence/validation-attempt.js'));
  const schema = (id, report) => { try { assertSchema(id, report); } catch { need(false, 'PUBLIC_SCHEMA_INVALID'); } };
  stage = 'source';
  const git = args => execFileSync('git', ['-C', source, ...args], { encoding: 'utf8', timeout: 10000, maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  need(git(['rev-parse', 'HEAD']) === sourceIdentity.commit && git(['status', '--porcelain=v1', '--untracked-files=all']) === '', 'CLEAN_FROZEN_SOURCE_REQUIRED');
  const subject = captureValidationSubject(source, { policy: POLICY });
  need(isValidationSubjectSnapshot(subject) && subject.state === 'available' && subject.headCommit === sourceIdentity.commit
    && subject.policy === POLICY && SHA.test(subject.manifestHash) && positive(subject.fileCount), 'FROZEN_V2_SUBJECT_MISMATCH');
  const releaseInput = () => JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', '-e',
    "const owner=require('./tools/dev-surface/release-input.ts');process.stdout.write(JSON.stringify({hash:owner.computeReleaseInputHash(process.cwd()),...owner.inspectReleaseInputInventory(process.cwd())}));"],
  { cwd: source, encoding: 'utf8', timeout: 30000, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }));
  const releaseInputs = releaseInput(), releaseInputHash = releaseInputs.hash;
  need(SHA.test(releaseInputHash), 'FROZEN_RELEASE_INPUT_UNAVAILABLE');
  const s6VerifierHash = digest(read(path.join(source, 'scripts/verify-s6-platform.mjs')));
  stage = 'github-observations';
  const observationBytes = read(absolute('observations')), observed = JSON.parse(observationBytes);
  need(observed.schemaVersion === 'hadara.t0808.native-observations.v1' && observed.repository === REPOSITORY
    && observed.sourceHead === sourceIdentity.commit && observed.branch === sourceIdentity.branch, 'OBSERVATION_IDENTITY');
  const runs = verifyRuns(observed, sourceIdentity), archives = [], reportNames = ['qualification.json', 'recycle.json', 'package-smoke.json'];
  need(same(Object.keys(observed.artifacts).sort(), ['candidate', 'linux', 'windows']), 'ARTIFACT_SET');
  const zip = (label, name, jobName, names, exact = false) => {
    const api = observed.artifacts[label], { run, jobs } = observed.runs.s7, job = jobs.find(item => item.name === jobName);
    need(positive(api.id) && api.name === name && api.expired === false && positive(api.size_in_bytes) && SHA.test(api.digest)
      && api.workflow_run?.id === run.id && api.workflow_run?.head_sha === sourceIdentity.commit
      && Date.parse(job.started_at) <= Date.parse(api.created_at) && Date.parse(api.created_at) <= Date.parse(job.completed_at), 'ARTIFACT_RUN_ATTEMPT_MISMATCH');
    const bytes = read(path.join(absolute('downloads'), `${label}.zip`));
    need(bytes.length === api.size_in_bytes && digest(bytes) === api.digest, 'ZIP_TRANSPORT_MISMATCH');
    archives.push({ id: api.id, name, sha256: api.digest, byteLength: bytes.length, runId: run.id, runAttempt: run.run_attempt });
    return selectedZip(bytes, names, exact);
  };
  stage = 'candidate';
  const files = zip('candidate', 's7-candidate', 'package', ['candidate-manifest.json', 'artifact-report.json', TARBALL, `${TARBALL}.sha256`, `${TARBALL}.manifest.json`], true);
  need(files[TARBALL].equals(artifact) && files[`${TARBALL}.sha256`].toString('utf8') === `${artifactIdentity.sha256.slice(7)}  ${TARBALL}\n`, 'CANDIDATE_EXACT_BYTES');
  const candidate = JSON.parse(files['candidate-manifest.json']), packed = JSON.parse(files['artifact-report.json']), manifest = JSON.parse(files[`${TARBALL}.manifest.json`]);
  schema('hadara.releaseArtifact.v1', packed); schema('hadara.releaseArtifact.manifest.v1', manifest);
  need(candidate.schemaVersion === 'hadara.s7.installed-candidate.v1' && candidate.packageName === 'hadara' && candidate.packageVersion === VERSION
    && same(candidate.artifact, artifactIdentity) && same(candidate.sourceSubject, subject) && candidate.cliSha256 === cliHash, 'CANDIDATE_MANIFEST');
  need(packed.ok === true && packed.mode === 'execute' && packed.package.name === 'hadara' && packed.package.version === VERSION
    && packed.package.private === false && packed.source.gitCommit === sourceIdentity.commit && packed.source.releaseInputHash === releaseInputHash
    && packed.packageContents.verified === true && packed.packageContents.fileCount === content.files && packed.packageContents.forbiddenMatches.length === 0
    && ['sourceBuildExecuted', 'builtCliVersionVerified', 'stagingCreated', 'npmPackExecuted', 'checksumGenerated', 'manifestGenerated', 'packageContentsVerified'].every(key => packed.execution[key] === true)
    && ['publishExecuted', 'githubReleaseCreated', 'dockerImageBuilt'].every(key => packed.execution[key] === false), 'ARTIFACT_OWNER_EXECUTION');
  for (const name of [TARBALL, `${TARBALL}.sha256`, `${TARBALL}.manifest.json`]) need(packed.artifacts.filter(row => row.fileName === name
    && row.hash === digest(files[name]) && row.byteLength === files[name].length).length === 1, 'ARTIFACT_OWNER_BYTES');
  need(manifest.package.name === 'hadara' && manifest.package.version === VERSION && manifest.package.private === false
    && manifest.tarball.fileName === TARBALL && manifest.tarball.hash === artifactIdentity.sha256 && manifest.files.length === content.files
    && new Set(manifest.files.map(file => file.path)).size === content.files
    && [manifest.releaseMutationExecuted, manifest.publishExecuted, manifest.githubReleaseCreated].every(value => value === false), 'PACKAGE_MANIFEST');
  // Equal cardinality plus unique, confined regular-file membership proves the
  // complete path set against the installed tree already checked byte-for-byte.
  for (const file of manifest.files) {
    need(!file.path.includes('\\') && file.path.split('/').every(part => part && part !== '.' && part !== '..'), 'MANIFEST_PATH_INVALID');
    const stat = fs.lstatSync(path.join(installed, file.path));
    need(stat.isFile() && (file.byteLength === undefined || file.byteLength === stat.size), 'MANIFEST_FILE_INVENTORY');
  }
  stage = 'native-helper-checkout';
  const helperCheckouts = {
    linux: { releaseInputHash, provenance: 'release-input owner on the clean frozen checkout', checkoutProfile: 'frozen checkout bytes', inventoryFiles: releaseInputs.files.length },
    win32: windowsHelperCheckout(source, releaseInputs.files, releaseInputHash)
  };
  const platforms = [];
  for (const [label, platform, runner] of [['linux', 'linux', 'ubuntu-latest'], ['windows', 'win32', 'windows-latest']]) {
    stage = label;
    const reports = zip(label, `s7-installed-${runner}`, `Installed candidate (${runner})`, reportNames);
    const [q, recycle, smoke] = reportNames.map(name => JSON.parse(reports[name]));
    schema('hadara.packageRecycle.v1', recycle); schema('hadara.publicLifecycleAcceptance.v1', recycle.terminalLifecycle); schema('hadara.packageSmoke.v1', smoke);
    need(q.schemaVersion === 'hadara.s7.installed-qualification.v1' && q.ok === true && q.platform === platform
      && same(q.runtime, { node: NODE, arch: 'x64' }) && q.installedOriginVerified === true && q.installedContentVerified === true
      && q.installedContentDigest === content.digest && q.installedFileCount === content.files && q.packageName === 'hadara' && q.packageVersion === VERSION
      && same(q.artifact, artifactIdentity) && same(q.observedArtifact, identity(artifact)) && same(q.sourceSubject, subject) && q.cliSha256 === cliHash
      && same(q.completedStages, ['manifest', 'artifact', 'installed-content', 'installed-identity', 'produce', 'consume'])
      && q.issues.length === 0 && q.publicationPerformed === false && q.cliInvocations === 53 && q.scenarios.length === 2, 'INSTALLED_NATIVE_IDENTITY');
    const [produce, consume] = q.scenarios;
    for (const item of q.scenarios) need(item.schemaVersion === 'hadara.s6.platform.qualification.v1' && item.ok === true
      && item.verifierDigest === s6VerifierHash && item.cliDigest === cliHash && same(item.runtime, { nodeVersion: NODE, platform, arch: 'x64' })
      && item.qualificationScope === 'actual-built-cli-synthetic-native-local-filesystem' && item.windowsDirectorySync === 'not-supported'
      && item.wslQualification === 'not-executed' && item.liveCrossEnvironmentSharing === 'unsupported', 'NATIVE_EXECUTION_SCOPE');
    need(produce.mode === 'produce' && produce.initialSchemaVersion === 4 && produce.finalRevision === 5 && produce.actualExecutions === 1
      && produce.validationRetryExecuted === false && produce.staleEditRejected === true && produce.renderCleanupPreservedProof === true
      && produce.restoredGenerationChanged === true && produce.restoredProofApplicability === 'current' && produce.cliInvocations === 42
      && produce.migration.schemaVersion === 4 && produce.migration.rawOriginalFiles === 7 && SHA.test(produce.migration.rawOriginalDigest)
      && produce.migration.failedHistoryRetained === true && produce.migration.historicalProofReverified === false
      && produce.migration.latestDatabaseWorkPreserved === true && produce.migration.restoredAuthority === 'legacy-files', 'REAL_LIFECYCLE_AND_HISTORY');
    need(consume.mode === 'consume' && consume.sourcePlatform === platform && consume.destinationPlatform === platform && consume.schemaVersionRestored === 4
      && consume.generationChanged === true && consume.originalProofId === produce.closeProofId && typeof produce.closeProofId === 'string'
      && consume.originalProofApplicability === 'current' && consume.privateObjectPreserved === true && consume.historicalRequestFenced === true
      && consume.actualExecutions === 0 && consume.newNativeTaskCreated === true && consume.cliInvocations === 10
      && ['projectId', 'sourceFilesDigest', 'sourceManifestHash', 'backupManifestDigest'].every(key => typeof produce[key] === 'string' && produce[key] === consume[key]), 'INDEPENDENT_RECOVERY');
    const pkg = recycle.package, lifecycle = recycle.terminalLifecycle;
    need(recycle.ok === true && recycle.mode === 'execute' && recycle.readOnly === false && pkg.name === 'hadara' && pkg.source === 'tarball'
      && ['expectedVersion', 'observedVersion', 'installedVersion'].every(key => pkg[key] === VERSION)
      && pkg.tarballSha256 === artifactIdentity.sha256 && pkg.tarballByteLength === artifact.length && pkg.installedOriginVerified === true
      && pkg.installedContentVerified === true && pkg.installedContentDigest === content.digest && pkg.installedFileCount === content.files
      && ['packageInstallExecuted', 'installedVersionExecuted', 'commandSurfaceExecuted', 'lifecycleHelpExecuted', 'initExecuted', 'taskStatusExecuted', 'terminalLifecycleExecuted', 'contextSmokeExecuted'].every(key => recycle.execution[key] === true)
      && ['npmViewExecuted', 'npmDistTagExecuted', 'registryIdentityExecuted', 'npmPackExecuted', 'releaseMutationExecuted', 'publishExecuted'].every(key => recycle.execution[key] === false), 'NATIVE_RECYCLE_SUBJECT');
    need(lifecycle.ok === true && lifecycle.packageVersion === VERSION && lifecycle.storageBackend === 'sqlite' && lifecycle.idempotencyScope === 'revision-and-proof'
      && ['initialClose', 'stalePlanFencing', 'freshPlanIdempotency', 'finalAudit', 'freshRouting', 'executedValidation', 'validationRetry', 'namedCloseRetry', 'noCapsuleFiles'].every(key => lifecycle.assertions[key] === true)
      && lifecycle.validation.executed === true && lifecycle.validation.executions === 1 && lifecycle.validation.retryCommandExecuted === false && lifecycle.validation.retryReceiptMatches === true
      && lifecycle.native.initialRevision === lifecycle.native.finalRevision && lifecycle.native.initialProofId === lifecycle.native.finalProofId
      && lifecycle.native.initialProofCount === 1 && lifecycle.native.finalProofCount === 1 && lifecycle.native.namedCloseRetryMatches === true
      && lifecycle.native.namedCloseRetryWrites === false && lifecycle.native.noCapsuleFiles === true, 'TERMINAL_LIFECYCLE');
    for (const [name, expected] of Object.entries({
      initialDryRun: { ok: true, exitCode: 0, closeState: 'ready', terminal: false, writesExecuted: 0, closeProofAppended: false },
      initialExecute: { ok: true, exitCode: 0, closeState: 'closed-valid', terminal: true, writesExecuted: 1, closeProofAppended: true },
      stalePlanProbe: { ok: false, exitCode: 6, reason: 'CLOSE_PLAN_STALE', expectedRefusal: true, writesExecuted: 0, closeProofAppended: false },
      freshTerminalDryRun: { ok: true, exitCode: 0, closeState: 'closed-valid', terminal: true, writesExecuted: 0, closeProofAppended: false },
      freshTerminalExecute: { ok: true, exitCode: 0, closeState: 'closed-valid', terminal: true, writesExecuted: 1, closeProofAppended: false }
    })) need(Object.entries(expected).every(([key, value]) => lifecycle[name][key] === value), 'TERMINAL_OBSERVATIONS');
    need(lifecycle.audit.ok === true && lifecycle.audit.exitCode === 0 && lifecycle.audit.verdict === 'closed-valid'
      && lifecycle.freshStatus.ok === true && lifecycle.freshStatus.exitCode === 0
      && lifecycle.freshStatus.phase === 'select-task' && lifecycle.freshStatus.noStaleContinuation === true, 'TERMINAL_OBSERVATIONS');
    need(smoke.ok === true && smoke.mode === 'local' && smoke.readOnly === false && smoke.source.kind === 'tarball'
      && smoke.source.tarballSha256 === artifactIdentity.sha256 && smoke.source.releaseInputHash === helperCheckouts[platform].releaseInputHash
      && smoke.execution.packageInstallExecuted === true && ['npmPackExecuted', 'featureSmokeExecuted', 'releaseMutationExecuted', 'publishExecuted'].every(key => smoke.execution[key] === false), 'NATIVE_SMOKE_SUBJECT');
    for (const id of ['install-cli', 'generated-init-docs', 'doctor', 'command-surface-drift']) need(smoke.steps.filter(step => step.id === id && step.status === 'passed' && step.exitCode === 0).length === 1, 'NATIVE_SMOKE_EXECUTION');
    for (const id of ['validate-source', 'plan-workspace', 'cleanup']) need(smoke.steps.filter(step => step.id === id && step.status === 'passed').length === 1, 'NATIVE_SMOKE_EXECUTION');
    need(smoke.steps.filter(step => step.id === 'npm-pack' && step.status === 'skipped').length === 1, 'NATIVE_SMOKE_EXECUTION');
    need([recycle, lifecycle, smoke].every(report => report.issues.every(issue => issue.severity !== 'error')), 'REPORT_ERROR');
    platforms.push({ platform, node: NODE, arch: 'x64', qualificationPassed: true, recyclePassed: true, packageSmokePassed: true,
      helperCheckout: { ...helperCheckouts[platform], observedReleaseInputHash: smoke.source.releaseInputHash, exactExpectedHashMatch: true },
      installedContentDigest: content.digest, installedFiles: content.files, cliInvocations: q.cliInvocations, actualValidationExecutions: 1,
      validationRetryExecuted: false, proofCounts: [1, 1], independentRecoveryPassed: true, historyPreserved: true,
      warningCount: recycle.issues.length + smoke.issues.length, reports: reportNames.map(name => ({ name, ...identity(reports[name]) })) });
  }
  stage = 'final-input-stability';
  need(new Set(archives.map(item => item.id)).size === 3, 'DUPLICATE_ARTIFACT');
  for (const [filename, hash] of inputs) need(digest(read(filename)) === hash, 'INPUT_CHANGED');
  need(same(captureValidationSubject(source, { policy: POLICY }), subject) && same(releaseInput(), releaseInputs)
    && same(verifyInstalledPackageContents(artifact, installed), content), 'SOURCE_OR_PACKAGE_CHANGED');
  return { schemaVersion: 'hadara.t0808.native-qualification.v1', ok: true, taskId: 'T-0808', verifier: own,
    repository: REPOSITORY, observation: identity(observationBytes), sourceSubject: subject, sourceBranch: sourceIdentity.branch,
    package: { version: VERSION, artifact: artifactIdentity, cliSha256: cliHash, installedContentDigest: content.digest, installedFiles: content.files,
      releaseInputHash, releaseInputHashScope: 'artifact build source', manifestFilesVerified: true, candidateManifest: identity(files['candidate-manifest.json']) }, runs, archives, platforms,
    scope: 'Saved branch-push GitHub Actions observations and exact downloaded ZIPs; no workflows or publication executed by this verifier.',
    limitations: ['Native Linux and Windows on Node 22.23.5 with local filesystems only.',
      'S5/S6 cross-OS closed-snapshot jobs are verified through successful required steps; S7 recovery runs independently on each native OS.',
      'WSL, network shares, live cross-environment sharing and Windows directory fsync are not qualified.',
      'The Windows helper checkout profile is reconstructed and exactly hash-matched; its Git configuration was not directly observed.'] };
}
let report;
try { report = main(); }
catch (error) { report = { schemaVersion: 'hadara.t0808.native-qualification.v1', ok: false, taskId: 'T-0808',
  issues: [{ stage, code: /^[A-Z0-9_]+$/.test(error?.safeCode ?? '') ? error.safeCode : 'VERIFICATION_INPUT_OR_READ_FAILED' }] }; }
process.stdout.write(`${JSON.stringify(report)}\n`);
process.exitCode = report.ok ? 0 : 1;
