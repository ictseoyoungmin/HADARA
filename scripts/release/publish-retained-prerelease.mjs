import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// This is a request-driven GitHub Actions operator, not a replacement for the
// interactive manual publisher. It never builds or repacks a release artifact.
const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const REPOSITORY = 'ictseoyoungmin/HADARA';
const REGISTRY = 'https://registry.npmjs.org/';
const WORKFLOW = '.github/workflows/s7-candidate.yml';
const SHA = /^sha256:[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40}$/;
const VERSION = /^0\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)-(?:alpha|rc)\.(?:0|[1-9]\d*)$/;
const REQUEST_PATH = /^tasks\/(T-\d+)-[a-z0-9-]+\/release-request\.json$/;
const digest = bytes => `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const check = (condition, code) => { if (!condition) throw new Error(code); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const exactKeys = (value, names) => object(value) && same(Object.keys(value).sort(), [...names].sort());
const positive = value => Number.isSafeInteger(value) && value > 0;
const safeCode = error => /^[A-Z][A-Z0-9_]{2,100}$/.test(error?.message) ? error.message : 'RELEASE_OPERATION_FAILED';

function owners() {
  return { ...require('../../src/core/schema.ts'), ...require('../../tools/dev-surface/release-input.ts'),
    ...require('../../src/services/validation-subject.ts'), ...require('../../src/evidence/validation-attempt.ts'),
    ...require('../../tools/dev-surface/package-artifact-content.cjs') };
}

/** The committed request is the explicit, reviewable publication approval. */
export function validateReleaseRequest(request, relativePath) {
  const match = REQUEST_PATH.exec(relativePath ?? '');
  check(match && exactKeys(request, ['schemaVersion', 'taskId', 'approved', 'approval', 'qualification', 'source', 'package', 'targets', 'expectedDistTags', 'notes']), 'INVALID_RELEASE_REQUEST');
  check(request.schemaVersion === 'hadara.releaseRequest.v1' && request.approved === true && request.taskId === match[1], 'INVALID_RELEASE_APPROVAL');
  check(exactKeys(request.approval, ['actor', 'reason']) && typeof request.approval.actor === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(request.approval.actor)
    && typeof request.approval.reason === 'string' && request.approval.reason.trim().length > 0 && request.approval.reason.length <= 500, 'INVALID_RELEASE_APPROVER');
  const q = request.qualification;
  check(exactKeys(q, ['runId', 'runAttempt', 'artifactId', 'workflowPath', 'artifactName'])
    && [q.runId, q.runAttempt, q.artifactId].every(positive) && q.workflowPath === WORKFLOW && q.artifactName === 's7-candidate', 'INVALID_QUALIFICATION_REQUEST');
  check(exactKeys(request.source, ['commit', 'manifestHash', 'releaseInputHash']) && COMMIT.test(request.source.commit)
    && SHA.test(request.source.manifestHash) && SHA.test(request.source.releaseInputHash), 'INVALID_SOURCE_REQUEST');
  const p = request.package;
  check(exactKeys(p, ['name', 'version', 'tarball', 'checksum', 'manifest', 'candidateManifest']) && p.name === 'hadara' && VERSION.test(p.version), 'INVALID_PRERELEASE_PACKAGE');
  const expectedNames = { tarball: `hadara-${p.version}.tgz`, checksum: `hadara-${p.version}.tgz.sha256`,
    manifest: `hadara-${p.version}.tgz.manifest.json`, candidateManifest: 'candidate-manifest.json' };
  for (const [kind, name] of Object.entries(expectedNames)) {
    check(exactKeys(p[kind], ['name', 'sha256', 'byteLength']) && p[kind].name === name && SHA.test(p[kind].sha256) && positive(p[kind].byteLength), 'INVALID_RETAINED_ASSET_REQUEST');
  }
  check(exactKeys(request.targets, ['npm', 'github']) && exactKeys(request.targets.npm, ['registry', 'distTag'])
    && request.targets.npm.registry === REGISTRY && request.targets.npm.distTag === 'next'
    && exactKeys(request.targets.github, ['repository', 'tagName', 'prerelease', 'draftOnNpmAuthFailure'])
    && request.targets.github.repository === REPOSITORY && request.targets.github.tagName === `v${p.version}`
    && request.targets.github.prerelease === true && request.targets.github.draftOnNpmAuthFailure === true, 'INVALID_RELEASE_TARGET');
  check(exactKeys(request.expectedDistTags, ['latest', 'next'])
    && typeof request.expectedDistTags.latest === 'string' && /^\d+\.\d+\.\d+$/.test(request.expectedDistTags.latest)
    && typeof request.expectedDistTags.next === 'string' && request.expectedDistTags.next.length > 0, 'INVALID_DIST_TAG_EXPECTATION');
  check(exactKeys(request.notes, ['path', 'sha256']) && request.notes.path === `${path.posix.dirname(relativePath)}/RELEASE_NOTES.md`
    && SHA.test(request.notes.sha256), 'INVALID_RELEASE_NOTES_REQUEST');
  return request;
}

export function validateQualificationRun(request, run, jobs, artifact) {
  check(run.id === request.qualification.runId && run.run_attempt === request.qualification.runAttempt
    && run.repository?.full_name === REPOSITORY && run.head_repository?.full_name === REPOSITORY
    && run.event === 'push' && run.head_branch === 'main' && run.path === WORKFLOW
    && run.head_sha === request.source.commit && run.status === 'completed' && run.conclusion === 'success', 'QUALIFICATION_RUN_NOT_ACCEPTED');
  const names = ['package', 'Installed candidate (ubuntu-latest)', 'Installed candidate (windows-latest)'];
  check(Array.isArray(jobs) && jobs.length === names.length && names.every(name => jobs.filter(job => job.name === name
    && job.status === 'completed' && job.conclusion === 'success' && job.run_id === run.id && job.run_attempt === run.run_attempt).length === 1), 'QUALIFICATION_JOBS_NOT_ACCEPTED');
  check(artifact?.id === request.qualification.artifactId && artifact.name === 's7-candidate' && artifact.expired === false
    && positive(artifact.size_in_bytes) && artifact.size_in_bytes <= 64 * 1024 * 1024
    && artifact.workflow_run?.id === run.id && artifact.workflow_run?.head_sha === run.head_sha, 'QUALIFICATION_ARTIFACT_NOT_ACCEPTED');
}

export function validateRetainedArtifact(request, artifactDirectory, assertSchema) {
  const read = identity => {
    const file = path.join(artifactDirectory, identity.name);
    check(fs.lstatSync(file).isFile(), 'RETAINED_ASSET_NOT_REGULAR');
    const bytes = fs.readFileSync(file);
    check(bytes.length === identity.byteLength && digest(bytes) === identity.sha256, 'RETAINED_ASSET_IDENTITY_MISMATCH');
    return { ...identity, bytes };
  };
  const assets = ['tarball', 'checksum', 'manifest'].map(kind => read(request.package[kind]));
  const candidate = JSON.parse(read(request.package.candidateManifest).bytes.toString('utf8'));
  const manifest = JSON.parse(assets[2].bytes.toString('utf8'));
  const report = json(path.join(artifactDirectory, 'artifact-report.json'));
  assertSchema('hadara.releaseArtifact.v1', report);
  assertSchema('hadara.releaseArtifact.manifest.v1', manifest);
  check(report.ok === true && report.package.name === 'hadara' && report.package.version === request.package.version && report.package.private === false
    && report.source?.gitCommit === request.source.commit && report.source.releaseInputHash === request.source.releaseInputHash
    && report.packageContents.verified === true && report.packageContents.forbiddenMatches.length === 0, 'ARTIFACT_OWNER_REPORT_MISMATCH');
  check(['sourceBuildExecuted', 'builtCliVersionVerified', 'stagingCreated', 'npmPackExecuted', 'checksumGenerated', 'manifestGenerated', 'packageContentsVerified']
    .every(key => report.execution[key] === true) && ['publishExecuted', 'githubReleaseCreated', 'dockerImageBuilt'].every(key => report.execution[key] === false), 'ARTIFACT_EXECUTION_MISMATCH');
  for (const asset of assets) check(report.artifacts.filter(item => item.fileName === asset.name && item.hash === asset.sha256 && item.byteLength === asset.byteLength).length === 1, 'ARTIFACT_OWNER_ASSET_MISMATCH');
  check(assets[1].bytes.toString('utf8') === `${assets[0].sha256.slice(7)}  ${assets[0].name}\n`, 'RETAINED_CHECKSUM_MISMATCH');
  check(manifest.package.name === 'hadara' && manifest.package.version === request.package.version && manifest.package.private === false
    && manifest.tarball.fileName === assets[0].name && manifest.tarball.hash === assets[0].sha256
    && manifest.files.length === report.packageContents.fileCount && new Set(manifest.files.map(file => file.path)).size === manifest.files.length, 'RETAINED_MANIFEST_MISMATCH');
  check(candidate.schemaVersion === 'hadara.s7.installed-candidate.v1' && candidate.packageName === 'hadara'
    && candidate.packageVersion === request.package.version && candidate.artifact?.name === request.package.tarball.name
    && candidate.artifact.sha256 === request.package.tarball.sha256 && candidate.artifact.byteLength === request.package.tarball.byteLength
    && candidate.sourceSubject?.state === 'available' && candidate.sourceSubject.policy === 'hadara.validation.git-inputs.v2'
    && candidate.sourceSubject.headCommit === request.source.commit && candidate.sourceSubject.manifestHash === request.source.manifestHash
    && SHA.test(candidate.cliSha256), 'CANDIDATE_MANIFEST_MISMATCH');
  return { assets, candidate, manifest, report };
}

function command(binary, args, cwd = ROOT) {
  const result = spawnSync(binary, args, { cwd, env: process.env, encoding: 'utf8', timeout: 180000, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  return { ...result, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}
function git(args) {
  const result = command('git', args);
  check(result.status === 0, 'GIT_IDENTITY_CHECK_FAILED');
  return result.stdout.trim();
}
function committedBytes(relative) {
  const bytes = fs.readFileSync(path.join(ROOT, relative));
  const committed = command('git', ['show', `HEAD:${relative}`]);
  check(fs.lstatSync(path.join(ROOT, relative)).isFile() && committed.status === 0 && Buffer.from(committed.stdout).equals(bytes), 'REQUEST_NOT_COMMITTED');
  return bytes;
}
function requestContext() {
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === REPOSITORY
    && process.env.GITHUB_REF === 'refs/heads/main' && ['push', 'workflow_dispatch'].includes(process.env.GITHUB_EVENT_NAME), 'PUBLICATION_REQUIRES_MAIN_ACTIONS_REQUEST');
  const event = json(process.env.GITHUB_EVENT_PATH);
  let requestPath = process.env.RELEASE_REQUEST_PATH;
  if (process.env.GITHUB_EVENT_NAME === 'push') {
    check(COMMIT.test(event.before) && !/^0+$/.test(event.before) && event.after === process.env.GITHUB_SHA, 'INVALID_REQUEST_PUSH');
    const changed = git(['diff', '--name-only', '--diff-filter=AM', event.before, event.after, '--', 'tasks/']).split('\n').filter(file => REQUEST_PATH.test(file));
    check(changed.length === 1, 'EXACTLY_ONE_RELEASE_REQUEST_REQUIRED');
    [requestPath] = changed;
  }
  check(REQUEST_PATH.test(requestPath ?? ''), 'INVALID_REQUEST_PATH');
  const bytes = committedBytes(requestPath);
  const request = validateReleaseRequest(JSON.parse(bytes.toString('utf8')), requestPath);
  const notes = committedBytes(request.notes.path);
  check(digest(notes) === request.notes.sha256, 'RELEASE_NOTES_IDENTITY_MISMATCH');
  const operatorCommit = git(['rev-parse', 'HEAD']);
  check(operatorCommit === process.env.GITHUB_SHA && command('git', ['merge-base', '--is-ancestor', request.source.commit, operatorCommit]).status === 0, 'ARTIFACT_SOURCE_NOT_MAIN_ANCESTOR');
  const sourceOwners = owners();
  const subject = sourceOwners.captureValidationSubject(ROOT, { policy: sourceOwners.VALIDATION_OPERATIONAL_SOURCE_POLICY });
  check(subject.state === 'available' && subject.manifestHash === request.source.manifestHash
    && sourceOwners.computeReleaseInputHash(ROOT) === request.source.releaseInputHash, 'OPERATOR_SOURCE_IDENTITY_MISMATCH');
  check(json(path.join(ROOT, 'package.json')).version === request.package.version, 'OPERATOR_PACKAGE_VERSION_MISMATCH');
  return { request, requestPath, requestSha256: digest(bytes), notes: notes.toString('utf8'), operatorCommit };
}

// Only GitHub API requests receive the workflow token. Registry metadata and
// tarballs are fetched publicly; redirects never receive a manually copied token.
export function clients(token, requestFetch = fetch) {
  const fetchBody = async (url, options = {}, binary = false, optional = false) => {
    let response;
    try { response = await requestFetch(url, { ...options, signal: AbortSignal.timeout(60000) }); }
    catch { throw new Error('REMOTE_REQUEST_FAILED'); }
    if (optional && response.status === 404) return null;
    check(response.ok, `REMOTE_HTTP_${response.status}`);
    const limit = (binary ? 64 : 32) * 1024 * 1024;
    const chunks = []; let length = 0;
    for await (const chunk of response.body) {
      length += chunk.length;
      check(length <= limit, 'REMOTE_RESPONSE_TOO_LARGE');
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    return binary ? bytes : JSON.parse(bytes.toString('utf8'));
  };
  const github = (route, method = 'GET', body, binary = false) => {
    check(route.startsWith(`/repos/${REPOSITORY}/`), 'INVALID_GITHUB_API_ROUTE');
    // Actions ZIP redirects use JSON negotiation; release asset bytes require octet-stream.
    const accept = method === 'GET' && binary && route.startsWith(`/repos/${REPOSITORY}/releases/assets/`)
      ? 'application/octet-stream' : 'application/vnd.github+json';
    return fetchBody(`https://api.github.com${route}`, { method, headers: { Authorization: `Bearer ${token}`,
      Accept: accept, 'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }, binary, method === 'GET');
  };
  return {
    github,
    upload: (releaseId, asset) => fetchBody(`https://uploads.github.com/repos/${REPOSITORY}/releases/${releaseId}/assets?name=${encodeURIComponent(asset.name)}`,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/octet-stream' }, body: asset.bytes }),
    registry: suffix => fetchBody(`${REGISTRY}${suffix}`, {}, false, true),
    tarball: url => {
      check(url.startsWith(`${REGISTRY}hadara/-/hadara-`) && !new URL(url).search && !new URL(url).hash, 'UNEXPECTED_PUBLIC_TARBALL_URL');
      return fetchBody(url, {}, true);
    }
  };
}

