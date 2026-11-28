'use strict';
// Validate observations fetched from completed GitHub jobs against the exact
// local source inputs. Hosted execution, not this assertion, qualifies each OS.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../../..');
const { captureValidationSubject } = require(path.join(root, 'dist/services/validation-subject.js'));
const digest = bytes => 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');
const observationPath = path.join(__dirname, 's6-platform-qualified-observation.json');
const record = JSON.parse(fs.readFileSync(observationPath));
assert.equal(record.schemaVersion, 'hadara.s6.platform-qualified-observation.v1');
assert.equal(record.repository, 'ictseoyoungmin/HADARA');
assert.match(record.headSha, /^[a-f0-9]{40}$/);
const source = captureValidationSubject(root);
assert.equal(source.state, 'available');
assert.equal(source.manifestHash, record.repositorySourceManifestHash);
const excluded = value => source.scope.excludedPaths.includes(value) || source.scope.excludedPrefixes.some(prefix => value.startsWith(prefix));
const changed = execFileSync('git', ['-C', root, 'diff', '--name-only', '-z', record.headSha, '--'], { encoding: 'utf8', timeout: 30000 }).split('\0').filter(Boolean);
assert.deepEqual(changed.filter(value => !excluded(value)), [], 'The hosted head must contain these exact source inputs.');
assert.equal(digest(fs.readFileSync(path.join(root, 'scripts/verify-s6-platform.mjs'))), record.platformVerifierDigest);
assert.equal(digest(fs.readFileSync(path.join(root, '.github/workflows/s6-platform.yml'))), record.workflowDigest);
assert.deepEqual(record.runs.map(run => `${run.event}:${run.name}`).sort(), [
  'push:CI', 'pull_request:CI', 'push:S5 native storage qualification', 'pull_request:S5 native storage qualification',
  'push:S6 default authority qualification', 'pull_request:S6 default authority qualification'
].sort());
for (const run of record.runs) {
  assert.equal(run.headSha, record.headSha); assert.equal(run.status, 'completed'); assert.equal(run.conclusion, 'success');
  assert.equal(run.url, `https://github.com/${record.repository}/actions/runs/${run.id}`);
}
assert.deepEqual(record.s6Jobs.map(job => job.name).sort(), [
  'Native S6 default CLI (linux)', 'Native S6 default CLI (windows)',
  'Schema 4 closed backup windows to linux', 'Schema 4 closed backup linux to windows'
].sort());
for (const job of record.s6Jobs) {
  assert.equal(job.status, 'completed'); assert.equal(job.conclusion, 'success');
  const requiredSteps = job.name.startsWith('Native') ? [
    'Exercise native Init, authority, history and interrupted transitions',
    'Exercise actual default CLI, recovery and retained file rollback'
  ] : ['Restore exact declared source and sealed backup on the other OS'];
  for (const name of requiredSteps) assert.ok(job.steps.some(step => step.name === name && step.conclusion === 'success'));
}
assert.deepEqual(record.s5Jobs.map(job => job.name).sort(), [
  'Native S5 (linux)', 'Native S5 (windows)', 'Closed backup windows to linux', 'Closed backup linux to windows'
].sort());
for (const job of record.s5Jobs) { assert.equal(job.status, 'completed'); assert.equal(job.conclusion, 'success'); }
assert.equal(record.s6Reports.length, 4);
for (const report of record.s6Reports) {
  assert.equal(report.ok, true); assert.equal(report.verifierDigest, record.platformVerifierDigest);
  assert.equal(report.runtime.nodeVersion, '22.23.5');
}
const produced = record.s6Reports.filter(report => report.mode === 'produce');
const transferred = record.s6Reports.filter(report => report.mode === 'consume');
assert.deepEqual(produced.map(report => report.runtime.platform).sort(), ['linux', 'win32']);
assert.deepEqual(transferred.map(report => `${report.sourcePlatform}:${report.destinationPlatform}`).sort(), ['linux:win32', 'win32:linux']);
for (const report of transferred) assert.notEqual(report.sourcePlatform, report.destinationPlatform);
console.log(JSON.stringify({ schemaVersion: 'hadara.s6.platform-verification.v1', ok: true,
  repositorySourceManifestHash: source.manifestHash, qualifiedHeadSha: record.headSha,
  verifierDigest: digest(fs.readFileSync(__filename)), observationDigest: digest(fs.readFileSync(observationPath)),
  runs: record.runs, s6Jobs: record.s6Jobs.map(({ name, conclusion, url }) => ({ name, conclusion, url })),
  s5Jobs: record.s5Jobs.map(({ name, conclusion, url }) => ({ name, conclusion, url })),
  nativePlatforms: produced.map(report => report.runtime.platform),
  transfers: transferred.map(report => ({ source: report.sourcePlatform, destination: report.destinationPlatform, crossPlatform: report.sourcePlatform !== report.destinationPlatform })),
  wslQualification: 'not-executed', windowsDirectorySync: 'not-supported', liveCrossEnvironmentSharing: 'unsupported',
  windowsProcessDeathCases: 'five POSIX SIGKILL cases skipped; native fault injection paths executed'
}, null, 2));
