import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { handleMcpCommand } from '../../src/cli/mcp';
import { handleTuiCommand } from '../../src/cli/tui';
import { handleMcpJsonRpcMessage, type McpServerOptions } from '../../src/mcp/server';
import { readOperationalReadModel } from '../../src/services/operational-read-model';
import { renderOperationalStoreReport } from '../../src/services/operational-documents';
import { createOperationalStoreReport } from '../../src/services/operational-store';
import { openOperationalSqliteStore } from '../../src/storage/sqlite-operational-store';
import type { OperationalCapsuleContent } from '../../src/storage/operational-domain';
import { OperationalTuiSession, loadOperationalTuiModel, renderOperationalTuiSnapshot } from '../../src/tui/operational';
import { visibleWidth } from '../../src/tui/layout';
import type { TuiTerminalInput, TuiTerminalOutput } from '../../src/tui/terminal';

const roots: string[] = [];
const selection = { dbPath: '.hadara/store/development/transport.sqlite3', projectId: 'transport-project' };

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
  process.exitCode = undefined;
});

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-db-transports-'));
  roots.push(root);
  const created = createOperationalStoreReport(root, selection);
  expect(created.ok).toBe(true);
  const store = openOperationalSqliteStore(path.join(root, selection.dbPath), { expectedProjectId: selection.projectId, readOnly: false });
  let sequence = 0;
  const context = () => ({ projectId: selection.projectId, storeId: store.identity.storeId, storeGeneration: store.identity.generation,
    actorId: 'transport-test', workspaceId: 'transport-test', operationId: `transport:${++sequence}`, requestKey: `transport:${sequence}` });
  const content = (title: string): OperationalCapsuleContent => ({ title,
    goalMarkdown: 'Read the same persisted state through each transport.', scopeMarkdown: 'Public coherent views.',
    planMarkdown: 'Review the stored content.', notesMarkdown: 'A readable note.', acceptance: [], validationChecks: [], risks: [], handoff: [] });
  const first = store.mutate({ kind: 'capsule.create', content: content('First stored capsule') }, context()).receipt;
  const second = store.mutate({ kind: 'capsule.create', content: content('Second stored capsule') }, context()).receipt;
  store.mutate({ kind: 'evidence.append', taskId: first.taskId,
    evidence: { category: 'note', outcome: 'recorded', visibility: 'public', summary: 'Public read observation.' } }, context());
  store.mutate({ kind: 'evidence.append', taskId: first.taskId,
    evidence: { category: 'note', outcome: 'recorded', visibility: 'private', summary: 'PRIVATE_TRANSPORT_NOTE',
      attachments: [{ text: 'PRIVATE_TRANSPORT_BYTES', visibility: 'private', artifactType: 'note' }] } }, context());
  store.close();
  return { root, first, second, options: { projectRoot: root, developmentStore: selection } satisfies McpServerOptions };
}

function rpc(options: McpServerOptions, method: string, params?: unknown): any {
  return JSON.parse(handleMcpJsonRpcMessage(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), options)!);
}

function call(options: McpServerOptions, name: string, args: Record<string, unknown> = {}): any {
  const response = rpc(options, 'tools/call', { name, arguments: args });
  expect(response.error).toBeUndefined();
  return JSON.parse(response.result.content[0].text);
}

