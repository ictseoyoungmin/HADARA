import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { computeReleaseInputHash } from '../../tools/dev-surface/release-input';
import { describe, expect, it } from 'vitest';

describe('manual publish release script', () => {
  const scriptPath = path.join(process.cwd(), 'scripts', 'release', 'manual-publish-rc.sh');
  const prepareScriptPath = path.join(process.cwd(), 'scripts', 'release', 'prepare-publish-env.sh');
  const canSpawnBash = (() => {
    try {
      execFileSync('bash', ['--version'], { stdio: 'pipe' });
      return true;
    } catch (error) {
      return !(
        error &&
        typeof error === 'object' &&
        'code' in error &&
        (error as NodeJS.ErrnoException).code === 'EPERM'
      );
    }
  })();
  const spawnIt = canSpawnBash ? it : it.skip;

  spawnIt('passes shell syntax validation', () => {
    expect(() => execFileSync('bash', ['-n', scriptPath], { stdio: 'pipe' })).not.toThrow();
  });

  spawnIt('keeps alpha and RC defaults off the stable npm channel', () => {
    const script = fs.readFileSync(scriptPath, 'utf8');
    const definition = script.match(/default_npm_tag_for_version\(\) \{[\s\S]*?\n\}/)?.[0];
    expect(definition).toBeDefined();
    const output = execFileSync('bash', ['-c', `${definition}\nfor version in "$@"; do default_npm_tag_for_version "$version"; done`,
      'release-policy-test', '0.6.0-alpha.1', '0.5.0-rc.6', '0.6.0'], { encoding: 'utf8' });
    expect(output).toBe('next\nnext\nlatest\n');
  });

  it('prefers the current repository built CLI over a global hadara command', () => {
    const script = fs.readFileSync(scriptPath, 'utf8');
    const localDevSurfaceIndex = script.indexOf('if [[ -f "tools/dev-surfaces.ts" ]]; then');

    expect(localDevSurfaceIndex).toBeGreaterThan(-1);
    expect(script).toContain('DEV_SURFACE_CMD=(node --import tsx tools/dev-surfaces.ts)');
    expect(script).not.toContain('command -v hadara >/dev/null 2>&1');
  });

  it('blocks publish when the generated tarball package metadata is incomplete', () => {
    const script = fs.readFileSync(scriptPath, 'utf8');

    expect(script).toContain('verify_tarball_package_metadata "${TARBALL}" "${PACKAGE_NAME}" "${VERSION}"');
    expect(script).toContain('Release tarball package.json metadata validation failed');
    expect(script).toContain("parsed.description.includes('Local-first evidence control plane')");
    expect(script).toContain("['ai', 'agent', 'coding-agent', 'developer-tools', 'hadara']");
    expect(script).toContain('repository metadata is missing');
  });

  it('uses the canonical smoke package command for fresh release evidence', () => {
    const script = fs.readFileSync(scriptPath, 'utf8');

    expect(script).toContain('PACKAGE_SMOKE_TIMEOUT="${PACKAGE_SMOKE_TIMEOUT:-300}"');
    expect(script).toContain('Package smoke timeout: ${PACKAGE_SMOKE_TIMEOUT}s');
    expect(script).toContain('Timeout in seconds for `node --import tsx tools/dev-surfaces.ts smoke package --execute`.');
    expect(script).toContain('run_dev_surface smoke package --execute --from "${TARBALL}" --attach-evidence --task "${TASK_ID}" --timeout "${PACKAGE_SMOKE_TIMEOUT}" --json');
    expect(script).not.toContain('run_hadara package smoke --execute');
  });

  it('binds the reduced operator publication report to canonical evidence', () => {
    const script = fs.readFileSync(scriptPath, 'utf8');

    expect(script).toContain('write_operator_publication_report()');
    expect(script).toContain("schemaVersion: 'hadara.releaseOperatorPublication.v1'");
    expect(script).toContain('read_artifact_lineage()');
    expect(script).toContain('RETAINED_ARTIFACT_DIR');
    expect(script).toContain('artifactSourceCommit: process.env.OP_ARTIFACT_SOURCE_COMMIT');
    expect(script).toContain('releaseInputHash: process.env.OP_RELEASE_INPUT_HASH');
    expect(script).toContain('operatorCommit: process.env.OP_OPERATOR_COMMIT');
    expect(script).toContain('repository: process.env.OP_GITHUB_REPO');
    expect(script).toContain('gitRemote: process.env.OP_GIT_REMOTE_URL');
    expect(script).toContain('NPM_PUBLICATION_REPORT_PATH="${TASK_CAPSULE_DIR}/artifacts/operator-publication/${VERSION}-npm-publication-report.json"');
    expect(script).toContain('To add the GitHub draft later without republishing npm');
    expect(script).toContain('--artifact-file "${TASK_CAPSULE_DIR}/artifacts/operator-publication/${VERSION}-operator-publication-report.json"');
    expect(script).toContain('read_npm_dist_tags()');
    expect(script).toContain('distTagsBefore');
    expect(script).toContain('distTagsAfter');
    expect(script).toContain("stableLatestMutationPerformed: process.env.OP_NPM_TAG === 'latest' && distTagsAfter.latest === process.env.OP_VERSION");
    expect(script).toContain('dockerMutationPerformed: false');
    expect(script).toContain('substituteArtifactUsed: false');
    expect(script).toContain('sha256:${hashFile(filePath)}');
    expect(script).toContain('--idempotency-key "operator-publication:npm:${TASK_ID}:${VERSION}"');
    expect(script).toContain('print_reinvoke_command()');
    expect(script).toContain('print_reinvoke_command execute');
    expect(script).toContain('REINVOKE_ARGS+=(--registry "${REGISTRY}")');
    expect(script).toContain('REINVOKE_ARGS+=(--github-repo "${GITHUB_REPO}" --git-remote-url "${GIT_REMOTE_URL}")');
    expect(script).toContain('--github-only');
    expect(script).toContain('if [[ -z "${GIT_REMOTE_URL}" ]]; then');
    expect(script).toContain('GIT_REMOTE_URL="https://github.com/${GITHUB_REPO}.git"');
    expect(script).toContain('git push "${GIT_REMOTE_URL}" "${tag}"');
    expect(script).toContain('--repo "${GITHUB_REPO}"');
    expect(script).toContain('operator-publication:npm:${TASK_ID}:${VERSION}');
    expect(script).toContain('operator-publication:github:${TASK_ID}:${VERSION}');
    expect(script).toContain('verify-recovery-evidence.mjs');
    expect(script).toContain('verify_or_create_release_tag()');
    expect(script).not.toContain('--artifact-file "artifacts/operator-publication/${VERSION}-operator-publication-report.json"');
    expect(script.indexOf('npm view verified: ${PACKAGE_NAME}@${PUBLISHED_VERSION}')).toBeLessThan(
      script.indexOf('write_operator_publication_report "${NPM_PUBLICATION_REPORT_PATH}"'),
    );
    expect(script.indexOf('write_operator_publication_report "${NPM_PUBLICATION_REPORT_PATH}"')).toBeLessThan(
      script.lastIndexOf('create_github_release_draft'),
    );
  });

  it('refreshes and verifies dist immediately before building release artifacts', () => {
    const script = fs.readFileSync(scriptPath, 'utf8');

    const checkIndex = script.indexOf('npm run check');
    const buildIndex = script.indexOf('npm run build', checkIndex);
    const versionIndex = script.indexOf('DIST_VERSION="$(node dist/cli/main.js version', buildIndex);
    const artifactIndex = script.indexOf('run_dev_surface release artifact --execute', versionIndex);

    expect(checkIndex).toBeGreaterThan(-1);
    expect(buildIndex).toBeGreaterThan(checkIndex);
    expect(versionIndex).toBeGreaterThan(buildIndex);
    expect(artifactIndex).toBeGreaterThan(versionIndex);
    expect(script).toContain('built dist version (${DIST_VERSION}) does not match package.json version (${VERSION}).');
  });

  it('offers retained-input publication without invoking artifact regeneration', () => {
    const script = fs.readFileSync(scriptPath, 'utf8');
    const retainedBranch = script.indexOf('if [[ -n "${RETAINED_ARTIFACT_DIR}" ]]; then');
    const regenerationBranch = script.indexOf('run_dev_surface release artifact --execute', retainedBranch);

    expect(retainedBranch).toBeGreaterThan(-1);
    expect(script).toContain('Release-artifact journal/report for retained-input lineage.');
    expect(script).toContain('TARBALL="${RETAINED_ARTIFACT_DIR}/${PACKAGE_NAME}-${VERSION}.tgz"');
    expect(script).toContain('read_artifact_lineage "${RETAINED_ARTIFACT_REPORT}"');
    expect(regenerationBranch).toBeGreaterThan(retainedBranch);
  });

  spawnIt('executes retained dry-run with fake npm and dev-surface commands', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-retained-helper-'));
    const retained = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-retained-artifact-'));
    const stage = path.join(root, 'stage', 'package');
    const bin = path.join(root, 'bin');
    fs.mkdirSync(path.join(root, 'tools', 'dev-surface'), { recursive: true });
    fs.mkdirSync(path.join(root, 'dist', 'cli'), { recursive: true });
    fs.mkdirSync(path.join(root, 'tasks', 'T-0785-fixture'), { recursive: true });
    fs.mkdirSync(stage, { recursive: true });
    fs.mkdirSync(bin, { recursive: true });
    fs.mkdirSync(path.join(root, 'scripts', 'release'), { recursive: true });
    fs.copyFileSync(
      path.join(process.cwd(), 'scripts', 'release', 'verify-recovery-evidence.mjs'),
      path.join(root, 'scripts', 'release', 'verify-recovery-evidence.mjs'),
    );
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'hadara', version: '0.5.0-rc.6', bin: { hadara: './dist/cli/main.js' } }) + '\n');
    fs.writeFileSync(path.join(root, 'README.md'), '# fixture\n');
    fs.writeFileSync(path.join(root, 'LICENSE'), 'fixture license\n');
    fs.writeFileSync(path.join(root, 'package-lock.json'), '{}\n');
    fs.writeFileSync(path.join(root, 'tools', 'dev-surface', 'release-input.ts'), fs.readFileSync(path.join(process.cwd(), 'tools', 'dev-surface', 'release-input.ts')));
    const devSurfaceLog = path.join(retained, 'dev-surface.log');
    fs.writeFileSync(path.join(root, 'tools', 'dev-surfaces.ts'), `require('node:fs').appendFileSync(process.env.DEV_SURFACE_LOG, JSON.stringify(process.argv.slice(2)) + '\\n'); console.log(JSON.stringify({ ok: true, args: process.argv.slice(2) }));\n`);
    fs.writeFileSync(path.join(root, 'dist', 'cli', 'main.js'), `const fs = require('node:fs');\nif (process.argv[2] === 'version') console.log('0.5.0-rc.6');\nif (process.argv[2] === 'evidence' && process.env.EVIDENCE_LOG) fs.appendFileSync(process.env.EVIDENCE_LOG, JSON.stringify(process.argv.slice(2)) + '\\n');\n`);
    fs.writeFileSync(path.join(root, 'tasks', 'T-0785-fixture', 'TASK.md'), '# T-0785 fixture 0.5.0-rc.6\n');
    fs.symlinkSync(path.join(process.cwd(), 'node_modules'), path.join(root, 'node_modules'), 'dir');
    const packageJson = {
      name: 'hadara', version: '0.5.0-rc.6', description: 'Local-first evidence control plane',
      keywords: ['ai', 'agent', 'coding-agent', 'developer-tools', 'hadara'],
      repository: { type: 'git', url: 'git+https://example.test/hadara.git' }, homepage: 'https://example.test', bugs: { url: 'https://example.test/issues' }
    };
    fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify(packageJson) + '\n');
    fs.writeFileSync(path.join(stage, 'README.md'), '# fixture\n');
    fs.writeFileSync(path.join(stage, 'LICENSE'), 'fixture license\n');
    fs.mkdirSync(path.join(stage, 'dist', 'cli'), { recursive: true });
    fs.writeFileSync(path.join(stage, 'dist', 'cli', 'main.js'), "console.log('fixture');\n");
    const tarball = path.join(retained, 'hadara-0.5.0-rc.6.tgz');
    execFileSync('tar', ['-czf', tarball, '-C', path.join(root, 'stage'), 'package']);
    const digest = (file: string) => `sha256:${crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')}`;
    const checksum = path.join(retained, 'hadara-0.5.0-rc.6.tgz.sha256');
    fs.writeFileSync(checksum, `${digest(tarball).slice(7)}  hadara-0.5.0-rc.6.tgz\n`);
    const manifest = path.join(retained, 'hadara-0.5.0-rc.6.tgz.manifest.json');
    fs.writeFileSync(manifest, JSON.stringify({ schemaVersion: 'hadara.releaseArtifact.manifest.v1', package: packageJson, tarball: { fileName: path.basename(tarball), hash: digest(tarball) } }) + '\n');
    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['config', 'user.email', 'fixture@example.test'], { cwd: root });
    execFileSync('git', ['config', 'user.name', 'fixture'], { cwd: root });
    execFileSync('git', ['add', '.'], { cwd: root });
    execFileSync('git', ['commit', '-qm', 'fixture'], { cwd: root });
    const releaseInputHash = computeReleaseInputHash(root);
    const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
    const report = {
      schemaVersion: 'hadara.releaseArtifact.v1', command: 'release.artifact', ok: true,
      source: { gitCommit: sourceCommit, releaseInputHash, pathRedacted: true }, package: { name: 'hadara', version: '0.5.0-rc.6' },
      artifacts: [
        { kind: 'tarball', fileName: path.basename(tarball), hash: digest(tarball), byteLength: fs.statSync(tarball).size },
        { kind: 'checksum', fileName: path.basename(checksum), hash: digest(checksum), byteLength: fs.statSync(checksum).size },
        { kind: 'manifest', fileName: path.basename(manifest), hash: digest(manifest), byteLength: fs.statSync(manifest).size }
      ]
    };
    fs.writeFileSync(path.join(retained, 'release-artifact-report.json'), JSON.stringify(report) + '\n');
    const npmLog = path.join(retained, 'npm.log');
    fs.writeFileSync(path.join(bin, 'npm'), `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "$FAKE_NPM_LOG"\ncase "$1 $2" in\n  "view hadara@0.5.0-rc.6") if [ -f "$FAKE_NPM_LOG.published" ]; then echo 0.5.0-rc.6; else exit 1; fi;;\n  "view hadara") echo '{"latest":"0.4.6","next":"0.5.0-rc.6"}';;\n  "whoami --registry="*) echo fixture;;\n  "run check"|"run build") exit 0;;\n  publish*) if [[ "$*" == *"--dry-run"* ]]; then exit 0; else touch "$FAKE_NPM_LOG.published"; exit 0; fi;;\nesac\nexit 0\n`);
    fs.chmodSync(path.join(bin, 'npm'), 0o755);
    const ghLog = path.join(retained, 'gh.log');
    fs.writeFileSync(path.join(bin, 'gh'), `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "$FAKE_GH_LOG"\ncase "$1 $2" in\n  "auth status") if [[ "\${FAKE_GH_FAIL:-0}" == "1" ]]; then exit 1; fi; exit 0;;\n  "release create") exit 0;;\nesac\nexit 0\n`);
    fs.chmodSync(path.join(bin, 'gh'), 0o755);
    execFileSync('git', ['add', 'bin/npm'], { cwd: root });
    execFileSync('git', ['add', 'bin/gh'], { cwd: root });
    execFileSync('git', ['commit', '-qm', 'fixture fake npm'], { cwd: root });
    const remote = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-retained-remote-'));
    execFileSync('git', ['init', '--bare', '-q', remote]);
    execFileSync('git', ['remote', 'add', 'origin', remote], { cwd: root });
    const evidenceLog = path.join(retained, 'evidence.log');
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, DEV_SURFACE_LOG: devSurfaceLog, EVIDENCE_LOG: evidenceLog, FAKE_NPM_LOG: npmLog, FAKE_GH_LOG: ghLog };
    const bindCanonicalNpmEvidence = (fixtureRoot: string, reportPath: string) => {
      const taskDir = path.join(fixtureRoot, 'tasks', 'T-0785-fixture');
      const commandLogDir = path.join(taskDir, 'artifacts', 'command-log');
      fs.mkdirSync(commandLogDir, { recursive: true });
      const boundReport = path.join(commandLogDir, path.basename(reportPath));
      const bytes = fs.readFileSync(reportPath);
      fs.writeFileSync(boundReport, bytes);
      const relative = path.relative(taskDir, boundReport).split(path.sep).join('/');
      const evidence = {
        schemaVersion: 'hadara.evidence.v2',
        id: `ev:T-0785:${crypto.randomUUID()}`,
        taskId: 'T-0785',
        visibility: 'public',
        outcome: 'passed',
        idempotencyKey: 'operator-publication:npm:T-0785:0.5.0-rc.6',
        artifacts: [{
          path: relative,
          sha256: `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`,
          byteLength: bytes.length,
        }],
      };
      fs.appendFileSync(path.join(taskDir, 'evidence.jsonl'), `${JSON.stringify(evidence)}\n`);
      return boundReport;
    };
    const result = spawnSync('bash', [scriptPath, 'T-0785', '--registry', 'https://registry.example.test', '--github-repo', 'ictseoyoungmin/HADARA', '--git-remote-url', remote, '--retained-artifact-dir', retained], { cwd: root, env, encoding: 'utf8' });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    const output = result.stdout;

    expect(output).toContain('Retained releaseInputHash:');
    expect(output).toContain('--retained-artifact-dir');
    expect(output).toContain('DRY-RUN COMPLETED');
    expect(output).toContain('Registry: https://registry.example.test');
    expect(fs.readFileSync(npmLog, 'utf8').split(/\r?\n/).filter((line) => /whoami|view|publish/.test(line)).every((line) => line.includes('registry.example.test'))).toBe(true);
    expect(fs.readFileSync(npmLog, 'utf8')).not.toContain('release artifact --execute');
    expect(fs.readFileSync(devSurfaceLog, 'utf8')).not.toContain('release artifact --execute');

    const npmOnlyRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-npm-only-root-'));
    const npmOnlyRetained = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-npm-only-artifact-'));
    fs.cpSync(root, npmOnlyRoot, { recursive: true, verbatimSymlinks: true });
    fs.cpSync(retained, npmOnlyRetained, { recursive: true, verbatimSymlinks: true });
    const npmOnlyLog = path.join(npmOnlyRetained, 'npm.log');
    const npmOnlyGhLog = path.join(npmOnlyRetained, 'gh.log');
    const npmOnlyEvidenceLog = path.join(npmOnlyRetained, 'evidence.log');
    const npmOnlyEnv = { ...env, PATH: `${path.join(npmOnlyRoot, 'bin')}:${process.env.PATH ?? ''}`, DEV_SURFACE_LOG: path.join(npmOnlyRetained, 'dev-surface.log'), EVIDENCE_LOG: npmOnlyEvidenceLog, FAKE_NPM_LOG: npmOnlyLog, FAKE_GH_LOG: npmOnlyGhLog };
    const npmOnly = spawnSync('bash', [scriptPath, 'T-0785', '--registry', 'https://registry.example.test', '--github-repo', 'ictseoyoungmin/HADARA', '--git-remote-url', remote, '--retained-artifact-dir', npmOnlyRetained, '--execute'], {
      cwd: npmOnlyRoot,
      env: npmOnlyEnv,
      input: 'publish\n',
      encoding: 'utf8'
    });
    expect(npmOnly.status, `${npmOnly.stdout}\n${npmOnly.stderr}`).toBe(0);
    expect(npmOnly.stdout).toContain('To add the GitHub draft later without republishing npm');
    const npmOnlyReportPath = path.join(npmOnlyRoot, 'tasks', 'T-0785-fixture', 'artifacts', 'operator-publication', '0.5.0-rc.6-npm-publication-report.json');
    expect(fs.existsSync(npmOnlyReportPath)).toBe(true);
    bindCanonicalNpmEvidence(npmOnlyRoot, npmOnlyReportPath);
    expect(fs.existsSync(path.join(npmOnlyRoot, 'tasks', 'T-0785-fixture', 'artifacts', 'operator-publication', '0.5.0-rc.6-operator-publication-report.json'))).toBe(false);
    const npmOnlyLogBeforeRecovery = fs.readFileSync(npmOnlyLog, 'utf8');
    const sourceReportBytes = fs.readFileSync(npmOnlyReportPath);
    fs.writeFileSync(npmOnlyReportPath, Buffer.from(`${sourceReportBytes.toString('utf8').trim()}\n `));
    const tamperedConvenience = spawnSync('bash', [scriptPath, 'T-0785', '--github-repo', 'ictseoyoungmin/HADARA', '--git-remote-url', remote, '--retained-artifact-dir', npmOnlyRetained, '--github-only'], {
      cwd: npmOnlyRoot,
      env: npmOnlyEnv,
      input: 'github-draft\n',
      encoding: 'utf8'
    });
    expect(tamperedConvenience.status).not.toBe(0);
    expect(tamperedConvenience.stdout + tamperedConvenience.stderr).toContain('convenience npm publication report differs from canonical byte-bound evidence');
    fs.writeFileSync(npmOnlyReportPath, sourceReportBytes);

    const originalManifestBytes = fs.readFileSync(path.join(npmOnlyRetained, 'hadara-0.5.0-rc.6.tgz.manifest.json'));
    const originalArtifactReportBytes = fs.readFileSync(path.join(npmOnlyRetained, 'release-artifact-report.json'));
    const mismatchedManifestPath = path.join(npmOnlyRetained, 'hadara-0.5.0-rc.6.tgz.manifest.json');
    const mismatchedManifest = { ...JSON.parse(originalManifestBytes.toString('utf8')), recoveryMismatch: true };
    fs.writeFileSync(mismatchedManifestPath, `${JSON.stringify(mismatchedManifest)}\n`);
    const mismatchedArtifactReport = JSON.parse(originalArtifactReportBytes.toString('utf8'));
    const manifestArtifact = mismatchedArtifactReport.artifacts.find((artifact: { kind: string }) => artifact.kind === 'manifest');
    manifestArtifact.hash = `sha256:${crypto.createHash('sha256').update(fs.readFileSync(mismatchedManifestPath)).digest('hex')}`;
    manifestArtifact.byteLength = fs.statSync(mismatchedManifestPath).size;
    fs.writeFileSync(path.join(npmOnlyRetained, 'release-artifact-report.json'), `${JSON.stringify(mismatchedArtifactReport)}\n`);
    const mismatchedBytes = spawnSync('bash', [scriptPath, 'T-0785', '--github-repo', 'ictseoyoungmin/HADARA', '--git-remote-url', remote, '--retained-artifact-dir', npmOnlyRetained, '--github-only'], {
      cwd: npmOnlyRoot,
      env: npmOnlyEnv,
      input: 'github-draft\n',
      encoding: 'utf8'
    });
    expect(mismatchedBytes.status).not.toBe(0);
    expect(mismatchedBytes.stdout + mismatchedBytes.stderr).toContain('does not match retained bytes');
    fs.writeFileSync(mismatchedManifestPath, originalManifestBytes);
    fs.writeFileSync(path.join(npmOnlyRetained, 'release-artifact-report.json'), originalArtifactReportBytes);

    execFileSync('git', ['tag', '-a', 'v0.5.0-rc.6', '-m', 'wrong fixture tag'], { cwd: npmOnlyRoot });
    const wrongTagRecovery = spawnSync('bash', [scriptPath, 'T-0785', '--github-repo', 'ictseoyoungmin/HADARA', '--git-remote-url', remote, '--retained-artifact-dir', npmOnlyRetained, '--github-only'], {
      cwd: npmOnlyRoot,
      env: npmOnlyEnv,
      input: 'github-draft\n',
      encoding: 'utf8'
    });
    expect(wrongTagRecovery.status).not.toBe(0);
    expect(wrongTagRecovery.stdout + wrongTagRecovery.stderr).toContain('expected artifact source commit');
    execFileSync('git', ['tag', '-d', 'v0.5.0-rc.6'], { cwd: npmOnlyRoot, stdio: 'ignore' });

    const npmOnlyRecovery = spawnSync('bash', [scriptPath, 'T-0785', '--github-repo', 'ictseoyoungmin/HADARA', '--git-remote-url', remote, '--retained-artifact-dir', npmOnlyRetained, '--github-only'], {
      cwd: npmOnlyRoot,
      env: npmOnlyEnv,
      input: 'github-draft\n',
      encoding: 'utf8'
    });
    expect(npmOnlyRecovery.status, `${npmOnlyRecovery.stdout}\n${npmOnlyRecovery.stderr}`).toBe(0);
    expect(npmOnlyRecovery.stdout).toContain('Verified canonical npm publication evidence');
    expect(fs.readFileSync(npmOnlyLog, 'utf8').split(/\r?\n/).filter((line) => line.startsWith('publish '))).toEqual(
      npmOnlyLogBeforeRecovery.split(/\r?\n/).filter((line) => line.startsWith('publish ')),
    );
    const npmOnlyFinalReport = JSON.parse(fs.readFileSync(path.join(npmOnlyRoot, 'tasks', 'T-0785-fixture', 'artifacts', 'operator-publication', '0.5.0-rc.6-operator-publication-report.json'), 'utf8'));
    expect(npmOnlyFinalReport.package).toMatchObject({ registry: 'https://registry.example.test', distTag: 'next' });
    expect(npmOnlyFinalReport.github).toMatchObject({ repository: 'ictseoyoungmin/HADARA', gitRemote: remote, mutationPerformed: true });
    fs.rmSync(npmOnlyRoot, { recursive: true, force: true });
    fs.rmSync(npmOnlyRetained, { recursive: true, force: true });

    const failureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-retained-gh-failure-'));
    const failureRetained = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-retained-gh-failure-artifact-'));
    fs.cpSync(root, failureRoot, { recursive: true, verbatimSymlinks: true });
    fs.cpSync(retained, failureRetained, { recursive: true, verbatimSymlinks: true });
    const failureNpmLog = path.join(failureRetained, 'npm.log');
    const failureGhLog = path.join(failureRetained, 'gh.log');
    const failureEvidenceLog = path.join(failureRetained, 'evidence.log');
    const failureEnv = { ...env, PATH: `${path.join(failureRoot, 'bin')}:${process.env.PATH ?? ''}`, DEV_SURFACE_LOG: path.join(failureRetained, 'dev-surface.log'), EVIDENCE_LOG: failureEvidenceLog, FAKE_NPM_LOG: failureNpmLog, FAKE_GH_LOG: failureGhLog, FAKE_GH_FAIL: '1' };
    const failedGithub = spawnSync('bash', [scriptPath, 'T-0785', '--registry', 'https://registry.example.test', '--github-repo', 'ictseoyoungmin/HADARA', '--git-remote-url', remote, '--retained-artifact-dir', failureRetained, '--execute', '--github-draft'], {
      cwd: failureRoot,
      env: failureEnv,
      input: 'publish\ngithub-draft\n',
      encoding: 'utf8'
    });
    expect(failedGithub.status).not.toBe(0);
    expect(failedGithub.stdout + failedGithub.stderr).toContain('GitHub CLI is not authenticated');
    const failureNpmReportPath = path.join(failureRoot, 'tasks', 'T-0785-fixture', 'artifacts', 'operator-publication', '0.5.0-rc.6-npm-publication-report.json');
    expect(fs.existsSync(failureNpmReportPath)).toBe(true);
    bindCanonicalNpmEvidence(failureRoot, failureNpmReportPath);
    expect(fs.readFileSync(failureEvidenceLog, 'utf8')).toContain('evidence');
    const npmLogBeforeRecovery = fs.readFileSync(failureNpmLog, 'utf8');
    const ghLogBeforeMismatch = fs.existsSync(failureGhLog) ? fs.readFileSync(failureGhLog, 'utf8') : '';
    const mismatchedDestination = spawnSync('bash', [scriptPath, 'T-0785', '--registry', 'https://registry-other.example.test', '--github-repo', 'ictseoyoungmin/HADARA', '--git-remote-url', remote, '--retained-artifact-dir', failureRetained, '--github-only'], {
      cwd: failureRoot,
      env: { ...failureEnv, FAKE_GH_FAIL: '0' },
      input: 'github-draft\n',
      encoding: 'utf8'
    });
    expect(mismatchedDestination.status).not.toBe(0);
    expect(mismatchedDestination.stdout + mismatchedDestination.stderr).toContain('prior npm registry https://registry.example.test differs');
    expect(fs.existsSync(failureGhLog) ? fs.readFileSync(failureGhLog, 'utf8') : '').toBe(ghLogBeforeMismatch);
    const recovery = spawnSync('bash', [scriptPath, 'T-0785', '--registry', 'https://registry.example.test', '--github-repo', 'ictseoyoungmin/HADARA', '--git-remote-url', remote, '--retained-artifact-dir', failureRetained, '--github-only'], {
      cwd: failureRoot,
      env: { ...failureEnv, FAKE_GH_FAIL: '0' },
      input: 'github-draft\n',
      encoding: 'utf8'
    });
    expect(recovery.status, `${recovery.stdout}\n${recovery.stderr}`).toBe(0);
    expect(recovery.stdout).toContain('Verified canonical npm publication evidence');
    const npmLogAfterRecovery = fs.readFileSync(failureNpmLog, 'utf8');
    expect(npmLogAfterRecovery.split(/\r?\n/).filter((line) => line.startsWith('publish '))).toEqual(
      npmLogBeforeRecovery.split(/\r?\n/).filter((line) => line.startsWith('publish ')),
    );
    expect(fs.readFileSync(failureGhLog, 'utf8')).toContain('release create v0.5.0-rc.6');
    expect(fs.existsSync(path.join(failureRoot, 'tasks', 'T-0785-fixture', 'artifacts', 'operator-publication', '0.5.0-rc.6-operator-publication-report.json'))).toBe(true);
    const resumedReport = JSON.parse(fs.readFileSync(path.join(failureRoot, 'tasks', 'T-0785-fixture', 'artifacts', 'operator-publication', '0.5.0-rc.6-operator-publication-report.json'), 'utf8'));
    expect(resumedReport.github).toMatchObject({ repository: 'ictseoyoungmin/HADARA', gitRemote: remote });
    fs.rmSync(failureRoot, { recursive: true, force: true });
    fs.rmSync(failureRetained, { recursive: true, force: true });

    const execute = spawnSync('bash', [scriptPath, 'T-0785', '--registry', 'https://registry.example.test', '--github-repo', 'ictseoyoungmin/HADARA', '--git-remote-url', remote, '--retained-artifact-dir', retained, '--execute', '--github-draft'], {
      cwd: root,
      env,
      input: 'publish\ngithub-draft\n',
      encoding: 'utf8'
    });
    expect(execute.status, `${execute.stdout}\n${execute.stderr}`).toBe(0);
    expect(fs.existsSync(ghLog), `${execute.stdout}\n${execute.stderr}`).toBe(true);
    expect(fs.readFileSync(ghLog, 'utf8')).toContain('release create v0.5.0-rc.6');
    expect(fs.readFileSync(ghLog, 'utf8')).toContain('--repo ictseoyoungmin/HADARA');
    expect(fs.readFileSync(ghLog, 'utf8')).toContain(path.basename(tarball));
    expect(fs.readFileSync(ghLog, 'utf8')).toContain(path.basename(checksum));
    expect(fs.readFileSync(ghLog, 'utf8')).toContain(path.basename(manifest));
    expect(fs.existsSync(path.join(root, 'tasks', 'T-0785-fixture', 'artifacts', 'operator-publication', '0.5.0-rc.6-operator-publication-report.json'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'tasks', 'T-0785-fixture', 'artifacts', 'operator-publication', '0.5.0-rc.6-npm-publication-report.json'))).toBe(true);
    fs.rmSync(remote, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('marks both mounted workspace paths as git safe directories before cloning', () => {
    const script = fs.readFileSync(prepareScriptPath, 'utf8');

    expect(script).toContain('add_git_safe_directory "$WORKSPACE"');
    expect(script).toContain('add_git_safe_directory "$WORKSPACE/.git"');
    expect(script).toContain('git clone "$WORKSPACE" "$CLONE"');
    expect(script.indexOf('add_git_safe_directory "$WORKSPACE/.git"')).toBeLessThan(
      script.indexOf('git clone "$WORKSPACE" "$CLONE"'),
    );
    expect(script).toContain('git remote set-url origin "$GIT_REMOTE_URL"');
    expect(script).toContain('Publish origin: $(git remote get-url origin)');
    expect(script).toContain('HADARA_GIT_REMOTE_URL="$GIT_REMOTE_URL"');
    expect(script).toContain('HELPER_ARGS+=(--github-repo "$GITHUB_REPO" --git-remote-url "$GIT_REMOTE_URL")');
    expect(script).toContain('GIT_REMOTE_URL="https://github.com/${GITHUB_REPO}.git"');
  });

  it('does not run the manual publish helper dry-run by default', () => {
    const script = fs.readFileSync(prepareScriptPath, 'utf8');

    expect(script).toContain('--run-helper-dry-run');
    expect(script).toContain('RUN_HELPER_DRY_RUN="${HADARA_RUN_HELPER_DRY_RUN:-0}"');
    expect(script).toContain('if [ "$RUN_HELPER_DRY_RUN" != "1" ]; then');
    expect(script).toContain('skipped by default.');
    expect(script).toContain('bash scripts/release/manual-publish-rc.sh"; printf " %q" "${HELPER_ARGS[@]}"; printf " --execute');
    expect(script).toContain('--retained-artifact-dir');
    expect(script).toContain('HADARA_RETAINED_ARTIFACT_DIR');
    expect(script).toContain('HELPER_ARGS+=(--registry "$REGISTRY")');
    expect(script).toContain('--registry $REGISTRY --execute --github-draft');
    expect(script).toContain('.hadara/local/release-notes/$TASK_ID.md');
    expect(script).toContain('HELPER_ARGS=("$TASK")');
    expect(script).not.toContain('auto (only if npm is logged in)');
    expect(script).not.toContain('HADARA_SKIP_DRY_RUN');
  });
});
