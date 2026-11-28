import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertSchema } from '../../src/core/schema';
import {
  clients, createOperatorPublication, createPublicVerification, extractRetainedArchive, publishRetained, validateQualificationRun,
  validateReleaseRequest, validateRetainedArtifact, verifyPublicConsumer
} from '../../scripts/release/publish-retained-prerelease.mjs';

const roots: string[] = [];
const sha = (bytes: Buffer | string) => `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
const hash = `sha256:${'a'.repeat(64)}`;
const commit = 'b'.repeat(40);
const repository = 'ictseoyoungmin/HADARA';
const requestPath = 'tasks/T-0809-publish-qualified-prerelease/release-request.json';
const temporary = () => { const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-release-operator-test-')); roots.push(directory); return directory; };
afterEach(() => { for (const directory of roots.splice(0)) fs.rmSync(directory, { recursive: true, force: true }); });

function fixture() {
  const version = '0.6.0-alpha.2';
  const asset = (name: string, bytes: Buffer | string) => ({ name, bytes: Buffer.from(bytes), sha256: sha(bytes), byteLength: Buffer.byteLength(bytes) });
  const tarball = asset(`hadara-${version}.tgz`, 'retained tarball fixture bytes');
  const checksum = asset(`${tarball.name}.sha256`, `${tarball.sha256.slice(7)}  ${tarball.name}\n`);
  const manifestBody = { schemaVersion: 'hadara.releaseArtifact.manifest.v1', package: { name: 'hadara', version, private: false },
    tarball: { fileName: tarball.name, hash: tarball.sha256 }, files: ['package.json', 'README.md', 'LICENSE', 'dist/cli/main.js'].map(file => ({ path: file, byteLength: 12 })),
    releaseMutationExecuted: false, publishExecuted: false, githubReleaseCreated: false };
  const manifest = asset(`${tarball.name}.manifest.json`, JSON.stringify(manifestBody));
  const candidateBody = { schemaVersion: 'hadara.s7.installed-candidate.v1', packageName: 'hadara', packageVersion: version,
    artifact: { name: tarball.name, sha256: tarball.sha256, byteLength: tarball.byteLength },
    sourceSubject: { state: 'available', policy: 'hadara.validation.git-inputs.v2', headCommit: commit, manifestHash: hash }, cliSha256: hash };
  const candidate = asset('candidate-manifest.json', JSON.stringify(candidateBody));
  const identity = ({ bytes, ...rest }: typeof tarball) => rest;
  const request = { schemaVersion: 'hadara.releaseRequest.v1', approved: true, taskId: 'T-0809', approval: { actor: 'ictseoyoungmin', reason: 'Publish the qualified exact prerelease.' },
    qualification: { runId: 123, runAttempt: 1, artifactId: 456, workflowPath: '.github/workflows/s7-candidate.yml', artifactName: 's7-candidate' },
    source: { commit, manifestHash: hash, releaseInputHash: hash }, package: { name: 'hadara', version,
      tarball: identity(tarball), checksum: identity(checksum), manifest: identity(manifest), candidateManifest: identity(candidate) },
    targets: { npm: { registry: 'https://registry.npmjs.org/', distTag: 'next' },
      github: { repository, tagName: `v${version}`, prerelease: true, draftOnNpmAuthFailure: true } },
    expectedDistTags: { latest: '0.4.6', next: '0.5.0-rc.6' }, notes: { path: requestPath.replace('release-request.json', 'RELEASE_NOTES.md'), sha256: sha('Reviewed public notes.') } };
  const assets = [tarball, checksum, manifest];
  const context = { request, requestSha256: sha(JSON.stringify(request)), notes: 'Reviewed notes with literal `$(not-a-command)`.', operatorCommit: 'c'.repeat(40) };
  const owner = { schemaVersion: 'hadara.releaseArtifact.v1', command: 'release.artifact', ok: true, mode: 'execute',
    execution: { sourceBuildExecuted: true, builtCliVersionVerified: true, stagingCreated: true, npmPackExecuted: true,
      checksumGenerated: true, manifestGenerated: true, packageContentsVerified: true, publishExecuted: false, githubReleaseCreated: false, dockerImageBuilt: false },
    source: { gitCommit: commit, releaseInputHash: hash, pathRedacted: true },
    output: { kind: 'explicit', displayPath: '<redacted>', pathRedacted: true, retention: 'explicit-output' },
    package: { name: 'hadara', version, private: false, filesWhitelistApplied: true },
    artifacts: assets.map((item, index) => ({ kind: ['tarball', 'checksum', 'manifest'][index], fileName: item.name,
      hash: item.sha256, byteLength: item.byteLength, visibility: 'local', pathRedacted: true, rawContentIncluded: false })),
    packageContents: { verified: true, fileCount: 4, allowedRoots: ['dist/', 'package.json', 'README.md', 'LICENSE'], requiredFiles: ['package.json', 'README.md', 'LICENSE', 'dist/cli/main.js'], forbiddenMatches: [] },
    privacy: { rawLogsIncluded: false, packageContentsIncluded: false, privatePathsIncluded: false, environmentSecretsIncluded: false, privateStorePathsIncluded: false }, issues: [] };
  return { request, context, assets, candidate, owner, retained: { assets } };
}

function remote(f = fixture()) {
  const state = { exists: false, tags: { ...f.request.expectedDistTags }, target: null as string | null, release: null as any,
    assets: [] as any[], uploaded: new Map<number, Buffer>(), mutations: [] as string[], publishCalls: 0, publishFailure: null as string | null,
    uploadFailureAt: null as number | null, nextAsset: 1, npmBytes: f.assets[0].bytes };
  const reports = new Map<string, any>();
  const save = (name: string, report: any) => reports.set(name, structuredClone(report));
  const client = {
    registry: async (suffix: string) => suffix === 'hadara' ? { 'dist-tags': { ...state.tags } } : !state.exists ? null : {
      name: 'hadara', version: f.request.package.version, dist: { tarball: `https://registry.npmjs.org/hadara/-/${f.assets[0].name}`,
        integrity: `sha512-${crypto.createHash('sha512').update(state.npmBytes).digest('base64')}`,
        shasum: crypto.createHash('sha1').update(state.npmBytes).digest('hex') } },
    tarball: async () => state.npmBytes,
    github: async (route: string, method = 'GET', body?: any) => {
      if (method !== 'GET') state.mutations.push(`${method} ${route}`);
      if (route.includes('/git/ref/tags/')) return state.target ? { object: { type: 'commit', sha: state.target } } : null;
      if (route.endsWith('/git/refs') && method === 'POST') { state.target = body.sha; return {}; }
      if (route.includes('/releases/tags/')) return state.release;
      if (route.endsWith('/releases') && method === 'POST') { state.release = { ...body, id: 100 }; return state.release; }
      if (route.endsWith('/releases/100') && method === 'PATCH') { Object.assign(state.release, body); return state.release; }
      if (route.endsWith('/releases/100/assets?per_page=100')) return state.assets;
      const assetId = route.match(/\/releases\/assets\/(\d+)$/)?.[1];
      if (assetId) return state.uploaded.get(Number(assetId));
      throw new Error('UNEXPECTED_TEST_ROUTE');
    },
    upload: async (_releaseId: number, asset: any) => {
      if (state.uploadFailureAt === state.nextAsset) throw new Error('UPLOAD_INTERRUPTED');
      state.mutations.push(`UPLOAD ${asset.name}`);
      const metadata = { id: state.nextAsset++, name: asset.name, size: asset.byteLength, state: 'uploaded' };
      state.assets.push(metadata); state.uploaded.set(metadata.id, asset.bytes); return metadata;
    }
  };
  const npmPublish = async () => {
    state.publishCalls++;
    if (state.publishFailure) return { status: 1, stdout: '', stderr: `npm error ${state.publishFailure}\nprivate /home/operator/ npm_secret_never_report` };
    state.exists = true; state.tags.next = f.request.package.version;
    return { status: 0, stdout: '{"published":true}', stderr: '' };
  };
  return { state, reports, client, dependencies: { client, npmPublish, save, assertSchema } };
}

