import { captureLegacyShadowInventory, isProjectStorePath, resolveProjectStoreAuthority, type LegacyShadowInventory } from './project-store-authority';
import { OperationalInputError } from './operational-store-input';
import { openSelectedOperationalStore } from './operational-store-selection';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { existingPathIdentity } from '../core/paths';
import { redactSecrets } from '../core/redaction';
import { assertInitProjectConfig } from '../init/model';
import { assertNoSymlinkComponents } from '../storage/legacy-import-capture';
import { OperationalDomainError, canonicalOperationalJson } from '../storage/operational-domain';
import { openOperationalSqliteStore } from '../storage/sqlite-operational-store';
import { OperationalStoreError } from '../storage/sqlite-operational-runtime';
import type { OperationalCapsuleStore, OperationalOpenOptions, OperationalStoreIdentity } from '../storage/sqlite-operational-types';
import { sha256, SqliteStoreError, syncOperationalDirectory } from '../storage/sqlite-runtime';
import { assertPrivateOperationalPathIgnored } from './operational-private-path';

export const OPERATIONAL_ATTACHMENT_PATH = '.hadara/store/attachment.json';
const LOCK_PATH = '.hadara/store/.attachment-lock';
const MAX_ATTACHMENT_BYTES = 32 * 1024;
const IGNORE = '# Private durable HADARA workspace attachment; this is not cache.\n/attachment.json\n/.attachment-*\n';

interface GitWorkspace { root: string; gitDir: string; commonDir: string }
interface Attachment {
  schemaVersion: 'hadara.store.attachment.v1';
  workspaceId: string;
  createdAt: string;
  environment: { platform: NodeJS.Platform; host: string; wsl: boolean };
  workspace: GitWorkspace & { projectConfigurationDigest: string | null };
  primary: GitWorkspace & { dbPath: string; projectConfigurationDigest: string | null };
  store: OperationalStoreIdentity;
  shadow?: Pick<LegacyShadowInventory, 'scope' | 'digest'>;
}

export interface OperationalAttachmentSummary {
  path: typeof OPERATIONAL_ATTACHMENT_PATH;
  digest: string;
  workspaceId: string;
  projectId: string;
  storeId: string;
  generation: string;
  createdAt: string;
}

export interface OperationalWorkspaceReport {
  schemaVersion: 'hadara.store.workspace.v1';
  command: 'store.attach' | 'store.attachment' | 'store.detach';
  ok: boolean;
  authority: 'development-only' | 'project';
  activationChanged: false;
  domainWrites: false;
  attachmentWrites: boolean;
  readEffects: 'none' | 'sqlite-wal-coordination';
  attachmentStatus: 'not-inspected' | 'attached' | 'missing' | 'invalid';
  action?: 'created' | 'reused' | 'replaced' | 'inspected' | 'detached';
  directorySync?: 'synced' | 'not-supported';
  attachmentFile?: { path: typeof OPERATIONAL_ATTACHMENT_PATH; digest: string; byteLength: number };
  attachment?: OperationalAttachmentSummary;
  issues: Array<{ severity: 'error' | 'warning'; code: string; message: string }>;
}

/** Internal locator only. Callers must enforce its identity when opening the returned path. */
export interface ResolvedOperationalAttachment {
  absolutePath: string;
  expectedProjectId: string;
  expectedStoreId: string;
  expectedGeneration: string;
  ownerRoot: string;
  ownerDbPath: string;
  workspaceId: string;
  identity: OperationalStoreIdentity;
  summary: OperationalAttachmentSummary;
}

