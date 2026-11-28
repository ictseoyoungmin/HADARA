'use strict';
// Combines actual local recovery execution with recorded GitHub job observations.
// The record is captured from the GitHub API after the identified run completes;
// it is not a substitute for executing the hosted workflow.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const repo = path.resolve(__dirname, '../../../..');
const { captureValidationSubject } = require(path.join(repo, 'dist/services/validation-subject.js'));
const record = JSON.parse(fs.readFileSync(path.join(__dirname, 's5-platform-qualified-observation.json')));
assert.equal(record.schemaVersion, 'hadara.s5.platform-qualified-observation.v1');
assert.equal(record.repository, 'ictseoyoungmin/HADARA');
assert.equal(record.run.conclusion, 'success');
assert.equal(record.run.headSha, record.headSha);
const source = captureValidationSubject(repo);
assert.equal(source.state, 'available');
assert.equal(source.manifestHash, record.repositorySourceManifestHash, 'The hosted observation must refer to these exact source inputs.');
assert.deepEqual(record.jobs.map(job => job.name).sort(), [
  'Native S5 (linux)', 'Native S5 (windows)', 'Closed backup windows to linux', 'Closed backup linux to windows'
].sort());
for (const job of record.jobs) {
  assert.equal(job.conclusion, 'success'); assert.equal(job.status, 'completed');
  const requiredStep = job.name.startsWith('Native') ? 'Produce a sealed fixture from real execution and close' : 'Cold inspect, restore, fence and resume on the other OS';
  assert.ok(job.steps.some(step => step.name === requiredStep && step.conclusion === 'success'), 'Actual qualification step must have run successfully.');
}
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-s5-final-platform-'));
try {
  const artifact = path.join(temporary, 'artifact');
  const reports = [];
  for (const mode of ['produce', 'consume']) {
    const env = { ...process.env, HADARA_S5_REQUIRE_CROSS_PLATFORM: '0', HADARA_S5_SOURCE_PLATFORM: process.platform };
    delete env.HADARA_S5_ARTIFACT_DIR; delete env.HADARA_S5_REPORT_PATH;
    const result = spawnSync(process.execPath, [path.join(repo, 'scripts/verify-s5-platform.mjs'), mode, artifact], {
      cwd: repo, env, encoding: 'utf8', timeout: 60000, maxBuffer: 4 * 1024 * 1024
    });
    assert.equal(result.error, undefined); assert.equal(result.signal, null); assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout); assert.equal(report.ok, true); reports.push(report);
  }
  assert.equal(reports[1].crossPlatform, false, 'Local execution is explicitly same-platform; cross-platform evidence belongs to hosted jobs.');
  console.log(JSON.stringify({ schemaVersion: 'hadara.s5.platform-verification.v1', ok: true,
    repositorySourceManifestHash: source.manifestHash, qualifiedHeadSha: record.headSha, hostedRun: record.run,
    hostedJobs: record.jobs.map(({ name, conclusion, url }) => ({ name, conclusion, url })),
    local: reports, wslQualification: 'not-executed', windowsDirectorySync: 'not-supported',
    liveCrossEnvironmentSharing: 'unsupported' }, null, 2));
} finally { fs.rmSync(temporary, { recursive: true, force: true }); }