describe('publication HTTP transport', () => {
  it.each([
    { name: 'Actions artifact ZIP', route: `/repos/${repository}/actions/artifacts/456/zip`, binary: true, accept: 'application/vnd.github+json' },
    { name: 'release asset bytes', route: `/repos/${repository}/releases/assets/789`, binary: true, accept: 'application/octet-stream' },
    { name: 'JSON API metadata', route: `/repos/${repository}/actions/runs/123`, binary: false, accept: 'application/vnd.github+json' }
  ])('negotiates $name and preserves the response representation', async ({ route, binary, accept }) => {
    const metadata = { id: 123, status: 'completed' };
    const bytes = binary ? Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0x80, 0xc3, 0x28]) : Buffer.from(JSON.stringify(metadata));
    const requestFetch = vi.fn(async (_url: string, options: RequestInit = {}) => {
      if (new Headers(options.headers).get('Accept') !== accept) {
        return new Response('{"message":"Unsupported Media Type"}', { status: 415 });
      }
      return new Response(new Uint8Array(bytes), { status: 200 });
    });
    const client = clients('test-token', requestFetch);
    const result = await client.github(route, 'GET', undefined, binary);
    expect(result).toEqual(binary ? bytes : metadata);
    expect(Buffer.isBuffer(result)).toBe(binary);
    expect(requestFetch).toHaveBeenCalledTimes(1);
    const [url, options] = requestFetch.mock.calls[0];
    expect(url).toBe(`https://api.github.com${route}`);
    expect(options).toMatchObject({ method: 'GET', headers: { Authorization: 'Bearer test-token', Accept: accept,
      'X-GitHub-Api-Version': '2022-11-28' }, signal: expect.any(AbortSignal) });
  });
});