/** An attachment supplies a locator only; the static declaration chooses default authority. */
export function attachOperationalWorkspaceReport(projectRoot: string, options: {
  primaryRoot: string; dbPath: string; projectId: string; expectedAttachmentDigest?: string;
}): OperationalWorkspaceReport {
  const report = base('store.attach');
  try {
    identityText(options.projectId);
    if (options.expectedAttachmentDigest !== undefined) assertDigest(options.expectedAttachmentDigest);
    const workspace = gitWorkspace(projectRoot);
    const primary = gitWorkspace(options.primaryRoot);
    assertRelationship(workspace, primary);
    const primaryAuthority = options.dbPath === '@project' || isProjectStorePath(options.dbPath) ? resolveProjectStoreAuthority(primary.root) : undefined;
    if (primaryAuthority?.backend === 'legacy-files') fail('PROJECT_STORE_NOT_ACTIVE', 'The selected primary checkout has no verified project store authority.');
    const dbPath = options.dbPath === '@project' && primaryAuthority?.backend === 'sqlite' ? primaryAuthority.ownerDbPath : options.dbPath;
    const target = localStorePath(primary.root, dbPath);
    if (primaryAuthority?.backend === 'sqlite') report.authority = 'project';
    assertPrivateOperationalPathIgnored(primary.root, ['', '-wal', '-shm', '-journal'].map(suffix => dbPath + suffix));
    const workspaceConfig = projectConfiguration(workspace.root, options.projectId);
    const primaryConfig = projectConfiguration(primary.root, options.projectId);
    report.readEffects = 'sqlite-wal-coordination';
    const store = openOperationalSqliteStore(target, { expectedProjectId: options.projectId, readOnly: true,
      ...(primaryAuthority?.backend === 'sqlite' ? { expectedStoreId: primaryAuthority.identity.storeId, expectedGeneration: primaryAuthority.identity.generation } : {}) });
    let identity: OperationalStoreIdentity;
    try { identity = { ...store.identity }; } finally { store.close(); }
    prepareDirectory(workspace.root);
    withAttachmentLock(workspace.root, () => {
      const prior = readAttachmentFile(workspace.root, true);
      let priorValue: Attachment | undefined;
      if (prior) {
        report.attachmentFile = fileSummary(prior.bytes);
        if (options.expectedAttachmentDigest !== undefined && prior.digest !== options.expectedAttachmentDigest) fail('STORE_ATTACHMENT_CONFLICT', 'The attachment differs from the reviewed digest. Its current bytes were preserved.');
        try { priorValue = decodeAttachment(prior.bytes); report.attachment = summary(priorValue, prior.digest); }
        catch (error) { if (prior.digest !== options.expectedAttachmentDigest) throw error; }
      }
      const candidate: Attachment = {
        schemaVersion: 'hadara.store.attachment.v1', workspaceId: priorValue?.workspaceId ?? `workspace:${crypto.randomUUID()}`,
        createdAt: priorValue?.createdAt ?? new Date().toISOString(), environment: environment(),
        workspace: { ...workspace, projectConfigurationDigest: workspaceConfig },
        primary: { ...primary, dbPath, projectConfigurationDigest: primaryConfig }, store: identity,
        ...(primaryAuthority?.backend === 'sqlite' ? { shadow: attachmentShadow(workspace.root) } : {})
      };
      const bytes = Buffer.from(canonicalOperationalJson(candidate) + '\n', 'utf8');
      if (prior && prior.bytes.equals(bytes)) {
        report.attachment = summary(candidate, sha256(bytes)); report.attachmentStatus = 'attached'; report.action = 'reused';
        try { report.directorySync = syncOperationalDirectory(path.join(workspace.root, '.hadara/store')); }
        catch { fail('STORE_ATTACHMENT_DURABILITY_FAILED', 'The existing attachment is readable, but its directory could not be synchronized. Retry after resolving the filesystem error.'); }
        return;
      }
      if (prior && prior.digest !== options.expectedAttachmentDigest) fail('STORE_ATTACHMENT_CONFLICT', 'An attachment already exists. Inspect its digest and explicitly select that digest before replacing the locator.');
      if (!prior && options.expectedAttachmentDigest !== undefined) fail('STORE_ATTACHMENT_CONFLICT', 'The reviewed attachment no longer exists. No new locator was written.');
      const absolute = path.join(workspace.root, OPERATIONAL_ATTACHMENT_PATH);
      const temporaryRelative = `.hadara/store/.attachment-${crypto.randomUUID()}.tmp`;
      assertPrivateOperationalPathIgnored(workspace.root, [temporaryRelative]);
      const temporary = path.join(workspace.root, temporaryRelative);
      try {
        writeComplete(temporary, bytes);
        assertSafe(absolute);
        if (prior) {
          const current = readAttachmentFile(workspace.root);
          if (current!.digest !== prior.digest) fail('STORE_ATTACHMENT_CONFLICT', 'The attachment changed after review. The current locator was preserved.');
          fs.renameSync(temporary, absolute);
        } else fs.linkSync(temporary, absolute);
        report.attachment = summary(candidate, sha256(bytes)); report.attachmentStatus = 'attached';
        report.attachmentFile = fileSummary(bytes);
        report.attachmentWrites = true; report.action = prior ? 'replaced' : 'created';
        report.directorySync = syncOperationalDirectory(path.dirname(absolute));
      } finally { try { fs.unlinkSync(temporary); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; } }
    });
    report.ok = true;
  } catch (error) { reportError(report, error); }
  return report;
}

