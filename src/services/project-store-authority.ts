import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { existingPathIdentity } from '../core/paths';
import { assertInitProjectConfig, readValidatedInitV1State } from '../init/model';
import type { InitProjectConfigV1 } from '../init/types';
import { assertNoSymlinkComponents, isSafeRelativePath } from '../storage/legacy-import-capture';
import { canonicalOperationalJson } from '../storage/operational-domain';
import { openOperationalSqliteStore } from '../storage/sqlite-operational-store';
import type { OperationalStoreIdentity } from '../storage/sqlite-operational-types';
import { sha256 } from '../storage/sqlite-runtime';
import { OperationalInputError } from './operational-store-input';
import { resolveAttachedOperationalTarget } from './operational-workspace';
import { assertProjectStoreTransition } from './project-store-transition-validation';
import type { Transition } from './project-store-cutover';

export const PROJECT_STORE_PATH = '.hadara/store/project.sqlite3';
export const PROJECT_STORE_BINDING_PATH = '.hadara/store/binding.json';
export const PROJECT_STORE_TRANSITION_PATH = '.hadara/store/transition.json';
export const PROJECT_STORE_PROTOCOL = 1;
const MAX_METADATA_BYTES = 32 * 1024 * 1024;

export interface LegacyShadowFile { path: string; sha256: string; byteLength: number; mode: number }
export interface LegacyShadowInventory {
  schemaVersion: 'hadara.legacy-shadow.v1';
  scope: 'legacy-namespace' | 'capsule-paths';
  files: LegacyShadowFile[];
  directories: string[];
  digest: string;
}
export interface ProjectStoreBinding {
  schemaVersion: 'hadara.project.store-binding.v1';
  protocol: 1;
  operationId: string;
  staticDigest: string;
  dbPath: string;
  store: OperationalStoreIdentity;
  workspaceId: string;
  rootIdentity: string;
  environment: { platform: string; host: string; wsl: boolean };
  activatedAt: string;
  initialCommitSequence: number;
  shadow: LegacyShadowInventory;
  recovery: { backupPath: string; backupDigest: string; originalsPath?: string; originalsDigest?: string };
}
export type ProjectStoreAuthority = { backend: 'legacy-files' } | {
  backend: 'sqlite'; dbPath: string; projectId: string; identity: OperationalStoreIdentity;
  workspaceId: string; bindingDigest: string; ownerRoot: string; ownerDbPath: string;
};

