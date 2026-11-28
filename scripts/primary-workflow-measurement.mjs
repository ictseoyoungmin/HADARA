#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { digest, hostIdentity, initializeGit, markdownChurn, options, packageIdentity, requireSuccess, round, runJson, saveReport, trackedMarkdownSnapshot } from './measurement-support.mjs';

const args = options(process.argv.slice(2), ['--cli', '--artifact', '--backend', '--profile', '--project', '--output', '--target-ms', '--installation-mode', '--installation-duration-ms']);
const cli = path.resolve(args.get('--cli') ?? 'dist/cli/main.js');
const backend = args.get('--backend') ?? 'sqlite';
if (!['sqlite', 'legacy'].includes(backend)) throw new Error('--backend must be sqlite or legacy.');
const profile = args.get('--profile') ?? 'standard';
const targetMs = Number(args.get('--target-ms') ?? 15000);
const reportedInstallationMs = args.has('--installation-duration-ms') ? Number(args.get('--installation-duration-ms')) : null;
if (!Number.isFinite(targetMs) || targetMs <= 0 || reportedInstallationMs !== null && (!Number.isFinite(reportedInstallationMs) || reportedInstallationMs < 0)) throw new Error('Durations must be finite and nonnegative; the advisory target must be positive.');
const root = args.has('--project') ? path.resolve(args.get('--project')) : fs.mkdtempSync(path.join(os.tmpdir(), `hadara-workflow-${backend}-`));
if (!fs.existsSync(root)) fs.mkdirSync(root, { recursive: true });
if (fs.readdirSync(root).length) throw new Error('A workflow measurement requires an empty disposable project.');
const calls = [];
const actions = [];
const started = performance.now();
let stage = 'init';
let beforeMarkdown;
let taskId;
let capsule;
let firstCapsuleMs;
let firstCurrentState;
let finalState = 'unknown';
let closeReceipt;
let validationEvidence;
let error;

function call(step, kind, argv, accept) {
  stage = step;
  const result = runJson(cli, root, argv);
  calls.push({ step, kind, argv, ...result.sample });
  if (accept) { if (!accept(result)) throw new Error(`${step}: ${JSON.stringify(result.sample)}`); }
  else requireSuccess(result, step);
  actions.push({ order: actions.length + 1, actor: 'cli', category: kind, step, domainWrites: result.report.domainWrites ?? null,
    evidenceId: result.report.operation?.validation?.evidenceId ?? result.report.evidence?.id ?? null,
    receipt: result.report.operation?.receipt ?? null });
  return result.report;
}

function write(relative, value, category, reason) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const before = fs.existsSync(file) ? digest(fs.readFileSync(file)) : null;
  const bytes = typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n';
  fs.writeFileSync(file, bytes);
  actions.push({ order: actions.length + 1, actor: 'scripted-author', category, path: relative, reason, before, after: digest(bytes), byteLength: Buffer.byteLength(bytes) });
}