/** Read only the five approved regular files; never extract archive paths. */
export function extractRetainedArchive(bytes, destination, request) {
  const names = ['artifact-report.json', ...['tarball', 'checksum', 'manifest', 'candidateManifest'].map(kind => request.package[kind].name)];
  const program = String.raw`
import io, json, os, stat, sys, zipfile
data = sys.stdin.buffer.read(64 * 1024 * 1024 + 1)
assert len(data) <= 64 * 1024 * 1024
archive = zipfile.ZipFile(io.BytesIO(data))
entries = archive.infolist()
expected = json.loads(sys.argv[2])
assert len(entries) == len(expected) and sorted(e.filename for e in entries) == sorted(expected)
assert sum(e.file_size for e in entries) <= 64 * 1024 * 1024
contents = []
for entry in entries:
    assert not entry.is_dir() and stat.S_IFMT(entry.external_attr >> 16) in (0, stat.S_IFREG)
    assert 0 < entry.file_size <= 64 * 1024 * 1024 and entry.flag_bits & 1 == 0
    value = archive.read(entry)
    assert len(value) == entry.file_size
    contents.append((entry.filename, value))
os.mkdir(sys.argv[1])
for name, value in contents:
    with open(os.path.join(sys.argv[1], name), 'xb') as output:
        output.write(value)
`;
  check(Buffer.isBuffer(bytes) && bytes.length <= 64 * 1024 * 1024 && !fs.existsSync(destination), 'INVALID_RETAINED_ARCHIVE_DESTINATION');
  const result = spawnSync('python3', ['-c', program, destination, JSON.stringify(names)], { input: bytes, timeout: 30000, maxBuffer: 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] });
  check(result.status === 0, 'UNSAFE_OR_INVALID_RETAINED_ARCHIVE');
}