/** Static files and ignored bindings are checked together; absence never repairs a DB project. */
export function resolveProjectStoreAuthority(projectRoot: string, options: { forWrite?: boolean } = {}): ProjectStoreAuthority {
  const root = path.resolve(projectRoot);
  const config = readProjectStorageConfiguration(root);
  const transition = assertNoPendingProjectStoreTransition(root);
  const binding = readProjectStoreBinding(root, true);
  if (transition?.phase === 'committed' && binding
    && canonicalOperationalJson(transition.binding) !== canonicalOperationalJson(binding.value)) {
    fail('STORE_BINDING_CONFLICT', 'The durable binding differs from its committed authority journal. Preserve both and select explicit recovery.');
  }
  if (!config?.storage) {
    if (binding) fail('STORE_BINDING_CONFLICT', 'A durable database binding exists but this checkout no longer declares the matching SQLite authority. Restore the matching configuration or use explicit recovery.');
    return { backend: 'legacy-files' };
  }
  if (!binding) {
    const attachedPath = path.join(root, '.hadara/store/attachment.json');
    if (!fs.existsSync(attachedPath)) fail('STORE_MISSING', 'This project declares SQLite authority, but its durable binding and store are unavailable. Explicitly restore or attach the project; reads never create an empty replacement.');
    const attached = resolveAttachedOperationalTarget(root, config.projectId);
    if (existingPathIdentity(attached.ownerRoot) === existingPathIdentity(root)) fail('STORE_BINDING_CONFLICT', 'A workspace attachment cannot replace a missing primary binding.');
    const owner = resolveProjectStoreAuthority(attached.ownerRoot, options);
    if (owner.backend !== 'sqlite' || attached.ownerDbPath !== owner.ownerDbPath
      || owner.identity.storeId !== attached.expectedStoreId || owner.identity.generation !== attached.expectedGeneration
      || owner.projectId !== config.projectId) fail('STORE_BINDING_CONFLICT', 'The attachment does not identify the primary project authority.');
    if (projectStorageDeclarationDigest(config) !== projectStorageDeclarationDigest(readProjectStorageConfiguration(attached.ownerRoot)!)) fail('STORE_BINDING_CONFLICT', 'The linked checkout and primary store have different static authority declarations.');
    return { ...owner, workspaceId: attached.workspaceId };
  }
  if (binding.value.staticDigest !== projectStorageDeclarationDigest(config)
    || binding.value.store.projectId !== config.projectId) fail('STORE_BINDING_CONFLICT', 'Static project authority and durable store binding disagree. No fallback writer is available.');
  if (binding.value.rootIdentity !== projectRootIdentity(root)
    || canonicalOperationalJson(binding.value.environment) !== canonicalOperationalJson(projectStoreEnvironment())) {
    fail('STORE_WORKSPACE_MISMATCH', 'This durable binding belongs to another checkout or execution environment. Restore or explicitly attach and rebind instead of copying live bindings.');
  }
  const shadow = captureLegacyShadowInventory(root, binding.value.shadow.scope);
  if (shadow.digest !== binding.value.shadow.digest) fail('LEGACY_SHADOW_WRITE_DETECTED', 'Retained legacy capsule files changed after SQLite activation. Preserve and inspect the changed files; they were not imported or selected as authority.');
  const absolute = path.join(root, binding.value.dbPath);
  const store = openOperationalSqliteStore(absolute, { expectedProjectId: config.projectId,
    expectedStoreId: binding.value.store.storeId, expectedGeneration: binding.value.store.generation, readOnly: true });
  let identity: OperationalStoreIdentity;
  try { identity = { ...store.identity }; } finally { store.close(); }
  if (canonicalOperationalJson(identity) !== canonicalOperationalJson(binding.value.store)) fail('STORE_BINDING_CONFLICT', 'Store metadata differs from the durable binding; an explicit recovery transition is required.');
  return { backend: 'sqlite', dbPath: absolute, projectId: config.projectId, identity,
    workspaceId: binding.value.workspaceId, bindingDigest: binding.digest, ownerRoot: root, ownerDbPath: binding.value.dbPath };
}

/** Guard file owners even when called directly, without loading SQLite or recursively reading capsules. */
export function assertLegacyProjectAuthority(projectRoot: string): void {
  const root = path.resolve(projectRoot);
  assertNoPendingProjectStoreTransition(root);
  const config = readProjectStorageConfiguration(root);
  if (config?.storage || readProjectStoreBinding(root, true)) {
    fail('CAPABILITY_UNAVAILABLE', 'This project uses SQLite authority. The legacy file operation cannot read or mutate retained capsule files; use the ordinary DB workflow or an explicit document export.');
  }
}

export function readProjectStorageConfiguration(projectRoot: string): InitProjectConfigV1 | undefined {
  const file = readProjectStoreJson(projectRoot, '.hadara/project.json', true, 1024 * 1024);
  if (!file) return undefined;
  const raw = file.value as Record<string, unknown>;
  const storage = raw?.storage as Record<string, unknown> | undefined;
  if (storage && (typeof storage.minReaderProtocol === 'number' && storage.minReaderProtocol > PROJECT_STORE_PROTOCOL
    || typeof storage.minWriterProtocol === 'number' && storage.minWriterProtocol > PROJECT_STORE_PROTOCOL)) {
    fail('STORE_VERSION_UNSUPPORTED', 'The static project declaration requires a newer storage reader or writer protocol.');
  }
  try { assertInitProjectConfig(file.value); }
  catch { fail('STORE_PROJECT_CONFIG_INVALID', 'The present static project configuration is invalid and cannot be ignored for backend selection.'); }
  const config = file.value as InitProjectConfigV1;
  if (config.storage) {
    try {
      readProjectStoreJson(projectRoot, config.documentRegistry === 'legacy' ? '.hadara/docs-registry.json' : '.hadara/documents.json', false);
      if (readValidatedInitV1State(projectRoot).kind !== 'init-v1') throw new Error('Invalid selected registry');
    }
    catch { fail('STORE_PROJECT_CONFIG_INVALID', 'The selected canonical project/document registry is missing or invalid. Another registry cannot replace its authority implicitly.'); }
  }
  return config;
}

