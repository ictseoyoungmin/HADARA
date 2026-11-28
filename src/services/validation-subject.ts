import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { existingPathIdentity } from '../core/paths';
import {
  VALIDATION_SOURCE_POLICY,
  validationSourceScopeForPolicy,
  type ValidationSourceBinding,
  type ValidationSourcePolicy,
  type ValidationSourceScope,
  type ValidationSubjectSnapshot
} from '../evidence/validation-attempt';

const MAX_FILES = 100_000;
const MAX_TOTAL_BYTES = 256 * 1024 * 1024;
export function validationSourceScope(policy: ValidationSourcePolicy = VALIDATION_SOURCE_POLICY): ValidationSourceScope {
  return validationSourceScopeForPolicy(policy);
}

/** Capture actual worktree bytes, never the index's potentially stale blob contents. */
export function captureValidationSubject(projectRoot: string, options: { policy?: ValidationSourcePolicy } = {}): ValidationSubjectSnapshot {
  const policy = options.policy ?? VALIDATION_SOURCE_POLICY;
  const scope = validationSourceScope(policy);
  const unavailable = (reason: Extract<ValidationSubjectSnapshot, { state: 'unavailable' }>['reason']): ValidationSubjectSnapshot => ({
    state: 'unavailable', policy, reason
  });
  const git = (args: string[]) => spawnSync('git', ['-C', projectRoot, ...args], {
    encoding: 'utf8', timeout: 5000, maxBuffer: 16 * 1024 * 1024, windowsHide: true
  });
  const root = git(['rev-parse', '--show-toplevel']);
  if (root.error || root.status !== 0) return unavailable('git-unavailable');
  try {
    // Strip only Git's line terminator; whitespace can be part of a real root name.
    if (!root.stdout.endsWith('\n')) return unavailable('git-unavailable');
    const reportedRoot = root.stdout.replace(/\r?\n$/, '');
    if (!path.isAbsolute(reportedRoot) || /[\r\n]/.test(reportedRoot)) return unavailable('git-unavailable');
    if (existingPathIdentity(reportedRoot) !== existingPathIdentity(projectRoot)) return unavailable('project-root-is-not-git-root');
    const inventory = () => {
      const result = git(['ls-files', '--cached', '--others', '--exclude-standard', '-z']);
      if (result.error || result.status !== 0) return null;
      return [...new Set(result.stdout.split('\0').filter(Boolean))]
        .filter((file) => !scope.excludedPrefixes.some((prefix) => file.startsWith(prefix)) && !scope.excludedPaths.includes(file))
        .sort();
    };
    const files = inventory();
    if (!files) return unavailable('git-unavailable');
    if (files.length > MAX_FILES) return unavailable('manifest-limit');
    const hash = crypto.createHash('sha256').update(`${policy}\0${JSON.stringify(scope)}\0`);
    let totalBytes = 0;
    let fileCount = 0;
    const checkedDirectories = new Set<string>();
    for (const file of files) {
      const absolute = path.resolve(projectRoot, file);
      if (!absolute.startsWith(path.resolve(projectRoot) + path.sep)) return unavailable('source-unreadable');
      for (let directory = path.dirname(absolute); directory !== path.resolve(projectRoot); directory = path.dirname(directory)) {
        if (checkedDirectories.has(directory)) break;
        try {
          if (fs.lstatSync(directory).isSymbolicLink()) return unavailable('unsupported-file-type');
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return unavailable('source-unreadable');
        }
        checkedDirectories.add(directory);
      }
      let before: fs.BigIntStats;
      try {
        before = fs.lstatSync(absolute, { bigint: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          // Absence changes the input set. Staging/committing that deletion must not change it again.
          continue;
        }
        return unavailable('source-unreadable');
      }
      // Following symlinks or submodules would require an additional, declared input boundary.
      if (!before.isFile()) return unavailable('unsupported-file-type');
      totalBytes += Number(before.size);
      if (totalBytes > MAX_TOTAL_BYTES) return unavailable('manifest-limit');
      const bytes = fs.readFileSync(absolute);
      const after = fs.lstatSync(absolute, { bigint: true });
      if (before.ino !== after.ino || before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs || before.mode !== after.mode) {
        return unavailable('source-changed-during-capture');
      }
      hash.update(JSON.stringify([file, 'file', Number(before.mode & 0o111n), bytes.length, crypto.createHash('sha256').update(bytes).digest('hex')]) + '\n');
      fileCount += 1;
    }
    const afterFiles = inventory();
    if (!afterFiles || JSON.stringify(files) !== JSON.stringify(afterFiles)) return unavailable('source-changed-during-capture');
    const head = git(['rev-parse', '--verify', 'HEAD']);
    return {
      state: 'available', kind: 'git-worktree-input-manifest', policy,
      manifestHash: `sha256:${hash.digest('hex')}`, fileCount,
      headCommit: head.status === 0 && /^[a-f0-9]{40,64}$/.test(head.stdout.trim()) ? head.stdout.trim() : null,
      scope
    };
  } catch {
    return unavailable('source-unreadable');
  }
}

export function bindValidationSubject(before: ValidationSubjectSnapshot, after: ValidationSubjectSnapshot): ValidationSourceBinding {
  if (before.policy !== after.policy) throw new Error('A validation observation cannot combine different source policies.');
  const changedDuringCapture = [before, after].some((snapshot) => snapshot.state === 'unavailable' && snapshot.reason === 'source-changed-during-capture');
  if (changedDuringCapture) return { state: 'unstable', before, after };
  if (before.state !== 'available' || after.state !== 'available') return { state: 'unavailable', before, after };
  return { state: before.manifestHash === after.manifestHash ? 'stable' : 'unstable', before, after };
}
