'use strict';
// Usage after a fresh build: node <this-file> lifecycle | preservation <baseline-sha>
// This verifier is retained with evidence because its execution path is ignored.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const root = process.cwd();
const sha = value => 'sha256:' + crypto.createHash('sha256').update(value).digest('hex');
const { validateSchema } = require(path.join(root, 'dist/core/schema.js'));
const cli = path.join(root, 'dist/cli/main.js');
const probe = new DatabaseSync(':memory:');
const sqlite = probe.prepare('SELECT sqlite_version() AS version').get().version;
probe.close();
const report = { schemaVersion: 'hadara.dev.s3_verification.v1', ok: false, observedAt: new Date().toISOString(),
  scriptDigest: sha(fs.readFileSync(__filename)), runtime: { node: process.versions.node, sqlite, platform: process.platform }, checks: {} };

function invoke(projectRoot, args, expected = true) {
  const run = spawnSync(process.execPath, [cli, '--project', projectRoot, ...args], { cwd: root, encoding: 'utf8', timeout: 30000, maxBuffer: 4 * 1024 * 1024 });
  assert.equal(run.error, undefined);
  const value = JSON.parse(run.stdout);
  assert.equal(validateSchema(value.schemaVersion, value).ok, true, JSON.stringify(value));
  assert.equal(value.ok, expected, JSON.stringify(value));
  assert.equal(run.status, expected ? 0 : 1, JSON.stringify(value));
  return value;
}

