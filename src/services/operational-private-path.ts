import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { existingPathIdentity } from '../core/paths';
import { isSafeRelativePath } from '../storage/legacy-import-capture';
import { OperationalDomainError } from '../storage/operational-domain';

/** Bounded read-only Git observation; an unavailable check never authorizes private publication. */
export function assertPrivateOperationalPathIgnored(projectRoot: string, relativePaths: string[]): void {
  if (!Array.isArray(relativePaths) || relativePaths.length === 0 || relativePaths.length > 100
    || relativePaths.some((relative) => typeof relative !== 'string' || !isSafeRelativePath(relative)
      || relative.length > 1024 || /[\x00-\x1f\x7f]/.test(relative))) {
    throw new OperationalDomainError('PRIVATE_PATH_INVALID', 'Private publication requires a bounded set of relative paths inside the selected project.');
  }
  let project: string;
  try {
    project = existingPathIdentity(projectRoot);
    if (!fs.statSync(project).isDirectory()) throw new Error('Not a directory');
  } catch { unavailable(); }

  // Repository/index/config/discovery overrides can redirect an inherited Git process away from
  // this project's real index. Normal user/system/repository configuration files still apply.
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) if (key.toUpperCase().startsWith('GIT_')) delete env[key];
  env.GIT_OPTIONAL_LOCKS = '0';
  env.LC_ALL = 'C';
  env.LANG = 'C';
  const git = (args: string[]) => spawnSync('git', ['-C', project, ...args], {
    encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, windowsHide: true, env
  });
  const repository = git(['rev-parse', '--show-toplevel']);
  if (repository.error || repository.signal || repository.status === null) unavailable();
  if (repository.status !== 0) {
    // A broken .git directory can produce the same diagnostic as a new unversioned project.
    // Check all ancestors rather than interpreting every rev-parse failure as outside Git.
    if (repository.status === 128 && /^fatal: not a git repository(?:[ :]|$)/.test(repository.stderr)
      && !hasGitMarker(project)) return;
    unavailable();
  }
  let worktree: string;
  try {
    if (!repository.stdout.endsWith('\n')) throw new Error('Incomplete result');
    const reported = repository.stdout.slice(0, -1);
    if (!path.isAbsolute(reported)) throw new Error('Nonabsolute worktree');
    worktree = existingPathIdentity(reported);
    if (!fs.statSync(worktree).isDirectory()) throw new Error('Not a worktree');
    const fromWorktree = path.relative(worktree, project);
    if (path.isAbsolute(fromWorktree) || fromWorktree === '..' || fromWorktree.startsWith('..' + path.sep)) throw new Error('Different worktree');
  } catch { unavailable(); }

  for (const relative of relativePaths) {
    // check-ignore takes filenames, not shell input. Do not use --no-index: a deleted but
    // indexed target is still tracked. Git's --literal-pathspecs is unsupported by this command.
    const ignored = git(['check-ignore', '--quiet', '--', relative]);
    if (ignored.error || ignored.signal || ignored.status === null) unavailable();
    if (ignored.status === 1) {
      throw new OperationalDomainError('PRIVATE_PATH_NOT_IGNORED', 'A selected private output is tracked or is not excluded by the effective Git ignore policy. No private content may be published there.');
    }
    if (ignored.status !== 0) unavailable();
  }
}

function hasGitMarker(project: string): boolean {
  for (let directory = project; ; directory = path.dirname(directory)) {
    try { fs.lstatSync(path.join(directory, '.git')); return true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') unavailable(); }
    if (directory === path.dirname(directory)) return false;
  }
}

function unavailable(): never {
  throw new OperationalDomainError('PRIVATE_PATH_INSPECTION_UNAVAILABLE', 'Git ownership or ignore policy could not be verified for this project. No private content may be published until the inspection succeeds.');
}
