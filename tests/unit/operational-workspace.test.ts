import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInitProjectConfig } from '../../src/init/model';
import { createOperationalStoreReport, writeOperationalStoreReport } from '../../src/services/operational-store';
import { applyOperationalEditReport, exportOperationalStoreReport, prepareOperationalEditReport, renderOperationalStoreReport } from '../../src/services/operational-documents';
import { readOperationalReadModel } from '../../src/services/operational-read-model';
import { inspectOperationalBackupReport } from '../../src/services/operational-recovery';
import { operationalRecoveryPolicyReport } from '../../src/services/operational-recovery-policy';
import { handleMcpJsonRpcMessage } from '../../src/mcp/server';
import { loadOperationalTuiModel } from '../../src/tui/operational';
import { attachOperationalWorkspaceReport, detachOperationalWorkspaceReport, inspectOperationalWorkspaceReport,
  openAttachedOperationalStore, OPERATIONAL_ATTACHMENT_PATH, resolveAttachedOperationalTarget } from '../../src/services/operational-workspace';
import type { OperationalCapsuleContent } from '../../src/storage/operational-domain';
import { openOperationalSqliteStore } from '../../src/storage/sqlite-operational-store';
import type { OperationalMutationContext } from '../../src/storage/sqlite-operational-types';
import { sha256, sqliteDriver, syncOperationalDirectory } from '../../src/storage/sqlite-runtime';
import * as runtime from '../../src/storage/sqlite-runtime';

const roots: string[] = [];
const projectId = 's5-workspace-fixture';
const dbPath = '.hadara/store/development/primary.sqlite3';
let serial = 0;
afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function git(root: string, args: string[]): string {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.toUpperCase().startsWith('GIT_')) delete env[key];
  return execFileSync('git', ['-C', root, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function fixture(config = false, selectedProjectId = projectId) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara s5 workspaces ')); roots.push(root);
  const primary = path.join(root, 'primary'); const linked = path.join(root, 'linked');
  fs.mkdirSync(primary); git(primary, ['init', '--quiet']);
  fs.writeFileSync(path.join(primary, 'source.txt'), 'S5 workspace source.\n');
  if (config) {
    fs.mkdirSync(path.join(primary, '.hadara'));
    fs.writeFileSync(path.join(primary, '.hadara/project.json'), JSON.stringify(createInitProjectConfig(selectedProjectId, 'minimal')));
  }
  git(primary, ['add', '.']);
  git(primary, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'Initial source']);
  git(primary, ['worktree', 'add', '--quiet', '--detach', linked]);
  const created = createOperationalStoreReport(primary, { dbPath, projectId: selectedProjectId });
  expect(created.ok, JSON.stringify(created.issues)).toBe(true);
  const identity = created.store!;
  const attach = () => attachOperationalWorkspaceReport(linked, { primaryRoot: primary, dbPath, projectId: selectedProjectId });
  return { root, primary, linked, identity, attach };
}

function content(): OperationalCapsuleContent {
  return { title: 'Shared worktree capsule', goalMarkdown: 'One selected primary database.', scopeMarkdown: 'Same host and Git common directory.',
    planMarkdown: 'Attach, write, and inspect.', notesMarkdown: '', acceptance: [], validationChecks: [], risks: [], handoff: [] };
}

function context(f: ReturnType<typeof fixture>, workspaceId: string): OperationalMutationContext {
  const key = `workspace-test-${++serial}`;
  return { projectId, storeId: f.identity.storeId, storeGeneration: f.identity.generation,
    actorId: 'workspace-test', workspaceId, operationId: key, requestKey: key };
}

function bytes(f: ReturnType<typeof fixture>): Buffer { return fs.readFileSync(path.join(f.linked, OPERATIONAL_ATTACHMENT_PATH)); }
function alter(f: ReturnType<typeof fixture>, fn: (value: any) => void): void {
  const value = JSON.parse(bytes(f).toString('utf8')); fn(value);
  fs.writeFileSync(path.join(f.linked, OPERATIONAL_ATTACHMENT_PATH), JSON.stringify(value));
}

