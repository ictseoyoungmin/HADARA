import { assertInitProjectConfig } from '../init/model';
import { isSafeRelativePath } from '../storage/legacy-import-capture';
import { canonicalOperationalJson } from '../storage/operational-domain';
import { sha256 } from '../storage/sqlite-runtime';
import { OperationalInputError } from './operational-store-input';
import { assertShadowInventory, isProjectStorePath, PROJECT_STORE_PATH, projectStorageDeclarationDigest } from './project-store-authority';
import type { Transition } from './project-store-cutover';

type RecordValue = Record<string, unknown>;
const phases = ['prepared', 'originals-ready', 'database-ready', 'backup-ready', 'configuration-ready', 'committed', 'rollback-pending', 'rolled-back'];
const required = ['schemaVersion', 'operationId', 'kind', 'phase', 'projectId', 'planHash', 'createdAt', 'targetPath', 'backupPath', 'beforeConfig', 'configText', 'beforeGuide', 'guideText', 'shadow', 'qualification'];
const optional = ['resumeQualification', 'originalsPath', 'originalsDigest', 'inventoryDigest', 'originalManifest', 'identity', 'backupDigest', 'initialCommitSequence', 'restoreBackup', 'restoreManifestDigest', 'previousBinding', 'restoreVerified', 'preservedBackup', 'binding'];
const metadataBytes = 32 * 1024 * 1024;

export type ProjectStoreTransitionPlanInput = Pick<Transition,
  'kind' | 'projectId' | 'configText' | 'beforeConfig' | 'beforeGuide' | 'guideText' | 'shadow' | 'qualification'>
  & Partial<Pick<Transition, 'operationId' | 'inventoryDigest' | 'restoreBackup' | 'restoreManifestDigest' | 'previousBinding'>>;

/** One reviewed commitment for planning and recovery; output paths are derived from it. */
export function computeProjectStoreTransitionPlanHash(value: ProjectStoreTransitionPlanInput): string {
  return sha256(canonicalOperationalJson({
    schemaVersion: 'hadara.project.cutover-plan.v2', kind: value.kind, projectId: value.projectId,
    configText: value.configText, beforeConfig: value.beforeConfig, beforeGuide: value.beforeGuide, guideText: value.guideText,
    shadow: value.shadow.digest, qualification: value.qualification,
    ...(value.kind === 'migration' ? { inventoryDigest: value.inventoryDigest, targetPath: PROJECT_STORE_PATH }
      : value.kind === 'init' ? { operationId: value.operationId, targetPath: PROJECT_STORE_PATH }
      : { restoreBackup: value.restoreBackup, restoreManifestDigest: value.restoreManifestDigest, previousBindingDigest: value.previousBinding?.sha256 ?? null })
  }));
}

/** Journals are recovery instructions, so validate every replay-owned field before mutation. */
export function assertProjectStoreTransition(value: unknown): asserts value is Transition {
  try { validate(value); }
  catch {
    throw new OperationalInputError('STORE_TRANSITION_INVALID', 'The retained transition journal has invalid fields, ownership, hashes, paths or phase requirements. It was preserved without recovery mutations.');
  }
}

