import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CliArgsError } from '../../src/cli/args';
import { handleStoreCommand } from '../../src/cli/store';
import { validateSchema } from '../../src/core/schema';
import { createInitPlanningResult } from '../../src/init/planner';
import { applyInitPlanningResult } from '../../src/init/transaction';
import { createTaskCreateReport } from '../../src/task/task-create';
import { createStoreInspectReport } from '../../src/services/store-inspect';
import { findCommandRegistryEntry } from '../../src/services/capability-registry';
import type { LegacyImportReport } from '../../src/storage/legacy-import';
import type { StoreInspectReport } from '../../src/services/store-inspect';

const roots: string[] = [];
const dbPath = '.hadara/store/staging/review.sqlite3';
const projectId = 'staged-project';
const previousExitCode = process.exitCode;

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = previousExitCode;
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function project(title = 'Preserved capsule'): { root: string; capsule: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-store-command-'));
  roots.push(root);
  const created = createTaskCreateReport(root, title);
  expect(created.ok).toBe(true);
  const capsule = created.task!.capsule;
  return { root, capsule };
}

function command<T>(root: string, args: string[]): T {
  const output = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  try {
    expect(handleStoreCommand({ args: ['store', ...args, '--json'], projectRoot: root, jsonOutput: true })).toBe(true);
    return JSON.parse(output.mock.calls.at(-1)![0] as string) as T;
  } finally { output.mockRestore(); }
}

function plan(root: string): LegacyImportReport {
  return command(root, ['import-legacy', '--project-id', projectId, '--db', dbPath]);
}

function execute(root: string, planHash: string): LegacyImportReport {
  return command(root, ['import-legacy', '--project-id', projectId, '--db', dbPath, '--execute', '--plan-hash', planHash]);
}

function disk(root: string): Record<string, string> {
  const entries: Record<string, string> = {};
  const visit = (dir: string): void => {
    for (const name of fs.readdirSync(dir).sort()) {
      const filename = path.join(dir, name);
      const stat = fs.lstatSync(filename);
      const relative = path.relative(root, filename);
      entries[relative] = stat.isDirectory() ? 'directory' : stat.isSymbolicLink() ? fs.readlinkSync(filename) : crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
      if (stat.isDirectory()) visit(filename);
    }
  };
  visit(root);
  return entries;
}