describe('explicit same-host native workspace attachments', () => {
  it('persists an ignored private locator and returns no absolute host or primary paths', () => {
    const f = fixture(); const report = f.attach();
    expect(report, JSON.stringify(report.issues)).toMatchObject({ ok: true, action: 'created', attachmentWrites: true,
      domainWrites: false, activationChanged: false, attachmentStatus: 'attached',
      directorySync: process.platform === 'win32' ? 'not-supported' : 'synced' });
    const target = path.join(f.linked, OPERATIONAL_ATTACHMENT_PATH);
    expect(git(f.linked, ['check-ignore', '--', OPERATIONAL_ATTACHMENT_PATH]).trim()).toBe(OPERATIONAL_ATTACHMENT_PATH);
    expect(JSON.stringify(report)).not.toContain(f.root);
    expect(JSON.stringify(report)).not.toContain(fs.realpathSync.native(f.root));
    expect(JSON.stringify(report)).not.toContain(os.hostname());
    if (process.platform !== 'win32') expect(fs.statSync(target).mode & 0o777).toBe(0o600);
    expect(fs.existsSync(path.join(f.linked, 'tasks'))).toBe(false);
    expect(fs.existsSync(path.join(f.linked, '.hadara/store/binding.json'))).toBe(false);
    expect(resolveAttachedOperationalTarget(f.linked, projectId)).toMatchObject({
      absolutePath: path.join(fs.realpathSync.native(f.primary), dbPath), expectedProjectId: projectId,
      expectedStoreId: f.identity.storeId, expectedGeneration: f.identity.generation,
      workspaceId: report.attachment!.workspaceId
    });
  });

  it('uses the public 256-codepoint identity bound for astral project names', () => {
    const selectedProjectId = '🚀'.repeat(256); const f = fixture(false, selectedProjectId);
    const attached = f.attach();
    expect(attached.ok, JSON.stringify(attached.issues)).toBe(true);
    expect(resolveAttachedOperationalTarget(f.linked, selectedProjectId).expectedProjectId).toBe(selectedProjectId);
    expect(attachOperationalWorkspaceReport(f.linked, { primaryRoot: f.primary, dbPath, projectId: selectedProjectId + '🚀' }).issues)
      .toContainEqual(expect.objectContaining({ code: 'STORE_PROJECT_ID_INVALID' }));
  });

  it('reuses an identical attachment byte-for-byte without changing its workspace ID or creating a second store', () => {
    const f = fixture(); const first = f.attach(); const before = bytes(f);
    expect(f.attach()).toMatchObject({ ok: true, action: 'reused', attachmentWrites: false, attachment: first.attachment });
    expect(bytes(f)).toEqual(before);
    expect(inspectOperationalWorkspaceReport(f.linked)).toMatchObject({ ok: true, action: 'inspected', attachment: first.attachment });
    expect(fs.existsSync(path.join(f.linked, dbPath))).toBe(false);
  });

  it('writes the existing primary store only with the attached workspace context', () => {
    const f = fixture(); const attached = f.attach(); const workspaceId = attached.attachment!.workspaceId;
    const options = { expectedProjectId: projectId, expectedStoreId: f.identity.storeId, expectedGeneration: f.identity.generation, readOnly: false };
    expect(() => openAttachedOperationalStore(f.linked, options)).toThrow(expect.objectContaining({ code: 'STORE_WORKSPACE_MISMATCH' }));
    expect(() => openAttachedOperationalStore(f.linked, { ...options, workspaceId: 'another-workspace' })).toThrow(expect.objectContaining({ code: 'STORE_WORKSPACE_MISMATCH' }));
    const writer = openAttachedOperationalStore(f.linked, { ...options, workspaceId });
    let taskId: string;
    try { taskId = writer.mutate({ kind: 'capsule.create', content: content() }, context(f, workspaceId)).receipt.taskId; }
    finally { writer.close(); }
    const primary = openOperationalSqliteStore(path.join(f.primary, dbPath), { expectedProjectId: projectId, readOnly: true });
    try { expect(primary.readSnapshot({ kind: 'task', taskId }).snapshot?.content.title).toBe('Shared worktree capsule'); }
    finally { primary.close(); }
  });

  it('routes explicit service writes and revision-guarded document edits to the attached primary', () => {
    const f = fixture(); const attached = f.attach(); const workspaceId = attached.attachment!.workspaceId;
    const requestFile = '.hadara/store/request.json';
    const writeRequest = (value: unknown) => fs.writeFileSync(path.join(f.linked, requestFile), JSON.stringify(value));
    writeRequest({ schemaVersion: 'hadara.store.request.v1', context: context(f, 'wrong-workspace'),
      command: { kind: 'capsule.create', content: content() } });
    expect(writeOperationalStoreReport(f.linked, { dbPath: '@attached', requestFile }).issues)
      .toContainEqual(expect.objectContaining({ code: 'STORE_WORKSPACE_MISMATCH' }));
    writeRequest({ schemaVersion: 'hadara.store.request.v1', context: context(f, workspaceId),
      command: { kind: 'capsule.create', content: content() } });
    const created = writeOperationalStoreReport(f.linked, { dbPath: '@attached', requestFile });
    expect(created.ok, JSON.stringify(created.issues)).toBe(true);
    const selection = { dbPath: '@attached', projectId, taskId: created.receipt!.taskId };
    const output = '.hadara/local/edits/attached.md';
    const prepared = prepareOperationalEditReport(f.linked, { ...selection, output });
    expect(prepared.ok, JSON.stringify(prepared.issues)).toBe(true);
    const edited = fs.readFileSync(path.join(f.linked, output), 'utf8').replace('One selected primary database.', 'Edited through the attached workspace.');
    fs.writeFileSync(path.join(f.linked, output), edited);
    writeRequest({ schemaVersion: 'hadara.store.edit.request.v1', context: context(f, workspaceId), editFile: output });
    const applied = applyOperationalEditReport(f.linked, { dbPath: '@attached', requestFile });
    expect(applied.ok, JSON.stringify(applied.issues)).toBe(true);
    expect(applied.receipt!.revision).toBe(2);
    const primary = readOperationalReadModel(f.primary, { ...selection, dbPath });
    expect(primary.snapshot!.content.goalMarkdown).toBe('Edited through the attached workspace.');
    expect(primary.inspection!.counts).toMatchObject({ tasks: 1, revisions: 2 });
    const rendered = renderOperationalStoreReport(f.linked, { ...selection, view: 'TASK' });
    const documentPath = '.hadara/exports/attached-TASK.md';
    const exported = exportOperationalStoreReport(f.linked, { ...selection, view: 'TASK', output: documentPath });
    expect(exported.ok, JSON.stringify(exported.issues)).toBe(true);
    expect(fs.readFileSync(path.join(f.linked, documentPath), 'utf8')).toBe(rendered.document!.content);
    fs.unlinkSync(path.join(f.linked, documentPath));
    expect(readOperationalReadModel(f.primary, { dbPath, projectId }).inspection!.counts).toEqual(primary.inspection!.counts);
    expect(fs.existsSync(path.join(f.linked, dbPath))).toBe(false);
  });

  it('keeps shared S4 reads, MCP and TUI coherent and fails invalid attachments without fallback', () => {
    const f = fixture(); const attached = f.attach();
    const writer = openAttachedOperationalStore(f.linked, { expectedProjectId: projectId, readOnly: false, workspaceId: attached.attachment!.workspaceId });
    let taskId: string;
    try { taskId = writer.mutate({ kind: 'capsule.create', content: content() }, context(f, attached.attachment!.workspaceId)).receipt.taskId; }
    finally { writer.close(); }
    const selection = { dbPath: '@attached', projectId };
    const rpc = (name: string, args: Record<string, unknown> = {}) => JSON.parse(handleMcpJsonRpcMessage(JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args }
    }), { projectRoot: f.linked, developmentStore: selection })!);
    const direct = readOperationalReadModel(f.linked, { ...selection, taskId });
    expect(direct.ok, JSON.stringify(direct.issues)).toBe(true);
    const mcp = rpc('hadara.store.read', { taskId });
    expect(mcp.error).toBeUndefined();
    expect(JSON.parse(mcp.result.content[0].text)).toEqual(direct);
    const cli = execFileSync(process.execPath, ['--import', 'tsx', path.resolve('src/cli/main.ts'), 'mcp', 'serve',
      '--project', f.linked, '--db', '@attached', '--project-id', projectId], { encoding: 'utf8', timeout: 15000,
      input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'hadara.store.read', arguments: { taskId } } }) + '\n',
      stdio: ['pipe', 'pipe', 'pipe'] });
    expect(JSON.parse(JSON.parse(cli.trim()).result.content[0].text)).toEqual(direct);
    const rendered = rpc('hadara.store.render', { taskId, view: 'TASK' });
    expect(JSON.parse(rendered.result.content[0].text)).toEqual(renderOperationalStoreReport(f.linked, { ...selection, taskId, view: 'TASK' }));
    expect(loadOperationalTuiModel(f.linked, selection, taskId).snapshot).toEqual(direct.snapshot);
    const before = readOperationalReadModel(f.primary, { dbPath, projectId }).inspection!.counts;
    alter(f, value => { value.store.generation = 'stale-generation'; });
    expect(readOperationalReadModel(f.linked, { ...selection, taskId }).issues)
      .toContainEqual(expect.objectContaining({ code: 'STORE_GENERATION_MISMATCH' }));
    expect(JSON.parse(rpc('hadara.store.read', { taskId }).result.content[0].text).issues)
      .toContainEqual(expect.objectContaining({ code: 'STORE_GENERATION_MISMATCH' }));
    fs.unlinkSync(path.join(f.linked, OPERATIONAL_ATTACHMENT_PATH));
    expect(readOperationalReadModel(f.linked, { ...selection, taskId }).issues)
      .toContainEqual(expect.objectContaining({ code: 'STORE_ATTACHMENT_MISSING' }));
    expect(rpc('hadara.store.read', { taskId }).error.data.issue.code).toBe('TOOL_INPUT_INVALID');
    expect(loadOperationalTuiModel(f.linked, selection, taskId).ok).toBe(false);
    expect(fs.existsSync(path.join(f.linked, dbPath))).toBe(false);
    expect(fs.existsSync(path.join(f.linked, 'tasks'))).toBe(false);
    expect(readOperationalReadModel(f.primary, { dbPath, projectId }).inspection!.counts).toEqual(before);
  });

  it('shares one primary-owned daily recovery point across primary and attached writes', () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-28T12:00:00.000Z'));
    const f = fixture(); const attached = f.attach(); const requestFile = '.hadara/store/recovery-request.json';
    fs.writeFileSync(path.join(f.primary, requestFile), JSON.stringify({ schemaVersion: 'hadara.store.recovery.policy.request.v1',
      projectId, storeId: f.identity.storeId, generation: f.identity.generation, includePrivate: true,
      daily: true, postClose: false, retain: 3, timeZone: 'UTC' }));
    const configured = operationalRecoveryPolicyReport(f.primary, { dbPath, projectId, requestFile });
    expect(configured.ok, JSON.stringify(configured.issues)).toBe(true);
    const mutate = (root: string, selector: string, workspaceId: string) => {
      fs.writeFileSync(path.join(root, requestFile), JSON.stringify({ schemaVersion: 'hadara.store.request.v1',
        context: context(f, workspaceId), command: { kind: 'capsule.create', content: content() } }));
      return writeOperationalStoreReport(root, { dbPath: selector, requestFile });
    };
    const first = mutate(f.primary, dbPath, 'primary-workspace');
    expect(first, JSON.stringify(first.issues)).toMatchObject({ ok: true, recovery: [{ ok: true, kind: 'daily', created: true, reused: false }] });
    const second = mutate(f.linked, '@attached', attached.attachment!.workspaceId);
    expect(second, JSON.stringify(second.issues)).toMatchObject({ ok: true, recovery: [{ ok: true, kind: 'daily', created: false, reused: true,
      backupPath: first.recovery![0].backupPath, manifestDigest: first.recovery![0].manifestDigest }] });
    const backup = inspectOperationalBackupReport(f.primary, { backup: first.recovery![0].backupPath!, projectId });
    expect(backup.ok, JSON.stringify(backup.issues)).toBe(true);
    expect(backup.verified!.manifest.snapshot.counts.tasks).toBe(0);
    const primaryPolicy = operationalRecoveryPolicyReport(f.primary, { dbPath, projectId });
    expect(operationalRecoveryPolicyReport(f.linked, { dbPath: '@attached', projectId }).policy).toEqual(primaryPolicy.policy);
    expect(primaryPolicy.policy!.retainedBackups).toBe(1);
    expect(fs.existsSync(path.join(f.linked, '.hadara/backups'))).toBe(false);
    expect(fs.existsSync(path.join(f.linked, '.hadara/store/recovery'))).toBe(false);
    expect(readOperationalReadModel(f.primary, { dbPath, projectId }).inspection!.counts.tasks).toBe(2);
  });

  it('gives separate linked worktrees distinct workspace identities while preserving store identity', () => {
    const f = fixture(); const first = f.attach();
    const secondPath = path.join(f.root, 'second'); git(f.primary, ['worktree', 'add', '--quiet', '--detach', secondPath]);
    const second = attachOperationalWorkspaceReport(secondPath, { primaryRoot: f.primary, dbPath, projectId });
    expect(second.ok).toBe(true); expect(second.attachment!.workspaceId).not.toBe(first.attachment!.workspaceId);
    expect(second.attachment!.storeId).toBe(first.attachment!.storeId);
    fs.copyFileSync(path.join(f.linked, OPERATIONAL_ATTACHMENT_PATH), path.join(secondPath, OPERATIONAL_ATTACHMENT_PATH));
    expect(inspectOperationalWorkspaceReport(secondPath).issues).toContainEqual(expect.objectContaining({ code: 'STORE_BINDING_CONFLICT' }));
  });

  it('requires the reviewed prior digest before explicit repair or reattachment', () => {
    const f = fixture(); const initial = f.attach(); const before = bytes(f);
    const otherDb = '.hadara/store/development/other.sqlite3';
    expect(createOperationalStoreReport(f.primary, { dbPath: otherDb, projectId }).ok).toBe(true);
    const options = { primaryRoot: f.primary, dbPath: otherDb, projectId };
    const denied = attachOperationalWorkspaceReport(f.linked, options);
    expect(denied.issues).toContainEqual(expect.objectContaining({ code: 'STORE_ATTACHMENT_CONFLICT' })); expect(bytes(f)).toEqual(before);
    const repaired = attachOperationalWorkspaceReport(f.linked, { ...options, expectedAttachmentDigest: initial.attachment!.digest });
    expect(repaired).toMatchObject({ ok: true, action: 'replaced', attachmentWrites: true });
    expect(repaired.attachment!.workspaceId).toBe(initial.attachment!.workspaceId);
    expect(repaired.attachment!.storeId).not.toBe(initial.attachment!.storeId);
    expect(attachOperationalWorkspaceReport(f.linked, { primaryRoot: f.primary, dbPath, projectId, expectedAttachmentDigest: initial.attachment!.digest }).issues)
      .toContainEqual(expect.objectContaining({ code: 'STORE_ATTACHMENT_CONFLICT' }));
  });

  it('does not use a matching project ID or repository contents as attachment authority', () => {
    const f = fixture(); const other = fixture();
    const report = attachOperationalWorkspaceReport(f.linked, { primaryRoot: other.primary, dbPath, projectId });
    expect(report.issues).toContainEqual(expect.objectContaining({ code: 'STORE_WORKTREE_RELATIONSHIP_MISMATCH' }));
    expect(fs.existsSync(path.join(f.linked, OPERATIONAL_ATTACHMENT_PATH))).toBe(false);
    expect(attachOperationalWorkspaceReport(f.primary, { primaryRoot: f.primary, dbPath, projectId }).issues)
      .toContainEqual(expect.objectContaining({ code: 'STORE_WORKTREE_RELATIONSHIP_MISMATCH' }));
  });

  it('checks reciprocal Git registration at attachment and every later open', () => {
    const f = fixture(); const copied = path.join(f.root, 'copied'); fs.mkdirSync(copied);
    fs.copyFileSync(path.join(f.linked, '.git'), path.join(copied, '.git'));
    expect(attachOperationalWorkspaceReport(copied, { primaryRoot: f.primary, dbPath, projectId }).issues)
      .toContainEqual(expect.objectContaining({ code: 'STORE_WORKTREE_RELATIONSHIP_MISMATCH' }));
    expect(fs.existsSync(path.join(copied, OPERATIONAL_ATTACHMENT_PATH))).toBe(false);
    expect(f.attach().ok).toBe(true);
    const attachment = JSON.parse(bytes(f).toString('utf8'));
    fs.writeFileSync(path.join(attachment.workspace.gitDir, 'gitdir'), path.join(copied, '.git') + '\n');
    expect(inspectOperationalWorkspaceReport(f.linked).issues)
      .toContainEqual(expect.objectContaining({ code: 'STORE_WORKTREE_RELATIONSHIP_MISMATCH' }));
  });

  it('validates project, store, and generation at every actual attached open', () => {
    const f = fixture(); f.attach();
    expect(() => openAttachedOperationalStore(f.linked, { expectedProjectId: 'wrong-project' })).toThrow(expect.objectContaining({ code: 'STORE_PROJECT_MISMATCH' }));
    expect(() => openAttachedOperationalStore(f.linked, { expectedProjectId: projectId, expectedStoreId: 'wrong-store' })).toThrow(expect.objectContaining({ code: 'STORE_IDENTITY_MISMATCH' }));
    expect(() => openAttachedOperationalStore(f.linked, { expectedProjectId: projectId, expectedGeneration: 'old-generation' })).toThrow(expect.objectContaining({ code: 'STORE_GENERATION_MISMATCH' }));
    alter(f, value => { value.store.generation = 'old-generation'; });
    expect(inspectOperationalWorkspaceReport(f.linked).issues).toContainEqual(expect.objectContaining({ code: 'STORE_GENERATION_MISMATCH' }));
    expect(() => openAttachedOperationalStore(f.linked, { expectedProjectId: projectId })).toThrow(expect.objectContaining({ code: 'STORE_GENERATION_MISMATCH' }));
  });

  it.each(['workspace', 'primary'])('fails visibly if %s static configuration disappears after attachment', (where) => {
    const f = fixture(true); expect(f.attach().ok).toBe(true);
    const selected = where === 'workspace' ? f.linked : f.primary;
    fs.unlinkSync(path.join(selected, '.hadara/project.json'));
    expect(inspectOperationalWorkspaceReport(f.linked).issues).toContainEqual(expect.objectContaining({ code: 'STORE_BINDING_CONFLICT' }));
  });

  it('requires explicit repair after a valid same-project static configuration changes', () => {
    const f = fixture(true); const attached = f.attach();
    fs.writeFileSync(path.join(f.linked, '.hadara/project.json'), JSON.stringify(createInitProjectConfig(projectId, 'standard')));
    const inspection = inspectOperationalWorkspaceReport(f.linked);
    expect(inspection.issues).toContainEqual(expect.objectContaining({ code: 'STORE_BINDING_CONFLICT' }));
    expect(inspection.attachmentFile!.digest).toBe(attached.attachment!.digest);
    expect(attachOperationalWorkspaceReport(f.linked, { primaryRoot: f.primary, dbPath, projectId, expectedAttachmentDigest: attached.attachment!.digest }).ok).toBe(true);
  });

  it('reports a missing source DB without initializing a local or primary replacement', () => {
    const f = fixture(); f.attach(); const source = path.join(f.primary, dbPath); fs.unlinkSync(source);
    expect(inspectOperationalWorkspaceReport(f.linked).issues).toContainEqual(expect.objectContaining({ code: 'STORE_MISSING' }));
    expect(fs.existsSync(source)).toBe(false); expect(fs.existsSync(path.join(f.linked, dbPath))).toBe(false);
  });

  it('rejects an inherited host binding after an environment change', () => {
    const f = fixture(); f.attach(); alter(f, value => { value.environment.host = sha256('other-host'); });
    expect(inspectOperationalWorkspaceReport(f.linked).issues).toContainEqual(expect.objectContaining({ code: 'STORE_ATTACHMENT_ENVIRONMENT_MISMATCH' }));
  });

  it('rejects a deleted-but-indexed attachment without publishing private locator data', () => {
    const f = fixture(); const target = path.join(f.linked, OPERATIONAL_ATTACHMENT_PATH);
    fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, 'previous indexed bytes\n');
    git(f.linked, ['add', '--force', '--', OPERATIONAL_ATTACHMENT_PATH]); fs.unlinkSync(target);
    expect(f.attach().issues).toContainEqual(expect.objectContaining({ code: 'PRIVATE_PATH_NOT_IGNORED' }));
    expect(fs.existsSync(target)).toBe(false);
  });

  it('does not expose a private temporary locator through a narrow existing ignore policy', () => {
    const f = fixture(); const directory = path.join(f.linked, '.hadara/store');
    fs.mkdirSync(directory, { recursive: true });
    const policy = '/attachment.json\n/.attachment-lock/\n'; fs.writeFileSync(path.join(directory, '.gitignore'), policy);
    expect(f.attach().issues).toContainEqual(expect.objectContaining({ code: 'PRIVATE_PATH_NOT_IGNORED' }));
    expect(fs.readdirSync(directory)).toEqual(['.gitignore']);
    expect(fs.readFileSync(path.join(directory, '.gitignore'), 'utf8')).toBe(policy);
  });

  it('ignores inherited Git redirects and uses the actual worktree/common directory', () => {
    const f = fixture();
    vi.stubEnv('GIT_DIR', path.join(f.root, 'wrong-git')); vi.stubEnv('GIT_WORK_TREE', f.primary);
    vi.stubEnv('GIT_INDEX_FILE', path.join(f.root, 'wrong-index'));
    expect(f.attach().ok).toBe(true); expect(inspectOperationalWorkspaceReport(f.linked).ok).toBe(true);
  });

  it('fails closed if Git ownership inspection is unavailable', () => {
    const f = fixture(); vi.stubEnv('PATH', path.join(f.root, 'missing-executables'));
    expect(f.attach().issues).toContainEqual(expect.objectContaining({ code: 'STORE_WORKTREE_INSPECTION_UNAVAILABLE' }));
    expect(fs.existsSync(path.join(f.linked, OPERATIONAL_ATTACHMENT_PATH))).toBe(false);
  });

  it('rejects symlinked durable attachment ancestors', () => {
    const f = fixture(); const external = path.join(f.root, 'external'); fs.mkdirSync(external);
    fs.symlinkSync(external, path.join(f.linked, '.hadara'), 'junction');
    expect(f.attach().issues).toContainEqual(expect.objectContaining({ code: 'STORE_PATH_UNSAFE' }));
    expect(fs.readdirSync(external)).toEqual([]);
  });

  it.each(['unknown-field', 'unsupported-version', 'workspace-id', 'created-at', 'oversized', 'invalid-json'])('rejects %s locators without falling back', (kind) => {
    const f = fixture(); f.attach();
    if (kind === 'unknown-field') alter(f, value => { value.defaultBackend = 'sqlite'; });
    if (kind === 'unsupported-version') alter(f, value => { value.schemaVersion = 'future'; });
    if (kind === 'workspace-id') alter(f, value => { value.workspaceId = 'caller-supplied-context'; });
    if (kind === 'created-at') alter(f, value => { value.createdAt = '2026-02-31T00:00:00.000Z'; });
    if (kind === 'oversized') fs.writeFileSync(path.join(f.linked, OPERATIONAL_ATTACHMENT_PATH), 'x'.repeat(32769));
    if (kind === 'invalid-json') fs.writeFileSync(path.join(f.linked, OPERATIONAL_ATTACHMENT_PATH), '{');
    expect(inspectOperationalWorkspaceReport(f.linked).issues).toContainEqual(expect.objectContaining({ code: 'STORE_ATTACHMENT_INVALID' }));
    expect(fs.existsSync(path.join(f.linked, dbPath))).toBe(false);
  });

  it('detaches only the reviewed locator and preserves the primary database', () => {
    const f = fixture(); const report = f.attach(); const before = bytes(f);
    expect(detachOperationalWorkspaceReport(f.linked, { expectedAttachmentDigest: sha256('stale') }).issues)
      .toContainEqual(expect.objectContaining({ code: 'STORE_ATTACHMENT_CONFLICT' })); expect(bytes(f)).toEqual(before);
    expect(detachOperationalWorkspaceReport(f.linked, { expectedAttachmentDigest: report.attachment!.digest }))
      .toMatchObject({ ok: true, action: 'detached', attachmentWrites: true, domainWrites: false, attachmentStatus: 'missing' });
    expect(fs.existsSync(path.join(f.primary, dbPath))).toBe(true);
    expect(inspectOperationalWorkspaceReport(f.linked)).toMatchObject({ ok: false, attachmentStatus: 'missing' });
  });

  it('reports the safe digest of a corrupt locator and allows only explicitly guarded repair', () => {
    const f = fixture(); f.attach();
    fs.writeFileSync(path.join(f.linked, OPERATIONAL_ATTACHMENT_PATH), '{incomplete');
    const inspected = inspectOperationalWorkspaceReport(f.linked);
    expect(inspected).toMatchObject({ ok: false, attachmentStatus: 'invalid', attachmentFile: {
      path: OPERATIONAL_ATTACHMENT_PATH, digest: sha256('{incomplete'), byteLength: 11 } });
    expect(JSON.stringify(inspected)).not.toContain(f.root);
    expect(f.attach().ok).toBe(false);
    const fixed = attachOperationalWorkspaceReport(f.linked, { primaryRoot: f.primary, dbPath, projectId,
      expectedAttachmentDigest: inspected.attachmentFile!.digest });
    expect(fixed).toMatchObject({ ok: true, action: 'replaced', attachmentWrites: true });
    expect(inspectOperationalWorkspaceReport(f.linked).ok).toBe(true);
  });

  it('allows digest-guarded removal of a corrupt regular locator without reading or changing its DB', () => {
    const f = fixture(); f.attach(); fs.writeFileSync(path.join(f.linked, OPERATIONAL_ATTACHMENT_PATH), '{');
    const report = detachOperationalWorkspaceReport(f.linked, { expectedAttachmentDigest: sha256('{') });
    expect(report).toMatchObject({ ok: true, action: 'detached', attachmentStatus: 'missing', readEffects: 'none' });
    expect(fs.existsSync(path.join(f.primary, dbPath))).toBe(true);
  });

  it('preserves completed publication metadata when directory sync fails, permitting an identical retry', () => {
    const f = fixture();
    const sync = runtime.syncOperationalDirectory;
    const failure = vi.spyOn(runtime, 'syncOperationalDirectory').mockImplementation(directory => {
      if (fs.existsSync(path.join(f.linked, OPERATIONAL_ATTACHMENT_PATH))) throw new Error('Injected sync failure');
      return sync(directory);
    });
    const report = f.attach();
    expect(report).toMatchObject({ ok: false, action: 'created', attachmentWrites: true, attachmentStatus: 'attached' });
    expect(report.attachment!.digest).toBe(sha256(bytes(f)));
    expect(report.issues).toContainEqual(expect.objectContaining({ code: 'STORE_ATTACHMENT_PUBLISHED_WITH_WARNING' }));
    expect(f.attach()).toMatchObject({ ok: false, action: 'reused', attachmentWrites: false, attachmentStatus: 'attached',
      issues: [{ code: 'STORE_ATTACHMENT_DURABILITY_FAILED' }] });
    failure.mockRestore(); expect(f.attach()).toMatchObject({ ok: true, action: 'reused', attachmentWrites: false, attachment: report.attachment });
  });

  it('does not break another attachment operation lock or alter the current locator', () => {
    const f = fixture(); f.attach(); const before = bytes(f);
    const lock = path.join(f.linked, '.hadara/store/.attachment-lock'); fs.mkdirSync(lock);
    fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
    expect(f.attach().issues).toContainEqual(expect.objectContaining({ code: 'STORE_ATTACHMENT_BUSY' }));
    expect(bytes(f)).toEqual(before); expect(fs.existsSync(lock)).toBe(true);
  });
});

describe('native platform qualification primitives', () => {
  it('distinguishes native Windows capability from the Linux-only sealed S2 profile', () => {
    expect(typeof sqliteDriver({ operational: true }).DatabaseSync).toBe('function');
    if (process.platform === 'win32') expect(() => sqliteDriver()).toThrow(expect.objectContaining({ code: 'STORE_RUNTIME_UNSUPPORTED' }));
    else expect(typeof sqliteDriver().backup).toBe('function');
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-s5-flush-')); roots.push(directory);
    expect(syncOperationalDirectory(directory)).toBe(process.platform === 'win32' ? 'not-supported' : 'synced');
    const file = path.join(directory, 'regular.txt'); fs.writeFileSync(file, 'file');
    expect(() => syncOperationalDirectory(file)).toThrow(expect.objectContaining({ code: 'STORE_PATH_UNSAFE' }));
  });
});