async function qualifyRemote(request, client) {
  const base = `/repos/${REPOSITORY}/actions`;
  const [run, jobs, artifact] = await Promise.all([
    client.github(`${base}/runs/${request.qualification.runId}`),
    client.github(`${base}/runs/${request.qualification.runId}/attempts/${request.qualification.runAttempt}/jobs?per_page=100`),
    client.github(`${base}/artifacts/${request.qualification.artifactId}`)
  ]);
  validateQualificationRun(request, run ?? {}, jobs?.jobs, artifact);
}

export async function registryState(request, client, tarball) {
  const [metadata, version] = await Promise.all([client.registry('hadara'), client.registry(`hadara/${request.package.version}`)]);
  const tags = metadata?.['dist-tags'];
  check(object(tags) && tags.latest === request.expectedDistTags.latest && Object.values(tags).every(value => typeof value === 'string'), 'STABLE_LATEST_CHANGED');
  if (!version) {
    check(tags.next === request.expectedDistTags.next, 'NEXT_CHANGED_BEFORE_PUBLICATION');
    return { exists: false, tags };
  }
  const expectedUrl = `${REGISTRY}hadara/-/${request.package.tarball.name}`;
  check(version.name === 'hadara' && version.version === request.package.version && version.dist?.tarball === expectedUrl
    && tags.next === request.package.version, 'EXISTING_NPM_VERSION_OR_TAG_CONFLICT');
  const bytes = await client.tarball(expectedUrl);
  check(bytes.equals(tarball.bytes) && version.dist.integrity === `sha512-${crypto.createHash('sha512').update(bytes).digest('base64')}`
    && version.dist.shasum === crypto.createHash('sha1').update(bytes).digest('hex'), 'PUBLIC_NPM_BYTES_MISMATCH');
  return { exists: true, tags, sha256: digest(bytes), byteLength: bytes.length };
}