export function projectStorageDeclarationDigest(config: InitProjectConfigV1): string {
  return sha256(canonicalOperationalJson({ projectId: config.projectId, storage: config.storage ?? null,
    documentRegistry: config.documentRegistry ?? 'init-v1' }));
}

export function readProjectStoreBinding(projectRoot: string, missingAllowed = false): { value: ProjectStoreBinding; digest: string } | undefined {
  const input = readProjectStoreJson(projectRoot, PROJECT_STORE_BINDING_PATH, missingAllowed);
  if (!input) return undefined;
  const b = input.value as ProjectStoreBinding;
  if (b && typeof b.protocol === 'number' && b.protocol > PROJECT_STORE_PROTOCOL) fail('STORE_VERSION_UNSUPPORTED', 'The durable project binding requires a newer storage protocol.');
  const keys = ['schemaVersion', 'protocol', 'operationId', 'staticDigest', 'dbPath', 'store', 'workspaceId', 'rootIdentity', 'environment', 'activatedAt', 'initialCommitSequence', 'shadow', 'recovery'];
  if (!isObject(b) || Object.keys(b).some(k => !keys.includes(k)) || keys.some(k => !(k in b))
    || b.schemaVersion !== 'hadara.project.store-binding.v1' || b.protocol !== 1 || !isProjectStorePath(b.dbPath)
    || !identifier(b.operationId) || !identifier(b.workspaceId) || !digestText(b.staticDigest) || !digestText(b.rootIdentity)
    || !isObject(b.store) || !identifier(b.store.projectId) || !identifier(b.store.storeId) || !identifier(b.store.generation)
    || !isObject(b.environment) || !['linux', 'win32'].includes(b.environment.platform) || typeof b.environment.host !== 'string'
    || typeof b.environment.wsl !== 'boolean' || typeof b.activatedAt !== 'string' || !Number.isFinite(Date.parse(b.activatedAt))
    || !Number.isSafeInteger(b.initialCommitSequence) || b.initialCommitSequence < 0
    || !isObject(b.recovery) || !/^\.hadara\/backups\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(b.recovery.backupPath)
    || !digestText(b.recovery.backupDigest)
    || (b.recovery.originalsPath !== undefined && (!isSafeRelativePath(b.recovery.originalsPath) || !b.recovery.originalsPath.startsWith('.hadara/backups/')))
    || (b.recovery.originalsDigest !== undefined && !digestText(b.recovery.originalsDigest))) fail('STORE_BINDING_INVALID', 'The durable project binding is malformed. It was preserved for explicit recovery.');
  assertShadowInventory(b.shadow);
  if (input.text !== canonicalOperationalJson(b) + '\n') fail('STORE_BINDING_INVALID', 'The durable binding is not in its complete canonical representation.');
  return { value: b, digest: input.digest };
}