try {
  if (backend === 'sqlite') {
    const plan = call('init-plan', 'setup', ['init', '--preset', 'minimal']);
    call('init-execute', 'setup', ['init', '--preset', 'minimal', '--execute', '--plan-hash', plan.planHash]);
  } else {
    // Current CLI init correctly creates DB projects. Construct the retained file
    // fixture through its installed legacy owner, then measure real CLI work.
    const require = createRequire(import.meta.url);
    const { initProject } = require(path.resolve(cli, '..', '..', 'init/project.js'));
    const initialized = initProject(root, profile, { silent: true });
    if (!initialized.ok) throw new Error('The retained legacy fixture initializer failed.');
    actions.push({ order: actions.length + 1, actor: 'installed-legacy-owner-api', category: 'fixture-setup',
      step: 'legacy-fixture-init', schemaVersion: initialized.schemaVersion, writtenPaths: initialized.actions.filter((action) => action.status === 'created').map((action) => action.path) });
  }
  write('numbers.cjs', 'module.exports.add = (left, right) => left + right;\n', 'fixture-setup', 'Synthetic substantive source used by the real child check.');
  write('check.cjs', "const assert = require('node:assert/strict');\nconst fs = require('node:fs');\nconst { add } = require('./numbers.cjs');\nassert.equal(add(2, 3), 5);\nassert.equal(add(-2, 3), 1);\nfs.mkdirSync('.hadara/local', {recursive:true});\nfs.appendFileSync('.hadara/local/executions.txt', 'x');\n", 'fixture-setup', 'Execute real assertions and retain an invocation counter outside source inputs.');
  initializeGit(root);
  beforeMarkdown = trackedMarkdownSnapshot(root);
  const empty = call('inspect-empty', 'primary', ['task', 'status']);
  firstCurrentState = { method: 'actual CLI JSON read', schemaVersion: empty.schemaVersion, command: empty.command,
    physicalStateDocumentRequired: backend === 'legacy', responseBytes: calls.at(-1).stdoutBytes };
  const created = call('create', 'primary', ['task', 'create', 'Measured native and file lifecycle']);
  taskId = created.operation?.receipt?.alias ?? created.taskId;
  capsule = created.task?.capsule;
  if (!taskId || backend === 'legacy' && !capsule) throw new Error('task.create did not return the selected backend identity.');
  firstCapsuleMs = round(performance.now() - started);
  call('inspect-task', 'primary', ['task', 'status', '--task', taskId]);
  const command = [process.execPath, 'check.cjs'];
  if (backend === 'sqlite') {
    const require = createRequire(import.meta.url);
    const { argvReportFields } = require(path.resolve(cli, '..', '..', 'services/validation-execution.js'));
    const content = { title: 'Measured native and file lifecycle', goalMarkdown: 'Observe real validation, explicit authored acceptance and guarded close.',
      scopeMarkdown: 'A synthetic two-assertion project; external dogfood is a separate gate.', planMarkdown: 'Author; execute; bind acceptance; hand off; close.', notesMarkdown: '',
      acceptance: [{ id: 'AC-1', criterion: 'Both addition assertions pass in an executed child.', origin: 'original', required: true, deferrable: false,
        status: 'Pending', rawStatus: 'Pending', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] }],
      validationChecks: [{ id: 'VC-1', label: 'Addition assertions', required: true, argvHash: argvReportFields(command, false).argvHash,
        requiredProvenance: 'executed', evidenceRefs: [] }], risks: [], handoff: [] };
    write('.hadara/local/content.json', content, 'domain-authoring', 'Declare intent, acceptance and the exact executable check.');
    call('author-contract', 'authoring', ['task', 'update', '--task', taskId, '--expected-revision', '1', '--content-file', '.hadara/local/content.json']);
    const validationArgs = ['validation', 'run', '--task', taskId, '--check', 'VC-1', '--expected-revision', '2', '--request-key', 'measurement-check', '--', ...command];
    const validated = call('validate', 'primary', validationArgs);
    validationEvidence = validated.operation?.validation?.evidenceId;
    if (!validationEvidence || validated.operation.validation.commandExecuted !== true) throw new Error('Expected real validation execution and evidence identity.');
    const retried = call('retry-validation', 'verification-probe', validationArgs);
    if (retried.operation?.validation?.commandExecuted !== false) throw new Error('A retry executed the check again.');
    content.acceptance[0] = { ...content.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [validationEvidence] };
    write('.hadara/local/content.json', content, 'domain-authoring', 'Explicitly judge acceptance from observed executed evidence.');
    call('author-acceptance', 'authoring', ['task', 'update', '--task', taskId, '--expected-revision', '2', '--content-file', '.hadara/local/content.json']);
    write('.hadara/local/handoff.json', [{ id: 'H-1', phase: 'post-close', action: 'The scoped measurement is complete.', disposition: 'terminal', createTaskAllowed: false,
      reason: 'No continuation is implied by this synthetic fixture.', requiredReading: [], resolutionRefs: [] }], 'domain-authoring', 'Author explicit post-close handoff.');
    call('author-handoff', 'authoring', ['task', 'handoff', '--task', taskId, '--expected-revision', '3', '--content-file', '.hadara/local/handoff.json']);
    const review = call('close-review', 'primary', ['task', 'close', '--task', taskId, '--dry-run']);
    const closed = call('close-execute', 'primary', ['task', 'close', '--task', taskId, '--expected-revision', '4', '--request-key', 'measurement-close', '--plan-hash', review.close.planHash]);
    finalState = closed.close?.closeState ?? 'unknown';
    closeReceipt = closed.operation?.receipt;
    if (fs.existsSync(path.join(root, 'tasks')) || fs.existsSync(path.join(root, 'docs/TASK_BOARD.md'))) throw new Error('The DB lifecycle generated operational Markdown.');
  } else {
    authorLegacy(null);
    const validated = call('validate', 'primary', ['validation', 'run', '--task', taskId, '--check', 'Addition assertions', '--update-task', '--', ...command]);
    validationEvidence = validated.evidence?.id;
    if (!validationEvidence) throw new Error('Expected executed legacy evidence.');
    authorLegacy(validationEvidence);
    const historyPath = `${capsule}/TASK.md`;
    write(historyPath, fs.readFileSync(path.join(root, historyPath), 'utf8') + `| ${new Date().toISOString().slice(0, 10)} | Done | Executed evidence and authored acceptance are complete. |\n`,
      'manual-bookkeeping', 'The retained file close contract requires an authored Done History row; command-owned Identity is preserved.');
    const review = call('close-review', 'primary', ['task', 'close', '--task', taskId, '--dry-run'], (result) => Boolean(result.report?.planHash) && (result.report.ok === true || result.report.primaryNextAction?.id === 'closePlan-execute-reviewed-plan'));
    const closed = call('close-execute', 'primary', ['task', 'close', '--task', taskId, '--execute', '--plan-hash', review.planHash]);
    finalState = closed.closeState ?? 'unknown';
  }
  if (fs.readFileSync(path.join(root, '.hadara/local/executions.txt'), 'utf8') !== 'x') throw new Error('The real check did not execute exactly once.');
  if (finalState !== 'closed-valid') throw new Error(`Expected closed-valid; observed ${finalState}.`);
} catch (caught) { error = { code: 'PRIMARY_WORKFLOW_DROPOUT', stage, message: caught.message }; }