async function tagTarget(request, client) {
  const prefix = `/repos/${REPOSITORY}`;
  let ref = await client.github(`${prefix}/git/ref/tags/${request.targets.github.tagName}`);
  if (!ref) return null;
  let target = ref.object;
  for (let depth = 0; target?.type === 'tag' && depth < 5; depth++) target = (await client.github(`${prefix}/git/tags/${target.sha}`))?.object;
  check(target?.type === 'commit' && target.sha === request.source.commit, 'EXISTING_GITHUB_TAG_CONFLICT');
  return target.sha;
}

export async function inspectGithub(context, assets, client) {
  const { request, requestSha256 } = context;
  const target = await tagTarget(request, client);
  const release = await client.github(`/repos/${REPOSITORY}/releases/tags/${request.targets.github.tagName}`);
  if (!release) return { target, release: null, present: [] };
  check(target && release.tag_name === request.targets.github.tagName && release.name === request.targets.github.tagName && release.prerelease === true
    && release.body === `${context.notes.trim()}\n\n<!-- hadara-release-request ${requestSha256} -->\n`, 'EXISTING_GITHUB_RELEASE_CONFLICT');
  const present = await client.github(`/repos/${REPOSITORY}/releases/${release.id}/assets?per_page=100`);
  check(Array.isArray(present) && present.length <= assets.length && new Set(present.map(asset => asset.name)).size === present.length, 'EXISTING_GITHUB_ASSET_CONFLICT');
  for (const remote of present) {
    const expected = assets.find(asset => asset.name === remote.name);
    check(expected && remote.state === 'uploaded' && remote.size === expected.byteLength, 'EXISTING_GITHUB_ASSET_CONFLICT');
    const bytes = await client.github(`/repos/${REPOSITORY}/releases/assets/${remote.id}`, 'GET', undefined, true);
    check(Buffer.isBuffer(bytes) && bytes.equals(expected.bytes), 'EXISTING_GITHUB_ASSET_BYTES_MISMATCH');
  }
  check(release.draft || present.length === assets.length, 'PUBLIC_GITHUB_RELEASE_INCOMPLETE');
  return { target, release, present };
}