describe('retained prerelease request and provenance', () => {
  it('accepts the explicit prerelease request and only its capsule path', () => {
    expect(validateReleaseRequest(fixture().request, requestPath).package.version).toBe('0.6.0-alpha.2');
    expect(() => validateReleaseRequest(fixture().request, '../release-request.json')).toThrow('INVALID_RELEASE_REQUEST');
  });

  it.each([
    ['approval', (r: any) => { r.approved = false; }],
    ['non-string approver', (r: any) => { r.approval.actor = null; }],
    ['stable channel', (r: any) => { r.targets.npm.distTag = 'latest'; }],
    ['private registry', (r: any) => { r.targets.npm.registry = 'https://registry.example.test/'; }],
    ['foreign repository', (r: any) => { r.targets.github.repository = 'another/repository'; }],
    ['stable version', (r: any) => { r.package.version = '0.6.0'; }],
    ['asset traversal', (r: any) => { r.package.tarball.name = '../hadara.tgz'; }],
    ['notes traversal', (r: any) => { r.notes.path = '../../private.md'; }],
    ['unknown request field', (r: any) => { r.shell = 'arbitrary command'; }]
  ])('rejects %s before publication', (_name, mutate) => {
    const { request } = fixture(); mutate(request);
    expect(() => validateReleaseRequest(request, requestPath)).toThrow();
  });

  it('requires a complete successful same-repository main push and exact artifact', () => {
    const { request } = fixture();
    const run = { id: 123, run_attempt: 1, repository: { full_name: repository }, head_repository: { full_name: repository }, event: 'push',
      head_branch: 'main', path: '.github/workflows/s7-candidate.yml', head_sha: commit, status: 'completed', conclusion: 'success' };
    const jobs = ['package', 'Installed candidate (ubuntu-latest)', 'Installed candidate (windows-latest)'].map(name => ({ name, run_id: 123, run_attempt: 1, status: 'completed', conclusion: 'success' }));
    const artifact = { id: 456, name: 's7-candidate', expired: false, size_in_bytes: 1234, workflow_run: { id: 123, head_sha: commit } };
    expect(() => validateQualificationRun(request, run, jobs, artifact)).not.toThrow();
    for (const change of [ { event: 'pull_request' }, { head_branch: 'feature' }, { head_repository: { full_name: 'fork/HADARA' } },
      { conclusion: 'failure' }, { head_sha: 'e'.repeat(40) }, { run_attempt: 2 } ]) {
      expect(() => validateQualificationRun(request, { ...run, ...change }, jobs, artifact)).toThrow('QUALIFICATION_RUN_NOT_ACCEPTED');
    }
    expect(() => validateQualificationRun(request, run, jobs.slice(1), artifact)).toThrow('QUALIFICATION_JOBS_NOT_ACCEPTED');
    expect(() => validateQualificationRun(request, run, jobs, { ...artifact, expired: true })).toThrow('QUALIFICATION_ARTIFACT_NOT_ACCEPTED');
    expect(() => validateQualificationRun(request, run, jobs, { ...artifact, id: 457 })).toThrow('QUALIFICATION_ARTIFACT_NOT_ACCEPTED');
  });

  it('checks the real owner schemas, checksum, source lineage and all retained hashes', () => {
    const f = fixture(); const directory = temporary();
    for (const item of [...f.assets, f.candidate]) fs.writeFileSync(path.join(directory, item.name), item.bytes);
    fs.writeFileSync(path.join(directory, 'artifact-report.json'), JSON.stringify(f.owner));
    expect(validateRetainedArtifact(f.request, directory, assertSchema).assets).toHaveLength(3);
    const tampered = structuredClone(f.owner); tampered.source.gitCommit = 'd'.repeat(40);
    fs.writeFileSync(path.join(directory, 'artifact-report.json'), JSON.stringify(tampered));
    expect(() => validateRetainedArtifact(f.request, directory, assertSchema)).toThrow('ARTIFACT_OWNER_REPORT_MISMATCH');
    fs.writeFileSync(path.join(directory, 'artifact-report.json'), JSON.stringify(f.owner));
    fs.appendFileSync(path.join(directory, f.assets[0].name), 'tampered');
    expect(() => validateRetainedArtifact(f.request, directory, assertSchema)).toThrow('RETAINED_ASSET_IDENTITY_MISMATCH');
  });

  it.each(['valid', 'traversal', 'duplicate', 'symlink', 'unexpected'])('extracts only the exact regular-file ZIP profile: %s', mutation => {
    const f = fixture(); const parent = temporary(); const destination = path.join(parent, 'extracted');
    const names = ['artifact-report.json', ...[f.assets[0], f.assets[1], f.assets[2], f.candidate].map(item => item.name)];
    const program = `import io,json,sys,zipfile,stat\nb=io.BytesIO()\nnames=json.loads(sys.argv[1])\nmutation=sys.argv[2]\nwith zipfile.ZipFile(b,'w') as z:\n for i,name in enumerate(names):\n  if i==0 and mutation=='traversal': name='../outside'\n  if i==0 and mutation=='unexpected': name='unexpected.json'\n  if i==0 and mutation=='duplicate': name=names[1]\n  e=zipfile.ZipInfo(name)\n  if i==0 and mutation=='symlink': e.create_system=3; e.external_attr=(stat.S_IFLNK | 0o777)<<16\n  z.writestr(e,b'contents')\nsys.stdout.buffer.write(b.getvalue())\n`;
    const zipped = spawnSync('python3', ['-c', program, JSON.stringify(names), mutation]);
    expect(zipped.status).toBe(0);
    if (mutation === 'valid') {
      extractRetainedArchive(zipped.stdout, destination, f.request);
      expect(fs.readdirSync(destination).sort()).toEqual([...names].sort());
      expect(fs.readFileSync(path.join(destination, names[0]), 'utf8')).toBe('contents');
    } else {
      expect(() => extractRetainedArchive(zipped.stdout, destination, f.request)).toThrow('UNSAFE_OR_INVALID_RETAINED_ARCHIVE');
      expect(fs.existsSync(destination)).toBe(false);
    }
    expect(fs.existsSync(path.join(parent, 'outside'))).toBe(false);
  });
});