if (process.argv[2] === 'lifecycle') {
  const workspace = fs.mkdtempSync(path.join(root, '.hadara/local/s3/native-workspace-'));
  execFileSync('git', ['init', '--quiet', workspace]);
  fs.writeFileSync(path.join(workspace, 'source.txt'), 'ready\n');
  fs.mkdirSync(path.join(workspace, '.hadara/local/requests'), { recursive: true });
  const dbPath = '.hadara/store/development/s3.sqlite3';
  const projectId = 'HADARA-S3-native-smoke';
  const created = invoke(workspace, ['store', 'create', '--project-id', projectId, '--db', dbPath, '--json']);
  const identity = created.store;
  let number = 0;
  function request(command) {
    const key = `s3-smoke-${++number}`;
    const relative = `.hadara/local/requests/${key}.json`;
    fs.writeFileSync(path.join(workspace, relative), JSON.stringify({ schemaVersion: 'hadara.store.request.v1', context: {
      projectId, storeId: identity.storeId, storeGeneration: identity.generation, actorId: 'repo-operator', workspaceId: 's3-built-cli', operationId: key, requestKey: key
    }, command }));
    return relative;
  }
  function write(command, expected = true) {
    const file = request(command);
    return { file, report: invoke(workspace, ['store', 'write', '--db', dbPath, '--request-file', file, '--json'], expected) };
  }
  function read(taskId) { return invoke(workspace, ['store', 'read', '--project-id', projectId, '--db', dbPath, '--task', taskId, '--json']); }
  const argv = [process.execPath, '-e', 'const fs=require("node:fs");fs.appendFileSync(".hadara/local/run-count","run\\n");require("node:assert/strict").equal(fs.readFileSync("source.txt","utf8"),"ready\\n");console.log("native check passed");'];
  const content = { title: 'Native store lifecycle', goalMarkdown: 'Prove the built CLI can close without a capsule folder.', scopeMarkdown: 'One native capsule and declared source check.', planMarkdown: 'Validate, accept, hand off, and close.', notesMarkdown: '',
    acceptance: [{ id: 'AC-1', criterion: 'The declared source check passes.', origin: 'original', required: true, deferrable: false, status: 'Pending', rawStatus: 'Pending', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] }],
    validationChecks: [{ id: 'CHECK-1', label: 'Native source check', required: true, argvHash: sha(argv.join('\0')), requiredProvenance: 'executed', evidenceRefs: [] }], risks: [],
    handoff: [{ id: 'H-1', phase: 'post-close', action: 'Review the delivered record.', disposition: 'actionable', createTaskAllowed: false, reason: 'Delivery continues under the same authorized work.', requiredReading: [], resolutionRefs: [] }] };
  const capsule = write({ kind: 'capsule.create', alias: 'T-0001', content }).report;
  const taskId = capsule.receipt.taskId;
  const checkFile = request({ kind: 'validation.begin', taskId, expectedRevision: 1, checkId: 'CHECK-1' });
  const checkArgs = ['store', 'validate', '--db', dbPath, '--request-file', checkFile, '--timeout-ms', '10000', '--json', '--', ...argv];
  const checked = invoke(workspace, checkArgs);
  assert.equal(checked.validation.commandExecuted, true);
  assert.equal(checked.validation.observation.validation.subject.state, 'stable');
  const replayed = invoke(workspace, checkArgs);
  assert.equal(replayed.validation.commandExecuted, false);
  assert.deepEqual(replayed.receipt, checked.receipt);
  assert.deepEqual(replayed.resultReceipt, checked.resultReceipt);
  assert.equal(fs.readFileSync(path.join(workspace, '.hadara/local/run-count'), 'utf8'), 'run\n');
  const evidenceId = checked.resultReceipt.evidenceId;
  content.acceptance[0] = { ...content.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [evidenceId] };
  content.validationChecks[0].evidenceRefs = [evidenceId];
  const updated = write({ kind: 'capsule.update', taskId, expectedRevision: 1, content }).report;
  const handed = write({ kind: 'capsule.handoff', taskId, expectedRevision: updated.receipt.revision, items: content.handoff }).report;
  const conflict = write({ kind: 'capsule.update', taskId, expectedRevision: 1, content }, false).report;
  assert.equal(conflict.domainWrites, false);
  const closed = write({ kind: 'capsule.close', taskId, expectedRevision: handed.receipt.revision });
  const snapshot = read(taskId).snapshot;
  assert.equal(snapshot.lifecycle.recordedStatus, 'Done');
  assert.equal(snapshot.proofApplicability, 'current');
  assert.equal(snapshot.proof.finalRevision, handed.receipt.revision + 1);
  assert.equal(snapshot.proof.evaluation.finalRevisionDigest, snapshot.contentRevision.digest);
  fs.writeFileSync(path.join(workspace, 'source.txt'), 'changed\n');
  assert.equal(read(taskId).snapshot.proofApplicability, 'stale');
  assert.equal(write({ kind: 'capsule.close', taskId, expectedRevision: snapshot.contentRevision.revision }, false).report.domainWrites, false);
  fs.writeFileSync(path.join(workspace, 'source.txt'), 'ready\n');
  write({ kind: 'evidence.append', taskId, evidence: { category: 'note', outcome: 'recorded', visibility: 'public', summary: 'A post-close delivery observation.' } });
  assert.equal(read(taskId).snapshot.proofApplicability, 'current');
  const terminal = write({ kind: 'capsule.close', taskId, expectedRevision: snapshot.contentRevision.revision }).report;
  assert.equal(terminal.receipt.proofId, closed.report.receipt.proofId);
  assert.equal(terminal.receipt.revision, closed.report.receipt.revision);
  const closeReplay = invoke(workspace, ['store', 'write', '--db', dbPath, '--request-file', closed.file, '--json']);
  assert.deepEqual(closeReplay.receipt, closed.report.receipt);
  assert.equal(closeReplay.domainWrites, false);
  for (const absent of ['tasks', 'docs', '.hadara/project.json', '.hadara/store/binding.json', '.gitignore']) assert.equal(fs.existsSync(path.join(workspace, absent)), false, absent);
  assert.equal(spawnSync('git', ['-C', workspace, 'check-ignore', '--quiet', dbPath]).status, 0);
  const finalRead = read('T-0001');
  assert.equal(finalRead.inspection.counts.proofs, 1);
  report.checks = { noPhysicalCapsules: true, explicitTypedLifecycle: true, executedSourceBoundEvidence: true, validationReplayRunsOnce: true,
    staleRevisionRejected: true, finalRevisionProof: true, sourceDriftDetected: true, historicalProofPreserved: true, deliveryNoteKeepsProofCurrent: true,
    terminalCloseReusesProof: true, originalCloseReplay: true, sourceFilesPreserved: true, privateNamespaceIgnored: true, activationUnchanged: true };
  report.final = { taskId, revision: finalRead.snapshot.contentRevision.revision, status: finalRead.snapshot.lifecycle.recordedStatus,
    proofId: finalRead.snapshot.proof.id, applicability: finalRead.snapshot.proofApplicability, counts: finalRead.inspection.counts };
  report.scope = 'Actual freshly built CLI on a local development store; no default activation or power-loss/recovery qualification.';
} else if (process.argv[2] === 'preservation') {
  const baseline = process.argv[3];
  assert.match(baseline || '', /^[a-f0-9]{40}$/);
  const entries = execFileSync('git', ['ls-tree', '-rz', '--full-tree', baseline, '--', 'tasks', '.hadara/project.json', '.hadara/scaffold.json', '.hadara/docs-registry.json', 'package.json', 'package-lock.json'], { maxBuffer: 16 * 1024 * 1024 }).toString().split('\0').filter(Boolean);
  let capsuleFiles = 0;
  for (const entry of entries) {
    const [, mode, type, expected, name] = /^(\d+) (\S+) ([a-f0-9]+)\t([\s\S]+)$/.exec(entry);
    assert.equal(type, 'blob'); assert.notEqual(mode, '120000');
    const bytes = fs.readFileSync(path.join(root, name));
    const actual = crypto.createHash('sha1').update(Buffer.from(`blob ${bytes.length}\0`)).update(bytes).digest('hex');
    assert.equal(actual, expected, `Preexisting source changed: ${name}`);
    if (name.startsWith('tasks/')) capsuleFiles++;
  }
  const staged = '.hadara/store/staging/s2-repository-20261128.sqlite3';
  const beforeFiles = fs.readdirSync(path.dirname(path.join(root, staged))).sort();
  const beforeHash = sha(fs.readFileSync(path.join(root, staged)));
  const inspected = invoke(root, ['store', 'inspect', '--project-id', 'HADARA', '--db', staged, '--json']);
  assert.deepEqual(inspected.writes, []);
  assert.deepEqual(fs.readdirSync(path.dirname(path.join(root, staged))).sort(), beforeFiles);
  assert.equal(sha(fs.readFileSync(path.join(root, staged))), beforeHash);
  assert.equal(fs.existsSync(path.join(root, '.hadara/store/binding.json')), false);
  report.checks = { unchangedTrackedCapsuleFiles: capsuleFiles, unchangedStaticIdentityAndPackage: true, sealedS2BytesPreserved: true,
    sealedS2ReadNoSidecars: true, activationUnchanged: true };
  report.baseline = { commit: baseline, checkedFiles: entries.length, manifestDigest: sha(JSON.stringify(entries)) };
  report.scope = 'Read-only comparison against the pre-S3 Git tree and retained actual S2 sealed staging store.';
} else throw new Error('Choose lifecycle or preservation with a baseline commit.');
report.ok = true;
console.log(JSON.stringify(report, null, 2));
