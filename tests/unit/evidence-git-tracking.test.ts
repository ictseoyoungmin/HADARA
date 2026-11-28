import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { appendEvidenceWithResult, persistedEvidencePath } from '../../src/evidence/evidence';
import { createGitignoreDoc } from '../../src/init/templates';
import { createTaskCapsule } from '../../src/task/task-capsule';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('public evidence Git tracking', () => {
  it.each(['repository', 'scaffold'] as const)('keeps public logs trackable and private or generic logs ignored with %s rules', (rules) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-evidence-git-'));
    roots.push(root);
    expect(spawnSync('git', ['init', '-q', root]).status).toBe(0);
    fs.writeFileSync(path.join(root, '.gitignore'), rules === 'scaffold'
      ? createGitignoreDoc()
      : fs.readFileSync(path.resolve(__dirname, '../../.gitignore'), 'utf8'));
    const task = createTaskCapsule(root, 'Public log retention');
    fs.writeFileSync(path.join(root, 'validation.log'), 'Sanitized fixture validation passed.\n');
    const result = appendEvidenceWithResult(root, {
      taskId: task.id,
      kind: 'test-log',
      summary: 'Preserve public validation bytes.',
      result: 'passed',
      visibility: 'public',
      path: 'validation.log'
    });
    const copiedPath = persistedEvidencePath(result.evidence);
    expect(copiedPath).toMatch(/^artifacts\/test-log\/.+\.log$/);
    const copiedLog = path.relative(root, path.join(task.dir, copiedPath!)).split(path.sep).join('/');
    const nestedLog = `${path.relative(root, task.dir).split(path.sep).join('/')}/artifacts/command-log/nested/diagnostics.log`;
    const privateLog = '.hadara/local/portable/data/evidence/private.log';
    const taskLocalLog = `${path.relative(root, task.dir).split(path.sep).join('/')}/debug.log`;
    for (const relative of [nestedLog, privateLog, taskLocalLog]) {
      fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
      fs.writeFileSync(path.join(root, relative), 'Fixture text.\n');
    }

    for (const relative of [copiedLog, nestedLog]) {
      expect(spawnSync('git', ['-C', root, 'check-ignore', '--quiet', '--', relative]).status, relative).toBe(1);
    }
    for (const relative of ['validation.log', taskLocalLog, privateLog]) {
      expect(spawnSync('git', ['-C', root, 'check-ignore', '--quiet', '--', relative]).status, relative).toBe(0);
    }
    expect(spawnSync('git', ['-C', root, 'add', '--', copiedLog, nestedLog]).status).toBe(0);
    const tracked = spawnSync('git', ['-C', root, 'ls-files', '--', copiedLog, nestedLog], { encoding: 'utf8' });
    expect(tracked.status).toBe(0);
    expect(tracked.stdout.trim().split('\n').sort()).toEqual([copiedLog, nestedLog].sort());
  });
});
