'use strict';

// Run after npm run build: node <this-file>. All domain operations use the built CLI.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const sourceRoot = path.resolve(__dirname, '../../../..');
const cliEntry = path.join(sourceRoot, 'dist/cli/main.js');
const { argvReportFields } = require(path.join(sourceRoot, 'dist/services/validation-execution.js'));
const { decodeOperationalEdit } = require(path.join(sourceRoot, 'dist/services/operational-edit.js'));
const dbPath = '.hadara/store/development/s4-cli.sqlite3';
const projectId = 's4-cli-verifier';
const views = ['TASK', 'HANDOFF', 'EVIDENCE', 'BOARD'];
const privateSentinel = 'S4_PRIVATE_OBSERVATION_ONLY';
let fixtureRoot;
let sequence = 0;
let cliInvocations = 0;
let stage = 'setup';

function hash(bytes) {
  return 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');
}

function run(executable, argv, options = {}) {
  const result = spawnSync(executable, argv, {
    cwd: fixtureRoot, encoding: 'utf8', timeout: 20_000, maxBuffer: 16 * 1024 * 1024,
    windowsHide: true, ...options
  });
  assert.equal(result.error, undefined, `${stage}: child process failed or exceeded its bounded timeout`);
  assert.equal(result.signal, null, `${stage}: child process was interrupted`);
  return result;
}

function cli(argv, expected = { status: 0, ok: true }) {
  cliInvocations += 1;
  const separator = argv.indexOf('--');
  const args = separator < 0 ? [...argv, '--json'] : [...argv.slice(0, separator), '--json', ...argv.slice(separator)];
  const result = run(process.execPath, [cliEntry, ...args]);
  assert.equal(result.status, expected.status, `${stage}: ${argv.slice(0, 2).join(' ')} exit ${result.status}; stderr=${result.stderr.slice(0, 1000)}; stdout=${result.stdout.slice(0, 2000)}`);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, expected.ok, `${stage}: unexpected report success state`);
  return report;
}

function git(argv) {
  const result = run('git', argv);
  assert.equal(result.status, 0, `${stage}: fixture git command failed`);
  return result.stdout;
}

function request(value) {
  const relative = `.hadara/local/requests/request-${++sequence}.json`;
  fs.mkdirSync(path.dirname(path.join(fixtureRoot, relative)), { recursive: true });
  fs.writeFileSync(path.join(fixtureRoot, relative), JSON.stringify(value, null, 2) + '\n');
  return relative;
}

function context(identity) {
  const key = `s4-cli:${++sequence}`;
  return { projectId, storeId: identity.storeId, storeGeneration: identity.generation,
    actorId: 's4-cli-verifier', workspaceId: 's4-cli-fixture', runId: 's4-cli-run', operationId: key, requestKey: key };
}

function mutation(identity, command) {
  const file = request({ schemaVersion: 'hadara.store.request.v1', context: context(identity), command });
  return cli(['store', 'write', '--db', dbPath, '--request-file', file]);
}

function read(taskId) {
  return cli(['store', 'read', '--db', dbPath, '--project-id', projectId, ...(taskId ? ['--task', taskId] : [])]);
}

function domainBasis(report) {
  return { snapshot: report.snapshot, counts: report.inspection.counts, commitSequence: report.inspection.commitSequence };
}

function selectedArgs(taskId) {
  return ['--db', dbPath, '--project-id', projectId, '--task', taskId];
}

async function stdioMcp(messages) {
  cliInvocations += 1;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliEntry, 'mcp', 'serve', '--db', dbPath, '--project-id', projectId], {
      cwd: fixtureRoot, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (error) reject(error); else resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL'); finish(new Error('MCP stdio exceeded the 20-second timeout'));
    }, 20_000);
    child.on('error', (error) => finish(error));
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      if (Buffer.byteLength(stdout) > 16 * 1024 * 1024) {
        child.kill('SIGKILL'); finish(new Error('MCP stdout exceeded the bounded capture size'));
      }
    });
    child.stderr.on('data', (chunk) => { if (stderr.length < 4000) stderr += chunk.toString('utf8'); });
    child.stdin.on('error', (error) => finish(error));
    child.on('close', (code, signal) => {
      try {
        assert.equal(code, 0, `MCP stdio exited with ${code}; signal=${signal}; stderr=${stderr.slice(0, 1000)}`);
        const replies = stdout.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
        assert.equal(replies.length, messages.length, 'MCP must reply once to every request');
        for (const reply of replies) assert.equal(reply.error, undefined, 'MCP returned a protocol/dispatch error');
        finish(undefined, new Map(replies.map((reply) => [reply.id, reply.result])));
      } catch (error) { finish(error); }
    });
    child.stdin.end(messages.map((message) => JSON.stringify(message)).join('\n') + '\n');
  });
}