describe('explicit development-store MCP transport', () => {
  it('shares read/render reports and never registers legacy paths, attach, or active-run tools', () => {
    const f = fixture();
    const names = rpc(f.options, 'tools/list').result.tools.map((tool: any) => tool.name);
    expect(names).toEqual(['hadara.store.read', 'hadara.store.render', 'hadara.policy.evaluate', 'hadara.tools.list']);
    const actual = call(f.options, 'hadara.store.read', { taskId: f.first.taskId });
    expect(actual).toEqual(readOperationalReadModel(f.root, { ...selection, taskId: f.first.taskId }));
    expect(actual.references[0].reference).toBe(`capsule:${f.first.taskId}@1`);
    expect(JSON.stringify(actual)).not.toContain('PRIVATE_TRANSPORT_');
    for (const view of ['TASK', 'HANDOFF', 'EVIDENCE', 'BOARD'] as const) {
      expect(call(f.options, 'hadara.store.render', { taskId: f.first.alias, view }))
        .toEqual(renderOperationalStoreReport(f.root, { ...selection, taskId: f.first.alias, view }));
    }
    for (const name of ['hadara.task.read', 'hadara.context.export', 'hadara.active.run.read', 'hadara.evidence.attach']) {
      expect(rpc(f.options, 'tools/call', { name, arguments: {} }).error.data.issue.code).toBe('TOOL_NOT_FOUND');
    }
    const discovery = call(f.options, 'hadara.tools.list');
    expect(discovery.surfaces.mcp.map((tool: any) => tool.name)).toEqual(names);
    expect(discovery.surfaces.mcp.every((tool: any) => tool.readOnly && tool.availability === 'default')).toBe(true);
    expect(fs.existsSync(path.join(f.root, 'tasks'))).toBe(false);
    expect(fs.existsSync(path.join(f.root, '.hadara/local'))).toBe(false);
  });

  it('advertises WAL read effects and rejects incompatible or malformed direct configuration', () => {
    const f = fixture();
    expect(rpc(f.options, 'initialize').result.capabilities._meta).toMatchObject({
      'hadara/readOnly': true, 'hadara/writes': false, 'hadara/storage': 'sqlite-development', 'hadara/readEffects': 'sqlite-wal-coordination'
    });
    expect(rpc({ ...f.options, enableEvidenceAttach: true }, 'tools/list').error.data.issue.code).toBe('TOOL_WRITE_FORBIDDEN');
    for (const malformed of [null, {}, { projectId: selection.projectId }, { ...selection, projectId: 5 }, { ...selection, dbPath: '../outside.sqlite3' }]) {
      expect(rpc({ ...f.options, developmentStore: malformed as any }, 'tools/list').error.data.issue.code).toBe('TOOL_INPUT_INVALID');
    }
  });

  it('fails selected missing stores without reading a legacy task and validates tool inputs', () => {
    const f = fixture();
    const options = { ...f.options, developmentStore: { ...selection, dbPath: '.hadara/store/development/missing.sqlite3' } };
    expect(call(options, 'hadara.store.read')).toMatchObject({ ok: false, issues: [{ code: 'STORE_MISSING' }] });
    expect(fs.existsSync(path.join(f.root, options.developmentStore.dbPath))).toBe(false);
    for (const args of [{ limit: 0 }, { limit: 101 }, { taskId: '' }, { includePrivate: true }, { extra: 'ignored?' }]) {
      expect(rpc(f.options, 'tools/call', { name: 'hadara.store.read', arguments: args }).error.data.issue.code).toBe('TOOL_INPUT_INVALID');
    }
    expect(call(f.options, 'hadara.store.render', { view: 'TASK' })).toMatchObject({ ok: false });
  });
});