export function assertNoPendingProjectStoreTransition(projectRoot: string): Transition | undefined {
  const journal = readProjectStoreJson(projectRoot, PROJECT_STORE_TRANSITION_PATH, true);
  if (!journal) return;
  assertProjectStoreTransition(journal.value);
  const value = journal.value;
  if (journal.text !== canonicalOperationalJson(value) + '\n') fail('STORE_TRANSITION_INVALID', 'The retained authority journal is not in its complete canonical representation.');
  if (!['committed', 'rolled-back'].includes(value.phase)) {
    fail('STORE_TRANSITION_PENDING', 'A storage transition is incomplete or needs recovery. Inspect store authority and explicitly recover it before normal reads or writes.');
  }
  if (value.phase === 'committed' && !fs.existsSync(path.join(projectRoot, PROJECT_STORE_BINDING_PATH))) {
    fail('STORE_BINDING_CONFLICT', 'A completed SQLite transition has lost its durable binding. The retained transition prevents fallback to legacy files.');
  }
  return value;
}

export function isProjectStorePath(value: unknown): value is string {
  return value === PROJECT_STORE_PATH || typeof value === 'string' && /^\.hadara\/store\/instances\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.sqlite3$/.test(value);
}

export function projectRootIdentity(projectRoot: string): string { return sha256(existingPathIdentity(projectRoot)); }
export function projectStoreEnvironment(): ProjectStoreBinding['environment'] {
  return { platform: process.platform, host: sha256(os.hostname()), wsl: process.platform === 'linux' && /microsoft/i.test(os.release()) };
}

