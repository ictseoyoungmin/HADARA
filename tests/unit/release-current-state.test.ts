import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { validateSchema } from '../../src/core/schema';
import { appendEvidenceTextArtifact } from '../../src/evidence/evidence';
import { createTaskCapsule } from '../../src/task/task-capsule';
import { createReleaseCurrentStateReport } from '../../tools/dev-surface/release-current-state';
import { computeReleaseInputHash } from '../../tools/dev-surface/release-input';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('release current-state projection', () => {
  it('does not treat an identically versioned local tarball or a standalone lifecycle as public registry acceptance', () => {
    for (const kind of ['tarball', 'standalone', 'unproven-registry']) {
      const root = fixtureProject();
      attachReleaseFacts(root, '0.5.0-rc.6');
      const task = createTaskCapsule(root, `Unproven ${kind} lifecycle`);
      const recycle = registryRecycleFixture();
      if (kind === 'tarball') recycle.package.source = 'tarball';
      if (kind === 'unproven-registry') {
        for (const field of ['source', 'registryUrl', 'registryTarballUrl', 'registryIntegrity', 'registryShasum',
          'installedVersion', 'installedOriginVerified', 'installedContentVerified', 'installedContentDigest', 'tarballSha256']) delete recycle.package[field];
      }
      appendReport(root, task.id, 'unproven.json', kind === 'standalone' ? recycle.terminalLifecycle : recycle);
      const artifacts = fs.readdirSync(task.dir, { recursive: true }).map(name => path.join(task.dir, String(name)))
        .filter(filename => fs.statSync(filename).isFile()).map(filename => [filename, fs.readFileSync(filename)] as const);

      const report = createReleaseCurrentStateReport(root);

      expect(report.facts.publicTerminalLifecycle, kind).toBe('pending command-generated acceptance');
      expect(report.sources.some(source => source.schemaVersion === 'hadara.packageRecycle.v1'), kind).toBe(false);
      for (const [filename, bytes] of artifacts) expect(fs.readFileSync(filename)).toEqual(bytes);
    }
  });

  it('accepts byte-bound public registry installation and execution with exact version and content identity', () => {
    const root = fixtureProject();
    attachReleaseFacts(root, '0.5.0-rc.6');
    const task = createTaskCapsule(root, 'Verified public registry lifecycle');
    const recycle = registryRecycleFixture();
    expect(validateSchema('hadara.packageRecycle.v1', recycle).ok).toBe(true);
    expect(validateSchema('hadara.publicLifecycleAcceptance.v1', recycle.terminalLifecycle).ok).toBe(true);
    appendReport(root, task.id, 'qualified.json', recycle);

    const report = createReleaseCurrentStateReport(root);

    expect(report.facts.publicTerminalLifecycle).toBe('passed');
    expect(report.facts.stablePromotion).toBe('pending decision');
    expect(report.sources.at(-1)).toMatchObject({ schemaVersion: 'hadara.packageRecycle.v1', taskId: task.id });
    expect(validateSchema('hadara.releaseCurrentStateProjection.v1', report).ok).toBe(true);
  });

  it.each(['expectedVersion', 'observedVersion', 'installedVersion', 'terminalVersion'])(
    'refuses public qualification when %s differs from the published version', field => {
      const root = fixtureProject();
      attachReleaseFacts(root, '0.5.0-rc.6');
      const task = createTaskCapsule(root, 'Mismatched public lifecycle version');
      const recycle = registryRecycleFixture();
      if (field === 'terminalVersion') recycle.terminalLifecycle.packageVersion = '0.5.0-rc.5';
      else recycle.package[field] = '0.5.0-rc.5';
      appendReport(root, task.id, 'mismatch.json', recycle);
      expect(createReleaseCurrentStateReport(root).facts.publicTerminalLifecycle).toBe('pending command-generated acceptance');
    });

  it.each([
    ['registryUrl', 'https://registry.npmjs.org.example.invalid/'],
    ['registryUrl', 'https://registry.npmjs.org/mirror/'],
    ['registryTarballUrl', 'https://example.invalid/hadara-0.5.0-rc.6.tgz'],
    ['installedOriginVerified', false], ['installedContentVerified', false],
    ['installedContentDigest', null], ['tarballSha256', null], ['registryIntegrity', null]
  ])('refuses public qualification without verified package %s', (field, value) => {
    const root = fixtureProject();
    attachReleaseFacts(root, '0.5.0-rc.6');
    const task = createTaskCapsule(root, 'Mismatched public package origin');
    const recycle = registryRecycleFixture();
    if (value === null) delete recycle.package[field as string];
    else recycle.package[field as string] = value;
    appendReport(root, task.id, 'origin.json', recycle);
    expect(createReleaseCurrentStateReport(root).facts.publicTerminalLifecycle).toBe('pending command-generated acceptance');
  });

  it.each(['registryIdentityExecuted', 'npmViewExecuted', 'npmPackExecuted', 'packageInstallExecuted', 'installedVersionExecuted', 'terminalLifecycleExecuted'])(
    'refuses a report that did not execute %s', field => {
      const root = fixtureProject();
      attachReleaseFacts(root, '0.5.0-rc.6');
      const task = createTaskCapsule(root, 'Incomplete public execution');
      const recycle = registryRecycleFixture();
      recycle.execution[field] = false;
      appendReport(root, task.id, 'execution.json', recycle);
      expect(createReleaseCurrentStateReport(root).facts.publicTerminalLifecycle).toBe('pending command-generated acceptance');
    });

  it('accepts a resolved tag without an expected version only when all observed versions match', () => {
    const root = fixtureProject();
    attachReleaseFacts(root, '0.5.0-rc.6');
    const task = createTaskCapsule(root, 'Resolved public tag lifecycle');
    const recycle = registryRecycleFixture();
    recycle.package.specifier = 'hadara@next';
    recycle.package.expectedVersion = null;
    appendReport(root, task.id, 'resolved-tag.json', recycle);
    expect(createReleaseCurrentStateReport(root).facts.publicTerminalLifecycle).toBe('passed');
  });

  it('derives public facts from byte-bound typed evidence and ignores legacy lifecycle claims', () => {
    const root = fixtureProject();
    attachReleaseFacts(root);

    const report = createReleaseCurrentStateReport(root);

    expect(report.ok).toBe(true);
    expect(report.mode).toBe('dry-run');
    expect(report.readOnly).toBe(true);
    expect(report.writes).toEqual([]);
    expect(report.facts).toEqual({
      sourceVersion: '0.5.0-rc.6',
      publishedPrerelease: '0.5.0-rc.5',
      npmNext: '0.5.0-rc.5',
      npmLatest: '0.4.6',
      githubPrerelease: 'v0.5.0-rc.5',
      publicTerminalLifecycle: 'pending command-generated acceptance',
      stablePromotion: 'blocked pending public terminal lifecycle'
    });
    expect(report.sources.map((source) => source.schemaVersion)).toEqual([
      'hadara.releaseOperatorPublication.v1',
      'hadara.releasePublicVerification.v1'
    ]);
    expect(validateSchema('hadara.releaseCurrentStateProjection.v1', report).ok).toBe(true);
  });

  it('requires a fresh before hash and replaces exactly one managed block', () => {
    const root = fixtureProject();
    attachReleaseFacts(root);
    const readinessPath = path.join(root, 'docs', 'RELEASE_READINESS.md');
    const dryRun = createReleaseCurrentStateReport(root);
    fs.appendFileSync(readinessPath, '\nConcurrent human edit.\n', 'utf8');

    const refused = createReleaseCurrentStateReport(root, { execute: true, beforeHash: dryRun.beforeHash });

    expect(refused.ok).toBe(false);
    expect(refused.writes).toEqual([]);
    expect(refused.issues).toContainEqual(expect.objectContaining({ code: 'RELEASE_CURRENT_BEFORE_HASH_MISMATCH' }));
    expect(fs.readFileSync(readinessPath, 'utf8')).toContain('Concurrent human edit.');

    const reviewed = createReleaseCurrentStateReport(root);
    const applied = createReleaseCurrentStateReport(root, { execute: true, beforeHash: reviewed.beforeHash });
    const content = fs.readFileSync(readinessPath, 'utf8');
    expect(applied.ok).toBe(true);
    expect(applied.writes).toEqual(['docs/RELEASE_READINESS.md']);
    expect(content.match(/<!-- hadara:release-current:start -->/g)).toHaveLength(1);
    expect(content.match(/<!-- hadara:release-current:end -->/g)).toHaveLength(1);
    expect(content).toContain('| Published prerelease | 0.5.0-rc.5 |');
    expect(content).toContain('Historical stale row: next = 0.5.0-rc.2.');
    expect(createReleaseCurrentStateReport(root).changed).toBe(false);
  });
});

