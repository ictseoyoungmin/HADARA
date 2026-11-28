import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { redactSecrets } from '../core/redaction';
import { assertNoSymlinkComponents, isSafeRelativePath } from '../storage/legacy-import-capture';
import { sha256, syncOperationalDirectory } from '../storage/sqlite-runtime';
import { OperationalInputError, readOperationalText } from './operational-store-input';
import { OperationalDomainError } from '../storage/operational-domain';
import { assertPrivateOperationalPathIgnored } from './operational-private-path';
import { OPERATIONAL_DOCUMENT_MAX_BYTES } from './operational-render';

export { OPERATIONAL_DOCUMENT_MAX_BYTES } from './operational-render';
export interface OperationalDocumentOutput {
  path: string;
  sha256: string;
  byteLength: number;
  created: boolean;
  reused: boolean;
  complete: true;
  directorySync?: 'synced' | 'not-supported' | 'failed';
}

export class OperationalDocumentPublicationError extends OperationalInputError {
  constructor(readonly output: OperationalDocumentOutput) {
    super('DOCUMENT_PUBLISHED_WITH_WARNING', 'The complete document was published, but final synchronization or temporary-file cleanup failed. The output was retained; this is not a rollback.');
  }
}

/** Generated views and private edits stay outside validation source inputs. */
export function resolveOperationalDocumentPath(projectRoot: string, relative: string, kind: 'export' | 'edit'): string {
  const prefix = kind === 'export' ? '.hadara/exports/' : '.hadara/local/edits/';
  const suffix = typeof relative === 'string' && relative.startsWith(prefix) ? relative.slice(prefix.length) : '';
  if (!suffix || !isSafeRelativePath(relative) || !relative.endsWith('.md') || relative.length > 512
    || suffix.split('/').some((part) => !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(part))
    || redactSecrets(relative) !== relative) {
    throw new OperationalInputError('DOCUMENT_PATH_INVALID', `Use a Markdown filename inside ${prefix} with safe relative path components.`);
  }
  const target = path.resolve(projectRoot, relative);
  assertSafePath(target);
  return target;
}

/** Edits may contain private authored text. Never publish them into tracked paths. */
export function prepareOperationalEditDirectory(projectRoot: string, relative: string): void {
  resolveOperationalDocumentPath(projectRoot, relative, 'edit');
  const directory = path.resolve(projectRoot, '.hadara/local/edits');
  assertSafePath(directory);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  assertSafePath(directory);
  const ignore = path.join(directory, '.gitignore');
  const bytes = '# Private HADARA edit drafts; preserve until explicitly applied or discarded.\n*\n';
  publishOperationalText(projectRoot, '.hadara/local/edits/.gitignore', bytes);
  if (!fs.lstatSync(ignore).isFile() || fs.readFileSync(ignore, 'utf8') !== bytes) {
    throw new OperationalInputError('EDIT_IGNORE_CONFLICT', 'The edit directory ignore policy is different; it was not replaced.');
  }
  try { assertPrivateOperationalPathIgnored(projectRoot, [relative]); }
  catch (error) {
    if (error instanceof OperationalDomainError && error.code === 'PRIVATE_PATH_NOT_IGNORED') {
      throw new OperationalInputError('EDIT_TRACKED_TARGET_CONFLICT', 'The selected edit file is tracked or not excluded by Git. No private edit document was published.');
    }
    throw error;
  }
}

/** One complete UTF-8 file is linked into place without overwriting any prior bytes. */
export function publishOperationalText(projectRoot: string, relative: string, content: string): OperationalDocumentOutput {
  if (!isSafeRelativePath(relative)) throw new OperationalInputError('DOCUMENT_PATH_INVALID', 'The document must remain inside the selected project.');
  const bytes = Buffer.from(content, 'utf8');
  if (bytes.length > OPERATIONAL_DOCUMENT_MAX_BYTES) throw new OperationalInputError('DOCUMENT_TOO_LARGE', 'The document exceeds the 16 MiB materialization limit.');
  const target = path.resolve(projectRoot, relative);
  const directory = path.dirname(target);
  assertSafePath(target);
  const expected = { path: relative, sha256: sha256(bytes), byteLength: bytes.length, complete: true as const };
  const existing = (): OperationalDocumentOutput | undefined => {
    try { fs.lstatSync(target); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
    assertSafePath(target);
    const retained = readOperationalText(projectRoot, relative, OPERATIONAL_DOCUMENT_MAX_BYTES);
    if (!Buffer.from(retained, 'utf8').equals(bytes)) throw new OperationalInputError('DOCUMENT_TARGET_CONFLICT', 'A different document already exists at the selected path. It was preserved; select a new output path.');
    return { ...expected, created: false, reused: true };
  };
  const reused = existing();
  if (reused) return reused;
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  assertSafePath(target);
  const temporary = path.join(directory, `.hadara-document-${crypto.randomUUID()}.tmp`);
  let published: OperationalDocumentOutput | undefined;
  let failure: unknown;
  try {
    const fd = fs.openSync(temporary, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
    try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    assertSafePath(target);
    try {
      fs.linkSync(temporary, target);
      published = { ...expected, created: true, reused: false };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      published = existing();
      if (!published) throw new OperationalInputError('DOCUMENT_TARGET_CONFLICT', 'The destination changed during publication. Retry with the retained input.');
    }
    try { published.directorySync = syncOperationalDirectory(directory); }
    catch (error) { published.directorySync = 'failed'; throw error; }
  } catch (error) { failure = error; }
  try { fs.unlinkSync(temporary); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') failure ??= error; }
  if (failure) {
    if (published) throw new OperationalDocumentPublicationError(published);
    throw failure;
  }
  return published!;
}

function assertSafePath(absolute: string): void {
  try {
    assertNoSymlinkComponents(absolute);
    let candidate = path.dirname(absolute);
    while (candidate !== path.dirname(candidate)) {
      try { if (!fs.lstatSync(candidate).isDirectory()) throw new Error('Non-directory ancestor'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      candidate = path.dirname(candidate);
    }
  } catch {
    throw new OperationalInputError('DOCUMENT_PATH_UNSAFE', 'Document paths cannot traverse symbolic links or non-directory ancestors.');
  }
}