export function createOperatorPublication(context, outcome, assets, assertSchema) {
  // Existing remote bytes are reconciliation, not proof this attempt published.
  if (outcome.npm.publishPerformed !== true) return null;
  const { request } = context;
  const report = { schemaVersion: 'hadara.releaseOperatorPublication.v1', generatedAt: new Date().toISOString(),
    package: { name: 'hadara', version: request.package.version, registry: REGISTRY, distTag: 'next', npmMutationPerformed: true,
      observedVersion: request.package.version, distTagsBefore: outcome.npm.distTagsBefore, distTagsAfter: outcome.npm.distTagsAfter },
    github: { repository: REPOSITORY, gitRemote: `https://github.com/${REPOSITORY}.git`, mutationPerformed: outcome.github.mutationPerformed,
      draftRequested: true, prerelease: true, assets: assets.map(asset => ({ name: asset.name, sha256: asset.sha256,
        uploaded: outcome.github.uploadedAssets.includes(asset.name) })) },
    lineage: { taskId: request.taskId, artifactSourceCommit: request.source.commit, releaseInputHash: request.source.releaseInputHash,
      operatorCommit: context.operatorCommit, approvalActor: request.approval.actor, approvalReason: request.approval.reason },
    mutationBoundary: { dockerMutationPerformed: false, stableLatestMutationPerformed: false, substituteArtifactUsed: false },
    commands: { npmPublish: ['npm', 'publish', request.package.tarball.name, '--registry', REGISTRY, '--tag', 'next', '--ignore-scripts', '--json'],
      githubRelease: outcome.github.mutationPerformed ? ['GitHub REST', REPOSITORY, request.targets.github.tagName] : null } };
  assertSchema('hadara.releaseOperatorPublication.v1', report);
  return report;
}

export function createPublicVerification(request, outcome, assets, assertSchema, lifecycle = 'pending') {
  check(['published', 'reconciled'].includes(outcome.npm.status) && typeof outcome.npm.publishPerformed === 'boolean'
    && ['published', 'reconciled'].includes(outcome.github.status), 'PUBLIC_VERIFICATION_INCOMPLETE');
  const report = { schemaVersion: 'hadara.releasePublicVerification.v1', verifiedAt: new Date().toISOString(),
    package: { name: 'hadara', version: request.package.version, distTags: outcome.npm.distTagsAfter },
    github: { repository: REPOSITORY, tagName: request.targets.github.tagName, isDraft: false, isPrerelease: true,
      assetCount: assets.length, assets: assets.map(asset => ({ name: asset.name, byteLength: asset.byteLength, sha256: asset.sha256.slice(7) })) },
    mutationBoundary: { npmPublishPerformed: outcome.npm.publishPerformed, githubAssetsUploaded: outcome.github.uploadedAssets.length > 0,
      dockerMutationPerformed: false, stableLatestMutationPerformed: false }, publicLifecycleRecycle: lifecycle };
  assertSchema('hadara.releasePublicVerification.v1', report);
  return report;
}