export function inspectOperationalWorkspaceReport(projectRoot: string): OperationalWorkspaceReport {
  const report = base('store.attachment');
  try {
    const stored = readAttachmentFile(canonicalRoot(projectRoot))!;
    report.attachmentFile = fileSummary(stored.bytes);
    report.attachment = summary(decodeAttachment(stored.bytes), stored.digest);
    const resolved = resolveAttachedOperationalTarget(projectRoot);
    if (isProjectStorePath(resolved.ownerDbPath)) report.authority = 'project';
    report.attachment = resolved.summary;
    report.readEffects = 'sqlite-wal-coordination';
    const store = openOperationalSqliteStore(resolved.absolutePath, { expectedProjectId: resolved.identity.projectId,
      expectedStoreId: resolved.identity.storeId, expectedGeneration: resolved.identity.generation, readOnly: true });
    try { report.action = 'inspected'; report.attachmentStatus = 'attached'; report.ok = true; } finally { store.close(); }
  } catch (error) { reportError(report, error); }
  return report;
}

/** Guarded locator removal only: the selected database and all its history remain intact. */
export function detachOperationalWorkspaceReport(projectRoot: string, options: { expectedAttachmentDigest: string }): OperationalWorkspaceReport {
  const report = base('store.detach');
  try {
    assertDigest(options.expectedAttachmentDigest);
    const root = canonicalRoot(projectRoot);
    assertPrivateOperationalPathIgnored(root, [OPERATIONAL_ATTACHMENT_PATH, LOCK_PATH]);
    withAttachmentLock(root, () => {
      const current = readAttachmentFile(root)!;
      report.attachmentFile = fileSummary(current.bytes);
      try { const attachment = decodeAttachment(current.bytes); report.attachment = summary(attachment, current.digest); if (isProjectStorePath(attachment.primary.dbPath)) report.authority = 'project'; } catch { /* Explicit digest-guarded removal also supports a corrupt regular locator. */ }
      if (current.digest !== options.expectedAttachmentDigest) fail('STORE_ATTACHMENT_CONFLICT', 'The attachment changed after review. The current locator was preserved.');
      fs.unlinkSync(path.join(root, OPERATIONAL_ATTACHMENT_PATH));
      report.attachmentWrites = true; report.attachmentStatus = 'missing'; report.action = 'detached';
      report.directorySync = syncOperationalDirectory(path.join(root, '.hadara/store'));
    });
    report.ok = true;
  } catch (error) { reportError(report, error); }
  return report;
}

export function resolveAttachedOperationalTarget(projectRoot: string, projectId?: string): ResolvedOperationalAttachment {
  const root = canonicalRoot(projectRoot);
  const stored = readAttachment(root)!;
  const attachment = stored.value;
  assertPrivateOperationalPathIgnored(root, [OPERATIONAL_ATTACHMENT_PATH]);
  if (projectId !== undefined && projectId !== attachment.store.projectId) fail('STORE_PROJECT_MISMATCH', 'The requested project differs from the attached project.');
  if (canonicalOperationalJson(attachment.environment) !== canonicalOperationalJson(environment())) fail('STORE_ATTACHMENT_ENVIRONMENT_MISMATCH', 'The attachment belongs to a different host or execution environment. Explicitly attach in this environment.');
  const workspace = gitWorkspace(root);
  const primary = gitWorkspace(attachment.primary.root);
  assertRelationship(workspace, primary);
  for (const key of ['root', 'gitDir', 'commonDir'] as const) {
    if (workspace[key] !== attachment.workspace[key] || primary[key] !== attachment.primary[key]) fail('STORE_BINDING_CONFLICT', 'The Git worktree or primary checkout moved or differs from the recorded attachment. Explicit locator repair is required.');
  }
  if (projectConfiguration(root, attachment.store.projectId) !== attachment.workspace.projectConfigurationDigest
    || projectConfiguration(primary.root, attachment.store.projectId) !== attachment.primary.projectConfigurationDigest) {
    fail('STORE_BINDING_CONFLICT', 'Static project configuration changed or disappeared after attachment. Review and explicitly repair the locator.');
  }
  if (attachment.shadow && captureLegacyShadowInventory(root, attachment.shadow.scope).digest !== attachment.shadow.digest) {
    fail('LEGACY_SHADOW_WRITE_DETECTED', 'Retained legacy capsule files changed in this attached worktree. Preserve and inspect them; they were not imported or selected as authority.');
  }
  assertPrivateOperationalPathIgnored(primary.root, ['', '-wal', '-shm', '-journal'].map(suffix => attachment.primary.dbPath + suffix));
  return { absolutePath: localStorePath(primary.root, attachment.primary.dbPath), workspaceId: attachment.workspaceId,
    expectedProjectId: attachment.store.projectId, expectedStoreId: attachment.store.storeId, expectedGeneration: attachment.store.generation,
    ownerRoot: primary.root, ownerDbPath: attachment.primary.dbPath,
    identity: { ...attachment.store }, summary: summary(attachment, stored.digest) };
}