function fixtureProject(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-release-current-'));
  roots.push(root);
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), `${JSON.stringify({ name: 'hadara', version: '0.5.0-rc.6' }, null, 2)}\n`, 'utf8');
  fs.writeFileSync(path.join(root, 'docs', 'RELEASE_READINESS.md'), '# RELEASE_READINESS\n\nHistorical stale row: next = 0.5.0-rc.2.\n\n## Policy\n\nKeep history.\n', 'utf8');
  createTaskCapsule(root, 'Release evidence producer');
  return root;
}

function attachReleaseFacts(root: string, version = '0.5.0-rc.5'): void {
  const task = createTaskCapsule(root, 'Typed release observations');
  appendReport(root, task.id, 'operator.json', {
    schemaVersion: 'hadara.releaseOperatorPublication.v1',
    generatedAt: '2026-08-12T00:00:00.000Z',
    package: {
      name: 'hadara', version, registry: 'https://registry.npmjs.org', distTag: 'next', npmMutationPerformed: true,
      observedVersion: version, distTagsBefore: { latest: '0.4.6', next: '0.5.0-rc.4' }, distTagsAfter: { latest: '0.4.6', next: version }
    },
    github: {
      repository: 'ictseoyoungmin/HADARA', gitRemote: 'https://github.com/ictseoyoungmin/HADARA.git',
      mutationPerformed: false, draftRequested: false, prerelease: true,
      assets: [
        { name: 'hadara.tgz', sha256: `sha256:${'a'.repeat(64)}`, uploaded: false },
        { name: 'hadara.tgz.sha256', sha256: `sha256:${'b'.repeat(64)}`, uploaded: false },
        { name: 'hadara.manifest.json', sha256: `sha256:${'c'.repeat(64)}`, uploaded: false }
      ]
    },
    lineage: {
      taskId: task.id,
      artifactSourceCommit: 'b'.repeat(40),
      releaseInputHash: computeReleaseInputHash(root),
      operatorCommit: 'c'.repeat(40),
      approvalActor: 'operator',
      approvalReason: 'fixture'
    },
    mutationBoundary: { dockerMutationPerformed: false, stableLatestMutationPerformed: false, substituteArtifactUsed: false },
    commands: { npmPublish: ['npm', 'publish'], githubRelease: null }
  });
  appendReport(root, task.id, 'github.json', {
    schemaVersion: 'hadara.releasePublicVerification.v1',
    verifiedAt: '2026-08-12T00:01:00.000Z',
    package: { name: 'hadara', version, distTags: { latest: '0.4.6', next: version } },
    github: {
      repository: 'example/HADARA', tagName: `v${version}`, isDraft: false, isPrerelease: true, assetCount: 3,
      assets: [
        { name: 'hadara.tgz', byteLength: 10, sha256: 'a'.repeat(64) },
        { name: 'hadara.tgz.sha256', byteLength: 20, sha256: 'b'.repeat(64) },
        { name: 'hadara.manifest.json', byteLength: 30, sha256: 'c'.repeat(64) }
      ]
    },
    mutationBoundary: { npmPublishPerformed: true, githubAssetsUploaded: true, dockerMutationPerformed: false, stableLatestMutationPerformed: false },
    publicLifecycleRecycle: 'pending'
  });
  appendReport(root, task.id, 'legacy-lifecycle.json', {
    schemaVersion: 'hadara.publicRcLifecycleAcceptance.v1', packageVersion: '0.5.0-rc.5', closeExecute: { ok: true }
  });
}

