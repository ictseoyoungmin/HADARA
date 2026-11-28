import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { redactSecrets } from '../core/redaction';
import { assertInitProjectConfig } from '../init/model';
import { assertNoSymlinkComponents, isSafeRelativePath } from '../storage/legacy-import-capture';
import type { OperationalMutationContext } from '../storage/sqlite-operational-types';
import { OperationalDomainError } from '../storage/operational-domain';
import { assertPrivateOperationalPathIgnored } from './operational-private-path';

const MAX_REQUEST_BYTES = 16 * 1024 * 1024;

export class OperationalInputError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'OperationalInputError';
  }
}

/** Shared request identity rules for typed writes and revision-guarded edit imports. */
export function assertOperationalMutationContext(value: unknown): asserts value is OperationalMutationContext {
  const required = ['projectId', 'storeId', 'storeGeneration', 'actorId', 'workspaceId', 'operationId', 'requestKey'];
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new OperationalInputError('STORE_CONTEXT_INVALID', 'The request must bind complete store, actor, workspace, and operation identities.');
  }
  const context = value as Record<string, unknown>;
  if (Object.keys(context).some((key) => ![...required, 'runId'].includes(key))
    || [...required, ...(context.runId === undefined ? [] : ['runId'])].some((key) => {
      const item = context[key];
      return typeof item !== 'string' || !item || item.length > 512 || Array.from(item).length > 256
        || Buffer.from(item, 'utf8').toString('utf8') !== item || item !== item.trim() || /[\x00-\x1f\x7f]/.test(item) || redactSecrets(item) !== item;
    })) throw new OperationalInputError('STORE_CONTEXT_INVALID', 'The request must bind complete store, actor, workspace, and operation identities.');
}

/** An explicit development store cannot select or overwrite the project's live authority. */
export function resolveOperationalTarget(projectRoot: string, dbPath: string): string {
  if (typeof dbPath !== 'string' || !/^\.hadara\/store\/development\/[A-Za-z0-9][A-Za-z0-9._-]{0,79}\.sqlite3$/.test(dbPath)
    || !isSafeRelativePath(dbPath) || redactSecrets(dbPath) !== dbPath) {
    throw new OperationalInputError('STORE_TARGET_INVALID', 'Use .hadara/store/development/<name>.sqlite3 inside this project.');
  }
  const absolute = path.resolve(projectRoot, dbPath);
  assertSafeComponents(absolute);
  return absolute;
}