/** Every real attached open supplies all recorded identity guards to the storage owner. */
export function openAttachedOperationalStore(projectRoot: string, options: OperationalOpenOptions & { workspaceId?: string }): OperationalCapsuleStore {
  return openSelectedOperationalStore(projectRoot, '@attached', options);
}

function base(command: OperationalWorkspaceReport['command']): OperationalWorkspaceReport {
  return { schemaVersion: 'hadara.store.workspace.v1', command, ok: false, authority: 'development-only', activationChanged: false,
    domainWrites: false, attachmentWrites: false, readEffects: 'none', attachmentStatus: 'not-inspected', issues: [] };
}

function summary(value: Attachment, digest: string): OperationalAttachmentSummary {
  return { path: OPERATIONAL_ATTACHMENT_PATH, digest, workspaceId: value.workspaceId, projectId: value.store.projectId,
    storeId: value.store.storeId, generation: value.store.generation, createdAt: value.createdAt };
}

function fileSummary(bytes: Buffer): NonNullable<OperationalWorkspaceReport['attachmentFile']> {
  return { path: OPERATIONAL_ATTACHMENT_PATH, digest: sha256(bytes), byteLength: bytes.length };
}

function environment(): Attachment['environment'] {
  return { platform: process.platform, host: sha256(os.hostname()), wsl: process.platform === 'linux' && /microsoft/i.test(os.release()) };
}

function canonicalRoot(root: string): string {
  if (typeof root !== 'string' || !root || root.length > 4096 || /[\x00-\x1f\x7f]/.test(root)) fail('STORE_ATTACHMENT_PATH_INVALID', 'Select an existing local project directory.');
  try {
    const resolved = path.resolve(root); assertSafe(resolved);
    if (!fs.statSync(resolved).isDirectory()) throw new Error('Not a directory');
    if (/^(?:\\\\|\/\/)/.test(resolved) || (environment().wsl && /^\/mnt\/[a-z](?:\/|$)/i.test(resolved))) fail('STORE_ATTACHMENT_ENVIRONMENT_UNSUPPORTED', 'Live attachments require a local filesystem in one execution environment; use verified transfer across Windows and WSL.');
    return existingPathIdentity(resolved);
  } catch (error) {
    if (error instanceof OperationalDomainError) throw error;
    fail('STORE_ATTACHMENT_PRIMARY_MISSING', 'A selected project directory is missing or cannot be inspected. No fallback store is opened.');
  }
}

