import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertSchema } from '../../src/core/schema';
import { createInitDocuments, createInitProjectConfig } from '../../src/init/model';
import { handleTaskCommand } from '../../src/cli/task';
import { handleEvidenceCommand } from '../../src/cli/evidence';
import { handleValidationCommand } from '../../src/cli/validation';
import { handleTuiCommand } from '../../src/cli/tui';
import { handleMcpJsonRpcMessage } from '../../src/mcp/server';
import { createTaskCapsule, listTaskCapsules } from '../../src/task/task-capsule';
import { appendEvidenceWithResult, createEvidenceProjectionReport } from '../../src/evidence/evidence';
import { privatizeUnpublishedEvidence } from '../../src/evidence/unpublished-privacy';
import { createEvidenceMigrationPreviewReport } from '../../src/services/evidence-migration';
import { createTaskCloseTransactionReport } from '../../src/task/close/execute';
import { createLegacyFileReader } from '../../src/storage/legacy-file-reader';
import { canonicalOperationalJson, type OperationalCapsuleContent } from '../../src/storage/operational-domain';
import { createMigratedOperationalStore, createOperationalSqliteStore, openOperationalSqliteStore } from '../../src/storage/sqlite-operational-store';
import { captureLegacySources } from '../../src/storage/legacy-import-capture';
import { projectLegacyImport } from '../../src/storage/legacy-import-project';
import { createOperationalBackupSnapshot, restoreOperationalBackupSnapshot } from '../../src/storage/sqlite-operational-recovery';
import { captureLegacyShadowInventory, projectRootIdentity, projectStorageDeclarationDigest, projectStoreEnvironment, resolveProjectStoreAuthority, type ProjectStoreBinding } from '../../src/services/project-store-authority';
import { argvReportFields } from '../../src/services/validation-execution';
import { readOperationalReadModel } from '../../src/services/operational-read-model';
import { attachOperationalWorkspaceReport, inspectOperationalWorkspaceReport, openAttachedOperationalStore } from '../../src/services/operational-workspace';
import { operationalRecoveryPolicyReport } from '../../src/services/operational-recovery-policy';
import { closeProjectTask, validateProjectTask } from '../../src/services/project-workflow';
import * as operationalPolicy from '../../src/storage/operational-policy';