export async function publishRetained(context, retained, dependencies) {
  const { client, npmPublish, save, assertSchema } = dependencies;
  const { request } = context;
  const { assets } = retained;
  const outcome = { schemaVersion: 'hadara.retainedPrereleaseExecution.v1', ok: false, requestSha256: context.requestSha256,
    taskId: request.taskId, version: request.package.version, source: request.source, qualification: request.qualification,
    assets: assets.map(({ bytes, ...identity }) => identity),
    npm: { status: 'not-attempted', publishAttempted: false, publishPerformed: false },
    github: { status: 'not-attempted', mutationPerformed: false, uploadedAssets: [] }, issues: [] };
  const checkpoint = () => {
    save('publication.json', outcome);
    const operator = createOperatorPublication(context, outcome, assets, assertSchema);
    if (operator) save('operator-publication.json', operator);
  };
  let stage = 'remote-preflight';
  try {
    let npm = await registryState(request, client, assets[0]);
    let github = await inspectGithub(context, assets, client);
    outcome.npm.distTagsBefore = npm.tags;
    if (npm.exists) outcome.npm.status = 'reconciled';
    else {
      stage = 'npm-publish';
      outcome.npm.publishAttempted = true;
      checkpoint();
      const execution = await npmPublish();
      outcome.npm.execution = { exitCode: execution.status, stdoutSha256: digest(execution.stdout), stderrSha256: digest(execution.stderr),
        stdoutByteLength: Buffer.byteLength(execution.stdout), stderrByteLength: Buffer.byteLength(execution.stderr) };
      outcome.npm.status = 'unconfirmed';
      outcome.npm.publishPerformed = null;
      checkpoint(); // Process completion and the public mutation outcome differ.
      npm = await registryState(request, client, assets[0]);
      if (execution.status === 0) {
        check(npm.exists, 'PUBLISHED_NPM_VERSION_NOT_OBSERVED');
        outcome.npm.status = 'published';
        outcome.npm.publishPerformed = true;
      } else if (npm.exists) throw new Error('NPM_MUTATION_OUTCOME_UNCONFIRMED');
      else {
        // Authentication refusal may leave a reviewable draft. Other errors stop
        // before any GitHub mutation; neither outcome is an npm success report.
        const output = `${execution.stdout}\n${execution.stderr}`;
        const authRefusal = /\b(?:E401|E403|EOTP|ENEEDAUTH)\b/.test(output);
        outcome.npm.status = authRefusal ? 'blocked' : 'failed';
        if (authRefusal) outcome.npm.publishPerformed = false;
        check(authRefusal, 'NPM_PUBLICATION_FAILED');
        outcome.issues.push({ stage, code: 'NPM_AUTHENTICATION_BLOCKED' });
      }
    }
    outcome.npm.distTagsAfter = npm.tags;
    if (npm.exists) outcome.npm.publicTarball = { sha256: npm.sha256, byteLength: npm.byteLength };
    checkpoint(); // Preserve genuine npm publication before the secondary target.

    stage = 'github-prerelease';
    if (!github.target) {
      await client.github(`/repos/${REPOSITORY}/git/refs`, 'POST', { ref: `refs/tags/${request.targets.github.tagName}`, sha: request.source.commit });
      outcome.github.mutationPerformed = true;
      checkpoint();
    }
    if (!github.release) {
      const body = `${context.notes.trim()}\n\n<!-- hadara-release-request ${context.requestSha256} -->\n`;
      github.release = await client.github(`/repos/${REPOSITORY}/releases`, 'POST', { tag_name: request.targets.github.tagName,
        target_commitish: request.source.commit, name: request.targets.github.tagName, body, draft: true, prerelease: true, make_latest: 'false' });
      outcome.github.mutationPerformed = true;
      checkpoint();
    }
    for (const asset of assets.filter(asset => !github.present.some(present => present.name === asset.name))) {
      await client.upload(github.release.id, asset);
      outcome.github.mutationPerformed = true;
      outcome.github.uploadedAssets.push(asset.name);
      checkpoint();
    }
    github = await inspectGithub(context, assets, client);
    check(github.present.length === assets.length, 'GITHUB_UPLOAD_INCOMPLETE');
    if (npm.exists && github.release.draft) {
      npm = await registryState(request, client, assets[0]);
      check(npm.exists, 'PUBLIC_NPM_VERSION_DISAPPEARED');
      outcome.npm.distTagsAfter = npm.tags;
      await client.github(`/repos/${REPOSITORY}/releases/${github.release.id}`, 'PATCH', { draft: false, prerelease: true, make_latest: 'false' });
      outcome.github.mutationPerformed = true;
      checkpoint();
    }
    github = await inspectGithub(context, assets, client);
    outcome.github.status = github.release.draft ? 'draft' : outcome.github.mutationPerformed ? 'published' : 'reconciled';
    outcome.github.releaseId = github.release.id;
    outcome.github.tagName = request.targets.github.tagName;
    outcome.ok = npm.exists && github.release.draft === false;
    if (outcome.ok) save('public-verification.json', createPublicVerification(request, outcome, assets, assertSchema));
  } catch (error) {
    if (stage === 'github-prerelease') outcome.github.status = 'failed';
    outcome.issues.push({ stage, code: safeCode(error) });
  } finally { checkpoint(); }
  return outcome;
}