function gitWorkspace(input: string): GitWorkspace {
  const root = canonicalRoot(input);
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) if (key.toUpperCase().startsWith('GIT_')) delete env[key];
  env.GIT_OPTIONAL_LOCKS = '0'; env.LC_ALL = 'C'; env.LANG = 'C';
  const result = spawnSync('git', ['-C', root, 'rev-parse', '--show-toplevel', '--absolute-git-dir', '--git-common-dir'],
    { encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 32768, windowsHide: true, env });
  if (result.error || result.signal || result.status !== 0 || !result.stdout.endsWith('\n')) fail('STORE_WORKTREE_INSPECTION_UNAVAILABLE', 'Git worktree ownership could not be verified.');
  const lines = result.stdout.replace(/\r\n/g, '\n').slice(0, -1).split('\n');
  if (lines.length !== 3) fail('STORE_WORKTREE_INSPECTION_UNAVAILABLE', 'Git returned an incomplete worktree identity.');
  try {
    const top = existingPathIdentity(lines[0]);
    const gitDir = existingPathIdentity(lines[1]);
    const commonDir = existingPathIdentity(path.resolve(root, lines[2]));
    for (const item of [top, gitDir, commonDir]) assertSafe(item);
    if (top !== root) fail('STORE_WORKTREE_ROOT_REQUIRED', 'An attachment must be created at the Git worktree root.');
    if (gitDir !== commonDir) {
      const marker = path.join(root, '.git'); assertSafe(marker);
      if (!fs.lstatSync(marker).isFile()) fail('STORE_WORKTREE_RELATIONSHIP_MISMATCH', 'A linked worktree must have its own registered Git file.');
      const backlink = new TextDecoder('utf-8', { fatal: true }).decode(stableBytes(path.join(gitDir, 'gitdir'), 8192)).replace(/\r?\n$/, '');
      if (!path.isAbsolute(backlink) || /[\x00-\x1f\x7f]/.test(backlink)) fail('STORE_WORKTREE_INSPECTION_UNAVAILABLE', 'Git returned an invalid worktree registration.');
      assertSafe(backlink);
      if (existingPathIdentity(backlink) !== existingPathIdentity(marker)) fail('STORE_WORKTREE_RELATIONSHIP_MISMATCH', 'The linked Git administration directory is registered to a different worktree.');
    }
    return { root, gitDir, commonDir };
  } catch (error) {
    if (error instanceof OperationalDomainError) throw error;
    fail('STORE_WORKTREE_INSPECTION_UNAVAILABLE', 'Git worktree directories could not be verified.');
  }
}

function assertRelationship(workspace: GitWorkspace, primary: GitWorkspace): void {
  if (workspace.root === primary.root || workspace.gitDir === workspace.commonDir || primary.gitDir !== primary.commonDir
    || workspace.commonDir !== primary.commonDir) fail('STORE_WORKTREE_RELATIONSHIP_MISMATCH', 'Only a linked worktree may explicitly attach to its own primary checkout store. A matching project or remote is insufficient.');
}

function localStorePath(root: string, relative: string): string {
  if (isProjectStorePath(relative) || relative === '@project') {
    const authority = resolveProjectStoreAuthority(root);
    if (authority.backend !== 'sqlite' || (relative !== '@project' && relative !== authority.ownerDbPath) || existingPathIdentity(authority.ownerRoot) !== existingPathIdentity(root)) {
      fail('PROJECT_STORE_NOT_ACTIVE', 'The selected primary checkout must own a verified active project binding.');
    }
    return authority.dbPath;
  }
  if (typeof relative !== 'string' || !/^\.hadara\/store\/development\/[A-Za-z0-9][A-Za-z0-9._-]{0,79}\.sqlite3$/.test(relative)
    || redactSecrets(relative) !== relative) fail('STORE_TARGET_INVALID', 'Select a development store inside the explicit primary checkout.');
  const absolute = path.resolve(root, relative); assertSafe(absolute); return absolute;
}

function projectConfiguration(root: string, projectId: string): string | null {
  const absolute = path.join(root, '.hadara/project.json');
  let bytes: Buffer;
  try { bytes = stableBytes(absolute, 1024 * 1024); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  try {
    const config: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    assertInitProjectConfig(config);
    if (config.projectId !== projectId) fail('STORE_PROJECT_MISMATCH', 'The selected identity differs from static project configuration.');
  } catch (error) {
    if (error instanceof OperationalDomainError) throw error;
    fail('STORE_PROJECT_CONFIG_INVALID', 'Existing static project configuration is invalid and cannot be ignored.');
  }
  return sha256(bytes);
}

function readAttachment(root: string): { value: Attachment; digest: string; bytes: Buffer } {
  const stored = readAttachmentFile(root)!;
  return { ...stored, value: decodeAttachment(stored.bytes) };
}

function readAttachmentFile(root: string, allowMissing = false): { digest: string; bytes: Buffer } | undefined {
  let bytes: Buffer;
  try { bytes = stableBytes(path.join(root, OPERATIONAL_ATTACHMENT_PATH), MAX_ATTACHMENT_BYTES); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      if (allowMissing) return undefined;
      fail('STORE_ATTACHMENT_MISSING', 'This workspace has no attachment. Explicitly attach an existing primary store; reads never create one.');
    }
    throw error;
  }
  return { bytes, digest: sha256(bytes) };
}

