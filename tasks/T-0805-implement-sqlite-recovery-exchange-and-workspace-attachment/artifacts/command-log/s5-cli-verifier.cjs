'use strict';
// Reproducible built-CLI gate. Fixture data is synthetic and removed after checks.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const repo = path.resolve(__dirname, '../../../..');
const load = name => require(path.join(repo, 'dist', name));
const { validateSchema } = load('core/schema.js');
const { sha256 } = load('storage/sqlite-runtime.js');
const { argvReportFields } = load('services/validation-execution.js');
const { captureValidationSubject } = load('services/validation-subject.js');
const { VALIDATION_OPERATIONAL_SOURCE_POLICY } = load('evidence/validation-attempt.js');
const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-s5-cli-'));
const root = path.join(parent, 'primary'); fs.mkdirSync(root);
const projectId = 's5-built-cli';
const db = '.hadara/store/development/source.sqlite3';
let sequence = 0, calls = 0;
const samples = [];
function sample(value, expected = true, label = value.schemaVersion) {
  const copy = JSON.parse(JSON.stringify(value));
  const result = validateSchema(copy.schemaVersion, copy);
  assert.equal(result.ok, expected, `${label}: ${JSON.stringify(result.issues)}`);
  samples.push({ schemaId: copy.schemaVersion, value: copy, expected, label }); return value;
}
function run(command, args, cwd = root, input) {
  const result = spawnSync(command, args, { cwd, input, encoding: 'utf8', timeout: 30000, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  assert.equal(result.error, undefined); assert.equal(result.signal, null); return result;
}
function cli(args, expected = true, cwd = root) {
  calls++;
  const index = args.indexOf('--');
  const argv = index < 0 ? [...args, '--json'] : [...args.slice(0, index), '--json', ...args.slice(index)];
  const result = run(process.execPath, [path.join(repo, 'dist/cli/main.js'), ...argv], cwd);
  assert.equal(result.status, expected ? 0 : 1, `${args.join(' ')}: ${result.stdout.slice(0, 3000)} ${result.stderr.slice(0, 500)}`);
  const value = sample(JSON.parse(result.stdout)); assert.equal(value.ok, expected, JSON.stringify(value.issues)); return value;
}
function git(args, cwd = root) { const result = run('git', ['-c', 'commit.gpgsign=false', ...args], cwd); assert.equal(result.status, 0, result.stderr); return result.stdout.trim(); }
function context(identity, workspaceId = 's5-cli-workspace') {
  const key = `s5-cli-${++sequence}`;
  return { projectId, storeId: identity.storeId, storeGeneration: identity.generation, actorId: 's5-cli-verifier', workspaceId, operationId: key, requestKey: key };
}
function file(value, cwd = root) {
  if (value.schemaVersion) sample(value);
  const relative = `.hadara/local/request-${++sequence}.json`; fs.mkdirSync(path.dirname(path.join(cwd, relative)), { recursive: true });
  fs.writeFileSync(path.join(cwd, relative), JSON.stringify(value)); return relative;
}
function write(identity, command, selected = db, cwd = root, workspaceId) {
  const request = { schemaVersion: 'hadara.store.request.v1', context: context(identity, workspaceId), command };
  const requestFile = file(request, cwd); return { request, requestFile, report: cli(['store', 'write', '--db', selected, '--request-file', requestFile], true, cwd) };
}
function read(selected = db, taskId, cwd = root) { return cli(['store', 'read', '--db', selected, '--project-id', projectId, ...(taskId ? ['--task', taskId] : [])], true, cwd); }
function check(identity, taskId, revision, selected = db) {
  const requestFile = file({ schemaVersion: 'hadara.store.request.v1', context: context(identity), command: { kind: 'validation.begin', taskId, expectedRevision: revision, checkId: 'check:real' } });
  const args = ['store', 'validate', '--db', selected, '--request-file', requestFile, '--', 'node', 'check.cjs'];
  const result = cli(args); assert.equal(result.validation.commandExecuted, true);
  const replay = cli(args); assert.equal(replay.validation.commandExecuted, false); assert.deepEqual(replay.resultReceipt, result.resultReceipt); return result;
}
function restore(backup, name) { return cli(['store', 'restore', '--backup', backup, '--project-id', projectId, '--db', name, '--actor-id', 's5-cli-verifier', '--workspace-id', 's5-cli-workspace']); }
try {
  git(['init', '--quiet']); git(['config', 'user.name', 'S5 Fixture']); git(['config', 'user.email', 'fixture@example.invalid']);
  fs.writeFileSync(path.join(root, '.gitignore'), '.hadara/\n');
  fs.writeFileSync(path.join(root, 'check.cjs'), "const fs=require('node:fs');fs.mkdirSync('.hadara/local',{recursive:true});const p='.hadara/local/count';fs.writeFileSync(p,String((fs.existsSync(p)?Number(fs.readFileSync(p)):0)+1));console.log('actual check passed');\n");
  git(['add', '.gitignore', 'check.cjs']); git(['commit', '--quiet', '-m', 'Fixed validation source']);
  const subject = captureValidationSubject(root, { policy: VALIDATION_OPERATIONAL_SOURCE_POLICY }); assert.equal(subject.state, 'available');
  const created = cli(['store', 'create', '--db', db, '--project-id', projectId]); const identity = created.store; assert.equal(identity.schemaVersion, 3);
  const policy = { schemaVersion: 'hadara.store.recovery.policy.request.v1', projectId, storeId: identity.storeId, generation: identity.generation, includePrivate: true, daily: true, postClose: true, retain: 2, timeZone: 'Asia/Seoul' };
  cli(['store', 'recovery-policy', '--db', db, '--project-id', projectId, '--request-file', file(policy)]);
  const content = { title: 'S5 built CLI lifecycle', goalMarkdown: 'Validate, close, recover and transfer.', scopeMarkdown: 'Synthetic fixture.', planMarkdown: '', notesMarkdown: '한글 😀',
    acceptance: [{ id: 'AC-1', criterion: 'The real check passed.', origin: 'original', required: true, deferrable: false, status: 'Pending', rawStatus: 'Pending', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] }],
    validationChecks: [{ id: 'check:real', label: 'Real execution', required: true, requiredProvenance: 'executed', argvHash: argvReportFields(['node', 'check.cjs'], false).argvHash, evidenceRefs: [] }], risks: [],
    handoff: [{ id: 'H-1', phase: 'post-close', action: 'No remaining fixture work.', disposition: 'terminal', createTaskAllowed: false, reason: 'Bounded check complete.', requiredReading: [], resolutionRefs: [] }] };
  const made = write(identity, { kind: 'capsule.create', content }); const taskId = made.report.receipt.taskId;
  const daily = made.report.recovery.find(x => x.kind === 'daily'); assert.equal(daily.created, true);
  const dailyInspect = cli(['store', 'backup-inspect', '--backup', daily.backupPath, '--project-id', projectId]); assert.equal(dailyInspect.verified.manifest.snapshot.counts.tasks, 0);
  write(identity, { kind: 'evidence.append', taskId, evidence: { category: 'note', outcome: 'recorded', visibility: 'private', summary: 'PRIVATE_S5_SENTINEL', attachments: [{ text: 'PRIVATE_S5_SENTINEL 한글 😀\n', visibility: 'private', artifactType: 'test-log' }] } });
  const executed = check(identity, taskId, 1);
  const completed = structuredClone(content); completed.acceptance[0].status = completed.acceptance[0].rawStatus = 'Met'; completed.acceptance[0].evidenceRefs = [executed.resultReceipt.evidenceId]; completed.validationChecks[0].evidenceRefs = [executed.resultReceipt.evidenceId];
  write(identity, { kind: 'capsule.update', taskId, expectedRevision: 1, content: completed });
  const closed = write(identity, { kind: 'capsule.close', taskId, expectedRevision: 2 }); assert.ok(closed.report.receipt.proofId);
  assert.equal(closed.report.recovery.find(x => x.kind === 'post-close').ok, true);
  assert.deepEqual(cli(['store', 'write', '--db', db, '--request-file', closed.requestFile]).receipt, closed.report.receipt);
  const before = read(db, taskId); assert.equal(before.snapshot.proofApplicability, 'current'); assert.equal(before.inspection.counts.proofs, 1);
  const backup = '.hadara/backups/closed'; const backed = cli(['store', 'backup', '--db', db, '--project-id', projectId, '--output', backup, '--include-private']); sample(backed.backup.manifest);
  const backupDigest = sha256(fs.readFileSync(path.join(root, backup, 'store.sqlite3')));
  const destination = '.hadara/store/development/restored.sqlite3'; const restored = restore(backup, destination); const next = restored.restore.store;
  assert.notEqual(next.generation, identity.generation); assert.equal(next.storeId, identity.storeId);
  assert.deepEqual(read(destination, taskId).snapshot, before.snapshot);
  assert.equal(cli(['store', 'recovery-policy', '--db', destination, '--project-id', projectId]).configured, false);
  const old = cli(['store', 'write', '--db', destination, '--request-file', closed.requestFile], false); assert.ok(old.issues.some(x => x.code.includes('GENERATION')));
  write(next, { kind: 'capsule.reopen', taskId, expectedRevision: 3, reason: 'Verify resumed work.' }, destination);
  const resumed = check(next, taskId, 4, destination); const revised = structuredClone(completed); revised.acceptance[0].evidenceRefs = [resumed.resultReceipt.evidenceId]; revised.validationChecks[0].evidenceRefs = [resumed.resultReceipt.evidenceId];
  write(next, { kind: 'capsule.update', taskId, expectedRevision: 4, content: revised }, destination);
  const reclosed = write(next, { kind: 'capsule.close', taskId, expectedRevision: 5 }, destination); assert.notEqual(reclosed.report.receipt.proofId, closed.report.receipt.proofId);
  assert.equal(fs.readFileSync(path.join(root, '.hadara/local/count'), 'utf8'), '2');
  assert.equal(sha256(fs.readFileSync(path.join(root, backup, 'store.sqlite3'))), backupDigest); assert.deepEqual(read(db, taskId).snapshot, before.snapshot);

  const publicPath = '.hadara/exports/review'; const publicBundle = cli(['store', 'bundle', '--db', db, '--project-id', projectId, '--task', taskId, '--output', publicPath]); sample(publicBundle.manifest);
  assert.equal(publicBundle.manifest.completeness, 'report-only'); assert.equal(fs.readFileSync(path.join(root, publicPath, 'records.jsonl'), 'utf8').includes('PRIVATE_S5_SENTINEL'), false);
  const privatePath = '.hadara/local/exchange/closed'; const privateBundle = cli(['store', 'bundle', '--db', db, '--project-id', projectId, '--task', taskId, '--output', privatePath, '--include-private']); sample(privateBundle.manifest);
  cli(['store', 'bundle-inspect', '--bundle', privatePath, '--project-id', projectId, '--bundle-digest', privateBundle.manifest.bundleDigest]);
  const verification = ['store', 'verify-bundle', '--bundle', privatePath, '--project-id', projectId, '--task', taskId, '--revision', '3', '--bundle-digest', privateBundle.manifest.bundleDigest, '--source-hash', subject.manifestHash, '--head-commit', subject.headCommit];
  const verified = cli(verification); assert.equal(verified.verification.proofId, closed.report.receipt.proofId);
  const bad = [...verification]; bad[bad.indexOf('--bundle-digest') + 1] = sha256('wrong'); cli(bad, false);
  const wrongSource = [...verification]; wrongSource[wrongSource.indexOf('--source-hash') + 1] = sha256('wrong'); cli(wrongSource, false);
  const reportOnly = [...verification]; reportOnly[reportOnly.indexOf('--bundle') + 1] = publicPath; reportOnly[reportOnly.indexOf('--bundle-digest') + 1] = publicBundle.manifest.bundleDigest; cli(reportOnly, false);

  const importDb = '.hadara/store/development/import.sqlite3'; const importIdentity = restore(backup, importDb).restore.store; const frontier = read(importDb).inspection.commitSequence;
  const task2 = write(identity, { kind: 'capsule.create', content: { ...content, title: 'Forward imported capsule' } }).report.receipt.taskId;
  const forwardPath = '.hadara/local/exchange/forward'; const forward = cli(['store', 'bundle', '--db', db, '--project-id', projectId, '--task', task2, '--output', forwardPath, '--include-private']);
  const importing = { schemaVersion: 'hadara.store.import.request.v1', context: context(importIdentity), bundlePath: forwardPath, expectedBundleDigest: forward.manifest.bundleDigest, expectedCommitSequence: frontier };
  const importingFile = file(importing); const imported = cli(['store', 'import', '--db', importDb, '--request-file', importingFile]); sample(imported.receipt);
  fs.rmSync(path.join(root, forwardPath), { recursive: true });
  const replay = cli(['store', 'import', '--db', importDb, '--request-file', importingFile]); assert.deepEqual(replay.receipt, imported.receipt); assert.equal(replay.domainWrites, false);
  assert.equal(read(importDb, task2).snapshot.title, 'Forward imported capsule'); assert.deepEqual(read(importDb, taskId).snapshot, before.snapshot);

  const linked = path.join(parent, 'linked'); git(['worktree', 'add', '--quiet', '--detach', linked]);
  const attached = cli(['store', 'attach', '--primary-root', root, '--db', db, '--project-id', projectId], true, linked);
  cli(['store', 'attachment'], true, linked); assert.deepEqual(read('@attached', taskId, linked).snapshot, read(db, taskId).snapshot);
  const edited = write(identity, { kind: 'capsule.update', taskId: task2, expectedRevision: 1, content: { ...content, title: 'Edited from attached workspace' } }, '@attached', linked, attached.attachment.workspaceId);
  assert.equal(edited.report.recovery[0].reused, true); assert.equal(fs.existsSync(path.join(linked, '.hadara/backups')), false);
  cli(['store', 'detach', '--attachment-digest', attached.attachment.digest], true, linked);
  cli(['store', 'read', '--db', '@attached', '--project-id', projectId], false, linked);
  assert.equal(fs.existsSync(path.join(root, 'tasks')), false); assert.equal(fs.existsSync(path.join(root, '.hadara/store/binding.json')), false);

  sample({ ...publicBundle, domainWrites: true }, false, 'read/export mutation forbidden');
  sample({ ...verified, verification: undefined }, false, 'success requires proof verification');
  sample({ ...imported, receipt: undefined }, false, 'success requires destination receipt');
  sample({ ...attached, attachment: undefined }, false, 'success requires valid attachment');
  sample({ ...policy, retain: 31 }, false, 'retention limit');
  sample({ ...policy, includePrivate: false }, false, 'private scope required');
  sample({ ...importing, bundlePath: '.hadara/exports/not-private' }, false, 'import namespace required');
  sample({ ...importing, context: { ...importing.context, actorId: ' actor ' } }, false, 'scoped identity cannot change under trimming');
  const finalRestored = read(destination);
  const schemas = JSON.parse(fs.readFileSync(path.join(repo, 'src/schemas/schema-index.json'))).schemas.map(x => ({ id: x.id, value: JSON.parse(fs.readFileSync(path.join(repo, x.path))) }));
  const python = String.raw`import json,sys
from jsonschema import Draft202012Validator
from referencing import Registry,Resource
p=json.load(sys.stdin); resources=[]; schemas={}
for item in p['schemas']:
    schema=item['value']; Draft202012Validator.check_schema(schema)
    resource=Resource.from_contents(schema); resources.extend([(schema['$id'],resource),(item['id'],resource)]); schemas[item['id']]=schema
registry=Registry().with_resources(resources)
for item in p['samples']:
    errors=list(Draft202012Validator(schemas[item['schemaId']],registry=registry).iter_errors(item['value']))
    if bool(errors)==item['expected']: raise AssertionError(item['label']+': '+str([str(e.absolute_path) for e in errors[:3]]))
print(json.dumps({'validator':'Draft202012Validator','schemas':len(schemas),'samples':len(p['samples']),'agreement':True}))
`;
  const standard = run(process.env.CODEX_PRIMARY_RUNTIME_PYTHON || 'python', ['-c', python], repo, JSON.stringify({ schemas, samples })); assert.equal(standard.status, 0, standard.stderr);
  console.log(JSON.stringify({ schemaVersion: 'hadara.s5.cli-verification.v1', ok: true, cliInvocations: calls, standardSchema: JSON.parse(standard.stdout),
    runtime: { nodeVersion: process.versions.node, platform: process.platform }, actualCommandExecutions: 2,
    originalProofs: before.inspection.counts.proofs, restoredProofs: finalRestored.inspection.counts.proofs,
    privateRedaction: true, generationFences: true, immutableBackupPreserved: true, compatibleImportReplay: true,
    sharedWorktreePolicy: true, noCapsuleMarkdown: true, noBackendActivation: true }, null, 2));
} finally { fs.rmSync(parent, { recursive: true, force: true }); }