const roots: string[] = [];
afterEach(() => { vi.restoreAllMocks(); process.exitCode = undefined; for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function fixture(legacy = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-s6-workflow-')); roots.push(root);
  expect(spawnSync('git', ['init', '--quiet', root]).status).toBe(0);
  fs.writeFileSync(path.join(root, '.gitignore'), '.hadara/store/\n.hadara/backups/\n.hadara/local/\n.hadara/exports/\n.hadara/objects/\n');
  fs.writeFileSync(path.join(root, 'source.txt'), 'A source input that must remain bound to executed evidence.\n');
  fs.mkdirSync(path.join(root, '.hadara/local'), { recursive: true });
  fs.mkdirSync(path.join(root, '.hadara/store'), { recursive: true });
  fs.mkdirSync(path.join(root, '.hadara/backups'), { recursive: true });
  const projectId = 'project-workflow-fixture';
  const config = createInitProjectConfig(projectId, 'minimal', 'sqlite');
  fs.writeFileSync(path.join(root, '.hadara/project.json'), JSON.stringify(config));
  fs.writeFileSync(path.join(root, '.hadara/documents.json'), JSON.stringify(createInitDocuments('minimal', 'sqlite')));
  const dbPath = '.hadara/store/project.sqlite3';
  if (legacy) {
    const folder = path.join(root, 'tasks/T-0001-historical'); fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'TASK.md'), '# Historical task\n\n## Identity\n\n| Field | Value |\n|---|---|\n| Status | Done |\n\n## Goal\n\nKeep prior facts.\n\n## Acceptance\n\n| ID | Criterion | State | Evidence |\n|---|---|---|---|\n| AC-1 | Prior work. | Pending | missing-reference |\n');
    fs.writeFileSync(path.join(folder, 'HANDOFF.md'), '# Historical handoff\nOriginal unknown narrative.\n');
    fs.writeFileSync(path.join(folder, 'evidence.jsonl'), [
      { schemaVersion: 'hadara.evidence.v1', time: '2020-01-01T00:00:00Z', taskId: 'T-0001', kind: 'test-log', summary: 'Original public failure.', result: 'failed', visibility: 'public' },
      { schemaVersion: 'hadara.evidence.v1', time: '2020-01-01T00:00:01Z', taskId: 'T-0001', kind: 'test-log', summary: 'kept-private-historical', result: 'failed', visibility: 'private' }
    ].map(value => JSON.stringify(value)).join('\n') + '\nnot-json\n');
  }
  const identity = legacy ? createMigratedOperationalStore(path.join(root, dbPath), projectLegacyImport(captureLegacySources(root), projectId))
    : createOperationalSqliteStore(path.join(root, dbPath), { projectId });
  const backupPath = '.hadara/backups/baseline';
  const backup = createOperationalBackupSnapshot(path.join(root, dbPath), path.join(root, backupPath), { expectedProjectId: projectId });
  const binding: ProjectStoreBinding = { schemaVersion: 'hadara.project.store-binding.v1', protocol: 1, operationId: 'fixture-activation',
    staticDigest: projectStorageDeclarationDigest(config), dbPath, store: identity, workspaceId: `workspace:${crypto.randomUUID()}`,
    rootIdentity: projectRootIdentity(root), environment: projectStoreEnvironment(), activatedAt: new Date().toISOString(), initialCommitSequence: 0,
    shadow: captureLegacyShadowInventory(root), recovery: { backupPath, backupDigest: backup.manifestDigest } };
  fs.writeFileSync(path.join(root, '.hadara/store/binding.json'), canonicalOperationalJson(binding) + '\n');
  return { root, projectId, dbPath, identity, binding };
}
function cli(root: string, args: string[]): any {
  const lines: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation(value => { lines.push(String(value)); });
  process.exitCode = undefined;
  try {
    const handler = args[0] === 'task' ? handleTaskCommand : args[0] === 'validation' ? handleValidationCommand : handleEvidenceCommand;
    expect(handler({ projectRoot: root, args: [...args, '--json'], jsonOutput: true })).toBe(true);
    return schema(JSON.parse(lines[lines.length - 1]));
  } finally { log.mockRestore(); }
}
function schema<T>(report: T): T { assertSchema('hadara.project.workflow.v1', report); return report; }
function content(argv: string[]): OperationalCapsuleContent {
  return { title: 'Ordinary DB task', goalMarkdown: 'Run a real validation and close without Markdown scaffolding.', scopeMarkdown: 'One bound store.',
    planMarkdown: 'Author, execute, review evidence and close.', notesMarkdown: '',
    acceptance: [{ id: 'AC-1', criterion: 'A real matching execution is observed.', origin: 'original', required: true, deferrable: false,
      status: 'Pending', rawStatus: 'Pending', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] }],
    validationChecks: [{ id: 'VC-1', label: 'Actual execution', required: true, argvHash: argvReportFields(argv, false).argvHash,
      requiredProvenance: 'executed', evidenceRefs: [] }], risks: [],
    handoff: [{ id: 'H-1', phase: 'post-close', action: 'No remaining work.', disposition: 'terminal', createTaskAllowed: false, reason: 'The scoped task is complete.', requiredReading: [], resolutionRefs: [] }] };
}
function writeContent(root: string, value: OperationalCapsuleContent): string {
  const relative = '.hadara/local/content.json'; fs.writeFileSync(path.join(root, relative), JSON.stringify(value)); return relative;
}
function native(root: string, projectId: string, taskId: string) { return readOperationalReadModel(root, { dbPath: '@project', projectId, taskId }); }
function rpc(root: string, method: string, params?: unknown): any {
  return JSON.parse(handleMcpJsonRpcMessage(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), { projectRoot: root })!);
}
function stageNewGeneration(f: ReturnType<typeof fixture>) {
  const backupPath = '.hadara/backups/replacement-source';
  const backup = createOperationalBackupSnapshot(path.join(f.root, f.dbPath), path.join(f.root, backupPath), { expectedProjectId: f.projectId });
  const dbPath = '.hadara/store/instances/replacement.sqlite3'; fs.mkdirSync(path.dirname(path.join(f.root, dbPath)), { recursive: true });
  const restored = restoreOperationalBackupSnapshot(path.join(f.root, backupPath), path.join(f.root, dbPath), { expectedProjectId: f.projectId, actorId: 'recovery', workspaceId: f.binding.workspaceId });
  const binding: ProjectStoreBinding = { ...f.binding, dbPath, store: restored.store, operationId: 'replacement', activatedAt: new Date().toISOString(), initialCommitSequence: 0,
    recovery: { backupPath, backupDigest: backup.manifestDigest } };
  const staged = '.hadara/local/replacement-binding.json'; fs.writeFileSync(path.join(f.root, staged), canonicalOperationalJson(binding) + '\n');
  const activate = () => fs.copyFileSync(path.join(f.root, staged), path.join(f.root, '.hadara/store/binding.json'));
  return { identity: restored.store, staged, activate };
}