export function verifyPublicConsumer(request, report, content, assertSchema) {
  assertSchema('hadara.packageRecycle.v1', report);
  assertSchema('hadara.publicLifecycleAcceptance.v1', report.terminalLifecycle);
  const info = report.package;
  check(report.ok === true && report.mode === 'execute' && report.readOnly === false && info.source === 'registry'
    && info.name === 'hadara' && info.expectedVersion === request.package.version && info.observedVersion === request.package.version && info.installedVersion === request.package.version
    && info.registryUrl === REGISTRY && info.registryTarballUrl === `${REGISTRY}hadara/-/${request.package.tarball.name}`
    && /^sha512-[A-Za-z0-9+/]{86}==$/.test(info.registryIntegrity) && /^[a-f0-9]{40}$/.test(info.registryShasum)
    && info.tarballSha256 === request.package.tarball.sha256 && info.tarballByteLength === request.package.tarball.byteLength
    && info.installedOriginVerified === true && info.installedContentVerified === true && info.installedContentDigest === content.digest && info.installedFileCount === content.files
    && report.terminalLifecycle.ok === true && report.terminalLifecycle.packageVersion === request.package.version
    && report.terminalLifecycle.issues.length === 0 && Object.values(report.terminalLifecycle.assertions).every(value => value === true), 'PUBLIC_CONSUMER_IDENTITY_OR_LIFECYCLE_FAILED');
  check(['registryIdentityExecuted', 'npmViewExecuted', 'npmDistTagExecuted', 'npmPackExecuted', 'packageInstallExecuted', 'installedVersionExecuted',
    'commandSurfaceExecuted', 'lifecycleHelpExecuted', 'initExecuted', 'taskStatusExecuted', 'terminalLifecycleExecuted', 'contextSmokeExecuted'].every(key => report.execution[key] === true)
    && report.execution.releaseMutationExecuted === false && report.execution.publishExecuted === false, 'PUBLIC_CONSUMER_EXECUTION_INCOMPLETE');
  const lifecycle = report.terminalLifecycle;
  const native = lifecycle.native;
  check(lifecycle.storageBackend === 'sqlite' && lifecycle.idempotencyScope === 'revision-and-proof'
    && lifecycle.validation?.executed === true && lifecycle.validation.executions === 1
    && lifecycle.validation.retryCommandExecuted === false && lifecycle.validation.retryReceiptMatches === true
    && positive(native?.initialRevision) && native.finalRevision === native.initialRevision
    && typeof native.initialProofId === 'string' && native.initialProofId.length > 0 && native.finalProofId === native.initialProofId
    && native.initialProofCount === 1 && native.finalProofCount === 1 && native.namedCloseRetryMatches === true
    && native.namedCloseRetryWrites === false && native.noCapsuleFiles === true, 'PUBLIC_SQLITE_LIFECYCLE_INCOMPLETE');
}