async function main() {
  assert.ok(fs.existsSync(cliEntry), 'Build dist/cli/main.js before running this verifier');
  fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-s4-cli-'));
  try {
    const childSource = [
      "const fs = require('node:fs');",
      "const counter = '.hadara/local/actual-child-count.txt';",
      "fs.mkdirSync('.hadara/local', { recursive: true });",
      "const previous = fs.existsSync(counter) ? Number(fs.readFileSync(counter, 'utf8')) : 0;",
      "fs.writeFileSync(counter, String(previous + 1));",
      "process.stdout.write('S4 fixture validation passed\\n');", ''
    ].join('\n');
    fs.writeFileSync(path.join(fixtureRoot, 'source.cjs'), childSource);
    git(['init', '--quiet']);
    git(['add', '--', 'source.cjs']);
    git(['-c', 'user.name=S4 Verifier', '-c', 'user.email=s4-verifier@example.invalid', 'commit', '--quiet', '-m', 'S4 fixture source']);
    const validationArgv = [process.execPath, 'source.cjs'];

    stage = 'create native store and capsule';
    const createdStore = cli(['store', 'create', '--db', dbPath, '--project-id', projectId]);
    const identity = createdStore.store;
    let authored = {
      title: 'S4 actual built CLI capsule', goalMarkdown: 'Keep capsule state usable through coherent reads and generated documents.',
      scopeMarkdown: 'One explicit development-store lifecycle.', planMarkdown: 'Edit, validate, assess acceptance, hand off, close, and inspect.',
      notesMarkdown: 'S4 initial note for revision-guarded editing.',
      acceptance: [{ id: 'AC-1', criterion: 'The real fixture command executes successfully and its result is reviewed.', origin: 'original',
        required: true, deferrable: false, status: 'Pending', rawStatus: 'Pending', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] }],
      validationChecks: [{ id: 'check:fixture', label: 'Actual fixture command', required: true,
        argvHash: argvReportFields(validationArgv, false).argvHash, requiredProvenance: 'executed', evidenceRefs: [] }],
      risks: [], handoff: []
    };
    const created = mutation(identity, { kind: 'capsule.create', content: authored });
    const taskId = created.receipt.taskId;
    const alias = created.receipt.alias;
    assert.equal(created.receipt.revision, 1);

    stage = 'materialize and apply revision-guarded edits';
    const firstDraft = '.hadara/local/edits/first.md';
    const staleDraft = '.hadara/local/edits/stale.md';
    const beforeDrafts = domainBasis(read(taskId));
    for (const output of [firstDraft, staleDraft]) {
      const prepared = cli(['store', 'edit', ...selectedArgs(taskId), '--output', output]);
      assert.equal(prepared.domainWrites, false);
      assert.equal(prepared.edit.baseRevision, 1);
    }
    assert.deepEqual(domainBasis(read(taskId)), beforeDrafts, 'Draft preparation must not mutate domain state');
    const firstPath = path.join(fixtureRoot, firstDraft);
    const oldDraftText = fs.readFileSync(firstPath, 'utf8');
    const editedText = oldDraftText.replace('S4 initial note for revision-guarded editing.', 'S4 edited note preserved exactly.');
    assert.notEqual(editedText, oldDraftText);
    fs.writeFileSync(firstPath, editedText);
    authored = decodeOperationalEdit(editedText).content;
    const editRequest = request({ schemaVersion: 'hadara.store.edit.request.v1', context: context(identity), editFile: firstDraft });
    const applied = cli(['store', 'apply-edit', '--db', dbPath, '--request-file', editRequest]);
    assert.equal(applied.receipt.revision, 2);
    const afterApply = domainBasis(read(taskId));
    assert.equal(afterApply.snapshot.content.notesMarkdown, authored.notesMarkdown);
    const replay = cli(['store', 'apply-edit', '--db', dbPath, '--request-file', editRequest]);
    assert.equal(replay.replayed, true);
    assert.equal(replay.domainWrites, false);
    assert.deepEqual(replay.receipt, applied.receipt, 'Identical edit retry must retain the first receipt');
    const stalePath = path.join(fixtureRoot, staleDraft);
    const staleBytes = fs.readFileSync(stalePath);
    const staleRequest = request({ schemaVersion: 'hadara.store.edit.request.v1', context: context(identity), editFile: staleDraft });
    const conflict = cli(['store', 'apply-edit', '--db', dbPath, '--request-file', staleRequest], { status: 1, ok: false });
    assert.ok(conflict.issues.some((issue) => issue.code === 'REVISION_CONFLICT'));
    assert.deepEqual(fs.readFileSync(stalePath), staleBytes, 'Conflicting draft must survive');
    assert.equal(fs.readFileSync(firstPath, 'utf8'), editedText, 'Applied draft must survive');
    assert.deepEqual(domainBasis(read(taskId)), afterApply, 'Retry/conflict must not create another revision or operation');

    stage = 'real validation and durable replay';
    const validationRequest = request({ schemaVersion: 'hadara.store.request.v1', context: context(identity),
      command: { kind: 'validation.begin', taskId, expectedRevision: 2, checkId: 'check:fixture' } });
    const validationArgs = ['store', 'validate', '--db', dbPath, '--request-file', validationRequest, '--timeout-ms', '5000', '--', ...validationArgv];
    const validation = cli(validationArgs);
    assert.equal(validation.validation.commandExecuted, true);
    assert.equal(validation.validation.state, 'completed');
    assert.equal(validation.validation.status, 'Passed');
    assert.equal(validation.validation.observation.validation.subject.state, 'stable');
    const validated = read(taskId);
    assert.equal(validated.snapshot.content.acceptance[0].status, 'Pending', 'Executed checks must not auto-author acceptance');
    const validationReplay = cli(validationArgs);
    assert.equal(validationReplay.replayed, true);
    assert.equal(validationReplay.validation.commandExecuted, false);
    assert.deepEqual(validationReplay.resultReceipt, validation.resultReceipt);
    assert.equal(fs.readFileSync(path.join(fixtureRoot, '.hadara/local/actual-child-count.txt'), 'utf8'), '1');

    stage = 'explicit acceptance, handoff, and atomic close';
    mutation(identity, { kind: 'evidence.append', taskId,
      evidence: { category: 'note', outcome: 'recorded', visibility: 'private', summary: privateSentinel,
        attachments: [{ text: privateSentinel, visibility: 'private', artifactType: 'note' }] } });
    const evidenceId = validation.validation.evidenceId;
    authored.acceptance[0] = { ...authored.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [evidenceId] };
    authored.validationChecks[0].evidenceRefs = [evidenceId];
    const accepted = mutation(identity, { kind: 'capsule.update', taskId, expectedRevision: 2, content: authored });
    const handoff = mutation(identity, { kind: 'capsule.handoff', taskId, expectedRevision: accepted.receipt.revision,
      items: [{ id: 'handoff:complete', phase: 'pre-close', action: 'The fixture implementation and result review are complete.',
        disposition: 'terminal', createTaskAllowed: false, reason: 'No remaining pre-close work.', requiredReading: [], resolutionRefs: [evidenceId] }] });
    const closed = mutation(identity, { kind: 'capsule.close', taskId, expectedRevision: handoff.receipt.revision });
    const closedRead = read(taskId);
    assert.equal(closedRead.snapshot.lifecycle.recordedStatus, 'Done');
    assert.equal(closedRead.snapshot.proofApplicability, 'current');
    assert.equal(closedRead.snapshot.proof.verdict, 'closed-valid');
    assert.equal(closedRead.snapshot.proof.finalRevision, closed.receipt.revision);
    assert.equal(closedRead.inspection.counts.proofs, 1);
    assert.equal(closed.receipt.revision, 5);
    const closedBasis = domainBasis(closedRead);
    assert.ok(!JSON.stringify(closedRead).includes(privateSentinel));

    stage = 'deterministic rendering and export deletion invariance';
    const documents = {};
    const renderReports = {};
    for (const view of views) {
      const args = ['store', 'render', ...selectedArgs(taskId), '--view', view];
      const firstRender = cli(args);
      const secondRender = cli(args);
      assert.deepEqual(secondRender, firstRender, `${view}: repeated rendering must be deterministic`);
      assert.equal(firstRender.document.sha256, hash(firstRender.document.content));
      assert.ok(!firstRender.document.content.includes(privateSentinel));
      const output = `.hadara/exports/s4/${view}.md`;
      const exportArgs = ['store', 'export', ...selectedArgs(taskId), '--view', view, '--output', output];
      const firstExport = cli(exportArgs);
      const secondExport = cli(exportArgs);
      assert.equal(firstExport.output.created, true);
      assert.equal(secondExport.output.reused, true);
      assert.equal(secondExport.domainWrites, false);
      assert.equal(fs.readFileSync(path.join(fixtureRoot, output), 'utf8'), firstRender.document.content);
      fs.unlinkSync(path.join(fixtureRoot, output));
      const reexported = cli(exportArgs);
      assert.equal(reexported.output.created, true);
      assert.equal(reexported.output.sha256, firstExport.output.sha256);
      assert.equal(cli(args).document.sha256, firstRender.document.sha256);
      assert.deepEqual(domainBasis(read(taskId)), closedBasis, `${view}: export/reuse/deletion/re-export must preserve revision and proof`);
      documents[view] = { sha256: firstRender.document.sha256, byteLength: firstRender.document.byteLength, snapshotDigest: firstRender.document.snapshotDigest };
      renderReports[view] = firstRender;
    }

    stage = 'actual TUI snapshot and MCP stdio parity';
    const tui = cli(['tui', '--snapshot', ...selectedArgs(taskId), '--view', 'HANDOFF', '--width', '100', '--height', '32']);
    assert.equal(tui.schemaVersion, 'hadara.tui.store.snapshot.v1');
    assert.equal(tui.domainWrites, false);
    assert.equal(tui.readModel.snapshot.proofApplicability, 'current');
    assert.ok(tui.text.includes('HADARA Work Console'));
    assert.ok(tui.text.includes('HANDOFF'));
    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'hadara.store.read', arguments: { taskId } } },
      ...views.map((view, index) => ({ jsonrpc: '2.0', id: 4 + index, method: 'tools/call',
        params: { name: 'hadara.store.render', arguments: { taskId, view } } }))
    ];
    const replies = await stdioMcp(messages);
    const metadata = replies.get(1).capabilities._meta;
    assert.equal(metadata['hadara/readOnly'], true);
    assert.equal(metadata['hadara/writes'], false);
    assert.equal(metadata['hadara/readEffects'], 'sqlite-wal-coordination');
    const tools = replies.get(2).tools;
    const toolNames = tools.map((tool) => tool.name);
    assert.deepEqual(toolNames, ['hadara.store.read', 'hadara.store.render', 'hadara.policy.evaluate', 'hadara.tools.list']);
    assert.ok(tools.every((tool) => tool.annotations.readOnlyHint));
    const mcpRead = JSON.parse(replies.get(3).content[0].text);
    assert.deepEqual(mcpRead.snapshot, closedRead.snapshot, 'MCP and CLI must expose the same selected snapshot');
    assert.deepEqual(mcpRead.inspection.counts, closedRead.inspection.counts);
    assert.equal(mcpRead.inspection.commitSequence, closedRead.inspection.commitSequence);
    assert.deepEqual(tui.readModel, mcpRead, 'TUI and MCP must use the same coherent public read model');
    for (const [index, view] of views.entries()) {
      assert.deepEqual(JSON.parse(replies.get(4 + index).content[0].text), renderReports[view], `${view}: CLI/MCP render parity`);
    }

    stage = 'final invariants';
    const finalRead = read(taskId);
    assert.deepEqual(domainBasis(finalRead), closedBasis, 'All read transports must leave domain state unchanged');
    for (const absent of ['tasks', 'docs', '.hadara/store/binding.json', '.hadara/project.json']) {
      assert.equal(fs.existsSync(path.join(fixtureRoot, absent)), false, `Unexpected physical/default authority path: ${absent}`);
    }
    assert.deepEqual(git(['ls-files']).trim().split('\n'), ['source.cjs']);
    assert.equal(git(['diff', '--exit-code']), '');
    assert.equal(fs.readFileSync(path.join(fixtureRoot, 'source.cjs'), 'utf8'), childSource);
    process.stdout.write(JSON.stringify({
      schemaVersion: 'hadara.s4.cli.verification.v1', ok: true,
      runtime: { node: process.versions.node, platform: process.platform, sqlite: finalRead.inspection.runtime.sqliteVersion },
      cliInvocations, task: { alias, finalRevision: finalRead.snapshot.contentRevision.revision, revisionDigest: finalRead.snapshot.contentRevision.digest },
      close: { proofCount: finalRead.inspection.counts.proofs, verdict: finalRead.snapshot.proof.verdict,
        applicability: finalRead.snapshot.proofApplicability, basisDigest: finalRead.snapshot.proof.evaluation.basisDigest },
      validation: { actualChildExecutions: 1, pendingAttempts: finalRead.inspection.counts.pendingAttempts,
        sourceManifestHash: validation.validation.observation.validation.subject.before.manifestHash,
        requestReplayPreserved: true, acceptanceRemainedPendingUntilExplicitUpdate: true },
      edits: { appliedRevision: applied.receipt.revision, replayPreserved: true, staleConflict: 'REVISION_CONFLICT', bothInputsPreserved: true },
      documents, exports: { views: views.length, repeated: true, deletedAndReexported: true, domainAndProofUnchanged: true },
      transports: { tui: tui.schemaVersion, mcpTools: toolNames, actualStdioRoundTrip: true, sharedSnapshotParity: true, renderParity: true },
      counts: finalRead.inspection.counts,
      invariants: { capsuleMarkdownRequired: false, defaultBindingCreated: false, trackedMarkdownFiles: 0, sourceUnchanged: true, privateObservationOmitted: true }
    }, null, 2) + '\n');
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  process.stderr.write(JSON.stringify({ ok: false, stage, error: String(error && error.message || error).slice(0, 6000) }) + '\n');
  process.exitCode = 1;
});