/** Keep newly created private stores out of Git even in a project without root ignore rules. */
export function prepareOperationalStoreDirectory(projectRoot: string, dbPath: string): void {
  const target = resolveOperationalTarget(projectRoot, dbPath);
  if (fs.existsSync(target)) throw new OperationalInputError('STORE_TARGET_EXISTS', 'A development store already exists at the selected target.');
  const directory = path.dirname(target);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  assertSafeComponents(directory);
  const ignorePath = path.join(directory, '.gitignore');
  assertSafeComponents(ignorePath);
  const expected = '# Private durable HADARA development stores; this directory is not cache.\n*\n';
  if (!fs.existsSync(ignorePath)) {
    const temporary = path.join(directory, `.gitignore-${crypto.randomUUID()}.tmp`);
    try {
      const fd = fs.openSync(temporary, 'wx', 0o600);
      try { fs.writeFileSync(fd, expected); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      try { fs.linkSync(temporary, ignorePath); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  }
  assertSafeComponents(ignorePath);
  const stat = fs.lstatSync(ignorePath);
  if (!stat.isFile() || stat.size > 1024 || fs.readFileSync(ignorePath, 'utf8') !== expected) {
    throw new OperationalInputError('STORE_IGNORE_CONFLICT', 'The development-store directory has a different ignore policy. Review it before creating private store data; it was not overwritten.');
  }
  try { assertPrivateOperationalPathIgnored(projectRoot, ['', '-wal', '-shm', '-journal'].map((suffix) => dbPath + suffix)); }
  catch (error) {
    if (error instanceof OperationalDomainError && error.code === 'PRIVATE_PATH_NOT_IGNORED') {
      throw new OperationalInputError('STORE_TRACKED_TARGET_CONFLICT', 'The selected database or a SQLite sidecar is tracked or not excluded by Git. No private database was published.');
    }
    throw error;
  }
}

/** A present static identity remains binding, including after a branch checkout. */
export function assertOperationalProjectIdentity(projectRoot: string, projectId: string): void {
  if (typeof projectId !== 'string' || !projectId || projectId.length > 512 || Array.from(projectId).length > 256
    || Buffer.from(projectId, 'utf8').toString('utf8') !== projectId || projectId !== projectId.trim()
    || /[\x00-\x1f\x7f]/.test(projectId) || redactSecrets(projectId) !== projectId) {
    throw new OperationalInputError('STORE_PROJECT_ID_INVALID', 'Provide an explicit nonempty project identity without control characters or secrets.');
  }
  const configPath = path.join(path.resolve(projectRoot), '.hadara/project.json');
  assertSafeComponents(configPath);
  try {
    fs.lstatSync(configPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw new OperationalInputError('STORE_PROJECT_CONFIG_INVALID', 'The static project identity cannot be inspected.');
  }
  try {
    const config: unknown = readBoundedJson(configPath, 1024 * 1024);
    assertInitProjectConfig(config);
    if (config.projectId !== projectId) {
      throw new OperationalInputError('STORE_PROJECT_MISMATCH', 'The selected project identity differs from the static project configuration.');
    }
  } catch (error) {
    if (error instanceof OperationalInputError && error.code === 'STORE_PROJECT_MISMATCH') throw error;
    throw new OperationalInputError('STORE_PROJECT_CONFIG_INVALID', 'Existing static project configuration is invalid; it cannot be ignored.');
  }
}

/** Request files are local inputs, never arbitrary external-path permissions. */
export function readOperationalRequest(projectRoot: string, requestPath: string): unknown {
  if (typeof requestPath !== 'string' || !isSafeRelativePath(requestPath)) {
    throw new OperationalInputError('STORE_REQUEST_PATH_INVALID', 'The request file must be a relative path inside the project.');
  }
  const absolute = path.resolve(projectRoot, requestPath);
  assertSafeComponents(absolute);
  return readBoundedJson(absolute, MAX_REQUEST_BYTES);
}

/** Stable bounded text input for explicit edit documents; never follows symlinks. */
export function readOperationalText(projectRoot: string, relativePath: string, maxBytes: number): string {
  if (typeof relativePath !== 'string' || !isSafeRelativePath(relativePath)
    || !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_REQUEST_BYTES) {
    throw new OperationalInputError('STORE_REQUEST_PATH_INVALID', 'The input must be a bounded relative file inside the project.');
  }
  const absolute = path.resolve(projectRoot, relativePath);
  assertSafeComponents(absolute);
  return readBoundedText(absolute, maxBytes);
}

function assertSafeComponents(absolute: string): void {
  try { assertNoSymlinkComponents(absolute); }
  catch { throw new OperationalInputError('STORE_PATH_UNSAFE', 'Store and request paths must not traverse symbolic links.'); }
}

function readBoundedJson(absolute: string, limit: number): unknown {
  try { return JSON.parse(readBoundedText(absolute, limit)) as unknown; }
  catch {
    throw new OperationalInputError('STORE_REQUEST_INVALID', 'The input must be a complete, bounded UTF-8 JSON file that remains unchanged while read.');
  }
}

function readBoundedText(absolute: string, limit: number): string {
  let fd: number | undefined;
  try {
    const before = fs.lstatSync(absolute, { bigint: true });
    if (!before.isFile() || before.size > BigInt(limit)) throw new Error('Invalid input file');
    fd = fs.openSync(absolute, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const opened = fs.fstatSync(fd, { bigint: true });
    if (opened.ino !== before.ino || opened.dev !== before.dev || opened.size !== before.size) throw new Error('Input changed');
    const bytes = Buffer.alloc(Number(opened.size) + 1);
    let size = 0;
    while (size < bytes.length) {
      const read = fs.readSync(fd, bytes, size, bytes.length - size, size);
      if (read === 0) break;
      size += read;
    }
    const after = fs.fstatSync(fd, { bigint: true });
    if (size !== Number(opened.size) || after.size !== opened.size || after.mtimeNs !== opened.mtimeNs
      || after.ctimeNs !== opened.ctimeNs) throw new Error('Input changed');
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, size));
  } catch {
    throw new OperationalInputError('STORE_REQUEST_INVALID', 'The input must be a complete, bounded UTF-8 file that remains unchanged while read.');
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}