function validate(value: unknown): void {
  const t = record(value, required, optional);
  need(t.schemaVersion === 'hadara.project.store-transition.v1' && ['init', 'migration', 'restore'].includes(String(t.kind))
    && phases.includes(String(t.phase)) && identifier(t.operationId) && identifier(t.projectId) && hash(t.planHash) && timestamp(t.createdAt));
  need(isProjectStorePath(t.targetPath) && backupPath(t.backupPath)
    && (t.kind === 'restore' ? t.targetPath !== PROJECT_STORE_PATH : t.targetPath === PROJECT_STORE_PATH));
  textBefore(t.beforeConfig); textBefore(t.beforeGuide);
  need(text(t.configText) && text(t.guideText));
  const config = JSON.parse((t.configText as string).replace(/^\uFEFF/, '')) as unknown;
  assertInitProjectConfig(config);
  need(config.storage !== undefined && config.projectId === t.projectId);
  if (t.beforeConfig !== null) {
    const original = JSON.parse(((t.beforeConfig as RecordValue).text as string).replace(/^\uFEFF/, '')) as unknown;
    assertInitProjectConfig(original); need(original.projectId === t.projectId);
  }
  shadow(t.shadow); qualification(t.qualification);
  if (t.resumeQualification !== undefined) qualification(t.resumeQualification);
  if (t.originalsPath !== undefined) need(backupPath(t.originalsPath) && t.originalsPath !== t.backupPath);
  for (const key of ['originalsDigest', 'inventoryDigest', 'backupDigest', 'restoreManifestDigest']) if (t[key] !== undefined) need(hash(t[key]));
  if (t.originalManifest !== undefined) {
    need(text(t.originalManifest) && hash(t.inventoryDigest) && sha256(t.originalManifest as string) === t.inventoryDigest);
    const inventory = JSON.parse(t.originalManifest as string) as unknown;
    need(object(inventory) && inventory.schemaVersion === 'hadara.legacy-source-inventory.v1'
      && typeof inventory.parser === 'string' && hash(inventory.privateOwner)
      && inventory.privateScope === 'explicit-identity-bound-references-only'
      && Array.isArray(inventory.files) && inventory.files.length <= 100000
      && Array.isArray(inventory.directories) && inventory.directories.length <= 100000);
  }
  if (t.restoreBackup !== undefined) need(backupPath(t.restoreBackup) && t.restoreBackup !== t.backupPath);
  if (t.previousBinding !== undefined) binaryBefore(t.previousBinding);
  if (t.identity !== undefined) {
    identity(t.identity, String(t.projectId));
    need(natural(t.initialCommitSequence));
    if (t.kind !== 'restore') need((t.identity as RecordValue).schemaVersion === 4 && t.initialCommitSequence === 0);
  } else need(t.initialCommitSequence === undefined);
  if (t.backupDigest !== undefined) need(t.identity !== undefined);
  if (t.restoreVerified !== undefined) {
    const verified = record(t.restoreVerified, ['manifestDigest', 'generationChanged']);
    need(hash(verified.manifestDigest) && verified.manifestDigest === t.backupDigest && verified.generationChanged === true);
  }
  if (t.preservedBackup !== undefined) {
    const saved = record(t.preservedBackup, ['path', 'digest', 'commitSequence']);
    need(backupPath(saved.path) && saved.path !== t.backupPath && hash(saved.digest) && natural(saved.commitSequence));
  }
  if (t.binding !== undefined) binding(t.binding, t, projectStorageDeclarationDigest(config));

  const phase = phases.indexOf(String(t.phase));
  if (t.kind === 'migration') {
    need(t.originalsPath !== undefined && t.inventoryDigest !== undefined && t.originalManifest !== undefined
      && t.restoreBackup === undefined && t.restoreManifestDigest === undefined);
    if (phase >= 1) need(t.originalsDigest !== undefined);
  } else {
    need(t.originalsPath === undefined && t.originalsDigest === undefined && t.inventoryDigest === undefined && t.originalManifest === undefined
      && t.phase !== 'originals-ready' && t.phase !== 'rollback-pending' && t.phase !== 'rolled-back');
    if (t.kind === 'restore') need(t.restoreBackup !== undefined && t.restoreManifestDigest !== undefined && t.previousBinding !== undefined);
    else need(t.restoreBackup === undefined && t.restoreManifestDigest === undefined && t.previousBinding === undefined && t.preservedBackup === undefined);
  }
  if (phase >= 2) need(t.identity !== undefined && natural(t.initialCommitSequence));
  if (phase >= 3) need(t.backupDigest !== undefined && t.restoreVerified !== undefined);
  if (phase >= 5) need(t.binding !== undefined);
  if (phase >= 6) {
    need(t.kind === 'migration' && t.preservedBackup !== undefined && t.previousBinding !== null && t.previousBinding !== undefined);
    const previous = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from((t.previousBinding as RecordValue).base64 as string, 'base64'))) as unknown;
    need(canonicalOperationalJson(previous) === canonicalOperationalJson(t.binding));
  }
  need(computeProjectStoreTransitionPlanHash(t as unknown as Transition) === t.planHash);
  const suffix = (t.planHash as string).slice(7, 27);
  if (t.kind === 'migration') need(t.operationId === `cutover:${suffix}` && t.backupPath === `.hadara/backups/cutover-${suffix}` && t.originalsPath === `.hadara/backups/originals-${suffix}`);
  else if (t.kind === 'restore') need(t.operationId === `restore:${suffix}` && t.targetPath === `.hadara/store/instances/recovery-${suffix}.sqlite3` && t.backupPath === `.hadara/backups/recovered-${suffix}`);
  else need(t.backupPath === '.hadara/backups/initial');
}

function textBefore(value: unknown): void {
  if (value === null) return;
  const before = record(value, ['text', 'sha256', 'mode']);
  need(text(before.text) && hash(before.sha256) && sha256(before.text as string) === before.sha256 && mode(before.mode));
}

function binaryBefore(value: unknown): void {
  if (value === null) return;
  const before = record(value, ['base64', 'sha256', 'mode']);
  need(typeof before.base64 === 'string' && before.base64.length <= Math.ceil(metadataBytes / 3) * 4 && hash(before.sha256) && mode(before.mode));
  const bytes = Buffer.from(before.base64 as string, 'base64');
  need(bytes.length <= metadataBytes && bytes.toString('base64') === before.base64 && sha256(bytes) === before.sha256);
}

