import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import * as childProcess from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertPrivateOperationalPathIgnored } from '../../src/services/operational-private-path';
import { createOperationalStoreReport } from '../../src/services/operational-store';
import { prepareOperationalEditReport } from '../../src/services/operational-documents';
import { openOperationalSqliteStore } from '../../src/storage/sqlite-operational-store';

const roots: string[] = [];
const target = '.hadara/local/edits/private.md';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function directory(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara private path '));
  roots.push(root);
  return root;
}

function git(root: string, args: string[]): string {
  return childProcess.execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function repository(): string {
  const root = directory();
  git(root, ['init', '--quiet']);
  fs.writeFileSync(path.join(root, '.gitignore'), '.hadara/\n');
  return root;
}

function trackAbsent(root: string, relative = target): void {
  const absolute = path.join(root, relative);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, 'A previously tracked file.\n');
  git(root, ['add', '--force', '--', relative]);
  fs.unlinkSync(absolute);
}

function files(root: string): Array<[string, string]> {
  const result: Array<[string, string]> = [];
  const visit = (directory: string): void => {
    for (const name of fs.readdirSync(directory).sort()) {
      const file = path.join(directory, name);
      if (fs.lstatSync(file).isDirectory()) visit(file);
      else result.push([path.relative(root, file), crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')]);
    }
  };
  visit(root);
  return result;
}

describe('private operational output Git exclusion checks', () => {
  it('accepts every ignored output and sidecar without changing project or Git files', () => {
    const root = repository();
    const before = files(root);
    expect(() => assertPrivateOperationalPathIgnored(root, [target,
      '.hadara/store/development/work.sqlite3', '.hadara/store/development/work.sqlite3-wal',
      '.hadara/store/development/work.sqlite3-shm', '.hadara/store/development/work.sqlite3-journal'])).not.toThrow();
    expect(files(root)).toEqual(before);
  });

  it('rejects a deleted but still indexed output despite an applicable ignore rule', () => {
    const root = repository();
    trackAbsent(root);
    expect(() => assertPrivateOperationalPathIgnored(root, [target])).toThrow(expect.objectContaining({ code: 'PRIVATE_PATH_NOT_IGNORED' }));
    expect(fs.existsSync(path.join(root, target))).toBe(false);
  });

  it('checks each path rather than accepting one ignored path for the entire publication set', () => {
    const root = repository();
    trackAbsent(root, '.hadara/store/development/work.sqlite3-shm');
    expect(() => assertPrivateOperationalPathIgnored(root, ['.hadara/store/development/work.sqlite3', '.hadara/store/development/work.sqlite3-shm']))
      .toThrow(expect.objectContaining({ code: 'PRIVATE_PATH_NOT_IGNORED' }));
  });

  it('accepts a genuine unversioned project only after Git positively identifies that state', () => {
    const root = directory();
    expect(() => assertPrivateOperationalPathIgnored(root, [target])).not.toThrow();
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it.each([true, false])('fails closed when Git is unavailable (repository=%s)', (versioned) => {
    const root = versioned ? repository() : directory();
    if (versioned) trackAbsent(root);
    vi.stubEnv('PATH', '/nonexistent-hadara-review-path');
    expect(() => assertPrivateOperationalPathIgnored(root, [target])).toThrow(expect.objectContaining({ code: 'PRIVATE_PATH_INSPECTION_UNAVAILABLE' }));
    expect(fs.existsSync(path.join(root, target))).toBe(false);
  });

  it('does not publish a private development store into a deleted tracked target when Git disappears', () => {
    const root = repository();
    const dbPath = '.hadara/store/development/private.sqlite3';
    trackAbsent(root, dbPath);
    vi.stubEnv('PATH', '/nonexistent-hadara-review-path');
    const report = createOperationalStoreReport(root, { projectId: 'private-path-review', dbPath });
    expect(report.ok).toBe(false);
    expect(report.domainWrites).toBe(false);
    expect(report.issues).toContainEqual(expect.objectContaining({ code: 'PRIVATE_PATH_INSPECTION_UNAVAILABLE' }));
    expect(fs.existsSync(path.join(root, dbPath))).toBe(false);
  });

  it('does not publish private authored text into a deleted tracked edit path when Git disappears', () => {
    const root = repository();
    trackAbsent(root);
    const dbPath = '.hadara/store/development/private.sqlite3';
    const created = createOperationalStoreReport(root, { projectId: 'private-path-review', dbPath });
    expect(created.ok).toBe(true);
    const identity = created.store!;
    const store = openOperationalSqliteStore(path.join(root, dbPath), { expectedProjectId: identity.projectId, readOnly: false });
    let taskId: string;
    try {
      taskId = store.mutate({ kind: 'capsule.create', content: {
        title: 'Private authoring fixture', goalMarkdown: 'Preserve private source.', scopeMarkdown: 'The selected project.',
        planMarkdown: 'Prepare an edit.', notesMarkdown: 'Private authored sentinel that must stay in the database.',
        acceptance: [], validationChecks: [], risks: [], handoff: []
      } }, { projectId: identity.projectId, storeId: identity.storeId, storeGeneration: identity.generation,
        actorId: 'fixture', workspaceId: 'fixture', operationId: 'fixture:create', requestKey: 'fixture:create' }).receipt.taskId;
    } finally { store.close(); }
    vi.stubEnv('PATH', '/nonexistent-hadara-review-path');
    const report = prepareOperationalEditReport(root, { dbPath, projectId: identity.projectId, taskId, output: target });
    expect(report.ok).toBe(false);
    expect(report.domainWrites).toBe(false);
    expect(report.issues).toContainEqual(expect.objectContaining({ code: 'PRIVATE_PATH_INSPECTION_UNAVAILABLE' }));
    expect(JSON.stringify(report)).not.toContain('Private authored sentinel');
    expect(fs.existsSync(path.join(root, target))).toBe(false);
  });

  it('fails closed on a timed-out subprocess without surfacing subprocess output', () => {
    const root = directory();
    const executables = directory();
    fs.writeFileSync(path.join(executables, 'git'), `#!${process.execPath}\nprocess.stderr.write('sensitive diagnostic text'); setTimeout(() => {}, 15000);\n`, { mode: 0o700 });
    vi.stubEnv('PATH', executables);
    let thrown: unknown;
    try { assertPrivateOperationalPathIgnored(root, [target]); } catch (error) { thrown = error; }
    expect(thrown).toMatchObject({ code: 'PRIVATE_PATH_INSPECTION_UNAVAILABLE' });
    expect(String(thrown)).not.toContain('sensitive diagnostic text');
  }, 10_000);

  it.each(['directory', 'file'])('does not classify a malformed .git %s as an unversioned project', (kind) => {
    const root = directory();
    if (kind === 'directory') fs.mkdirSync(path.join(root, '.git'));
    else fs.writeFileSync(path.join(root, '.git'), 'gitdir: /nonexistent-hadara-worktree\n');
    expect(() => assertPrivateOperationalPathIgnored(root, [target])).toThrow(expect.objectContaining({ code: 'PRIVATE_PATH_INSPECTION_UNAVAILABLE' }));
  });

  it('recognizes malformed Git ownership in an ancestor of the selected project', () => {
    const root = directory();
    fs.mkdirSync(path.join(root, '.git'));
    const project = path.join(root, 'nested');
    fs.mkdirSync(project);
    expect(() => assertPrivateOperationalPathIgnored(project, [target])).toThrow(expect.objectContaining({ code: 'PRIVATE_PATH_INSPECTION_UNAVAILABLE' }));
  });

  it('uses the actual index despite inherited Git repository, index, config and discovery overrides', () => {
    const root = repository();
    const different = repository();
    trackAbsent(root);
    vi.stubEnv('GIT_DIR', path.join(different, '.git'));
    vi.stubEnv('GIT_WORK_TREE', different);
    vi.stubEnv('GIT_INDEX_FILE', path.join(different, '.git', 'other-index'));
    vi.stubEnv('GIT_CONFIG_COUNT', '1');
    vi.stubEnv('GIT_CONFIG_KEY_0', 'core.excludesFile');
    vi.stubEnv('GIT_CONFIG_VALUE_0', path.join(different, '.gitignore'));
    vi.stubEnv('GIT_CEILING_DIRECTORIES', path.dirname(root));
    vi.stubEnv('GIT_LITERAL_PATHSPECS', '1');
    expect(() => assertPrivateOperationalPathIgnored(root, [target])).toThrow(expect.objectContaining({ code: 'PRIVATE_PATH_NOT_IGNORED' }));
  });

  it('respects an effective negative ignore override instead of trusting an ignore-file substring', () => {
    const root = repository();
    fs.writeFileSync(path.join(root, '.gitignore'), '.hadara/local/edits/*.md\n!.hadara/local/edits/private.md\n');
    expect(() => assertPrivateOperationalPathIgnored(root, [target])).toThrow(expect.objectContaining({ code: 'PRIVATE_PATH_NOT_IGNORED' }));
  });

  it('supports real linked worktrees whose .git is a file', () => {
    const root = repository();
    git(root, ['add', '.gitignore']);
    git(root, ['-c', 'user.name=HADARA fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'Fixture']);
    const worktree = path.join(directory(), 'linked');
    git(root, ['worktree', 'add', '--quiet', '--detach', worktree, 'HEAD']);
    expect(fs.lstatSync(path.join(worktree, '.git')).isFile()).toBe(true);
    expect(() => assertPrivateOperationalPathIgnored(worktree, [target])).not.toThrow();
  });

  it('supports a selected project nested in an owning worktree', () => {
    const root = repository();
    fs.writeFileSync(path.join(root, '.gitignore'), '**/.hadara/\n');
    const project = path.join(root, 'nested project');
    fs.mkdirSync(project);
    expect(() => assertPrivateOperationalPathIgnored(project, [target])).not.toThrow();
  });

  it('rejects Git configuration that reports a different worktree outside the project ancestry', () => {
    const root = repository();
    const different = directory();
    git(root, ['config', 'core.worktree', different]);
    expect(() => assertPrivateOperationalPathIgnored(root, [target])).toThrow(expect.objectContaining({ code: 'PRIVATE_PATH_INSPECTION_UNAVAILABLE' }));
  });

  it('passes filenames as literal arguments without shell execution', () => {
    const root = repository();
    expect(() => assertPrivateOperationalPathIgnored(root, ['.hadara/$(touch INVOKED).md', '.hadara/--output.md'])).not.toThrow();
    expect(fs.existsSync(path.join(root, 'INVOKED'))).toBe(false);
  });

  it.each([[], ['../outside.md'], ['/outside.md'], ['a\0b'], ['a\nb'], ['a/../b']])('rejects an unsafe publication path set: %j', (paths) => {
    expect(() => assertPrivateOperationalPathIgnored(directory(), paths)).toThrow(expect.objectContaining({ code: 'PRIVATE_PATH_INVALID' }));
  });
});