/** No private-store sweep: only the previous capsule namespace and Board can become shadow authority. */
export function captureLegacyShadowInventory(projectRoot: string, scope: LegacyShadowInventory['scope'] = 'legacy-namespace'): LegacyShadowInventory {
  const root = path.resolve(projectRoot);
  const files: LegacyShadowFile[] = [], directories: string[] = [];
  let totalBytes = 0;
  const visit = (relative: string): void => {
    const absolute = path.join(root, relative);
    assertSafe(absolute);
    let before: fs.BigIntStats;
    try { before = fs.lstatSync(absolute, { bigint: true }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
    if (before.isDirectory()) {
      if (relative === 'docs/TASK_BOARD.md') fail('STORE_SHADOW_PATH_UNSAFE', 'The reserved Board path must be a regular file, not a directory.');
      if (directories.length >= 100_000) fail('STORE_SHADOW_LIMIT', 'Legacy shadow inventory exceeds its directory bound.');
      directories.push(relative);
      for (const entry of fs.readdirSync(absolute).sort()) visit(`${relative}/${entry}`);
      return;
    }
    if (!before.isFile() || before.size > 32n * 1024n * 1024n || files.length >= 100_000
      || totalBytes + Number(before.size) > 256 * 1024 * 1024) fail('STORE_SHADOW_LIMIT', 'Legacy shadow inventory contains an unsafe type or exceeds its file/byte bound.');
    const bytes = readStableProjectStoreFile(absolute, 32 * 1024 * 1024);
    const after = fs.lstatSync(absolute, { bigint: true });
    if (after.dev !== before.dev || after.ino !== before.ino || after.mtimeNs !== before.mtimeNs || after.ctimeNs !== before.ctimeNs) fail('STORE_SHADOW_CHANGED', 'Legacy files changed while the inventory was being captured.');
    totalBytes += bytes.length;
    files.push({ path: relative, sha256: sha256(bytes), byteLength: bytes.length, mode: Number(before.mode & 0o777n) });
  };
  if (scope === 'legacy-namespace') visit('tasks');
  else {
    const tasks = path.join(root, 'tasks'); assertSafe(tasks);
    if (fs.existsSync(tasks)) {
      if (!fs.lstatSync(tasks).isDirectory()) fail('STORE_SHADOW_PATH_UNSAFE', 'The task namespace is not a regular directory.');
      for (const name of fs.readdirSync(tasks).sort().filter(name => name.startsWith('T-'))) visit(`tasks/${name}`);
    }
  }
  visit('docs/TASK_BOARD.md');
  files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0); directories.sort();
  const content = { schemaVersion: 'hadara.legacy-shadow.v1' as const, scope, files, directories };
  return { ...content, digest: sha256(canonicalOperationalJson(content)) };
}

export function readProjectStoreJson(projectRoot: string, relative: string, missingAllowed = false, limit = MAX_METADATA_BYTES): { value: unknown; text: string; digest: string } | undefined {
  if (!isSafeRelativePath(relative)) fail('STORE_PATH_UNSAFE', 'Storage metadata must use an internal relative path.');
  const absolute = path.join(path.resolve(projectRoot), relative);
  assertSafe(absolute);
  try { fs.lstatSync(absolute); }
  catch (error) { if (missingAllowed && (error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; fail('STORE_MISSING', 'Required project storage metadata is missing or unreadable.'); }
  try {
    const bytes = readStableProjectStoreFile(absolute, limit);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { value: JSON.parse(text) as unknown, text, digest: sha256(bytes) };
  } catch (error) {
    if (error instanceof OperationalInputError) throw error;
    fail('STORE_BINDING_INVALID', 'Project storage metadata is not complete bounded UTF-8 JSON.');
  }
}

export function readStableProjectStoreFile(absolute: string, limit: number): Buffer {
  assertSafe(absolute);
  const before = fs.lstatSync(absolute, { bigint: true });
  if (!before.isFile() || before.size > BigInt(limit)) fail('STORE_PATH_UNSAFE', 'Storage input must be a bounded regular file.');
  const descriptor = fs.openSync(absolute, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fs.fstatSync(descriptor, { bigint: true });
    if (opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size) fail('STORE_INPUT_CHANGED', 'Storage input changed before it could be read.');
    const bytes = Buffer.alloc(Number(opened.size) + 1);
    let length = 0;
    while (length < bytes.length) { const count = fs.readSync(descriptor, bytes, length, bytes.length - length, length); if (!count) break; length += count; }
    const after = fs.fstatSync(descriptor, { bigint: true });
    const current = fs.lstatSync(absolute, { bigint: true });
    if (length !== Number(opened.size) || opened.mtimeNs !== after.mtimeNs || opened.ctimeNs !== after.ctimeNs
      || current.dev !== opened.dev || current.ino !== opened.ino) fail('STORE_INPUT_CHANGED', 'Storage input changed while it was being read.');
    return bytes.subarray(0, length);
  } finally { fs.closeSync(descriptor); }
}

export function assertShadowInventory(value: LegacyShadowInventory): void {
  if (!isObject(value) || value.schemaVersion !== 'hadara.legacy-shadow.v1' || !['legacy-namespace', 'capsule-paths'].includes(value.scope) || !Array.isArray(value.files) || !Array.isArray(value.directories)
    || value.files.length > 100_000 || value.directories.length > 100_000 || !digestText(value.digest)
    || value.files.some(f => !isObject(f) || !isSafeRelativePath(f.path) || !(f.path.startsWith('tasks/') || f.path === 'docs/TASK_BOARD.md')
      || !digestText(f.sha256) || !Number.isSafeInteger(f.byteLength) || f.byteLength < 0 || !Number.isInteger(f.mode) || f.mode < 0 || f.mode > 0o777)
    || value.directories.some(d => typeof d !== 'string' || !isSafeRelativePath(d) || !(d === 'tasks' || d.startsWith('tasks/')))
    || new Set(value.files.map(f => f.path)).size !== value.files.length || new Set(value.directories).size !== value.directories.length
    || sha256(canonicalOperationalJson({ schemaVersion: value.schemaVersion, scope: value.scope, files: value.files, directories: value.directories })) !== value.digest) {
    fail('STORE_BINDING_INVALID', 'The retained legacy inventory is invalid.');
  }
}
function assertSafe(absolute: string): void { try { assertNoSymlinkComponents(absolute); } catch { fail('STORE_PATH_UNSAFE', 'Storage authority paths must not traverse symbolic links.'); } }
function isObject(value: unknown): value is Record<string, any> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function identifier(value: unknown): value is string { return typeof value === 'string' && value.length > 0 && Array.from(value).length <= 256 && value === value.trim() && !/[\x00-\x1f\x7f]/.test(value); }
function digestText(value: unknown): value is string { return typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value); }
function fail(code: string, message: string): never { throw new OperationalInputError(code, message); }