describe('retained prerelease publication and conservative retries', () => {
  it('publishes the bytes once, checkpoints genuine npm success and verifies all GitHub assets', async () => {
    const f = fixture(); const remoteState = remote(f);
    const outcome = await publishRetained(f.context, f.retained, remoteState.dependencies);
    expect(outcome.ok).toBe(true);
    expect(remoteState.state.publishCalls).toBe(1);
    expect(remoteState.state.tags.latest).toBe('0.4.6');
    expect(remoteState.state.release).toMatchObject({ draft: false, prerelease: true, make_latest: 'false', target_commitish: commit });
    expect(remoteState.state.release.body).toContain('`$(not-a-command)`');
    expect(remoteState.state.assets).toHaveLength(3);
    const operator = remoteState.reports.get('operator-publication.json');
    expect(operator.package.npmMutationPerformed).toBe(true);
    expect(operator.lineage.artifactSourceCommit).toBe(commit);
    expect(() => assertSchema('hadara.releaseOperatorPublication.v1', operator)).not.toThrow();
    const verification = remoteState.reports.get('public-verification.json');
    expect(verification.publicLifecycleRecycle).toBe('pending');
    expect(() => assertSchema('hadara.releasePublicVerification.v1', verification)).not.toThrow();
  });

  it('leaves an exact reviewable draft on npm auth refusal without a false npm publication report', async () => {
    const f = fixture(); const state = remote(f); state.state.publishFailure = 'E403';
    const outcome = await publishRetained(f.context, f.retained, state.dependencies);
    expect(outcome.ok).toBe(false);
    expect(outcome.npm).toMatchObject({ status: 'blocked', publishAttempted: true, publishPerformed: false });
    expect(outcome.github.status).toBe('draft');
    expect(state.state.release.draft).toBe(true);
    expect(state.state.assets).toHaveLength(3);
    expect(state.reports.has('operator-publication.json')).toBe(false);
    expect(state.reports.has('public-verification.json')).toBe(false);
    expect(JSON.stringify([...state.reports])).not.toContain('npm_secret_never_report');
    expect(JSON.stringify([...state.reports])).not.toContain('/home/operator/');
  });

  it('stops non-auth npm failure without secondary mutations', async () => {
    const f = fixture(); const state = remote(f); state.state.publishFailure = 'ETIMEDOUT';
    const outcome = await publishRetained(f.context, f.retained, state.dependencies);
    expect(outcome.ok).toBe(false);
    expect(state.state.mutations).toEqual([]);
    expect(state.reports.has('operator-publication.json')).toBe(false);
  });

  it('reconciles an already complete remote release without another mutation or invented operator success', async () => {
    const f = fixture(); const state = remote(f);
    expect((await publishRetained(f.context, f.retained, state.dependencies)).ok).toBe(true);
    state.state.mutations = []; state.reports.clear();
    const retry = await publishRetained(f.context, f.retained, state.dependencies);
    expect(retry).toMatchObject({ ok: true, npm: { status: 'reconciled', publishPerformed: false }, github: { status: 'reconciled', mutationPerformed: false } });
    expect(state.state.publishCalls).toBe(1);
    expect(state.state.mutations).toEqual([]);
    expect(state.reports.has('operator-publication.json')).toBe(false);
    expect(createOperatorPublication(f.context, retry, f.assets, assertSchema)).toBeNull();
  });

  it('preserves npm success through partial GitHub failure, then uploads only missing assets', async () => {
    const f = fixture(); const state = remote(f); state.state.uploadFailureAt = 2;
    const first = await publishRetained(f.context, f.retained, state.dependencies);
    expect(first.ok).toBe(false);
    expect(state.reports.get('operator-publication.json').package.npmMutationPerformed).toBe(true);
    expect(state.state.assets).toHaveLength(1);
    state.state.uploadFailureAt = null; state.state.mutations = [];
    const retry = await publishRetained(f.context, f.retained, state.dependencies);
    expect(retry.ok).toBe(true);
    expect(state.state.publishCalls).toBe(1);
    expect(state.state.mutations.filter(item => item.startsWith('UPLOAD'))).toHaveLength(2);
    expect(state.state.mutations.some(item => item === `UPLOAD ${f.assets[0].name}`)).toBe(false);
  });

  it('refuses to promote edited draft notes even when their original approval marker remains', async () => {
    const f = fixture(); const state = remote(f); state.state.publishFailure = 'E403';
    await publishRetained(f.context, f.retained, state.dependencies);
    state.state.release.body += '\nUnreviewed release claims.';
    state.state.publishFailure = null; state.state.publishCalls = 0; state.state.mutations = [];
    const retry = await publishRetained(f.context, f.retained, state.dependencies);
    expect(retry.ok).toBe(false);
    expect(retry.issues).toContainEqual({ stage: 'remote-preflight', code: 'EXISTING_GITHUB_RELEASE_CONFLICT' });
    expect(state.state.publishCalls).toBe(0);
    expect(state.state.mutations).toEqual([]);
    expect(state.state.release.draft).toBe(true);
  });

  it.each(['tag', 'latest', 'next', 'npm-bytes', 'asset-bytes'])('fails closed on a conflicting %s without replacing remote state', async conflict => {
    const f = fixture(); const state = remote(f);
    if (conflict === 'tag') state.state.target = 'd'.repeat(40);
    if (conflict === 'latest') state.state.tags.latest = '0.4.7';
    if (conflict === 'next') state.state.tags.next = '0.6.0-alpha.3';
    if (conflict === 'npm-bytes') { state.state.exists = true; state.state.tags.next = f.request.package.version; state.state.npmBytes = Buffer.from('different bytes'); }
    if (conflict === 'asset-bytes') {
      await publishRetained(f.context, f.retained, state.dependencies);
      state.state.uploaded.set(1, Buffer.from('different bytes'));
      state.state.mutations = []; state.state.publishCalls = 0;
    }
    const outcome = await publishRetained(f.context, f.retained, state.dependencies);
    expect(outcome.ok).toBe(false);
    expect(state.state.publishCalls).toBe(0);
    expect(state.state.mutations).toEqual([]);
  });

  it('does not interpret a remote read failure as an absent version', async () => {
    const f = fixture(); const state = remote(f);
    state.client.registry = async () => { throw new Error('REMOTE_HTTP_503'); };
    const outcome = await publishRetained(f.context, f.retained, state.dependencies);
    expect(outcome.ok).toBe(false);
    expect(state.state.publishCalls).toBe(0);
    expect(state.state.mutations).toEqual([]);
  });

  it('retains an unconfirmed successful publish command when the subsequent registry read fails', async () => {
    const f = fixture(); const state = remote(f);
    const read = state.client.registry;
    state.client.registry = async suffix => {
      if (state.state.exists) throw new Error('REMOTE_HTTP_503');
      return read(suffix);
    };
    const outcome = await publishRetained(f.context, f.retained, state.dependencies);
    expect(outcome.ok).toBe(false);
    expect(outcome.npm).toMatchObject({ status: 'unconfirmed', publishAttempted: true, publishPerformed: null,
      execution: { exitCode: 0, stdoutSha256: sha('{"published":true}') } });
    expect(state.reports.get('publication.json').npm).toEqual(outcome.npm);
    expect(state.reports.has('operator-publication.json')).toBe(false);
    expect(state.reports.has('public-verification.json')).toBe(false);
    expect(state.state.mutations).toEqual([]);
    expect(() => createPublicVerification(f.request, { ...outcome, npm: { ...outcome.npm, status: 'reconciled' }, github: { ...outcome.github, status: 'reconciled' } }, f.assets, assertSchema))
      .toThrow('PUBLIC_VERIFICATION_INCOMPLETE');
    state.client.registry = read;
    const retry = await publishRetained(f.context, f.retained, state.dependencies);
    expect(retry).toMatchObject({ ok: true, npm: { status: 'reconciled', publishPerformed: false } });
    expect(state.state.publishCalls).toBe(1);
    expect(state.reports.has('operator-publication.json')).toBe(false);
  });
});