function identity(value: unknown, projectId: string): void {
  const item = record(value, ['projectId', 'storeId', 'generation', 'schemaVersion', 'minReaderVersion', 'minWriterVersion', 'createdAt']);
  need(item.projectId === projectId && identifier(item.projectId) && identifier(item.storeId) && identifier(item.generation)
    && typeof item.schemaVersion === 'number' && [2, 3, 4].includes(item.schemaVersion)
    && item.minReaderVersion === item.schemaVersion && item.minWriterVersion === item.schemaVersion && timestamp(item.createdAt));
}

function qualification(value: unknown): void {
  const writer = record(value, ['protocol', 'nodeVersion', 'sqliteVersion', 'platform', 'entry', 'entryDigest']);
  need(writer.protocol === 1 && identifier(writer.nodeVersion) && /^v\d+\.\d+\.\d+(?:[-+].+)?$/.test(String(writer.nodeVersion))
    && typeof writer.sqliteVersion === 'string' && /^\d+\.\d+\.\d+$/.test(writer.sqliteVersion)
    && ['linux', 'win32'].includes(String(writer.platform)) && typeof writer.entry === 'string'
    && (writer.entry === 'installed-cli-entry' || isSafeRelativePath(writer.entry)) && hash(writer.entryDigest));
}

function shadow(value: unknown): void {
  const inventory = record(value, ['schemaVersion', 'scope', 'files', 'directories', 'digest']);
  need(Array.isArray(inventory.files));
  for (const item of inventory.files as unknown[]) record(item, ['path', 'sha256', 'byteLength', 'mode']);
  assertShadowInventory(value as Parameters<typeof assertShadowInventory>[0]);
}

function binding(value: unknown, transition: RecordValue, staticDigest: string): void {
  const item = record(value, ['schemaVersion', 'protocol', 'operationId', 'staticDigest', 'dbPath', 'store', 'workspaceId', 'rootIdentity', 'environment', 'activatedAt', 'initialCommitSequence', 'shadow', 'recovery']);
  const environment = record(item.environment, ['platform', 'host', 'wsl']);
  const recovery = record(item.recovery, ['backupPath', 'backupDigest'], ['originalsPath', 'originalsDigest']);
  identity(item.store, String(transition.projectId)); shadow(item.shadow);
  need(item.schemaVersion === 'hadara.project.store-binding.v1' && item.protocol === 1 && item.operationId === transition.operationId
    && item.staticDigest === staticDigest && item.dbPath === transition.targetPath && identifier(item.workspaceId) && hash(item.rootIdentity)
    && ['linux', 'win32'].includes(String(environment.platform)) && hash(environment.host) && typeof environment.wsl === 'boolean'
    && timestamp(item.activatedAt) && natural(item.initialCommitSequence) && item.initialCommitSequence === transition.initialCommitSequence
    && canonicalOperationalJson(item.store) === canonicalOperationalJson(transition.identity)
    && canonicalOperationalJson(item.shadow) === canonicalOperationalJson(transition.shadow)
    && recovery.backupPath === transition.backupPath && recovery.backupDigest === transition.backupDigest
    && recovery.originalsPath === transition.originalsPath && recovery.originalsDigest === transition.originalsDigest);
}

function object(value: unknown): value is RecordValue { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function record(value: unknown, keys: string[], optionalKeys: string[] = []): RecordValue {
  need(object(value) && keys.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => keys.includes(key) || optionalKeys.includes(key)));
  return value as RecordValue;
}
function need(condition: unknown): asserts condition { if (!condition) throw new Error('Invalid transition.'); }
function hash(value: unknown): boolean { return typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value); }
function identifier(value: unknown): boolean { return typeof value === 'string' && value.trim() === value && value.length > 0 && Array.from(value).length <= 256 && !/[\x00-\x1f\x7f]/.test(value); }
function timestamp(value: unknown): boolean { return typeof value === 'string' && value.length <= 64 && Number.isFinite(Date.parse(value)); }
function natural(value: unknown): boolean { return Number.isSafeInteger(value) && Number(value) >= 0; }
function mode(value: unknown): boolean { return Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= 0o777; }
function text(value: unknown): boolean { return typeof value === 'string' && Buffer.byteLength(value) <= metadataBytes && Buffer.from(value, 'utf8').toString('utf8') === value; }
function backupPath(value: unknown): boolean { return typeof value === 'string' && /^\.hadara\/backups\/[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(value) && isSafeRelativePath(value); }
