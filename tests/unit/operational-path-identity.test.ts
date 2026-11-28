import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { existingPathIdentity } from '../../src/core/paths';
import { assertPrivateOperationalPathIgnored } from '../../src/services/operational-private-path';
import { captureValidationSubject } from '../../src/services/validation-subject';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function git(root: string, args: string[]): string {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.toUpperCase().startsWith('GIT_')) delete env[key];
  return execFileSync('git', ['-C', root, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function repository(name = 'project with spaces'): string {
  // On native Windows runners os.tmpdir() may contain RUNNER~1, while Git emits
  // the expanded directory name. Keep the caller's spelling for this regression.
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-path-identity-'));
  roots.push(parent);
  const root = path.join(parent, name); fs.mkdirSync(root);
  git(root, ['init', '--quiet']);
  fs.writeFileSync(path.join(root, '.gitignore'), '.hadara/\n');
  fs.writeFileSync(path.join(root, 'source.txt'), 'Native path identity fixture.\n');
  return root;
}

describe('existing native path identity at Git ownership boundaries', () => {
  it('accepts the same real root through both caller and Git spellings with identical source content', () => {
    const selected = repository();
    const reported = git(selected, ['rev-parse', '--show-toplevel']).replace(/\r?\n$/, '');
    expect(existingPathIdentity(selected)).toBe(existingPathIdentity(reported));
    expect(existingPathIdentity(selected)).toBe(fs.realpathSync.native(selected));
    expect(() => assertPrivateOperationalPathIgnored(selected, ['.hadara/local/private.txt'])).not.toThrow();
    expect(() => assertPrivateOperationalPathIgnored(reported, ['.hadara/local/private.txt'])).not.toThrow();
    const source = captureValidationSubject(selected);
    expect(source).toMatchObject({ state: 'available', fileCount: 2 });
    expect(captureValidationSubject(reported)).toEqual(source);
  });

  it('does not equate different real directories or accept a redirected Git worktree', () => {
    const selected = repository(); const different = repository();
    expect(existingPathIdentity(selected)).not.toBe(existingPathIdentity(different));
    git(selected, ['config', 'core.worktree', different]);
    expect(() => assertPrivateOperationalPathIgnored(selected, ['.hadara/local/private.txt']))
      .toThrow(expect.objectContaining({ code: 'PRIVATE_PATH_INSPECTION_UNAVAILABLE' }));
    expect(captureValidationSubject(selected)).toMatchObject({ state: 'unavailable', reason: 'project-root-is-not-git-root' });
  });

  it('fails closed if the selected object is missing instead of returning its lexical path', () => {
    const selected = repository(); const missing = path.join(selected, 'missing');
    expect(() => existingPathIdentity(missing)).toThrow();
    expect(() => assertPrivateOperationalPathIgnored(missing, ['.hadara/local/private.txt']))
      .toThrow(expect.objectContaining({ code: 'PRIVATE_PATH_INSPECTION_UNAVAILABLE' }));
    expect(fs.existsSync(missing)).toBe(false);
  });

  it.skipIf(process.platform === 'win32')('preserves supported filename whitespace instead of trimming it from Git output', () => {
    // Win32 does not support creating this trailing-space directory through normal
    // filesystem APIs. POSIX does, and its identity must remain distinct.
    const selected = repository('project with trailing space ');
    expect(() => assertPrivateOperationalPathIgnored(selected, ['.hadara/local/private.txt'])).not.toThrow();
    expect(captureValidationSubject(selected)).toMatchObject({ state: 'available', fileCount: 2 });
  });
});
