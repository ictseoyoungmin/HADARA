import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// This is real bounded development against retained external commits, not
// substitute implementations. Originals are read only. All HADARA operations
// use the explicitly selected installed CLI; no runtime service is imported.
// Full reports, backups and external checkouts stay in --output, outside Git.
const scriptPath = fileURLToPath(import.meta.url);
const contentVerifierPath = fileURLToPath(new URL('../tools/dev-surface/package-artifact-content.cjs', import.meta.url));
const { verifyInstalledPackageContents } = createRequire(import.meta.url)(contentVerifierPath);
const resources = fileURLToPath(new URL('./fixtures/s7-external/', import.meta.url));
const parameters = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  const name = process.argv[index], value = process.argv[index + 1];
  assert.ok(['--cli', '--tarball', '--output', '--case-config'].includes(name) && value && !parameters.has(name),
    'Use --cli <installed/main.js> [--tarball <retained.tgz>] --output <new private directory> --case-config <private recipe.json>.');
  parameters.set(name, path.resolve(value));
}
for (const required of ['--cli', '--output', '--case-config']) assert.ok(parameters.has(required), `Missing ${required}.`);
const cliPath = parameters.get('--cli');
const output = parameters.get('--output');
assert.equal(fs.existsSync(output), false, 'Preserve previous runs; select a new output directory.');
assert.ok(cliPath.includes(`${path.sep}node_modules${path.sep}hadara${path.sep}`), 'Select an installed consumer entrypoint.');
fs.mkdirSync(output, { recursive: true, mode: 0o700 });
fs.copyFileSync(scriptPath, path.join(output, 'verifier.mjs'));
fs.copyFileSync(contentVerifierPath, path.join(output, 'package-artifact-content.cjs'));
fs.cpSync(resources, path.join(output, 'fixtures'), { recursive: true });
const packageRoot = path.resolve(path.dirname(cliPath), '../..');
const packageJson = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
const sha = bytes => `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
const digest = value => sha(JSON.stringify(value));
const report = { schemaVersion: 'hadara.s7.external-workflows.v1', ok: false,
  verifierDigest: sha(fs.readFileSync(scriptPath)), contentVerifierDigest: sha(fs.readFileSync(contentVerifierPath)),
  runtime: { node: process.version, platform: process.platform, arch: process.arch,
    python: execFileSync('python3', ['--version'], { encoding: 'utf8' }).trim() },
  candidate: { packageVersion: packageJson.version, cliDigest: sha(fs.readFileSync(cliPath)),
    tarballDigest: parameters.has('--tarball') ? sha(fs.readFileSync(parameters.get('--tarball'))) : null,
    scope: parameters.has('--tarball') ? 'retained-installed-candidate' : 'preliminary-installed-build' },
  projects: [], failures: [] };
const commands = [];
const configuration = JSON.parse(fs.readFileSync(parameters.get('--case-config'), 'utf8'));
assert.equal(configuration.schemaVersion, 'hadara.s7.external-cases.v1');
assert.ok(Array.isArray(configuration.cases) && configuration.cases.length > 0);
const definitions = configuration.cases;
const ids = new Set();
for (const definition of definitions) {
  assert.ok(/^[a-z][a-z0-9-]*$/.test(definition.id) && !ids.has(definition.id));
  ids.add(definition.id);
  assert.ok(['public', 'private'].includes(definition.visibility));
  if (definition.visibility === 'private') assert.ok(/^private-[1-9][0-9]*$/.test(definition.id), 'Private cases use anonymous labels.');
  assert.ok(/^[a-f0-9]{40}$/.test(definition.commit), 'Case recipes bind an exact source commit.');
  for (const name of ['original', 'fixture', 'patch']) definition[name] = path.resolve(path.dirname(parameters.get('--case-config')), definition[name]);
  const relativeOutput = path.relative(definition.original, output);
  assert.ok(relativeOutput.startsWith(`..${path.sep}`) || path.isAbsolute(relativeOutput), 'Keep output outside the original project.');
  for (const name of [definition.source, definition.testPath, ...definition.selection]) {
    assert.ok(typeof name === 'string' && name && !path.isAbsolute(name) && !name.includes('\\')
      && name.split('/').every(part => part && part !== '.' && part !== '..'), 'Use bounded repository-relative source paths.');
  }
  for (const name of ['regression', 'existing']) assert.ok(Array.isArray(definition[name]) && definition[name].length > 0
    && definition[name].every(part => typeof part === 'string' && !part.includes('\0')));
}
json(output, 'private-case-config.json', configuration);
let activeDefinition;

function environment(extra = {}) {
  const env = { ...process.env, ...extra, PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH ?? ''}`,
    PYTHONDONTWRITEBYTECODE: '1' };
  for (const name of Object.keys(env)) if (name.startsWith('GIT_') && !Object.hasOwn(extra, name)) delete env[name];
  return env;
}
function git(root, args, options = {}) {
  return execFileSync('git', ['-C', root, '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args],
    { env: environment(options.env), encoding: options.encoding ?? 'utf8', timeout: 60000,
      maxBuffer: 160 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}
function write(root, relative, value) {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, value, { mode: 0o600 });
}
function json(root, relative, value) { write(root, relative, JSON.stringify(value, null, 2) + '\n'); }
function commit(root, message) {
  git(root, ['-c', 'user.name=S7 External Qualification', '-c', 'user.email=s7@example.invalid', 'commit', '--quiet', '-m', message],
    { env: { GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z' } });
}
function trackedInventory(root) {
  return git(root, ['ls-files', '-z']).split('\0').filter(Boolean).sort().map(name => {
    const filename = path.join(root, name), stat = fs.lstatSync(filename);
    assert.ok(stat.isFile(), `Unsupported tracked entry ${name}.`);
    return { path: name, bytes: stat.size, executable: stat.mode & 0o111, digest: sha(fs.readFileSync(filename)) };
  });
}
function originalState(definition) {
  const head = git(definition.original, ['rev-parse', 'HEAD']).trim();
  assert.equal(head, definition.commit, `The ${definition.id} source commit changed; review the fixture before running it.`);
  return { head, trackedStatus: git(definition.original, ['status', '--porcelain=v1', '--untracked-files=no']),
    sourceDigest: sha(fs.readFileSync(path.join(definition.original, definition.source))) };
}
function extractCommittedProject(definition) {
  const root = path.join(output, definition.id, 'project');
  fs.mkdirSync(root, { recursive: true });
  fs.copyFileSync(definition.fixture, path.join(output, definition.id, 'regression-source'));
  fs.copyFileSync(definition.patch, path.join(output, definition.id, 'source.patch'));
  const archive = git(definition.original, ['archive', '--format=tar', definition.commit, ...definition.selection], { encoding: 'buffer' });
  execFileSync('tar', ['-xf', '-', '-C', root], { input: archive, timeout: 60000 });
  git(root, ['init', '--quiet', '--initial-branch=s7-external', '--object-format=sha1']);
  git(root, ['add', '-f', '--', '.']);
  commit(root, 'Independent committed external source snapshot');
  const inventory = trackedInventory(root);
  const committed = git(definition.original, ['ls-tree', '-r', '-z', definition.commit, '--', ...definition.selection])
    .split('\0').filter(Boolean).map(row => {
      const [metadata, name] = row.split('\t');
      const [mode, kind, oid] = metadata.split(' ');
      assert.equal(kind, 'blob');
      return { path: name, mode, oid };
    }).sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
  assert.deepEqual(inventory.map(entry => entry.path), committed.map(entry => entry.path), 'Archive must retain the exact selected committed file inventory.');
  for (const entry of committed) {
    const bytes = fs.readFileSync(path.join(root, entry.path));
    const blob = crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
    assert.equal(blob, entry.oid, `Archived source differs from its committed blob: ${entry.path}.`);
  }
  json(output, `${definition.id}/external-source-inventory.json`, inventory);
  return { root, archiveDigest: sha(archive), inventory, selectedCommit: git(root, ['rev-parse', 'HEAD']).trim() };
}
function cli(definition, root, args, expected = true) {
  const separator = args.indexOf('--');
  const head = separator < 0 ? args : args.slice(0, separator);
  const child = separator < 0 ? [] : args.slice(separator);
  const started = performance.now();
  const result = spawnSync(process.execPath, [cliPath, ...head, '--project', root, '--json', ...child],
    { cwd: root, env: environment(), encoding: 'utf8', timeout: 60000, maxBuffer: 16 * 1024 * 1024 });
  const sequence = commands.length + 1;
  const label = `${String(sequence).padStart(3, '0')}-${head.slice(0, 2).join('-')}`;
  write(output, `${definition.id}/commands/${label}.stdout`, result.stdout ?? '');
  write(output, `${definition.id}/commands/${label}.stderr`, result.stderr ?? '');
  const observation = { sequence, project: definition.id, command: head.slice(0, 2).join('.'),
    argv: args, exitCode: result.status, elapsedMs: performance.now() - started, bytes: Buffer.byteLength(result.stdout ?? '') };
  commands.push(observation);
  assert.equal(result.error, undefined, `${label}: ${result.error}`);
  let value;
  try { value = JSON.parse(result.stdout); }
  catch { assert.fail(`${label}: CLI returned invalid JSON; raw output is retained.`); }
  if (expected === true) {
    assert.equal(result.status, 0, `${label}: ${JSON.stringify(value.issues ?? value.error ?? value)}`);
    assert.equal(value.ok, true, `${label} did not succeed.`);
  } else {
    assert.notEqual(result.status, 0, `${label} must reject the selected input.`);
    assert.equal(value.ok, false);
    if (typeof expected === 'string') {
      const codes = [...(value.issues ?? []).map(issue => issue.code), value.error?.code];
      assert.ok(codes.includes(expected), `${label}: expected ${expected}, found ${JSON.stringify(codes)}`);
    }
  }
  return value;
}
function read(definition, root, taskId) {
  return cli(definition, root, ['task', 'read', '--task', taskId, '--detail', 'full']);
}
function status(definition, root, taskId) {
  return cli(definition, root, ['task', 'status', ...(taskId ? ['--task', taskId] : []), '--detail', 'full']);
}
function noCapsuleFiles(root) {
  for (const filename of ['tasks', 'docs/TASK_BOARD.md', 'TASK.md', 'HANDOFF.md', 'EVIDENCE.md']) {
    assert.equal(fs.existsSync(path.join(root, filename)), false, `Unexpected capsule file ${filename}.`);
  }
}
function authoredDraft(definition, root, taskId, content, key) {
  const draft = `.hadara/local/edits/${key}.md`;
  cli(definition, root, ['task', 'edit', '--task', taskId, '--output', draft]);
  let text = fs.readFileSync(path.join(root, draft), 'utf8');
  for (const [name, value] of Object.entries(content)) {
    const expression = new RegExp(`(<!-- hadara:edit:[a-f0-9]{64}:${name}:(markdown|json) -->\\n)([\\s\\S]*?)(\\n<!-- /hadara:edit:[a-f0-9]{64}:${name} -->)`);
    assert.ok(expression.test(text), `Missing authored section ${name}.`);
    text = text.replace(expression, (_match, begin, kind, _body, end) => begin
      + (kind === 'json' ? '```json\n' + JSON.stringify(value, null, 2) + '\n```' : value) + end);
  }
  write(root, draft, text);
  return cli(definition, root, ['task', 'apply-edit', '--edit-file', draft, '--request-key', key]).document.receipt;
}
function discoverCheck(definition, root, taskId, id, argv) {
  const rejected = cli(definition, root, ['validation', 'run', '--task', taskId, '--check', id, '--', ...argv], 'VALIDATION_CHECK_NOT_FOUND');
  assert.equal(rejected.domainWrites, false);
  const message = rejected.nextActions.find(action => action.message.includes('validationChecks'))?.message ?? '';
  const found = message.match(/(\{"id":.*\})$/);
  assert.ok(found, 'A missing declared check must return actionable authoring guidance.');
  const check = JSON.parse(found[1]);
  assert.equal(check.id, id);
  assert.equal(check.argvHash, sha(argv.join('\0')));
  assert.equal(check.requiredProvenance, 'executed');
  return check;
}
function validate(definition, root, taskId, revision, id, argv, key, passed = true) {
  const args = ['validation', 'run', '--task', taskId, '--check', id, '--expected-revision', String(revision),
    '--request-key', key, '--timeout-ms', '30000', '--', ...argv];
  const value = cli(definition, root, args, passed);
  assert.equal(value.operation.validation.commandExecuted, true);
  assert.equal(value.operation.validation.state, 'completed');
  assert.equal(value.operation.validation.status, passed ? 'Passed' : 'Failed');
  if (!passed) assert.ok(JSON.stringify(value).includes(definition.failurePattern), 'The actual expected regression must fail.');
  if (passed) {
    const capture = value.operation.validation.observation.execution.capture;
    const observed = `${capture.stdoutPreview}\n${capture.stderrPreview}`;
    const count = observed.match(/^# tests (\d+)$/m) ?? observed.match(/Ran (\d+) tests? in/);
    assert.ok(count, 'The executed test report must include its actual test count.');
    assert.equal(Number(count[1]), id === 'check:regression' ? definition.regressionTests : definition.existingTests);
  }
  return { args, value, receipt: value.operation.resultReceipt };
}
function handoff(definition, root, taskId, revision, key, evidenceRefs) {
  const items = [{ id: 'handoff:closed', phase: 'pre-close', action: 'The bounded external regression is fixed and verified.',
    disposition: 'terminal', createTaskAllowed: false, reason: 'Local qualification is complete; original repository and remote remain unchanged.',
    requiredReading: [], resolutionRefs: evidenceRefs }];
  const filename = `.hadara/local/${key}.json`;
  json(root, filename, items);
  return cli(definition, root, ['task', 'handoff', '--task', taskId, '--expected-revision', String(revision),
    '--content-file', filename, '--request-key', key]).operation.receipt;
}
function close(definition, root, taskId, revision, key) {
  const value = cli(definition, root, ['task', 'close', '--task', taskId, '--expected-revision', String(revision),
    '--request-key', key, '--detail', 'full']);
  assert.equal(value.close.closeState, 'closed-valid');
  return value.operation.receipt;
}
function recoverCopy(definition, root, closed, backupPath) {
  const restoredRoot = path.join(output, definition.id, 'recovered');
  fs.mkdirSync(restoredRoot);
  for (const entry of trackedInventory(root)) {
    write(restoredRoot, entry.path, fs.readFileSync(path.join(root, entry.path)));
    if (entry.executable) fs.chmodSync(path.join(restoredRoot, entry.path), 0o755);
  }
  fs.cpSync(path.join(root, '.git'), path.join(restoredRoot, '.git'), { recursive: true });
  fs.cpSync(path.join(root, backupPath), path.join(restoredRoot, backupPath), { recursive: true });
  cli(definition, restoredRoot, ['task', 'status', '--task', closed.identity.id, '--detail', 'full'], 'STORE_MISSING');
  assert.equal(fs.existsSync(path.join(restoredRoot, '.hadara/store/project.sqlite3')), false);
  const plan = cli(definition, restoredRoot, ['store', 'recover', '--backup', backupPath]);
  const recovered = cli(definition, restoredRoot, ['store', 'recover', '--backup', backupPath,
    '--execute', '--plan-hash', plan.planHash, '--known-writers-stopped']);
  assert.deepEqual(read(definition, restoredRoot, closed.identity.id).readModel.snapshot, closed);
  return { root: restoredRoot, recovered };
}

function runProject(definition) {
  const before = originalState(definition);
  assert.equal(before.trackedStatus, '', `Original ${definition.id} has tracked changes; preserve them and review scope.`);
  const firstCommand = commands.length;
  let result;
  try {
    const source = extractCommittedProject(definition), root = source.root;
    const version = cli(definition, root, ['version']);
    assert.equal(version.packageVersion, packageJson.version);
    assert.equal(path.resolve(version.cliEntry), cliPath);
    const initArgs = ['init', '--preset', 'minimal', '--adopt'];
    const plan = cli(definition, root, initArgs);
    assert.equal(plan.projectMode, 'brownfield');
    cli(definition, root, [...initArgs, '--execute', '--plan-hash', plan.planHash]);
    noCapsuleFiles(root);
    write(root, definition.testPath, fs.readFileSync(definition.fixture));
    git(root, ['add', '--all']);
    commit(root, 'Prepare isolated HADARA workflow and external regression');
    const afterInit = trackedInventory(root);
    const empty = status(definition, root);
    const task = cli(definition, root, ['task', 'create', definition.title, '--request-key', 's7-create']).operation.receipt;
    const taskId = task.taskId;
    const checks = [discoverCheck(definition, root, taskId, 'check:regression', definition.regression),
      discoverCheck(definition, root, taskId, 'check:existing', definition.existing)];
    const content = { title: definition.title, goalMarkdown: definition.criterion,
      scopeMarkdown: `One input-validation defect in ${definition.source}; local isolated qualification only.`,
      planMarkdown: 'Reproduce the real regression, fix its owner, run the existing local suite, hand off, close, resume and recover.',
      notesMarkdown: `External source ${definition.origin} at ${definition.commit}.`,
      acceptance: [{ id: 'AC-1', criterion: definition.criterion, origin: 'original', required: true, deferrable: false,
        status: 'Pending', rawStatus: 'Pending', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] }],
      validationChecks: checks, risks: [], handoff: [] };
    const authored = authoredDraft(definition, root, taskId, content, 's7-author');
    const failure = validate(definition, root, taskId, authored.revision, 'check:regression', definition.regression, 's7-before', false);
    assert.equal(status(definition, root, taskId).readModel.snapshot.contentRevision.revision, authored.revision);
    git(root, ['apply', '--check', definition.patch]);
    git(root, ['apply', definition.patch]);
    git(root, ['add', '--', definition.source]);
    commit(root, definition.title);
    const passed = validate(definition, root, taskId, authored.revision, 'check:regression', definition.regression, 's7-after');
    const existing = validate(definition, root, taskId, authored.revision, 'check:existing', definition.existing, 's7-existing');
    const replay = cli(definition, root, passed.args);
    assert.equal(replay.operation.replayed, true);
    assert.equal(replay.operation.validation.commandExecuted, false);
    assert.deepEqual(replay.operation.resultReceipt, passed.receipt);
    const validated = read(definition, root, taskId).readModel.snapshot;
    assert.ok(validated.evidence.some(entry => entry.id === failure.receipt.evidenceId && entry.outcome === 'failed'));
    assert.ok(validated.evidence.find(entry => entry.id === passed.receipt.evidenceId).resolves.includes(failure.receipt.evidenceId));
    assert.equal(validated.content.acceptance[0].status, 'Pending', 'Passing checks must not auto-author acceptance.');
    content.acceptance[0] = { ...content.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [passed.receipt.evidenceId, existing.receipt.evidenceId] };
    content.validationChecks[0].evidenceRefs = [passed.receipt.evidenceId];
    content.validationChecks[1].evidenceRefs = [existing.receipt.evidenceId];
    const complete = authoredDraft(definition, root, taskId, content, 's7-complete');
    const handed = handoff(definition, root, taskId, complete.revision, 's7-handoff', [passed.receipt.evidenceId, existing.receipt.evidenceId]);
    const receipt = close(definition, root, taskId, handed.revision, 's7-close');
    // Explicit S7 authorization covers next-process resume and recovery after close.
    const resumed = status(definition, root, taskId);
    const closed = resumed.readModel.snapshot;
    assert.equal(resumed.phase, 'closed-valid');
    assert.equal(closed.proof.id, receipt.proofId);
    assert.equal(closed.proofApplicability, 'current');
    assert.deepEqual(resumed.nextActions, []);
    cli(definition, root, ['task', 'export', '--task', taskId, '--view', 'HANDOFF', '--output', '.hadara/exports/handoff.md']);
    fs.rmSync(path.join(root, '.hadara/exports/handoff.md'));
    assert.deepEqual(read(definition, root, taskId).readModel.snapshot, closed);
    const backupPath = '.hadara/backups/s7-closed';
    const backup = cli(definition, root, ['store', 'backup', '--db', '@project', '--project-id', resumed.store.projectId,
      '--output', backupPath, '--include-private']);
    cli(definition, root, ['store', 'backup-inspect', '--backup', backupPath, '--project-id', resumed.store.projectId]);
    const restored = recoverCopy(definition, root, closed, backupPath);
    assert.notEqual(restored.recovered.store.generation, resumed.store.generation);
    cli(definition, restored.root, passed.args, 'REQUEST_GENERATION_MISMATCH');
    const reopen = cli(definition, restored.root, ['task', 'reopen', '--task', taskId, '--expected-revision', String(closed.contentRevision.revision),
      '--reason', 'Reconfirm the restored external project through fresh executions.', '--request-key', 's7-reopen']).operation.receipt;
    const reopened = read(definition, restored.root, taskId).readModel;
    assert.equal(reopened.snapshot.lifecycle.recordedStatus, 'In Progress');
    assert.equal(reopened.inspection.counts.proofs, 1);
    const restoredRegression = validate(definition, restored.root, taskId, reopen.revision, 'check:regression', definition.regression, 's7-restored-regression');
    const restoredExisting = validate(definition, restored.root, taskId, reopen.revision, 'check:existing', definition.existing, 's7-restored-existing');
    content.acceptance[0].evidenceRefs = [restoredRegression.receipt.evidenceId, restoredExisting.receipt.evidenceId];
    content.validationChecks[0].evidenceRefs = [restoredRegression.receipt.evidenceId];
    content.validationChecks[1].evidenceRefs = [restoredExisting.receipt.evidenceId];
    const restoredComplete = authoredDraft(definition, restored.root, taskId, content, 's7-restored-complete');
    const restoredHandoff = handoff(definition, restored.root, taskId, restoredComplete.revision, 's7-restored-handoff', content.acceptance[0].evidenceRefs);
    const reclosed = close(definition, restored.root, taskId, restoredHandoff.revision, 's7-reclose');
    const final = read(definition, restored.root, taskId).readModel;
    assert.equal(final.inspection.counts.proofs, 2);
    assert.notEqual(reclosed.proofId, receipt.proofId);
    assert.equal(final.snapshot.proofApplicability, 'current');
    noCapsuleFiles(root); noCapsuleFiles(restored.root);
    const afterWork = trackedInventory(root);
    const changed = afterWork.filter(entry => afterInit.find(previous => previous.path === entry.path)?.digest !== entry.digest);
    assert.deepEqual(changed.map(entry => entry.path), [definition.source]);
    const sourceEvidence = validated.evidence.find(entry => entry.id === passed.receipt.evidenceId);
    result = { project: definition.id, visibility: definition.visibility,
      ...(definition.visibility === 'public' ? { origin: definition.origin, originalCommit: definition.commit,
        selectedPaths: definition.selection, sourcePath: definition.source, localBaselineCommit: source.selectedCommit } : {}),
      sourceSelection: definition.selection.length ? 'bounded-committed-source-selection' : 'complete-committed-source-snapshot',
      sourceFiles: source.inventory.length, sourceInventoryDigest: digest(source.inventory),
      archiveDigest: source.archiveDigest, originalSourceDigest: before.sourceDigest,
      fixedSourceDigest: sha(fs.readFileSync(path.join(root, definition.source))), patchDigest: sha(fs.readFileSync(definition.patch)),
      regressionDigest: sha(fs.readFileSync(definition.fixture)), regressionTests: definition.regressionTests,
      existingFocusedTests: definition.existingTests, regressionFailedBeforeFix: true, failedEvidenceRetainedAndResolved: true,
      passingCheckAutoAuthoredAcceptance: false, validationRetryExecuted: false, physicalCapsuleMarkdownFiles: 0,
      ordinaryTrackedMarkdownChurn: changed.filter(entry => entry.path.endsWith('.md')).length,
      machineOwnedMetadataEdits: 0, authoredDraftApplications: 3, explicitHandoffWrites: 2,
      authoringDefinitionLookups: 2, unexpectedManualRepairs: 0, plannedRecoveryExecutions: 1,
      initialEmptyStatus: { phase: empty.phase, nextActions: empty.nextActions },
      sourceManifestHash: sourceEvidence.validation.subject.after.manifestHash,
      firstClosedRevision: closed.contentRevision.revision, firstCloseProofId: receipt.proofId,
      restoredGenerationChanged: true, restoredSnapshotMatches: true, inheritedRetryRejected: true,
      reopenedRevision: reopen.revision, reclosedRevision: reclosed.revision, retainedProofs: final.inspection.counts.proofs,
      finalProofApplicability: final.snapshot.proofApplicability, backupManifestDigest: backup.backup.manifestDigest,
      cliInvocations: commands.length - firstCommand,
      statusReadBytes: commands.slice(firstCommand).filter(item => item.command === 'task.status').map(item => item.bytes) };
  } finally {
    const after = originalState(definition);
    assert.deepEqual(after, before, `Original ${definition.id} checkout changed during isolated work.`);
    if (result) {
      result.originalPreserved = true;
      result.originalPreservationScope = 'Exact HEAD, tracked Git status and changed-owner source SHA-256; no original writes. Untracked/private assets are not inventoried.';
      result.originalBeforeDigest = digest(before);
      result.originalAfterDigest = digest(after);
    }
  }
  return result;
}

try {
  if (parameters.has('--tarball')) {
    const bytes = fs.readFileSync(parameters.get('--tarball'));
    assert.equal(sha(bytes), report.candidate.tarballDigest, 'Retained candidate changed during qualification.');
    assert.equal(packageJson.name, 'hadara');
    const content = verifyInstalledPackageContents(bytes, packageRoot);
    Object.assign(report.candidate, { installedContentVerified: true, installedContentDigest: content.digest,
      installedFileCount: content.files, tarballByteLength: bytes.length,
      identityChecked: 'Every installed package file and its bytes match the retained candidate tarball.' });
  }
  for (const definition of definitions) { activeDefinition = definition; report.projects.push(runProject(definition)); }
  report.ok = true;
} catch (error) {
  json(output, 'private-failure.json', { name: error.name, message: error.message, stack: error.stack });
  report.failures.push({ name: error.name, message: !activeDefinition
    ? 'Installed candidate verification failed; inspect the retained private diagnostics.'
    : activeDefinition.visibility === 'private' ? 'Private external case failed; inspect the retained private diagnostics.'
      : 'Public external case failed; inspect the retained private diagnostics.' });
  process.exitCode = 1;
} finally {
  json(output, 'private-command-index.json', commands);
  report.cliInvocations = commands.length;
  report.commandIndexDigest = digest(commands);
  json(output, 'report.json', report);
  console.log(JSON.stringify(report, null, 2));
}
