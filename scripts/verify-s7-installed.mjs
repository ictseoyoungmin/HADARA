import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// The CI matrix installs one retained tarball on both operating systems. This
// wrapper verifies that subject and reuses the actual CLI recovery qualification.
const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const { verifyInstalledPackageContents } = require('../tools/dev-surface/package-artifact-content.cjs');
const digest = value => `sha256:${crypto.createHash('sha256').update(value).digest('hex')}`;
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const [mode, artifactArgument, prefixArgument, outputArgument] = process.argv.slice(2);
assert.ok(['manifest', 'verify'].includes(mode) && artifactArgument, 'Use manifest <artifact-dir> or verify <artifact-dir> <install-prefix> <output-dir>.');
const artifactDir = path.resolve(artifactArgument);
const manifestPath = path.join(artifactDir, 'candidate-manifest.json');

if (mode === 'manifest') {
  const metadata = json(path.join(root, 'package.json'));
  const tarball = `${metadata.name}-${metadata.version}.tgz`;
  const bytes = fs.readFileSync(path.join(artifactDir, tarball));
  const { captureValidationSubject } = require('../dist/services/validation-subject.js');
  const { VALIDATION_OPERATIONAL_SOURCE_POLICY } = require('../dist/evidence/validation-attempt.js');
  const subject = captureValidationSubject(root, { policy: VALIDATION_OPERATIONAL_SOURCE_POLICY });
  assert.equal(subject.state, 'available');
  const manifest = { schemaVersion: 'hadara.s7.installed-candidate.v1', packageName: metadata.name, packageVersion: metadata.version,
    artifact: { name: tarball, sha256: digest(bytes), byteLength: bytes.length }, sourceSubject: subject,
    cliSha256: digest(fs.readFileSync(path.join(root, 'dist/cli/main.js'))) };
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `tarball=${tarball}\nversion=${metadata.version}\n`);
  process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
} else {
  assert.ok(prefixArgument && outputArgument, 'An isolated install prefix and output directory are required.');
  const output = path.resolve(outputArgument);
  fs.mkdirSync(output, { recursive: true });
  const result = { schemaVersion: 'hadara.s7.installed-qualification.v1', ok: false, platform: process.platform,
    runtime: { node: process.versions.node, arch: process.arch }, installedOriginVerified: false,
    installedContentVerified: false, cliInvocations: 0, completedStages: [], scenarios: [], issues: [], publicationPerformed: false };
  let stage = 'manifest';
  const failureMessages = {
    manifest: 'The candidate manifest could not be read or validated.',
    artifact: 'The retained candidate bytes could not be verified against the manifest.',
    'installed-content': 'Installed package files did not match the retained candidate artifact.',
    'installed-identity': 'The installed package metadata or CLI identity could not be verified.',
    produce: 'The installed candidate lifecycle and backup qualification failed.',
    consume: 'The installed candidate independent recovery qualification failed.'
  };
  try {
    const manifest = json(manifestPath);
    assert.equal(manifest.schemaVersion, 'hadara.s7.installed-candidate.v1');
    assert.equal(manifest.packageName, 'hadara');
    assert.equal(typeof manifest.packageVersion, 'string');
    assert.ok(manifest.packageVersion.length > 0);
    assert.equal(path.basename(manifest.artifact.name), manifest.artifact.name);
    assert.match(manifest.artifact.sha256, /^sha256:[a-f0-9]{64}$/);
    assert.ok(Number.isSafeInteger(manifest.artifact.byteLength) && manifest.artifact.byteLength > 0);
    assert.match(manifest.cliSha256, /^sha256:[a-f0-9]{64}$/);
    Object.assign(result, { packageName: manifest.packageName, packageVersion: manifest.packageVersion,
      artifact: manifest.artifact, sourceSubject: manifest.sourceSubject, cliSha256: manifest.cliSha256 });
    result.completedStages.push(stage);

    stage = 'artifact';
    const tarball = fs.readFileSync(path.join(artifactDir, manifest.artifact.name));
    result.observedArtifact = { sha256: digest(tarball), byteLength: tarball.length };
    assert.equal(result.observedArtifact.sha256, manifest.artifact.sha256);
    assert.equal(tarball.length, manifest.artifact.byteLength);
    result.completedStages.push(stage);

    stage = 'installed-content';
    const packageRoot = path.resolve(prefixArgument, 'node_modules', manifest.packageName);
    const content = verifyInstalledPackageContents(tarball, packageRoot);
    result.installedContentVerified = true;
    result.installedContentDigest = content.digest;
    result.installedFileCount = content.files;
    result.completedStages.push(stage);

    stage = 'installed-identity';
    const metadata = json(path.join(packageRoot, 'package.json'));
    assert.equal(metadata.name, manifest.packageName);
    assert.equal(metadata.version, manifest.packageVersion);
    const cli = path.join(packageRoot, 'dist/cli/main.js');
    assert.equal(digest(fs.readFileSync(cli)), manifest.cliSha256);
    result.cliInvocations = 1;
    const version = JSON.parse(execFileSync(process.execPath, [cli, 'version', '--json'], {
      encoding: 'utf8', timeout: 30000, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe']
    }));
    assert.equal(version.packageVersion, manifest.packageVersion);
    assert.equal(fs.realpathSync(version.cliEntry), fs.realpathSync(cli));
    assert.equal(version.storageProtocol, 1);
    result.installedOriginVerified = true;
    result.completedStages.push(stage);

    const fixture = path.join(output, 'sealed-source-and-backup');
    for (const operation of ['produce', 'consume']) {
      stage = operation;
      // A failed child can have completed some CLI calls; its total is unknown.
      result.cliInvocations = null;
      const raw = execFileSync(process.execPath, [path.join(root, 'scripts/verify-s6-platform.mjs'), operation, fixture], {
        cwd: root, env: { ...process.env, HADARA_S6_PACKAGE_ROOT: packageRoot,
          HADARA_S6_SCHEMA_CASES: path.join(output, `${operation}-schema-cases.json`) },
        encoding: 'utf8', timeout: 180000, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe']
      });
      const report = JSON.parse(raw);
      assert.equal(report.ok, true);
      result.scenarios.push(report);
      result.cliInvocations = 1 + result.scenarios.reduce((total, scenario) => total + scenario.cliInvocations, 0);
      result.completedStages.push(stage);
    }
    result.ok = true;
  } catch (error) {
    result.issues.push({ code: 'S7_INSTALLED_QUALIFICATION_FAILED', stage, message: failureMessages[stage],
      exitCode: Number.isInteger(error?.status) ? error.status : null });
    process.exitCode = 1;
  } finally {
    fs.writeFileSync(path.join(output, 'qualification.json'), `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
  }
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