function decodeAttachment(bytes: Buffer): Attachment {
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    assertAttachment(value); return value;
  } catch (error) {
    if (error instanceof OperationalDomainError) throw error;
    fail('STORE_ATTACHMENT_INVALID', 'The durable attachment is not a complete supported locator. It was not repaired or ignored.');
  }
}

function assertAttachment(value: unknown): asserts value is Attachment {
  const required = ['schemaVersion', 'workspaceId', 'createdAt', 'environment', 'workspace', 'primary', 'store'];
  if ((!exact(value, required) && !exact(value, [...required, 'shadow']))
    || value.schemaVersion !== 'hadara.store.attachment.v1' || typeof value.workspaceId !== 'string'
    || !/^workspace:[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value.workspaceId)
    || typeof value.createdAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.createdAt)
    || !Number.isFinite(Date.parse(value.createdAt)) || new Date(value.createdAt).toISOString() !== value.createdAt
    || !exact(value.environment, ['platform', 'host', 'wsl']) || !['linux', 'win32'].includes(String(value.environment.platform))
    || typeof value.environment.wsl !== 'boolean' || !digest(value.environment.host)
    || !exact(value.workspace, ['root', 'gitDir', 'commonDir', 'projectConfigurationDigest'])
    || !exact(value.primary, ['root', 'gitDir', 'commonDir', 'projectConfigurationDigest', 'dbPath'])
    || !exact(value.store, ['projectId', 'storeId', 'generation', 'schemaVersion', 'minReaderVersion', 'minWriterVersion', 'createdAt'])) fail('STORE_ATTACHMENT_INVALID', 'The durable attachment has unsupported or missing fields.');
  for (const entry of [value.workspace, value.primary]) {
    for (const key of ['root', 'gitDir', 'commonDir']) if (typeof entry[key] !== 'string' || !path.isAbsolute(entry[key] as string)
      || (entry[key] as string).length > 4096 || /[\x00-\x1f\x7f]/.test(entry[key] as string)) fail('STORE_ATTACHMENT_INVALID', 'The attachment contains an invalid private locator.');
    if (entry.projectConfigurationDigest !== null && !digest(entry.projectConfigurationDigest)) fail('STORE_ATTACHMENT_INVALID', 'The attachment configuration commitment is invalid.');
  }
  for (const key of ['projectId', 'storeId', 'generation', 'createdAt']) if (!text(value.store[key])) fail('STORE_ATTACHMENT_INVALID', 'The attachment store identity is invalid.');
  if (!((value.store.schemaVersion === 2 && value.store.minReaderVersion === 2 && value.store.minWriterVersion === 2)
    || (value.store.schemaVersion === 3 && value.store.minReaderVersion === 3 && value.store.minWriterVersion === 3)
    || (value.store.schemaVersion === 4 && value.store.minReaderVersion === 4 && value.store.minWriterVersion === 4))
    || typeof value.primary.dbPath !== 'string') fail('STORE_ATTACHMENT_INVALID', 'The attachment compatibility version is unsupported.');
  if (isProjectStorePath(value.primary.dbPath)) {
    if (!exact(value.shadow, ['scope', 'digest']) || !['legacy-namespace', 'capsule-paths'].includes(String(value.shadow.scope))
      || !digest(value.shadow.digest)) fail('STORE_ATTACHMENT_INVALID', 'A project store attachment requires a complete local legacy-shadow commitment. Explicitly attach again with the reviewed locator digest.');
  } else if (value.shadow !== undefined) fail('STORE_ATTACHMENT_INVALID', 'A development attachment does not carry project authority metadata.');
}

function attachmentShadow(root: string): Pick<LegacyShadowInventory, 'scope' | 'digest'> {
  const { scope, digest } = captureLegacyShadowInventory(root, 'capsule-paths');
  return { scope, digest };
}