describe('ordinary project DB workflow', () => {
  it('routes an empty project to creation and keeps fast status on the verified full snapshot', () => {
    const f = fixture();
    const empty = cli(f.root, ['task', 'status']);
    expect(empty).toMatchObject({ ok: true, phase: 'create-task', detail: 'fast', summary: { taskCount: 0, tasks: [], truncated: false } });
    expect(empty.nextActions[0].command).toContain('task create');
    const created = cli(f.root, ['task', 'create', 'Compact selection', '--request-key', 'compact-create']);
    expect(created.nextActions[0].command).toContain('task edit --task T-0001');
    expect(cli(f.root, ['task', 'create', 'Compact selection', '--request-key', 'compact-create']).nextActions[0].command).toContain('task status');
    const fast = cli(f.root, ['task', 'status', '--task', 'T-0001']);
    const full = cli(f.root, ['task', 'status', '--task', 'T-0001', '--detail', 'full']);
    expect(fast.readModel).toBeUndefined();
    expect(full.summary).toBeUndefined();
    expect(fast).toMatchObject({ phase: full.phase, reference: full.reference, domainWrites: false,
      summary: { selection: 'task', snapshotDigest: full.readModel.snapshotDigest, tasks: [{ alias: 'T-0001', revision: 1, evidenceCount: 0, proofApplicability: 'not-evaluated' }] } });
    expect(fast.detailCommand).toBe('hadara task read --task T-0001 --json');
    expect(JSON.stringify(fast).length).toBeLessThan(JSON.stringify(full).length);
    const missing = cli(f.root, ['task', 'status', '--task', 'T-9999']);
    expect(missing.ok).toBe(false);
    expect(missing.phase).toBeUndefined();
    expect(missing.nextActions).toEqual([]);
  });

  it('reports a compact bounded Board and preserves current proof checks in both detail modes', () => {
    const f = fixture();
    cli(f.root, ['task', 'create', 'First task']); cli(f.root, ['task', 'create', 'Second task']);
    const board = cli(f.root, ['task', 'status', '--limit', '1']);
    expect(board.summary).toMatchObject({ selection: 'board', taskCount: 2, truncated: true, tasks: [{ alias: 'T-0001' }] });
    expect(board.summary.tasks).toHaveLength(1);
    const created = cli(f.root, ['task', 'status', '--task', 'T-0001', '--detail', 'fast']);
    expect(created.summary.tasks[0].proofApplicability).toBe('not-evaluated');
  });

  it('creates, authors, executes once across retries and closes through normal commands without task files', () => {
    const f = fixture();
    const created = cli(f.root, ['task', 'create', 'Ordinary DB task', '--request-key', 'create-one']);
    expect(created).toMatchObject({ ok: true, authority: 'project', domainWrites: true, operation: { authority: 'project', receipt: { alias: 'T-0001', revision: 1 } } });
    expect(cli(f.root, ['task', 'create', 'Ordinary DB task', '--request-key', 'create-one']).operation).toMatchObject({ replayed: true, receipt: created.operation.receipt });
    const taskId = created.operation.receipt.taskId;
    const argv = [process.execPath, '-e', "const fs=require('node:fs');if(fs.existsSync('.hadara/store/authority-gate.json'))process.exit(41);fs.appendFileSync('.hadara/local/executions.txt','x')"];
    const authored = content(argv);
    const contentFile = writeContent(f.root, authored);
    expect(cli(f.root, ['task', 'update', '--task', taskId, '--expected-revision', '1', '--content-file', contentFile])).toMatchObject({ ok: true, operation: { receipt: { revision: 2 } } });
    const options = ['validation', 'run', '--task', taskId, '--check', 'VC-1', '--expected-revision', '2', '--request-key', 'execute-once', '--json', '--', ...argv];
    // Child tokens after -- stay child tokens; do not append CLI flags there.
    const output: string[] = []; const log = vi.spyOn(console, 'log').mockImplementation(value => output.push(String(value)));
    let validation: any;
    try {
      handleValidationCommand({ projectRoot: f.root, args: options, jsonOutput: true }); validation = schema(JSON.parse(output.at(-1)!));
      handleValidationCommand({ projectRoot: f.root, args: options, jsonOutput: true });
      expect(schema(JSON.parse(output.at(-1)!)).operation.validation.commandExecuted).toBe(false);
    } finally { log.mockRestore(); }
    expect(validation, JSON.stringify(validation)).toMatchObject({ ok: true, operation: { validation: { state: 'completed', commandExecuted: true, status: 'Passed' } } });
    expect(fs.readFileSync(path.join(f.root, '.hadara/local/executions.txt'), 'utf8')).toBe('x');
    expect(native(f.root, f.projectId, taskId).snapshot!.content.acceptance[0].status).toBe('Pending');
    authored.acceptance[0] = { ...authored.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [validation.operation.validation.evidenceId] };
    writeContent(f.root, authored);
    expect(cli(f.root, ['task', 'update', '--task', taskId, '--expected-revision', '2', '--content-file', contentFile]).ok).toBe(true);
    const plan = cli(f.root, ['task', 'close', '--task', taskId, '--dry-run']);
    expect(plan, JSON.stringify(plan)).toMatchObject({ ok: true, domainWrites: false, close: { closeState: 'ready', expectedRevision: 3 } });
    const closeArgs = ['task', 'close', '--task', taskId, '--expected-revision', '3', '--request-key', 'close-once', '--plan-hash', plan.close.planHash];
    const closed = cli(f.root, closeArgs);
    expect(closed, JSON.stringify(closed)).toMatchObject({ ok: true, close: { closeState: 'closed-valid' }, operation: { receipt: { revision: 4 } } });
    const replay = cli(f.root, closeArgs);
    expect(replay.operation).toMatchObject({ replayed: true, receipt: closed.operation.receipt });
    expect(cli(f.root, ['task', 'status', '--task', taskId])).toMatchObject({ ok: true, phase: 'closed-valid', reference: `capsule:${taskId}@4`, nextActions: [] });
    const fullStatus = cli(f.root, ['task', 'status', '--task', taskId, '--detail', 'full']);
    expect(fullStatus.readModel.snapshot.proofApplicability).toBe('current');
    fs.appendFileSync(path.join(f.root, 'source.txt'), 'A new source change invalidates current proof.\n');
    expect(cli(f.root, ['task', 'status', '--task', taskId])).toMatchObject({ phase: 'closed-stale', summary: { tasks: [{ proofApplicability: 'stale' }] } });
    expect(cli(f.root, ['task', 'status', '--task', taskId, '--detail', 'full']).phase).toBe('closed-stale');
    expect(native(f.root, f.projectId, taskId).inspection!.counts.proofs).toBe(1);
    for (const relative of ['tasks', 'docs/TASK_BOARD.md']) expect(fs.existsSync(path.join(f.root, relative))).toBe(false);
  });

  it('rejects stale revisions and changed reviewed close plans without weakening acceptance or performing writes', () => {
    const f = fixture();
    const task = cli(f.root, ['task', 'create', 'Guarded task']).operation.receipt;
    const argv = [process.execPath, '-e', 'process.exit(0)'];
    const file = writeContent(f.root, content(argv));
    expect(cli(f.root, ['task', 'update', '--task', task.alias, '--expected-revision', '99', '--content-file', file])).toMatchObject({ ok: false, domainWrites: false, issues: [{ code: 'REVISION_CONFLICT' }] });
    const plan = cli(f.root, ['task', 'close', '--task', task.alias, '--dry-run']);
    expect(plan.ok).toBe(false);
    expect(cli(f.root, ['evidence', 'add-command', '--task', task.alias, '--summary', 'A visible observation.', '--category', 'note', '--outcome', 'recorded']).ok).toBe(true);
    const before = native(f.root, f.projectId, task.alias).inspection!.commitSequence;
    const stale = cli(f.root, ['task', 'close', '--task', task.alias, '--plan-hash', plan.close.planHash]);
    expect(stale).toMatchObject({ ok: false, domainWrites: false, issues: [{ code: 'CLOSE_PLAN_STALE' }] });
    expect(native(f.root, f.projectId, task.alias).inspection!.commitSequence).toBe(before);
    expect(cli(f.root, ['task', 'close', '--task', task.alias, '--request-key', 'ambiguous'])).toMatchObject({ ok: false, issues: [{ code: 'EXPECTED_REVISION_REQUIRED' }] });
    const invalidKey = cli(f.root, ['task', 'create', 'Invalid retry identity', '--request-key', 'x'.repeat(257)]);
    expect(invalidKey).toMatchObject({ ok: false, domainWrites: false, issues: [{ code: 'STORE_CONTEXT_INVALID' }] });
    expect(invalidKey.request).toBeUndefined();
  });

  it('shares the selected DB between normal CLI, MCP and TUI, and revalidates broken authority', () => {
    const f = fixture();
    const task = cli(f.root, ['task', 'create', 'Shared state']).operation.receipt;
    const read = cli(f.root, ['task', 'read', '--task', task.alias]).readModel;
    const initialize = rpc(f.root, 'initialize');
    expect(initialize.result.capabilities._meta).toMatchObject({ 'hadara/storage': 'sqlite-project', 'hadara/authority': 'project', 'hadara/readOnly': true });
    expect(rpc(f.root, 'tools/list').result.tools.map((tool: any) => tool.name)).toEqual(['hadara.store.read', 'hadara.store.render', 'hadara.policy.evaluate', 'hadara.tools.list']);
    const result = rpc(f.root, 'tools/call', { name: 'hadara.store.read', arguments: { taskId: task.alias, limit: 100 } });
    expect(JSON.parse(result.result.content[0].text)).toEqual(read);
    const output: string[] = [];
    expect(handleTuiCommand({ projectRoot: f.root, args: ['tui', '--snapshot', '--task', task.alias, '--json'], jsonOutput: true,
      output: { write: (value: string) => { output.push(value); return true; } } })).toBe(true);
    const tui = JSON.parse(output.join(''));
    expect(tui).toMatchObject({ ok: true, authority: 'project', readModel: { snapshot: { identity: taskIdIdentity(task) } } });
    expect(tui.text).toContain('PROJECT STORE');
    fs.renameSync(path.join(f.root, f.dbPath), path.join(f.root, '.hadara/local/retained.sqlite3'));
    const broken = rpc(f.root, 'tools/list');
    expect(broken.error.data.issue.message).toContain('STORE_MISSING');
    expect(() => cli(f.root, ['task', 'create', 'Must not fall back'])).toThrow(expect.objectContaining({ code: 'STORE_MISSING' }));
    expect(fs.existsSync(path.join(f.root, f.dbPath))).toBe(false);
    expect(fs.existsSync(path.join(f.root, 'tasks'))).toBe(false);
  });

  it('keeps the failure envelope bounded while retaining the complete close evaluation', () => {
    const f = fixture(); const task = cli(f.root, ['task', 'create', 'Many pending criteria']).operation.receipt;
    const authored = content([process.execPath, '-e', 'process.exit(0)']);
    authored.acceptance = Array.from({ length: 1000 }, (_, index) => ({ ...authored.acceptance[0], id: `AC-${index + 1}` }));
    const file = writeContent(f.root, authored);
    expect(cli(f.root, ['task', 'update', '--task', task.alias, '--expected-revision', '1', '--content-file', file]).ok).toBe(true);
    const closed = cli(f.root, ['task', 'close', '--task', task.alias, '--dry-run']);
    expect(closed).toMatchObject({ ok: false, domainWrites: false });
    expect(closed.issues.length).toBeLessThanOrEqual(50);
    expect(closed.close.evaluation.issues.length).toBeGreaterThan(1000);
  });

  it('blocks direct legacy service reads and mutations and detects later shadow file writes', () => {
    const f = fixture();
    const before = native(f.root, f.projectId, 'missing');
    expect(before.ok).toBe(false);
    for (const operation of [
      () => createTaskCapsule(f.root, 'Wrong owner'), () => listTaskCapsules(f.root), () => createLegacyFileReader(f.root),
      () => appendEvidenceWithResult(f.root, { taskId: 'T-0001', kind: 'command-log', result: 'passed', summary: 'Wrong owner' }),
      () => createEvidenceProjectionReport(f.root, 'T-0001', true),
      () => createEvidenceMigrationPreviewReport({ projectRoot: f.root, taskId: 'T-0001', execute: true, beforeHash: `sha256:${'0'.repeat(64)}` }),
      () => privatizeUnpublishedEvidence(f.root, { taskId: 'T-0001', evidenceId: `ev:T-0001:${'0'.repeat(24)}`, planHash: `sha256:${'0'.repeat(64)}` }),
      () => createTaskCloseTransactionReport(f.root, 'T-0001')
    ]) expect(operation).toThrow(expect.objectContaining({ code: 'CAPABILITY_UNAVAILABLE' }));
    expect(fs.existsSync(path.join(f.root, '.hadara/local/locks'))).toBe(false);
    fs.mkdirSync(path.join(f.root, 'tasks/T-9999-old-writer'), { recursive: true });
    fs.writeFileSync(path.join(f.root, 'tasks/T-9999-old-writer/TASK.md'), '# Old binary shadow write\n');
    expect(() => resolveProjectStoreAuthority(f.root)).toThrow(expect.objectContaining({ code: 'LEGACY_SHADOW_WRITE_DETECTED' }));
    expect(fs.readFileSync(path.join(f.root, 'tasks/T-9999-old-writer/TASK.md'), 'utf8')).toContain('Old binary');
  });

  it('uses revision-bound edit files and explicit exports without changing the DB through document cleanup', () => {
    const f = fixture(); const task = cli(f.root, ['task', 'create', 'Edit and export']).operation.receipt;
    const edit = cli(f.root, ['task', 'edit', '--task', task.alias, '--output', '.hadara/local/edits/task.md']);
    expect(edit).toMatchObject({ ok: true, domainWrites: false, document: { edit: { baseRevision: 1 } } });
    const draft = fs.readFileSync(path.join(f.root, '.hadara/local/edits/task.md'), 'utf8');
    fs.writeFileSync(path.join(f.root, '.hadara/local/edits/task.md'), draft.replace('Edit and export', 'Edited native title'));
    const applied = cli(f.root, ['task', 'apply-edit', '--edit-file', '.hadara/local/edits/task.md', '--request-key', 'edit-once']);
    expect(applied, JSON.stringify(applied)).toMatchObject({ ok: true, domainWrites: true });
    expect(cli(f.root, ['task', 'apply-edit', '--edit-file', '.hadara/local/edits/task.md', '--request-key', 'edit-once']).document.replayed).toBe(true);
    const exported = cli(f.root, ['task', 'export', '--task', task.alias, '--view', 'TASK', '--output', '.hadara/exports/task.md']);
    expect(exported, JSON.stringify(exported)).toMatchObject({ ok: true, domainWrites: false });
    const before = native(f.root, f.projectId, task.alias).snapshot;
    fs.unlinkSync(path.join(f.root, '.hadara/exports/task.md'));
    expect(native(f.root, f.projectId, task.alias).snapshot).toEqual(before);
  });

  it('replays validation using its original authored check after later edits remove the check', () => {
    const f = fixture(); const task = cli(f.root, ['task', 'create', 'Replay original check']).operation.receipt;
    const argv = [process.execPath, '-e', "require('node:fs').appendFileSync('.hadara/local/replayed.txt','x')"];
    const authored = content(argv); const contentFile = writeContent(f.root, authored);
    expect(cli(f.root, ['task', 'update', '--task', task.alias, '--expected-revision', '1', '--content-file', contentFile]).ok).toBe(true);
    const request = { taskId: task.alias, check: 'Actual execution', expectedRevision: 2, requestKey: 'original-check', argv };
    const first = schema(validateProjectTask(f.root, request));
    expect(first).toMatchObject({ ok: true, operation: { validation: { commandExecuted: true } } });
    authored.validationChecks = []; writeContent(f.root, authored);
    expect(cli(f.root, ['task', 'update', '--task', task.alias, '--expected-revision', '2', '--content-file', contentFile]).ok).toBe(true);
    const replayed = schema(validateProjectTask(f.root, request));
    expect(replayed).toMatchObject({ ok: true, domainWrites: false, operation: { replayed: true, receipt: first.operation!.receipt, resultReceipt: first.operation!.resultReceipt, validation: { commandExecuted: false } } });
    expect(fs.readFileSync(path.join(f.root, '.hadara/local/replayed.txt'), 'utf8')).toBe('x');
  });

  it('gives an explicit check definition for undeclared argv without executing or authoring it', () => {
    const f = fixture(); const task = cli(f.root, ['task', 'create', 'Declare before executing']).operation.receipt;
    const argv = [process.execPath, '-e', "require('node:fs').writeFileSync('.hadara/local/should-not-run.txt','bad')"];
    const result = schema(validateProjectTask(f.root, { taskId: task.alias, check: 'explicit-check', argv }));
    expect(result).toMatchObject({ ok: false, domainWrites: false, issues: [{ code: 'VALIDATION_CHECK_NOT_FOUND' }] });
    expect(result.nextActions[0].message).toContain(argvReportFields(argv, false).argvHash);
    expect(result.nextActions[0].command).toContain('task edit');
    expect(fs.existsSync(path.join(f.root, '.hadara/local/should-not-run.txt'))).toBe(false);
    const unchanged = native(f.root, f.projectId, task.alias).snapshot!;
    expect(unchanged.contentRevision.revision).toBe(1);
    expect(unchanged.content.validationChecks).toEqual([]);
    expect(unchanged.attempts).toEqual([]);
  });

  it('guards ordinary project writes with a verified daily backup of the primary authority', () => {
    const f = fixture();
    const requestFile = '.hadara/local/recovery-policy.json';
    fs.writeFileSync(path.join(f.root, requestFile), JSON.stringify({ schemaVersion: 'hadara.store.recovery.policy.request.v1',
      projectId: f.projectId, storeId: f.identity.storeId, generation: f.identity.generation, includePrivate: true,
      daily: true, postClose: false, retain: 3, timeZone: 'UTC' }));
    expect(operationalRecoveryPolicyReport(f.root, { dbPath: '@project', projectId: f.projectId, requestFile })).toMatchObject({ ok: true, authority: 'project', configured: true });
    const created = cli(f.root, ['task', 'create', 'Protected ordinary writer']);
    expect(created, JSON.stringify(created)).toMatchObject({ ok: true, operation: { recovery: [{ ok: true, created: true, kind: 'daily' }] } });
    expect(fs.readdirSync(path.join(f.root, '.hadara/backups')).filter(name => name.startsWith('auto-'))).toHaveLength(1);
    expect(readOperationalReadModel(f.root, { dbPath: f.dbPath, projectId: f.projectId })).toMatchObject({ ok: true, authority: 'project', inspection: { authority: 'project', taskCount: 1 } });
  });

  it('uses the explicitly attached primary DB as ordinary authority in a registered worktree', () => {
    const f = fixture(); const linked = `${f.root}-linked`; roots.push(linked);
    for (const args of [['add', '.'], ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'Initial project'], ['worktree', 'add', '--quiet', '--detach', linked]]) {
      const result = spawnSync('git', ['-C', f.root, ...args], { encoding: 'utf8' });
      expect(result.status, result.stderr).toBe(0);
    }
    expect(() => resolveProjectStoreAuthority(linked)).toThrow(expect.objectContaining({ code: 'STORE_MISSING' }));
    const attached = attachOperationalWorkspaceReport(linked, { primaryRoot: f.root, dbPath: '@project', projectId: f.projectId });
    expect(attached, JSON.stringify(attached)).toMatchObject({ ok: true, authority: 'project', attachmentStatus: 'attached' });
    expect(inspectOperationalWorkspaceReport(linked)).toMatchObject({ ok: true, authority: 'project' });
    const created = cli(linked, ['task', 'create', 'Shared worktree ordinary task', '--request-key', 'linked-create']);
    expect(created, JSON.stringify(created)).toMatchObject({ ok: true, authority: 'project', operation: { store: f.identity } });
    expect(native(f.root, f.projectId, created.operation.receipt.taskId).snapshot!.title).toBe('Shared worktree ordinary task');
    expect(rpc(linked, 'initialize').result.capabilities._meta['hadara/storage']).toBe('sqlite-project');
    expect(fs.existsSync(path.join(linked, f.dbPath))).toBe(false);
    expect(fs.existsSync(path.join(linked, 'tasks'))).toBe(false);
    const held = openAttachedOperationalStore(linked, { expectedProjectId: f.projectId, readOnly: false, workspaceId: attached.attachment!.workspaceId });
    try {
      stageNewGeneration(f).activate();
      expect(() => held.mutate({ kind: 'capsule.create', content: content([process.execPath, '-e', 'process.exit(0)']) }, {
        projectId: f.projectId, storeId: f.identity.storeId, storeGeneration: f.identity.generation, actorId: 'held-attached-writer',
        workspaceId: attached.attachment!.workspaceId, operationId: 'late-direct-write', requestKey: 'late-direct-write'
      })).toThrow(expect.objectContaining({ code: expect.stringMatching(/^(PROJECT_STORE_NOT_ACTIVE|STORE_BINDING_CONFLICT|STORE_GENERATION_MISMATCH)$/) }));
      expect(held.inspect().taskCount).toBe(1);
    } finally { held.close(); }
    fs.mkdirSync(path.join(linked, 'tasks/T-9999-shadow'), { recursive: true });
    fs.writeFileSync(path.join(linked, 'tasks/T-9999-shadow/TASK.md'), '# Old linked-worktree writer\n');
    expect(() => resolveProjectStoreAuthority(linked)).toThrow(expect.objectContaining({ code: 'LEGACY_SHADOW_WRITE_DETECTED' }));
    expect(native(f.root, f.projectId, created.operation.receipt.taskId).ok).toBe(true);
  });

  it('retains a pending old intent when a child completes after authority moves to a restored generation', () => {
    const f = fixture(); const task = cli(f.root, ['task', 'create', 'Late result authority']).operation.receipt;
    const argv = [process.execPath, '-e', "require('node:fs').copyFileSync('.hadara/local/replacement-binding.json','.hadara/store/binding.json')"];
    const file = writeContent(f.root, content(argv));
    expect(cli(f.root, ['task', 'update', '--task', task.alias, '--expected-revision', '1', '--content-file', file]).ok).toBe(true);
    const replacement = stageNewGeneration(f);
    const result = schema(validateProjectTask(f.root, { taskId: task.alias, check: 'VC-1', expectedRevision: 2, requestKey: 'old-recorder', argv }));
    expect(result, JSON.stringify(result)).toMatchObject({ ok: false, domainWrites: true, operation: { validation: { state: 'result-unrecorded', commandExecuted: true }, issues: [{ code: 'STORE_GENERATION_MISMATCH' }] } });
    expect(result.operation!.resultReceipt).toBeUndefined();
    expect(resolveProjectStoreAuthority(f.root)).toMatchObject({ backend: 'sqlite', identity: replacement.identity });
    const old = openOperationalSqliteStore(path.join(f.root, f.dbPath), { expectedProjectId: f.projectId, readOnly: true });
    try { expect(old.readSnapshot({ kind: 'task', taskId: task.alias }).snapshot).toMatchObject({ attempts: [{ state: 'pending' }], evidence: [] }); }
    finally { old.close(); }
    expect(native(f.root, f.projectId, task.alias).snapshot!.evidence).toEqual([]);
  });

  it('rechecks authority after native close evaluation before committing a proof to the old instance', () => {
    const f = fixture(); const task = cli(f.root, ['task', 'create', 'Close authority fence']).operation.receipt;
    const authored = content([process.execPath, '-e', 'process.exit(0)']); authored.validationChecks[0].requiredProvenance = 'asserted';
    const file = writeContent(f.root, authored);
    expect(cli(f.root, ['task', 'update', '--task', task.alias, '--expected-revision', '1', '--content-file', file]).ok).toBe(true);
    const evidence = cli(f.root, ['evidence', 'add-command', '--task', task.alias, '--check-id', 'VC-1', '--summary', 'Explicit manual check.', '--outcome', 'passed']);
    expect(evidence.ok).toBe(true);
    authored.acceptance[0] = { ...authored.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [evidence.operation.receipt.evidenceId] };
    authored.validationChecks[0].evidenceRefs = [evidence.operation.receipt.evidenceId]; writeContent(f.root, authored);
    expect(cli(f.root, ['task', 'update', '--task', task.alias, '--expected-revision', '2', '--content-file', file]).ok).toBe(true);
    const replacement = stageNewGeneration(f);
    const evaluate = operationalPolicy.evaluateOperationalClose; let evaluations = 0;
    vi.spyOn(operationalPolicy, 'evaluateOperationalClose').mockImplementation(input => {
      const result = evaluate(input); evaluations += 1; if (evaluations === 2) replacement.activate(); return result;
    });
    const closed = schema(closeProjectTask(f.root, { taskId: task.alias, expectedRevision: 3, requestKey: 'old-close' }));
    expect(evaluations).toBe(2);
    expect(closed, JSON.stringify(closed)).toMatchObject({ ok: false, domainWrites: false, issues: [{ code: 'STORE_GENERATION_MISMATCH' }] });
    const old = openOperationalSqliteStore(path.join(f.root, f.dbPath), { expectedProjectId: f.projectId, readOnly: true });
    try { expect(old.inspect().counts.proofs).toBe(0); expect(old.readSnapshot({ kind: 'task', taskId: task.alias }).snapshot!.contentRevision.revision).toBe(3); }
    finally { old.close(); }
    expect(native(f.root, f.projectId, task.alias).inspection!.counts.proofs).toBe(0);
  });

  it('reads historical facts publicly and adopts/resolves through explicit ordinary commands before native close', () => {
    const f = fixture(true);
    const historical = cli(f.root, ['task', 'read', '--task', 'T-0001']);
    expect(historical).toMatchObject({ ok: true, phase: 'historical', readModel: { historical: { importedHistory: { historicalProof: 'not-reverified' } } } });
    expect(historical.readModel.snapshot).toBeUndefined();
    expect(JSON.stringify(historical)).not.toContain('kept-private-historical');
    expect(cli(f.root, ['task', 'render', '--task', 'T-0001']).document.document.content).toContain('does not establish a new closed-valid proof');
    expect(cli(f.root, ['task', 'edit', '--task', 'T-0001', '--output', '.hadara/local/edits/history.md'])).toMatchObject({ ok: false, issues: [{ code: 'CAPSULE_NATIVE_REQUIRED' }] });
    const argv = [process.execPath, '-e', 'process.exit(0)']; const authored = content(argv); const file = writeContent(f.root, authored);
    const adopted = cli(f.root, ['task', 'adopt-legacy', '--task', 'T-0001', '--expected-revision', '1', '--content-file', file]);
    expect(adopted).toMatchObject({ ok: true, operation: { receipt: { revision: 2 } } });
    const validated = schema(validateProjectTask(f.root, { taskId: 'T-0001', check: 'VC-1', expectedRevision: 2, requestKey: 'current-history-check', argv }));
    expect(validated.ok).toBe(true);
    const evidenceId = validated.operation!.validation!.evidenceId!;
    authored.acceptance[0] = { ...authored.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [evidenceId] };
    authored.validationChecks[0].evidenceRefs = [evidenceId]; writeContent(f.root, authored);
    expect(cli(f.root, ['task', 'update', '--task', 'T-0001', '--expected-revision', '2', '--content-file', file]).ok).toBe(true);
    expect(cli(f.root, ['task', 'close', '--task', 'T-0001', '--dry-run'])).toMatchObject({ ok: false, close: { closeState: 'blocked' } });
    const read = cli(f.root, ['task', 'read', '--task', 'T-0001']);
    const referenceIds = read.readModel.snapshot.importedHistory.unresolvedReferences.map((ref: { id: string }) => ref.id);
    const resolutionFile = '.hadara/local/resolution.json';
    fs.writeFileSync(path.join(f.root, resolutionFile), JSON.stringify({ referenceIds, evidenceRefs: [evidenceId], reason: 'Current executed verification explicitly resolves preserved incomplete legacy references.' }));
    expect(cli(f.root, ['task', 'resolve-legacy', '--task', 'T-0001', '--expected-revision', '3', '--content-file', resolutionFile])).toMatchObject({ ok: true, operation: { receipt: { revision: 4 } } });
    expect(cli(f.root, ['task', 'close', '--task', 'T-0001'])).toMatchObject({ ok: true, operation: { receipt: { revision: 5 } } });
    const final = cli(f.root, ['task', 'read', '--task', 'T-0001']);
    expect(final.readModel.historical.evidence.some((item: { outcome: string }) => item.outcome === 'failed')).toBe(true);
    expect(final.readModel.snapshot.proofApplicability).toBe('current');
  });
});
function taskIdIdentity(receipt: { taskId: string; alias: string }) { return { id: receipt.taskId, alias: receipt.alias }; }