describe('explicit S2 store command boundary', () => {
  it('plans without writes, imports once, and inspects without materializing files or activating a backend', () => {
    const { root } = project();
    const before = disk(root);
    const planned = plan(root);
    expect(validateSchema('hadara.store.import_legacy.v1', planned)).toMatchObject({ ok: true });
    expect(planned).toMatchObject({ ok: true, mode: 'plan', authority: 'legacy-files', stagedOnly: true, restoreQualified: false, counts: { tasks: 1 } });
    expect(disk(root)).toEqual(before);

    const imported = execute(root, planned.planHash!);
    expect(validateSchema('hadara.store.import_legacy.v1', imported)).toMatchObject({ ok: true });
    expect(imported.ok, JSON.stringify(imported.issues)).toBe(true);
    expect(fs.existsSync(path.join(root, '.hadara/store/binding.json'))).toBe(false);
    expect(fs.existsSync(path.join(root, '.hadara/project.json'))).toBe(false);
    for (const [name, value] of Object.entries(before)) expect(disk(root)[name]).toBe(value);
    const sealed = disk(root);
    const inspected = command<StoreInspectReport>(root, ['inspect', '--db', dbPath, '--project-id', projectId, '--task', 'T-0001']);
    expect(validateSchema('hadara.store.inspect.v1', inspected)).toMatchObject({ ok: true });
    expect(inspected).toMatchObject({ ok: true, writes: [], activationChanged: false, store: { stage: 'sealed-import', authority: 'inactive', historicalProof: 'not-reverified', counts: { tasks: 1, revisions: 1 }, tasks: [{ identity: { alias: 'T-0001', kind: 'permanent' }, contentRevision: { revision: 1, persisted: true } }] } });
    expect(inspected.store?.tasks[0].identity.id).not.toBe('T-0001');
    expect(disk(root)).toEqual(sealed);
    expect(Object.keys(sealed).filter((name) => /-(wal|shm|journal)$/.test(name))).toEqual([]);
  });

  it('replays the same reviewed import without changing bytes and refuses stale source plans', () => {
    const { root, capsule } = project();
    const initial = plan(root);
    const first = execute(root, initial.planHash!);
    expect(first.ok).toBe(true);
    const sealed = disk(root);
    const second = execute(root, initial.planHash!);
    expect(second.receipt).toEqual(first.receipt);
    expect(disk(root)).toEqual(sealed);
    fs.writeFileSync(path.join(root, capsule, 'EXTENSION.md'), 'A newly authored source must be included.\n');
    const stale = execute(root, initial.planHash!);
    expect(stale).toMatchObject({ ok: false, issues: [expect.objectContaining({ code: 'IMPORT_PLAN_STALE' })] });
    const changed = plan(root);
    expect(changed.ok).toBe(false);
    expect(changed.issues.some((issue) => issue.code === 'IMPORT_TARGET_CONFLICT')).toBe(true);
    expect(disk(root)[dbPath]).toBe(sealed[dbPath]);
  });

  it('keeps private evidence, raw source text, and secret-bearing title material out of public inspection', () => {
    const secret = 'sk-proj-' + 'a'.repeat(28);
    const { root, capsule } = project(`Review ${secret}`);
    const rawMarker = 'private source material should never appear in the report';
    fs.writeFileSync(path.join(root, capsule, 'CUSTOM.md'), `Unknown raw extension: ${rawMarker}\n`);
    fs.writeFileSync(path.join(root, capsule, 'evidence.jsonl'), JSON.stringify({ schemaVersion: 'hadara.evidence.v1', taskId: 'T-0001', time: '2026-11-28T00:00:00.000Z', kind: 'note', result: 'passed', visibility: 'private', summary: rawMarker, evidencePath: '/private/unknown.log' }) + '\n');
    const planned = plan(root);
    expect(planned.ok).toBe(true);
    expect(execute(root, planned.planHash!).ok).toBe(true);
    const inspected = createStoreInspectReport(root, { dbPath });
    expect(inspected).toMatchObject({ ok: true, store: { tasks: [expect.objectContaining({ migrationState: 'needs-resolution' })] } });
    const output = JSON.stringify(inspected);
    for (const excluded of [secret, rawMarker, '/private/unknown.log', 'rawJson', 'privateArtifact', 'authoredMarkdown']) expect(output).not.toContain(excluded);
    expect(output).toContain('[REDACTED]');
    expect(validateSchema('hadara.store.inspect.v1', { ...inspected, rawSources: [rawMarker] }).ok).toBe(false);
  });

  it('returns explicit failures for missing store/task/project without writing or creating empty success', () => {
    const { root } = project();
    const before = disk(root);
    const missing = createStoreInspectReport(root, { dbPath });
    expect(missing).toMatchObject({ ok: false, store: null, issues: [{ code: 'STORE_MISSING' }] });
    expect(validateSchema('hadara.store.inspect.v1', missing).ok).toBe(true);
    expect(disk(root)).toEqual(before);
    expect(execute(root, plan(root).planHash!).ok).toBe(true);
    const sealed = disk(root);
    expect(createStoreInspectReport(root, { dbPath, taskId: 'T-9999' })).toMatchObject({ ok: false, issues: [{ code: 'STORE_TASK_NOT_FOUND' }] });
    expect(createStoreInspectReport(root, { dbPath, projectId: 'different-project' })).toMatchObject({ ok: false, issues: [{ code: 'STORE_PROJECT_MISMATCH' }] });
    expect(createStoreInspectReport(root, { dbPath: '../escape.sqlite3' })).toMatchObject({ ok: false, issues: [{ code: 'IMPORT_TARGET_INVALID' }] });
    expect(createStoreInspectReport(root, { dbPath, limit: 0 })).toMatchObject({ ok: false, issues: [{ code: 'STORE_INSPECTION_LIMIT_INVALID' }] });
    expect(disk(root)).toEqual(sealed);
  });

  it('requires a concrete reviewed execute request and rejects ambiguous options before mutation', () => {
    const { root } = project();
    const before = disk(root);
    for (const args of [
      ['import-legacy', '--project-id', projectId, '--db', dbPath, '--execute'],
      ['import-legacy', '--project-id', projectId, '--db', dbPath, '--plan-hash', 'sha256:bad'],
      ['import-legacy', '--project-id', projectId, '--db', dbPath, '--execute', '--dry-run'],
      ['inspect', '--db', dbPath, '--db', dbPath],
      ['inspect', '--db', dbPath, '--limit', '101'],
      ['inspect', '--db', dbPath, '--include-private'],
      ['inspect', '--db', dbPath, 'extra-positional']
    ]) expect(() => command(root, args), args.join(' ')).toThrow(CliArgsError);
    expect(disk(root)).toEqual(before);
    expect(findCommandRegistryEntry('store.inspect')).toMatchObject({ readOnly: true, writeBoundary: 'read-only', schemaVersion: 'hadara.store.inspect.v1' });
    expect(findCommandRegistryEntry('store.import-legacy')).toMatchObject({ readOnly: false, writeBoundary: 'staged-store-import', status: 'experimental' });
  });

  it('respects an explicitly file-backed Init project identity and fails closed when its canonical configuration is malformed', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-store-init-command-'));
    roots.push(root);
    const planned = createInitPlanningResult(root, 'minimal', { storage: 'file' });
    expect(applyInitPlanningResult(root, planned, { planHash: planned.plan.planHash }).ok).toBe(true);
    expect(createTaskCreateReport(root, 'Fresh identity').ok).toBe(true);
    const configPath = path.join(root, '.hadara/project.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectId: string };
    const valid = command<LegacyImportReport>(root, ['import-legacy', '--project-id', config.projectId, '--db', dbPath]);
    expect(valid.ok).toBe(true);
    expect(plan(root).ok).toBe(false);
    fs.writeFileSync(configPath, '{ invalid canonical configuration');
    expect(plan(root).ok).toBe(false);
    expect(fs.existsSync(path.join(root, dbPath))).toBe(false);
  });
});