const authorActions = actions.filter((action) => action.actor === 'scripted-author');
const report = { schemaVersion: 'hadara.primaryWorkflow.measurement.v3', command: 'primary.workflow.measurement', ok: !error,
  backend, profile: backend === 'legacy' ? profile : 'minimal', host: hostIdentity(), package: packageIdentity(cli, args.get('--artifact')),
  scenario: 'Synthetic executed lifecycle fixture. Actual external project work is a separate acceptance gate.',
  setupMethod: backend === 'sqlite' ? 'Current installed CLI Init v1 plan/execute.' : 'Retained installed legacy initProject API constructs a file fixture; subsequent lifecycle calls use the installed CLI.', taskId, finalState, closeReceipt,
  metrics: { availableCliToFirstCapsuleMs: firstCapsuleMs ?? null,
    installation: { mode: args.get('--installation-mode') ?? 'available-cli', reportedDurationMs: reportedInstallationMs,
      provenance: 'Caller-supplied metadata; this harness does not install the package or infer registry provenance.' },
    firstCurrentState, cliCallsToCleanClose: calls.length, primaryInvocations: calls.filter((call) => call.kind === 'primary').length,
    totalCliDurationMs: round(calls.reduce((sum, call) => sum + call.durationMs, 0)),
    advisoryDurationTargetMs: targetMs, withinAdvisoryDurationTarget: calls.reduce((sum, call) => sum + call.durationMs, 0) <= targetMs,
    authoredContentWrites: authorActions.filter((action) => action.category === 'domain-authoring').length,
    manualBookkeepingWrites: authorActions.filter((action) => action.category === 'manual-bookkeeping').length,
    bookkeepingDefinition: 'Direct author edits to lifecycle identity/history, revision, proof, evidence ledger/projection or Board state. Intent, acceptance judgment and handoff remain counted authored work.',
    actionCoverage: 'Every script write is in actions; lifecycle writes are invoked through recorded CLI calls. Zero bookkeeping describes this observed scripted route, not human usability.',
    markdownChurn: beforeMarkdown ? markdownChurn(root, beforeMarkdown) : null,
    executionCount: fs.existsSync(path.join(root, '.hadara/local/executions.txt')) ? fs.readFileSync(path.join(root, '.hadara/local/executions.txt'), 'utf8').length : 0,
    responseBytes: calls.reduce((sum, call) => sum + call.stdoutBytes, 0),
    recommendationBehavior: { observedHumanDecisions: 0, acceptanceRate: null, reason: 'Scripted command ordering is not observed human acceptance.' } },
  calls, actions, validationEvidence, issues: error ? [error] : [] };