function prepareDirectory(root: string): void {
  const directory = path.join(root, '.hadara/store'); assertSafe(directory);
  for (const entry of [path.join(root, '.hadara'), directory]) {
    let created = false;
    try { fs.mkdirSync(entry, { mode: 0o700 }); created = true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    assertSafe(entry);
    if (!fs.statSync(entry).isDirectory()) fail('STORE_PATH_UNSAFE', 'Attachment ancestors must be real directories.');
    if (created) syncOperationalDirectory(path.dirname(entry));
  }
  const ignore = path.join(directory, '.gitignore'); assertSafe(ignore);
  if (!fs.existsSync(ignore)) {
    const temporary = path.join(directory, `.attachment-${crypto.randomUUID()}.tmp`);
    try { writeComplete(temporary, Buffer.from(IGNORE)); try { fs.linkSync(temporary, ignore); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; } }
    finally { try { fs.unlinkSync(temporary); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; } }
  }
  assertPrivateOperationalPathIgnored(root, [OPERATIONAL_ATTACHMENT_PATH, LOCK_PATH]);
}

function withAttachmentLock(root: string, operation: () => void): void {
  const directory = path.join(root, LOCK_PATH); assertSafe(directory);
  try { fs.mkdirSync(directory, { mode: 0o700 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') fail('STORE_ATTACHMENT_BUSY', 'Another attachment operation or an interrupted lock exists. Inspect the private lock owner before explicit stale-lock removal.'); throw error; }
  const owner = path.join(directory, 'owner.json');
  try {
    writeComplete(owner, Buffer.from(JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }) + '\n'));
    operation();
  } finally { try { fs.unlinkSync(owner); } finally { fs.rmdirSync(directory); } }
}

function stableBytes(absolute: string, maxBytes: number): Buffer {
  assertSafe(absolute);
  const before = fs.lstatSync(absolute, { bigint: true });
  if (!before.isFile() || before.size > BigInt(maxBytes)) fail('STORE_ATTACHMENT_INVALID', 'A locator or configuration is not a bounded regular file.');
  const fd = fs.openSync(absolute, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    if (opened.ino !== before.ino || opened.dev !== before.dev || opened.size !== before.size) throw new Error('Changed input');
    const bytes = Buffer.alloc(Number(opened.size) + 1); let size = 0;
    while (size < bytes.length) { const read = fs.readSync(fd, bytes, size, bytes.length - size, size); if (read === 0) break; size += read; }
    const after = fs.fstatSync(fd, { bigint: true });
    if (size !== Number(opened.size) || after.size !== opened.size || after.mtimeNs !== opened.mtimeNs || after.ctimeNs !== opened.ctimeNs) throw new Error('Changed input');
    return bytes.subarray(0, size);
  } catch { fail('STORE_ATTACHMENT_INVALID', 'The locator or configuration changed while it was read.'); }
  finally { fs.closeSync(fd); }
}

function writeComplete(absolute: string, bytes: Buffer): void {
  assertSafe(absolute);
  const fd = fs.openSync(absolute, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function assertSafe(absolute: string): void { try { assertNoSymlinkComponents(absolute); } catch { fail('STORE_PATH_UNSAFE', 'Attachment paths must not traverse symbolic links.'); } }
function text(value: unknown): value is string { return typeof value === 'string' && !!value && value.length <= 512 && Array.from(value).length <= 256 && Buffer.from(value, 'utf8').toString('utf8') === value && value === value.trim() && !/[\x00-\x1f\x7f]/.test(value) && redactSecrets(value) === value; }
function identityText(value: unknown): asserts value is string { if (!text(value)) fail('STORE_PROJECT_ID_INVALID', 'An explicit bounded project identity is required.'); }
function digest(value: unknown): value is string { return typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value); }
function assertDigest(value: unknown): asserts value is string { if (!digest(value)) fail('STORE_ATTACHMENT_DIGEST_INVALID', 'Use the exact attachment SHA-256 digest returned by inspection.'); }
function exact(value: unknown, keys: string[]): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)); }
function fail(code: string, message: string): never { throw new OperationalDomainError(code, message); }
function reportError(report: OperationalWorkspaceReport, error: unknown): void {
  report.ok = false;
  if (report.attachmentWrites) {
    report.issues.push({ severity: 'warning', code: 'STORE_ATTACHMENT_PUBLISHED_WITH_WARNING', message: 'The returned attachment action completed, but final synchronization or cleanup failed. The action was not rolled back.' }); return;
  }
  const known = error instanceof OperationalDomainError || error instanceof OperationalStoreError || error instanceof SqliteStoreError || error instanceof OperationalInputError;
  const code = known ? error.code : 'STORE_ATTACHMENT_FAILED';
  report.attachmentStatus = code === 'STORE_ATTACHMENT_MISSING' ? 'missing'
    : code === 'STORE_ATTACHMENT_DURABILITY_FAILED' ? 'attached' : 'invalid';
  report.issues.push({ severity: 'error', code, message: known ? redactSecrets(error.message) : 'The workspace attachment operation failed. No alternative store was selected.' });
}