describe('independent public consumer binding', () => {
  it('requires the official registry, exact artifact/content and actual terminal execution', () => {
    const { request } = fixture();
    const content = { digest: hash, files: 352 };
    const observation = { command: 'hadara task close', exitCode: 0, elapsedMs: 1, reportSchemaVersion: 'hadara.project.workflow.v1',
      planHash: hash, ok: true, closeState: 'closed-valid', terminal: true, writesExecuted: 0, closeProofAppended: false, idempotentNoop: false, reason: null };
    const report = { schemaVersion: 'hadara.packageRecycle.v1', command: 'package.recycle', ok: true, mode: 'execute', readOnly: false,
      package: { specifier: 'hadara@next', latestVersion: '0.4.6', distTags: { latest: '0.4.6', next: request.package.version }, name: 'hadara', source: 'registry', expectedVersion: request.package.version,
      observedVersion: request.package.version, installedVersion: request.package.version, registryUrl: 'https://registry.npmjs.org/',
      registryTarballUrl: `https://registry.npmjs.org/hadara/-/${request.package.tarball.name}`, registryIntegrity: `sha512-${'A'.repeat(86)}==`, registryShasum: 'a'.repeat(40),
      tarballSha256: request.package.tarball.sha256, tarballByteLength: request.package.tarball.byteLength,
      installedOriginVerified: true, installedContentVerified: true, installedContentDigest: hash, installedFileCount: 352 },
    networkPolicy: { mode: 'environment-inherited', enforced: false, notes: [] },
    workspace: { kind: 'disposable', displayPath: '<temporary-workspace>', pathRedacted: true, retention: 'deleted' },
    steps: [], artifacts: [], privacy: { rawLogsIncluded: false, rawPackageContentsIncluded: false, privatePathsIncluded: false, environmentSecretsIncluded: false, privateStorePathsIncluded: false }, issues: [],
    terminalLifecycle: { schemaVersion: 'hadara.publicLifecycleAcceptance.v1', ok: true, taskId: 'T-0001', packageVersion: request.package.version, storageBackend: 'sqlite', idempotencyScope: 'revision-and-proof',
      validation: { executed: true, executions: 1, evidenceId: 'ev:task:test:executed', retryCommandExecuted: false, retryReceiptMatches: true },
      native: { initialRevision: 5, finalRevision: 5, initialProofId: 'proof:test', finalProofId: 'proof:test', initialProofCount: 1, finalProofCount: 1,
        namedCloseRetryMatches: true, namedCloseRetryWrites: false, noCapsuleFiles: true },
      initialDryRun: { ...observation, closeState: 'ready', terminal: false }, initialExecute: { ...observation, writesExecuted: 1, closeProofAppended: true },
      stalePlanProbe: { ...observation, ok: false, exitCode: 6, expectedRefusal: true }, freshTerminalDryRun: observation, freshTerminalExecute: observation,
      audit: { command: 'hadara task status --detail full', exitCode: 0, elapsedMs: 1, ok: true, verdict: 'closed-valid' },
      freshStatus: { command: 'hadara task status --detail full', exitCode: 0, elapsedMs: 1, ok: true, phase: 'select-task', recommendations: null, noStaleContinuation: true },
      issues: [], assertions: { initialClose: true, stalePlanFencing: true, freshPlanIdempotency: true, finalAudit: true, freshRouting: true,
        executedValidation: true, validationRetry: true, namedCloseRetry: true, noCapsuleFiles: true } },
    execution: Object.fromEntries(['registryIdentityExecuted', 'npmViewExecuted', 'npmDistTagExecuted', 'npmPackExecuted', 'packageInstallExecuted', 'installedVersionExecuted',
      'commandSurfaceExecuted', 'lifecycleHelpExecuted', 'initExecuted', 'taskStatusExecuted', 'terminalLifecycleExecuted', 'contextSmokeExecuted'].map(key => [key, true])) } as any;
    report.execution.releaseMutationExecuted = false; report.execution.publishExecuted = false;
    const schemaOwner = vi.fn(assertSchema);
    expect(() => verifyPublicConsumer(request, report, content, schemaOwner)).not.toThrow();
    expect(schemaOwner.mock.calls.map(call => call[0])).toEqual(['hadara.packageRecycle.v1', 'hadara.publicLifecycleAcceptance.v1']);
    for (const change of [{ source: 'tarball' }, { registryUrl: 'https://private.example/' }, { tarballSha256: hash }, { installedContentDigest: `sha256:${'f'.repeat(64)}` }]) {
      expect(() => verifyPublicConsumer(request, { ...report, package: { ...report.package, ...change } }, content, schemaOwner)).toThrow('PUBLIC_CONSUMER_IDENTITY_OR_LIFECYCLE_FAILED');
    }
    report.execution.terminalLifecycleExecuted = false;
    expect(() => verifyPublicConsumer(request, report, content, schemaOwner)).toThrow('PUBLIC_CONSUMER_EXECUTION_INCOMPLETE');
    report.execution.terminalLifecycleExecuted = true;
    report.terminalLifecycle.native.finalProofCount = 2;
    expect(() => verifyPublicConsumer(request, report, content, schemaOwner)).toThrow('PUBLIC_SQLITE_LIFECYCLE_INCOMPLETE');
  });
});