saveReport(report, args.get('--output'));
if (error) process.exitCode = 1;

function authorLegacy(evidenceId) {
  const taskFile = `${capsule}/TASK.md`;
  const existing = fs.readFileSync(path.join(root, taskFile), 'utf8');
  const identity = existing.slice(0, existing.indexOf('## Goal'));
  const evidence = evidenceId ?? 'TBD';
  const body = `## Goal\n\n| Goal | Notes |\n|---|---|\n| Observe real execution and guarded close. | Synthetic measurement fixture. |\n\n## Scope\n\n| Boundary | Items |\n|---|---|\n| In | Two addition assertions and the task lifecycle. |\n| Out | External project dogfood. |\n\n## Plan\n\n| Step | Action | Status |\n|---|---|---|\n| 1 | Execute both assertions. | ${evidenceId ? 'Done' : 'Pending'} |\n\n## Acceptance\n\n| ID | Criterion | State | Evidence | Reference |\n|---|---|---|---|---|\n| AC-1 | Both addition assertions pass. | ${evidenceId ? 'Met' : 'Pending'} | ${evidence} | check.cjs |\n\n## Validation\n\n| Check | Gate | Status | Detail | Evidence |\n|---|---|---|---|---|\n| Addition assertions | Yes | ${evidenceId ? 'Passed' : 'Not Run'} | Real child command. | ${evidence} |\n\n## Inputs / Constraints\n\n| Source | Role | State | Notes |\n|---|---|---|---|\n| check.cjs | implementation-source | active | Executable assertions. |\n\n## Changes\n\n| Area | Summary |\n|---|---|\n| numbers.cjs | Exercised a synthetic addition implementation. |\n\n## Risks / Follow-ups\n\n| ID | Type | Summary | State | Link |\n|---|---|---|---|---|\n| RF-1 | Follow-up | None. | Closed | N/A |\n\n## Close Summary\n\nBoth assertions executed successfully and explicit scope is complete.\n\n## History\n\n| Date | State | Note |\n|---|---|---|\n| ${new Date().toISOString().slice(0, 10)} | Draft | Measured synthetic task. |\n`;
  write(taskFile, identity + body, 'domain-authoring', evidenceId ? 'Bind acceptance to real evidence; preserve command-owned Identity.' : 'Author intent and check; preserve command-owned Identity.');
  if (!evidenceId) return;
  const handoffFile = `${capsule}/HANDOFF.md`;
  const handoff = fs.readFileSync(path.join(root, handoffFile), 'utf8');
  const heading = handoff.slice(0, handoff.indexOf('## Last Completed'));
  write(handoffFile, `${heading}## Last Completed\n\n| Item | Evidence |\n|---|---|\n| Both addition assertions passed. | ${evidenceId} |\n\n## Pre-Close Operator Action\n\n| Step | Disposition | Create Task | Reason | Required Reading |\n|---|---|---|---|---|\n| No operator action remains. | terminal | no | Scope is complete. | N/A |\n\n## Post-Close Continuation\n\n| Step | Disposition | Create Task | Reason | Required Reading |\n|---|---|---|---|---|\n| No continuation. | terminal | no | Synthetic fixture is complete. | N/A |\n\n## Carry Forward Warnings\n\n| Warning | Impact | Mitigation |\n|---|---|---|\n| None. | N/A | N/A |\n`, 'domain-authoring', 'Author handoff prose and preserve command-owned Identity.');
}