function registryRecycleFixture(): Record<string, any> {
  const observation = { command: 'hadara task close', exitCode: 0, elapsedMs: 1,
    reportSchemaVersion: 'hadara.task.close.v3', planHash: `sha256:${'d'.repeat(64)}`, ok: true,
    closeState: 'closed-valid', terminal: true, writesExecuted: 0, closeProofAppended: false, idempotentNoop: true, reason: null };
  return {
    schemaVersion: 'hadara.packageRecycle.v1', command: 'package.recycle', ok: true, mode: 'execute', readOnly: false,
    package: { specifier: 'hadara@0.5.0-rc.6', name: 'hadara', source: 'registry', expectedVersion: '0.5.0-rc.6',
      observedVersion: '0.5.0-rc.6', installedVersion: '0.5.0-rc.6', latestVersion: '0.4.6', distTags: { next: '0.5.0-rc.6' },
      registryUrl: 'https://registry.npmjs.org/', registryTarballUrl: 'https://registry.npmjs.org/hadara/-/hadara-0.5.0-rc.6.tgz',
      registryIntegrity: `sha512-${Buffer.alloc(64, 1).toString('base64')}`, registryShasum: 'c'.repeat(40),
      tarballSha256: `sha256:${'a'.repeat(64)}`, tarballByteLength: 1234,
      installedOriginVerified: true, installedContentVerified: true, installedContentDigest: `sha256:${'b'.repeat(64)}`, installedFileCount: 20 },
    networkPolicy: { mode: 'environment-inherited', enforced: false, notes: [] },
    execution: { npmViewExecuted: true, npmDistTagExecuted: true, registryIdentityExecuted: true, npmPackExecuted: true,
      packageInstallExecuted: true, installedVersionExecuted: true, commandSurfaceExecuted: true, lifecycleHelpExecuted: true,
      initExecuted: true, taskStatusExecuted: true, terminalLifecycleExecuted: true, contextSmokeExecuted: true,
      releaseMutationExecuted: false, publishExecuted: false },
    workspace: { kind: 'disposable', displayPath: '<temporary-workspace>', pathRedacted: true, retention: 'deleted' },
    steps: [], artifacts: [], privacy: { rawLogsIncluded: false, rawPackageContentsIncluded: false, privatePathsIncluded: false,
      environmentSecretsIncluded: false, privateStorePathsIncluded: false }, issues: [],
    terminalLifecycle: { schemaVersion: 'hadara.publicLifecycleAcceptance.v1', ok: true, taskId: 'T-0001', packageVersion: '0.5.0-rc.6',
      initialDryRun: { ...observation, closeState: 'ready', terminal: false },
      initialExecute: { ...observation, writesExecuted: 1, closeProofAppended: true, idempotentNoop: false },
      stalePlanProbe: { ...observation, ok: false, exitCode: 1, expectedRefusal: true },
      freshTerminalDryRun: observation, freshTerminalExecute: observation,
      audit: { command: 'hadara task audit', exitCode: 0, elapsedMs: 1, ok: true, verdict: 'closed-valid' },
      freshStatus: { command: 'hadara task status', exitCode: 0, elapsedMs: 1, ok: true, phase: 'closed-valid', recommendations: 0, noStaleContinuation: true },
      assertions: { initialClose: true, stalePlanFencing: true, freshPlanIdempotency: true, finalAudit: true, freshRouting: true }, issues: [] }
  };
}

function appendReport(root: string, taskId: string, fileName: string, report: object): void {
  appendEvidenceTextArtifact(root, {
    taskId,
    kind: 'command-log',
    summary: `${fileName} typed release fixture passed.`,
    result: 'passed',
    visibility: 'public',
    category: 'release'
  }, { fileName, content: `${JSON.stringify(report, null, 2)}\n` });
}