async function main() {
  const [mode, ...args] = process.argv.slice(2);
  check(['prepare', 'publish', 'verify-consumer'].includes(mode) && args.length % 2 === 0, 'INVALID_OPERATOR_ARGUMENTS');
  const options = {};
  for (let index = 0; index < args.length; index += 2) {
    check(['--artifact-dir', '--output-dir'].includes(args[index]) && !options[args[index]], 'INVALID_OPERATOR_ARGUMENTS');
    options[args[index]] = path.resolve(args[index + 1]);
  }
  const outsideSource = directory => directory && path.relative(ROOT, directory).split(path.sep)[0] === '..';
  check(outsideSource(options['--output-dir']) && outsideSource(options['--artifact-dir']), 'OPERATOR_DIRECTORIES_MUST_BE_OUTSIDE_SOURCE');
  const output = options['--output-dir'];
  fs.mkdirSync(output, { recursive: true });
  const save = (name, value) => fs.writeFileSync(path.join(output, name), `${JSON.stringify(value, null, 2)}\n`);
  try {
    const context = requestContext();
    check(process.env.GITHUB_TOKEN, 'GITHUB_AUTHENTICATION_UNAVAILABLE');
    const client = clients(process.env.GITHUB_TOKEN);
    await qualifyRemote(context.request, client);
    save('request-validation.json', { ok: true, requestSha256: context.requestSha256, source: context.request.source,
      qualification: context.request.qualification, version: context.request.package.version, operatorCommit: context.operatorCommit });
    if (mode === 'prepare') {
      const bytes = await client.github(`/repos/${REPOSITORY}/actions/artifacts/${context.request.qualification.artifactId}/zip`, 'GET', undefined, true);
      extractRetainedArchive(bytes, options['--artifact-dir'], context.request);
      validateRetainedArtifact(context.request, options['--artifact-dir'], owners().assertSchema);
      check(process.env.GITHUB_OUTPUT, 'ACTIONS_OUTPUT_UNAVAILABLE');
      fs.appendFileSync(process.env.GITHUB_OUTPUT, `run_id=${context.request.qualification.runId}\nartifact_id=${context.request.qualification.artifactId}\nversion=${context.request.package.version}\n`);
      return;
    }
    check(options['--artifact-dir'], 'RETAINED_ARTIFACT_REQUIRED');
    const sourceOwners = owners();
    const retained = validateRetainedArtifact(context.request, options['--artifact-dir'], sourceOwners.assertSchema);
    const installPrefix = path.join(path.dirname(output), 'hadara-publication-installed');
    if (mode === 'publish') {
      check(!fs.existsSync(installPrefix), 'INSTALL_PREFIX_MUST_BE_NEW');
      const installed = command('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--prefix', installPrefix,
        path.join(options['--artifact-dir'], context.request.package.tarball.name)]);
      check(installed.status === 0, 'RETAINED_PACKAGE_INSTALL_FAILED');
    }
    const packageRoot = path.join(installPrefix, 'node_modules/hadara');
    const content = sourceOwners.verifyInstalledPackageContents(retained.assets[0].bytes, packageRoot);
    const metadata = json(path.join(packageRoot, 'package.json'));
    check(metadata.name === 'hadara' && metadata.version === context.request.package.version && metadata.private === false
      && metadata.repository?.url === `git+https://github.com/${REPOSITORY}.git` && content.files === retained.manifest.files.length
      && digest(fs.readFileSync(path.join(packageRoot, 'dist/cli/main.js'))) === retained.candidate.cliSha256, 'RETAINED_INSTALLED_IDENTITY_MISMATCH');
    for (const file of retained.manifest.files) {
      check(typeof file.path === 'string' && !file.path.includes('\\') && !file.path.split('/').some(part => !part || part === '.' || part === '..')
        && (['package.json', 'README.md', 'LICENSE'].includes(file.path) || file.path.startsWith('dist/'))
        && fs.statSync(path.join(packageRoot, file.path)).isFile() && fs.statSync(path.join(packageRoot, file.path)).size === file.byteLength, 'RETAINED_MANIFEST_FILE_MISMATCH');
    }
    save('retained-identity.json', { source: context.request.source, artifact: context.request.package.tarball, content, cliSha256: retained.candidate.cliSha256 });
    if (mode === 'publish') {
      const outcome = await publishRetained(context, retained, { client, save, assertSchema: sourceOwners.assertSchema, npmPublish: async () => {
        check(fs.readFileSync(path.join(options['--artifact-dir'], context.request.package.tarball.name)).equals(retained.assets[0].bytes), 'RETAINED_BYTES_CHANGED_BEFORE_PUBLISH');
        return command('npm', ['publish', path.join(options['--artifact-dir'], context.request.package.tarball.name), '--registry', REGISTRY, '--tag', 'next', '--ignore-scripts', '--json']);
      } });
      process.stdout.write(`${JSON.stringify(outcome, null, 2)}\n`);
      if (!outcome.ok) process.exitCode = 1;
    } else {
      const outcome = json(path.join(output, 'publication.json'));
      check(outcome.ok && outcome.requestSha256 === context.requestSha256, 'PUBLICATION_REPORT_MISMATCH');
      verifyPublicConsumer(context.request, json(path.join(output, 'public-recycle.json')), content, sourceOwners.assertSchema);
      const npm = await registryState(context.request, client, retained.assets[0]);
      const github = await inspectGithub(context, retained.assets, client);
      check(npm.exists && github.release?.draft === false && github.present.length === retained.assets.length, 'PUBLIC_TARGETS_NO_LONGER_MATCH');
      outcome.npm.distTagsAfter = npm.tags;
      save('public-verification.json', createPublicVerification(context.request, outcome, retained.assets, sourceOwners.assertSchema, 'passed'));
    }
  } catch (error) {
    const report = { ok: false, stage: mode, code: safeCode(error) };
    save(`${mode}-failure.json`, report);
    process.stdout.write(`${JSON.stringify(report)}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { process.stdout.write(`${JSON.stringify({ ok: false, code: safeCode(error) })}\n`); process.exitCode = 1; });
}