describe('explicit development-store TUI transport', () => {
  it('renders the same public capsule without a folder and reports missing stores as failures', () => {
    const f = fixture();
    const before = readOperationalReadModel(f.root, selection).inspection!;
    const output = new MemoryOutput();
    handleTuiCommand({ projectRoot: f.root, args: ['tui', '--snapshot', '--db', selection.dbPath, '--project-id', selection.projectId, '--task', f.first.alias, '--json'],
      jsonOutput: true, input: new MemoryInput(false), output });
    const report = JSON.parse(output.text);
    expect(report).toMatchObject({ schemaVersion: 'hadara.tui.store.snapshot.v1', ok: true, domainWrites: false, view: 'TASK' });
    expect(report.readModel).toEqual(readOperationalReadModel(f.root, { ...selection, taskId: f.first.alias, limit: 100 }));
    expect(report.text).toContain('First stored capsule');
    expect(JSON.stringify(report)).not.toContain('PRIVATE_TRANSPORT_');
    expect(readOperationalReadModel(f.root, selection).inspection!.counts).toEqual(before.counts);
    expect(fs.existsSync(path.join(f.root, 'tasks'))).toBe(false);
    const missing = new MemoryOutput();
    handleTuiCommand({ projectRoot: f.root, args: ['tui', '--snapshot', '--db', '.hadara/store/development/missing.sqlite3', '--project-id', selection.projectId, '--json'],
      jsonOutput: true, input: new MemoryInput(false), output: missing });
    expect(JSON.parse(missing.text)).toMatchObject({ ok: false, readModel: { issues: [{ code: 'STORE_MISSING' }] } });
    expect(process.exitCode).toBe(1);
  });

  it('navigates stored tasks/documents, refreshes, and restores terminal state without a cache', () => {
    const f = fixture();
    const input = new MemoryInput(true);
    const output = new MemoryOutput();
    const session = new OperationalTuiSession({ projectRoot: f.root, selection, input, output });
    session.start();
    expect(input.rawModes).toEqual([true]);
    session.handleKey('down');
    session.handleKey('enter');
    expect(session.getModel().snapshot!.identity.id).toBe(f.second.taskId);
    for (const key of ['3', '4', 'pagedown', 'end', 'home', 'r']) session.handleKey(key);
    expect(output.text).toContain('HANDOFF');
    expect(output.text).toContain('EVIDENCE');
    session.handleKey('q');
    expect(input.rawModes).toEqual([true, false]);
    expect(input.listenerCount('data')).toBe(0);
    expect(output.listenerCount('resize')).toBe(0);
    expect(output.text).toContain('\x1b[?25h');
    expect(fs.existsSync(path.join(f.root, '.hadara/local'))).toBe(false);
  });

  it('keeps task content bounded to the terminal and removes authored control sequences', () => {
    const f = fixture();
    const model = loadOperationalTuiModel(f.root, selection, f.first.taskId);
    model.snapshot!.content.goalMarkdown = 'Readable\x1b]52;c;payload\x07\x1b[2J\u009b31m text\n' + '한국어 '.repeat(100);
    const report = renderOperationalTuiSnapshot(model, { view: 'TASK', width: 43, height: 12, scroll: 24 });
    expect(report.text).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/);
    expect(report.text.trimEnd().split('\n').length).toBeLessThanOrEqual(12);
    expect(report.text.split('\n').every((line) => visibleWidth(line) <= 43)).toBe(true);
  });

  it('rejects incomplete, duplicate, unknown, cache, and execution selections before fallback', () => {
    const f = fixture();
    for (const args of [
      ['tui', '--db', selection.dbPath], ['tui', '--project-id', selection.projectId],
      ['tui', `--db=${selection.dbPath}`, `--project-id=${selection.projectId}`],
      ['tui', '--db', selection.dbPath, '--project-id', selection.projectId, '--db', selection.dbPath],
      ['tui', '--db', selection.dbPath, '--project-id', selection.projectId, '--cache'],
      ['tui', '--db', selection.dbPath, '--project-id', selection.projectId, '--unknown'],
      ['tui', '--db', selection.dbPath, '--project-id', selection.projectId, '--view', 'UNKNOWN']
    ]) expect(() => handleTuiCommand({ projectRoot: f.root, args, jsonOutput: true, input: new MemoryInput(false), output: new MemoryOutput() })).toThrow();
    for (const args of [
      ['mcp', 'serve', '--db', selection.dbPath],
      ['mcp', 'serve', '--db', selection.dbPath, '--project-id', selection.projectId, '--enable-evidence-attach'],
      ['mcp', 'serve', '--db', selection.dbPath, '--project-id', selection.projectId, '--unknown']
    ]) expect(() => handleMcpCommand({ projectRoot: f.root, args })).toThrow();
    expect(fs.existsSync(path.join(f.root, '.hadara/local'))).toBe(false);
  });
});

class MemoryInput extends Readable implements TuiTerminalInput {
  readonly rawModes: boolean[] = [];
  constructor(readonly isTTY: boolean) { super(); }
  _read(): void {}
  setRawMode(mode: boolean): this { this.rawModes.push(mode); return this; }
}

class MemoryOutput extends Writable implements TuiTerminalOutput {
  text = '';
  columns = 100;
  rows = 32;
  _write(chunk: Buffer | string, _encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    this.text += chunk.toString(); callback();
  }
}
