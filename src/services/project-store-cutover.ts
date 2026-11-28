import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { resolveHadaraPaths } from '../core/paths';
import { redactSecrets } from '../core/redaction';
import { assertInitProjectConfig, createLegacySqliteProjectConfig, INIT_SQLITE_STORAGE } from '../init/model';
import type { InitProjectConfigV1 } from '../init/types';
import { assertNoSymlinkComponents, captureLegacySources, digest, isSafeRelativePath, type LegacySourceCapture } from '../storage/legacy-import-capture';
import { projectLegacyImport } from '../storage/legacy-import-project';
import { canonicalOperationalJson } from '../storage/operational-domain';
import type { SqliteImportSource, SqliteLegacyImportInput } from '../storage/sqlite-import-types';
import { createOperationalBackupSnapshot, inspectOperationalBackupSnapshot, restoreOperationalBackupSnapshot,
  OperationalRecoveryPublicationError } from '../storage/sqlite-operational-recovery';
import { createMigratedOperationalStore, createOperationalSqliteStore, openOperationalSqliteStore } from '../storage/sqlite-operational-store';
import type { OperationalStoreIdentity } from '../storage/sqlite-operational-types';
import { sha256, sqliteDriver, sqliteVersion, syncOperationalDirectory } from '../storage/sqlite-runtime';
import { prepareBackupDirectory, resolveOperationalBackupPath } from './operational-recovery';
import { assertPrivateOperationalPathIgnored } from './operational-private-path';
import { OperationalInputError } from './operational-store-input';
import { inspectProjectStoreGate, ProjectStoreGateReleaseError, withProjectStoreGate, type ProjectStoreGateInspection } from './project-store-gate';
import { assertProjectStoreTransition, computeProjectStoreTransitionPlanHash } from './project-store-transition-validation';
import { assertLegacyProjectAuthority, captureLegacyShadowInventory, PROJECT_STORE_BINDING_PATH, PROJECT_STORE_PATH,
  PROJECT_STORE_TRANSITION_PATH, projectRootIdentity, projectStorageDeclarationDigest, projectStoreEnvironment,
  readProjectStorageConfiguration, readProjectStoreBinding, readProjectStoreJson, readStableProjectStoreFile,
  resolveProjectStoreAuthority, type LegacyShadowInventory, type ProjectStoreBinding } from './project-store-authority';

const LOCK = '.hadara/store/.cutover-lock';
const CONFIG = '.hadara/project.json';
const GUIDE = '.hadara/context/STORAGE.md';
const STORE_IGNORE = '# Private durable HADARA project storage; this directory is not cache.\n*\n';
const ORIGINAL_LIMIT = 256 * 1024 * 1024;
type Issue = { severity: 'error' | 'warning'; code: string; message: string };
export type FileBefore = { text: string; sha256: string; mode: number } | null;
export type BindingBefore = { base64: string; sha256: string; mode: number } | null;
type Phase = 'prepared' | 'originals-ready' | 'database-ready' | 'backup-ready' | 'configuration-ready' | 'committed' | 'rollback-pending' | 'rolled-back';
export interface WriterQualification { protocol: 1; nodeVersion: string; sqliteVersion: string; platform: string; entry: string; entryDigest: string }
export interface Transition {
  schemaVersion: 'hadara.project.store-transition.v1';
  operationId: string; kind: 'init' | 'migration' | 'restore'; phase: Phase; projectId: string; planHash: string;
  createdAt: string; targetPath: string; backupPath: string; beforeConfig: FileBefore; configText: string;
  beforeGuide: FileBefore; guideText: string; shadow: LegacyShadowInventory; qualification: WriterQualification;
  resumeQualification?: WriterQualification;
  originalsPath?: string; originalsDigest?: string; inventoryDigest?: string; originalManifest?: string;
  identity?: OperationalStoreIdentity; backupDigest?: string; initialCommitSequence?: number;
  restoreBackup?: string; restoreManifestDigest?: string; previousBinding?: BindingBefore;
  restoreVerified?: { manifestDigest: string; generationChanged: true };
  preservedBackup?: { path: string; digest: string; commitSequence: number };
  binding?: ProjectStoreBinding;
}
interface OriginalManifest {
  schemaVersion: 'hadara.cutover.originals.v1'; projectId: string; inventoryDigest: string; inventoryManifest: string;
  directories: string[]; shadow: LegacyShadowInventory;
  files: Array<Omit<SqliteImportSource, 'bytes'> & { byteLength: number; mode: number; object: string }>;
}
export interface ProjectStoreInitializationResult {
  committed: true; identity: OperationalStoreIdentity; binding: ProjectStoreBinding; createdPaths: string[];
  recoveryRequired: boolean; authorityAvailable: boolean; replayed: boolean; issues: Issue[];
}
export interface ProjectStoreCutoverReport {
  schemaVersion: 'hadara.store.cutover.v1'; command: 'store.migrate' | 'store.authority' | 'store.recover' | 'store.rollback' | 'store.cleanup-legacy';
  mode: 'plan' | 'execute' | 'inspect'; ok: boolean; authority: 'legacy-files' | 'project' | 'unavailable';
  activationChanged: boolean; domainWrites: boolean; readEffects: 'none' | 'sqlite-wal-coordination'; writes: string[];
  replayed?: boolean;
  projectId?: string; planHash?: string; operationId?: string; inventoryDigest?: string;
  counts?: { tasks: number; evidence: number; sourceFiles: number; sourceBytes: number; unresolved: number };
  writer?: WriterQualification; requiresStoppedWriters?: boolean; resolutionState?: 'complete' | 'needs-resolution';
  store?: OperationalStoreIdentity; bindingDigest?: string; workspaceId?: string; dbPath?: string;
  recovery?: { required: boolean; instruction: string; backupPath?: string; backupDigest?: string; originalsPath?: string; originalsDigest?: string };
  transition?: { operationId: string; kind: string; phase: string; planHash: string };
  lock?: { digest: string; active: boolean; sameEnvironment: boolean };
  gateLock?: ProjectStoreGateInspection;
  preservedBackup?: { path: string; digest: string; commitSequence: number };
  cleanup?: { paths: string[]; mode: 'git-index-only'; originalBytesPreserved: true };
  issues: Issue[];
}
export interface CutoverOptions { projectId?: string }
export interface CutoverExecuteOptions extends CutoverOptions { planHash: string; knownWritersStopped: boolean; lockDigest?: string; gateLockDigest?: string }
export interface CutoverHooks { afterPhase?: (phase: Phase) => void }

/** Zero-write migration plan binds the actual current inventory, static adoption and qualified implementation. */
export function planProjectStoreCutover(projectRoot: string, options: CutoverOptions = {}): ProjectStoreCutoverReport {
  const report = base('store.migrate', 'plan');
  try { const prepared = prepareMigration(projectRoot, options); return migrationReport(prepared.transition, prepared.input, 'plan'); }
  catch (error) { return failed(report, error); }
}

export function executeProjectStoreCutover(projectRoot: string, options: CutoverExecuteOptions, hooks: CutoverHooks = {}): ProjectStoreCutoverReport {
  const report = base('store.migrate', 'execute');
  try {
    requireStopped(options.knownWritersStopped);
    const prior = readTransition(projectRoot);
    if (prior && prior.planHash === options.planHash && prior.kind === 'migration' && prior.phase !== 'rolled-back') {
      return finishReport(prior, withTransitionLock(projectRoot, prior.operationId, () => completeTransition(projectRoot, prior, hooks), options.lockDigest, options.gateLockDigest), 'store.migrate');
    }
    const prepared = prepareMigration(projectRoot, options);
    if (prepared.transition.planHash !== options.planHash) fail('CUTOVER_PLAN_STALE', 'The reviewed inventory, configuration, writer or destination has changed. Review a new migration plan.');
    preparePrivateNamespaces(projectRoot, prepared.transition.backupPath);
    return withTransitionLock(projectRoot, prepared.transition.operationId, () => {
      assertLegacyProjectAuthority(projectRoot);
      if (captureLegacySources(projectRoot).inventoryDigest !== prepared.transition.inventoryDigest
        || captureLegacyShadowInventory(projectRoot).digest !== prepared.transition.shadow.digest) fail('CUTOVER_SOURCE_CHANGED', 'Legacy inputs changed before the transition lock was acquired.');
      ensureDestinationAbsent(projectRoot, PROJECT_STORE_PATH);
      saveTransition(projectRoot, prepared.transition); hooks.afterPhase?.('prepared');
      writeOriginalArchive(projectRoot, prepared.transition, prepared.capture);
      prepared.transition.phase = 'originals-ready'; saveTransition(projectRoot, prepared.transition); hooks.afterPhase?.('originals-ready');
      return finishReport(prepared.transition, completeTransition(projectRoot, prepared.transition, hooks), 'store.migrate', prepared.input);
    }, options.lockDigest, options.gateLockDigest);
  } catch (error) { return failed(report, error, projectRoot); }
}

/** Called only as Init's final journaled phase after static files/ignores have been applied and validated. */
export function initializeProjectStore(projectRoot: string, options: { projectId: string; operationId: string }): ProjectStoreInitializationResult {
  const config = readProjectStorageConfiguration(projectRoot);
  if (!config?.storage || config.projectId !== options.projectId) fail('STORE_BINDING_CONFLICT', 'Fresh store initialization requires the exact reviewed SQLite project declaration.');
  const prior = readTransition(projectRoot);
  if (prior) {
    if (prior.operationId !== options.operationId || prior.projectId !== options.projectId || prior.kind !== 'init' || prior.phase === 'rolled-back') fail('STORE_TRANSITION_CONFLICT', 'A different storage transition already owns this project.');
    return withTransitionLock(projectRoot, prior.operationId, () => completeTransition(projectRoot, prior));
  }
  if (readProjectStoreBinding(projectRoot, true)) fail('STORE_BINDING_CONFLICT', 'Fresh initialization cannot replace an existing binding.');
  const shadow = captureLegacyShadowInventory(projectRoot, 'capsule-paths');
  if (shadow.files.length || shadow.directories.length) fail('INIT_DB_LEGACY_INPUT_PRESENT', 'Fresh database initialization cannot bypass existing capsule files. Use an explicit migration plan.');
  const qualification = qualifyWriter(projectRoot);
  const beforeConfig = readBefore(projectRoot, CONFIG), beforeGuide = readBefore(projectRoot, GUIDE);
  const initialPlan = { kind: 'init' as const, projectId: options.projectId, operationId: options.operationId,
    beforeConfig, configText: beforeConfig!.text, beforeGuide, guideText: storageGuide(), shadow, qualification };
  const transition: Transition = {
    schemaVersion: 'hadara.project.store-transition.v1', operationId: options.operationId, kind: 'init', phase: 'prepared',
    projectId: options.projectId, planHash: computeProjectStoreTransitionPlanHash(initialPlan),
    createdAt: new Date().toISOString(), targetPath: PROJECT_STORE_PATH, backupPath: '.hadara/backups/initial',
    beforeConfig, configText: beforeConfig!.text, beforeGuide,
    guideText: storageGuide(), shadow, qualification
  };
  preparePrivateNamespaces(projectRoot, transition.backupPath);
  return withTransitionLock(projectRoot, transition.operationId, () => {
    ensureDestinationAbsent(projectRoot, PROJECT_STORE_PATH);
    saveTransition(projectRoot, transition);
    return completeTransition(projectRoot, transition);
  });
}

/** Init may roll static files back only while no active binding was ever published. */
export function rollbackInitializedProjectStore(projectRoot: string, options: { operationId: string }): void {
  const transition = readTransition(projectRoot);
  if (!transition) return;
  if (transition.operationId !== options.operationId || transition.kind !== 'init') fail('STORE_TRANSITION_CONFLICT', 'Another transition owns the retained initialization data.');
  if (readProjectStoreBinding(projectRoot, true) || transition.phase === 'committed') fail('STORE_ALREADY_COMMITTED', 'SQLite authority committed; its configuration must be preserved and recovery must finish the original operation.');
  fail('STORE_PREPARATION_RECOVERY_REQUIRED', 'The private initialization preparation and its journal were retained. Preserve the reviewed static files and resume the same operation; this is not a completed rollback.');
}

export function inspectProjectStoreAuthority(projectRoot: string): ProjectStoreCutoverReport {
  const report = base('store.authority', 'inspect');
  try {
    const transition = readTransition(projectRoot); if (transition) report.transition = transitionSummary(transition);
    const lock = inspectTransitionLock(projectRoot); if (lock) report.lock = lock;
    const gateLock = inspectProjectStoreGate(projectRoot); if (gateLock) report.gateLock = gateLock;
    const authority = resolveProjectStoreAuthority(projectRoot);
    report.authority = authority.backend === 'sqlite' ? 'project' : 'legacy-files';
    if (authority.backend === 'sqlite') {
      openAndClose(authority.ownerRoot, authority.ownerDbPath, authority.identity);
      report.readEffects = 'sqlite-wal-coordination'; report.store = authority.identity; report.projectId = authority.projectId;
      report.bindingDigest = authority.bindingDigest; report.workspaceId = authority.workspaceId; report.dbPath = authority.ownerDbPath;
    }
    report.ok = true;
  } catch (error) { failed(report, error, projectRoot); }
  return report;
}

/** A pending transition is resumed explicitly; complete backups restore into a new isolated instance. */
export function recoverProjectStore(projectRoot: string, options: {
  execute?: boolean; planHash?: string; knownWritersStopped?: boolean; lockDigest?: string; gateLockDigest?: string; backup?: string;
}, hooks: CutoverHooks = {}): ProjectStoreCutoverReport {
  const report = base('store.recover', options.execute ? 'execute' : 'plan');
  try {
    if (options.backup) {
      const prior = readTransition(projectRoot);
      if (options.execute && prior?.kind === 'restore' && prior.planHash === options.planHash && prior.restoreBackup === options.backup) {
        requireStopped(options.knownWritersStopped);
        return withTransitionLock(projectRoot, prior.operationId, () => finishReport(prior, completeTransition(projectRoot, prior, hooks), 'store.recover'), options.lockDigest, options.gateLockDigest);
      }
      return restoreProjectAuthority(projectRoot, options, hooks);
    }
    const transition = readTransition(projectRoot);
    if (!transition || transition.phase === 'rolled-back') fail('STORE_TRANSITION_MISSING', 'No resumable storage transition exists. Select a verified backup explicitly when recovering a missing or damaged store.');
    const review = transition.phase === 'committed' || transition.phase === 'rollback-pending'
      ? { planHash: transition.planHash, writer: transition.resumeQualification ?? transition.qualification }
      : reviewResumeWriter(projectRoot, transition);
    report.transition = transitionSummary(transition); report.planHash = review.planHash; report.projectId = transition.projectId; report.writer = review.writer;
    report.requiresStoppedWriters = true; report.lock = inspectTransitionLock(projectRoot); report.gateLock = inspectProjectStoreGate(projectRoot);
    if (!options.execute) { report.ok = true; return report; }
    requireStopped(options.knownWritersStopped);
    if (options.planHash !== review.planHash) fail('CUTOVER_PLAN_STALE', 'Select the exact retained transition and currently qualified writer plan before recovery.');
    if (transition.phase === 'rollback-pending') return continueRollback(projectRoot, transition, options.lockDigest, options.gateLockDigest);
    return withTransitionLock(projectRoot, transition.operationId, () => {
      if (transition.phase !== 'committed') {
        const current = reviewResumeWriter(projectRoot, transition);
        if (current.planHash !== options.planHash) fail('CUTOVER_PLAN_STALE', 'The qualified recovery writer changed after review.');
        transition.resumeQualification = current.writer; saveTransition(projectRoot, transition);
      }
      return finishReport(transition, completeTransition(projectRoot, transition, hooks), 'store.recover');
    }, options.lockDigest, options.gateLockDigest);
  } catch (error) { return failed(report, error, projectRoot); }
}

export function rollbackProjectStore(projectRoot: string, options: { execute?: boolean; planHash?: string; recoveryPoint?: string; knownWritersStopped?: boolean; lockDigest?: string; gateLockDigest?: string }): ProjectStoreCutoverReport {
  const report = base('store.rollback', options.execute ? 'execute' : 'plan');
  try {
    const authority = resolveProjectStoreAuthority(projectRoot, { forWrite: true });
    if (authority.backend !== 'sqlite' || authority.ownerRoot !== path.resolve(projectRoot)) fail('STORE_ROLLBACK_SOURCE_INVALID', 'Rollback must operate on the primary project authority.');
    const transition = readTransition(projectRoot);
    if (!transition || transition.kind !== 'migration' || !transition.originalsPath || transition.phase !== 'committed') fail('STORE_ROLLBACK_SOURCE_UNAVAILABLE', 'This authority has no pre-cutover file recovery point. Use store recover with an explicitly selected verified backup.');
    readOriginalArchive(projectRoot, transition);
    const current = inspectCurrent(projectRoot, authority.ownerDbPath, authority.projectId);
    const planHash = sha256(canonicalOperationalJson({ kind: 'rollback', binding: authority.bindingDigest,
      recoveryPoint: 'pre-cutover', sequence: current.commitSequence, shadow: transition.shadow.digest, inventory: transition.inventoryDigest }));
    report.authority = 'project'; report.projectId = authority.projectId; report.store = authority.identity; report.planHash = planHash;
    report.requiresStoppedWriters = true; report.readEffects = 'sqlite-wal-coordination';
    report.recovery = { required: false, instruction: 'Execution requires --recovery-point pre-cutover. A verified latest DB snapshot and all newer DB bytes are retained before original file authority is restored.', originalsPath: transition.originalsPath, originalsDigest: transition.originalsDigest };
    if (!options.execute) { report.ok = true; return report; }
    requireStopped(options.knownWritersStopped);
    if (options.planHash !== planHash || options.recoveryPoint !== 'pre-cutover') fail('ROLLBACK_RECOVERY_POINT_REQUIRED', 'Rollback requires the exact reviewed plan and explicit pre-cutover recovery point; a backend flag change is not rollback.');
    return withTransitionLock(projectRoot, transition.operationId, () => {
      const again = resolveProjectStoreAuthority(projectRoot, { forWrite: true });
      if (again.backend !== 'sqlite' || again.bindingDigest !== authority.bindingDigest || inspectCurrent(projectRoot, authority.ownerDbPath, authority.projectId).commitSequence !== current.commitSequence) fail('CUTOVER_PLAN_STALE', 'The active DB changed after rollback review.');
      const backupPath = `.hadara/backups/rollback-${planHash.slice(7, 27)}`;
      const saved = ensureBackup(projectRoot, authority.ownerDbPath, backupPath, authority.identity);
      transition.preservedBackup = { path: backupPath, digest: saved.manifestDigest, commitSequence: saved.manifest.snapshot.commitSequence };
      transition.previousBinding = readBindingBefore(projectRoot);
      transition.phase = 'rollback-pending'; saveTransition(projectRoot, transition);
      return completeRollback(projectRoot, transition);
    }, options.lockDigest, options.gateLockDigest);
  } catch (error) { return failed(report, error, projectRoot); }
}

/** Optional Git cleanup removes only reviewed index entries, retaining every physical original. */
export function cleanupLegacyTracking(projectRoot: string, options: { execute?: boolean; planHash?: string }): ProjectStoreCutoverReport {
  const report = base('store.cleanup-legacy', options.execute ? 'execute' : 'plan');
  try {
    const authority = resolveProjectStoreAuthority(projectRoot, { forWrite: true });
    if (authority.backend !== 'sqlite' || authority.ownerRoot !== path.resolve(projectRoot)) fail('CLEANUP_AUTHORITY_REQUIRED', 'Inspect the primary SQLite authority before selecting legacy Git cleanup.');
    openAndClose(authority.ownerRoot, authority.ownerDbPath, authority.identity);
    const binding = readProjectStoreBinding(projectRoot)!.value;
    const transition = readTransition(projectRoot);
    if (!transition?.originalsPath || transition.phase !== 'committed') fail('CLEANUP_ORIGINALS_REQUIRED', 'A verified original archive is required before removing legacy tracking.');
    readOriginalArchive(projectRoot, transition);
    const tracked = git(projectRoot, ['ls-files', '-z', '--', 'tasks', 'docs/TASK_BOARD.md']).split('\0').filter(Boolean).sort();
    const retained = new Set(binding.shadow.files.map(f => f.path));
    if (tracked.some(p => !retained.has(p))) fail('CLEANUP_UNARCHIVED_PATH', 'Some tracked capsule paths are not in the verified original inventory.');
    for (const file of tracked) {
      const index = gitBytes(projectRoot, ['show', `:${file}`]);
      const expected = binding.shadow.files.find(f => f.path === file)!;
      if (sha256(index) !== expected.sha256) fail('CLEANUP_INDEX_CHANGED', 'The Git index bytes differ from the retained originals, including possible Git normalization or staged changes. Index and physical originals were preserved.');
    }
    const planHash = sha256(canonicalOperationalJson({ bindingDigest: authority.bindingDigest, originals: transition.originalsDigest, tracked }));
    report.authority = 'project'; report.projectId = authority.projectId; report.planHash = planHash;
    report.cleanup = { paths: tracked, mode: 'git-index-only', originalBytesPreserved: true };
    if (options.execute) {
      if (options.planHash !== planHash) fail('CLEANUP_PLAN_STALE', 'Legacy Git tracking differs from the reviewed cleanup plan.');
      if (tracked.length) {
        const input = Buffer.from(tracked.join('\0') + '\0');
        const result = spawnSync('git', ['-c', `safe.directory=${projectRoot}`, 'update-index', '--force-remove', '-z', '--stdin'], { cwd: projectRoot, input, maxBuffer: 1024 * 1024, timeout: 30_000 });
        if (result.status !== 0 || result.error) fail('CLEANUP_GIT_FAILED', 'Git could not finish the reviewed index removal. Inspect the index; physical originals were not deleted.');
      }
      report.writes = ['git:index'];
    }
    report.ok = true; return report;
  } catch (error) { return failed(report, error, projectRoot); }
}

function prepareMigration(root: string, options: CutoverOptions): { transition: Transition; capture: LegacySourceCapture; input: SqliteLegacyImportInput } {
  assertLegacyProjectAuthority(root);
  const prior = readTransition(root); if (prior && prior.phase !== 'rolled-back') fail('STORE_TRANSITION_CONFLICT', 'Recover the existing transition before preparing another one.');
  const existing = readProjectStorageConfiguration(root);
  const projectId = options.projectId ?? existing?.projectId;
  if (!projectId) fail('STORE_PROJECT_ID_REQUIRED', 'Legacy static adoption requires an explicit --project-id.');
  if (existing && existing.projectId !== projectId) fail('STORE_PROJECT_MISMATCH', 'Migration cannot replace the existing permanent project identity.');
  const config = existing ? { ...existing, storage: { ...INIT_SQLITE_STORAGE } } : createLegacySqliteProjectConfig(root, projectId);
  assertInitProjectConfig(config);
  const capture = captureLegacySources(root); const input = projectLegacyImport(capture, projectId);
  const shadow = captureLegacyShadowInventory(root); const qualification = qualifyWriter(root);
  const beforeConfig = readBefore(root, CONFIG), beforeGuide = readBefore(root, GUIDE);
  if (beforeGuide && beforeGuide.text !== storageGuide()) fail('CUTOVER_GUIDE_CONFLICT', 'An existing storage guide is user-owned and differs from the proposed guide. Preserve and review it before migration.');
  const configText = canonicalOperationalJson(config) + '\n';
  const planHash = computeProjectStoreTransitionPlanHash({ kind: 'migration', projectId,
    inventoryDigest: capture.inventoryDigest, shadow, configText, beforeConfig, beforeGuide, guideText: storageGuide(), qualification });
  const suffix = planHash.slice(7, 27);
  ensureDestinationAbsent(root, PROJECT_STORE_PATH);
  return { capture, input, transition: { schemaVersion: 'hadara.project.store-transition.v1', kind: 'migration', phase: 'prepared',
    operationId: `cutover:${suffix}`, projectId, planHash, createdAt: new Date().toISOString(), targetPath: PROJECT_STORE_PATH,
    backupPath: `.hadara/backups/cutover-${suffix}`, originalsPath: `.hadara/backups/originals-${suffix}`,
    inventoryDigest: capture.inventoryDigest, originalManifest: capture.inventoryManifest, beforeConfig, configText,
    beforeGuide, guideText: storageGuide(), shadow, qualification } };
}

function completeTransition(root: string, transition: Transition, hooks: CutoverHooks = {}): ProjectStoreInitializationResult {
  let committed = false;
  let replayed = false;
  const result = (): ProjectStoreInitializationResult => ({ committed: true, identity: transition.identity!, binding: transition.binding!,
    createdPaths: replayed ? [] : [transition.targetPath, PROJECT_STORE_BINDING_PATH, `${transition.backupPath}/store.sqlite3`, `${transition.backupPath}/manifest.json`],
    recoveryRequired: false, authorityAvailable: true, replayed, issues: [] });
  try {
    let present: ReturnType<typeof readProjectStoreBinding>;
    try { present = readProjectStoreBinding(root, true); }
    catch (error) {
      if (transition.kind !== 'restore' || currentFileDigest(root, PROJECT_STORE_BINDING_PATH) !== transition.previousBinding?.sha256) throw error;
    }
    if (present && present.value.operationId === transition.operationId) {
      const expectedIdentity = transition.identity, expectedBinding = transition.binding;
      transition.binding = present.value; transition.identity = present.value.store; committed = true; replayed = true;
      if (!expectedIdentity || canonicalOperationalJson(expectedIdentity) !== canonicalOperationalJson(present.value.store)
        || expectedBinding && canonicalOperationalJson(expectedBinding) !== canonicalOperationalJson(present.value)
        || present.value.staticDigest !== projectStorageDeclarationDigest(JSON.parse(transition.configText.replace(/^\uFEFF/, '')))
        || present.value.rootIdentity !== projectRootIdentity(root)
        || canonicalOperationalJson(present.value.environment) !== canonicalOperationalJson(projectStoreEnvironment())
        || present.value.shadow.digest !== transition.shadow.digest) {
        fail('STORE_TRANSITION_CONFLICT', 'A different binding was published during the storage transition.');
      }
      if (captureLegacyShadowInventory(root, present.value.shadow.scope).digest !== present.value.shadow.digest) {
        fail('LEGACY_SHADOW_WRITE_DETECTED', 'Retained legacy files changed after authority committed; replay cannot certify them or silently adopt the new bytes.');
      }
      const config = readProjectStorageConfiguration(root);
      if (!config || projectStorageDeclarationDigest(config) !== present.value.staticDigest) fail('STORE_BINDING_CONFLICT', 'The committed binding and configuration disagree; preserve both for recovery.');
      openAndClose(root, present.value.dbPath, present.value.store);
      syncOperationalDirectory(path.join(root, '.hadara/store'));
      transition.phase = 'committed'; saveTransition(root, transition);
      return result();
    }
    if (present && (transition.kind !== 'restore' || present.digest !== transition.previousBinding?.sha256)) fail('STORE_TRANSITION_CONFLICT', 'Another binding occupies this project; it was not replaced.');
    if (transition.phase === 'committed') fail('STORE_BINDING_CONFLICT', 'The previously committed binding is missing. Select a verified recovery snapshot explicitly.');
    if (canonicalOperationalJson(qualifyWriter(root)) !== canonicalOperationalJson(transition.resumeQualification ?? transition.qualification)) {
      fail('STORE_WRITER_CHANGED', 'The executing writer differs from the retained reviewed transition. Inspect store recover and approve its current writer-bound plan before resuming publication.');
    }
    preparePrivateNamespaces(root, transition.backupPath);
    if (transition.kind === 'migration') {
      if (!transition.originalsDigest) {
        const capture = captureLegacySources(root);
        if (capture.inventoryDigest !== transition.inventoryDigest) fail('CUTOVER_SOURCE_CHANGED', 'Legacy source bytes changed before the retained transition could archive them.');
        writeOriginalArchive(root, transition, capture);
        transition.phase = 'originals-ready'; saveTransition(root, transition); hooks.afterPhase?.('originals-ready');
      }
      readOriginalArchive(root, transition);
    }
    if (!transition.identity || !fs.existsSync(path.join(root, transition.targetPath))) {
      ensureDestinationAbsent(root, transition.targetPath);
      const beforePublish = (identity: OperationalStoreIdentity, commitSequence = 0): void => {
        transition.identity = identity;
        transition.initialCommitSequence = commitSequence;
        saveTransition(root, transition);
      };
      if (transition.kind === 'restore') {
        const source = inspectOperationalBackupSnapshot(resolveOperationalBackupPath(root, transition.restoreBackup!), { expectedProjectId: transition.projectId });
        if (source.manifestDigest !== transition.restoreManifestDigest) fail('CUTOVER_PLAN_STALE', 'The retained recovery snapshot changed after review.');
        const restored = restoreOperationalBackupSnapshot(resolveOperationalBackupPath(root, transition.restoreBackup!), path.join(root, transition.targetPath),
          { expectedProjectId: transition.projectId, actorId: 'hadara:storage-recovery', workspaceId: `workspace:${crypto.randomUUID()}`,
            beforePublish: (identity, checkpoint) => beforePublish(identity, checkpoint.commitSequence) });
        transition.identity = restored.store;
      } else if (transition.kind === 'migration') transition.identity = createMigratedOperationalStore(path.join(root, transition.targetPath), projectLegacyImport(readOriginalArchive(root, transition), transition.projectId), { beforePublish });
      else transition.identity = createOperationalSqliteStore(path.join(root, transition.targetPath), { projectId: transition.projectId, schemaVersion: 4 }, { beforePublish });
      transition.initialCommitSequence = inspectCurrent(root, transition.targetPath, transition.projectId).commitSequence;
      transition.phase = 'database-ready'; saveTransition(root, transition); hooks.afterPhase?.('database-ready');
    } else {
      openAndClose(root, transition.targetPath, transition.identity);
      const observed = inspectCurrent(root, transition.targetPath, transition.projectId);
      if (observed.commitSequence !== transition.initialCommitSequence) fail('CUTOVER_STORE_CHANGED', 'The unpublished candidate changed before recovery could resume.');
    }
    const backup = ensureBackup(root, transition.targetPath, transition.backupPath, transition.identity);
    transition.backupDigest = backup.manifestDigest;
    if (backup.manifest.snapshot.commitSequence !== transition.initialCommitSequence) fail('CUTOVER_STORE_CHANGED', 'The prepared database was modified before activation.');
    // Exercise the complete restore owner before this candidate becomes the default authority.
    if (!transition.restoreVerified || transition.restoreVerified.manifestDigest !== backup.manifestDigest) {
      const probeRelative = `.hadara/store/.restore-check-${crypto.randomUUID()}.sqlite3`;
      assertPrivateOperationalPathIgnored(root, [probeRelative, `${probeRelative}-wal`, `${probeRelative}-shm`]);
      const probe = restoreOperationalBackupSnapshot(path.join(root, transition.backupPath), path.join(root, probeRelative),
        { expectedProjectId: transition.projectId, actorId: 'hadara:cutover-verifier', workspaceId: 'workspace:cutover-verifier' });
      if (!probe.complete || !probe.generationChanged) fail('CUTOVER_RESTORE_UNVERIFIED', 'The prepared recovery snapshot could not restore with fresh generation fencing.');
      removeVerifiedFile(path.join(root, probeRelative), probe.database.sha256, 256 * 1024 * 1024);
      transition.restoreVerified = { manifestDigest: backup.manifestDigest, generationChanged: true };
    }
    transition.phase = 'backup-ready'; saveTransition(root, transition); hooks.afterPhase?.('backup-ready');
    if (captureLegacyShadowInventory(root, transition.shadow.scope).digest !== transition.shadow.digest) fail('CUTOVER_SOURCE_CHANGED', 'Legacy capsule files changed after the migration snapshot. No new authority was activated.');
    if (transition.kind === 'migration' && currentFileDigest(root, CONFIG) === (transition.beforeConfig?.sha256 ?? null)) {
      if (captureLegacySources(root).inventoryDigest !== transition.inventoryDigest) fail('CUTOVER_SOURCE_CHANGED', 'The original legacy inventory changed before final cutover.');
    }
    replaceExpectedFile(root, CONFIG, transition.configText, transition.beforeConfig?.sha256 ?? null, 0o644, true);
    if (transition.kind === 'migration') replaceExpectedFile(root, GUIDE, transition.guideText, transition.beforeGuide?.sha256 ?? null, 0o644, true);
    transition.phase = 'configuration-ready'; saveTransition(root, transition); hooks.afterPhase?.('configuration-ready');
    if (currentFileDigest(root, CONFIG) !== sha256(transition.configText)
      || captureLegacyShadowInventory(root, transition.shadow.scope).digest !== transition.shadow.digest) fail('CUTOVER_SOURCE_CHANGED', 'Authority inputs changed at final binding publication. The candidate remains recoverable but inactive.');
    if (transition.kind === 'migration') assertFinalMigrationInventory(root, transition);
    const config = JSON.parse(transition.configText.replace(/^\uFEFF/, '')) as InitProjectConfigV1; assertInitProjectConfig(config);
    const binding: ProjectStoreBinding = { schemaVersion: 'hadara.project.store-binding.v1', protocol: 1,
      operationId: transition.operationId, staticDigest: projectStorageDeclarationDigest(config), dbPath: transition.targetPath, store: transition.identity,
      workspaceId: `workspace:${crypto.randomUUID()}`, rootIdentity: projectRootIdentity(root), environment: projectStoreEnvironment(),
      activatedAt: new Date().toISOString(), initialCommitSequence: transition.initialCommitSequence!, shadow: transition.shadow,
      recovery: { backupPath: transition.backupPath, backupDigest: transition.backupDigest,
        ...(transition.originalsPath ? { originalsPath: transition.originalsPath, originalsDigest: transition.originalsDigest } : {}) } };
    transition.binding = binding;
    replaceExpectedFile(root, PROJECT_STORE_BINDING_PATH, canonicalOperationalJson(binding) + '\n', transition.previousBinding?.sha256 ?? null, 0o600, false, () => { committed = true; });
    transition.phase = 'committed'; saveTransition(root, transition); hooks.afterPhase?.('committed');
    return result();
  } catch (error) {
    if (committed) {
      let authorityAvailable = false;
      try {
        const authority = resolveProjectStoreAuthority(root);
        if (authority.backend === 'sqlite') {
          openAndClose(authority.ownerRoot, authority.ownerDbPath, authority.identity);
          authorityAvailable = true;
        }
      } catch { /* Retain the committed observation with an unavailable authority. */ }
      return { ...result(), authorityAvailable, recoveryRequired: true, issues: [issue(error, 'STORE_COMMITTED_RECOVERY_REQUIRED')] };
    }
    throw error;
  }
}

function restoreProjectAuthority(root: string, options: { execute?: boolean; planHash?: string; knownWritersStopped?: boolean; lockDigest?: string; gateLockDigest?: string; backup?: string }, hooks: CutoverHooks): ProjectStoreCutoverReport {
  const report = base('store.recover', options.execute ? 'execute' : 'plan');
  const config = readProjectStorageConfiguration(root);
  if (!config?.storage) fail('STORE_DECLARATION_REQUIRED', 'Backup recovery requires the tracked SQLite project declaration.');
  const sourcePath = resolveOperationalBackupPath(root, options.backup!);
  const source = inspectOperationalBackupSnapshot(sourcePath, { expectedProjectId: config.projectId });
  const previousBinding = readBindingBefore(root);
  let retainedBinding: ProjectStoreBinding | undefined;
  try { retainedBinding = readProjectStoreBinding(root, true)?.value; }
  catch (error) { if (!['STORE_BINDING_INVALID', 'STORE_VERSION_UNSUPPORTED'].includes(errorCode(error))) throw error; }
  const priorTransition = readTransition(root);
  const scope = retainedBinding?.shadow.scope ?? priorTransition?.shadow.scope
    ?? (config.documentRegistry === 'legacy' ? 'legacy-namespace' : 'capsule-paths');
  const shadow = captureLegacyShadowInventory(root, scope); const qualification = qualifyWriter(root);
  if (retainedBinding && shadow.digest !== retainedBinding.shadow.digest) fail('LEGACY_SHADOW_WRITE_DETECTED', 'Retained legacy capsule files differ from the active binding. Preserve and reconcile those changes before selecting recovery.');
  const beforeConfig = readBefore(root, CONFIG), beforeGuide = readBefore(root, GUIDE);
  const configText = beforeConfig!.text;
  const planHash = computeProjectStoreTransitionPlanHash({ kind: 'restore', projectId: config.projectId, configText,
    beforeConfig, beforeGuide, guideText: storageGuide(), restoreBackup: options.backup, restoreManifestDigest: source.manifestDigest,
    previousBinding, shadow, qualification });
  report.projectId = config.projectId; report.planHash = planHash; report.requiresStoppedWriters = true;
  report.recovery = { required: false, instruction: 'Restore the selected verified snapshot into a new instance and bind its new generation. Previous database files and bindings are retained.', backupPath: options.backup, backupDigest: source.manifestDigest };
  if (!options.execute) { report.ok = true; return report; }
  requireStopped(options.knownWritersStopped);
  if (options.planHash !== planHash) fail('CUTOVER_PLAN_STALE', 'The selected recovery input, binding or retained files differ from the reviewed plan.');
  const suffix = planHash.slice(7, 27);
  const transition: Transition = { schemaVersion: 'hadara.project.store-transition.v1', kind: 'restore', phase: 'prepared',
    operationId: `restore:${suffix}`, projectId: config.projectId, planHash, createdAt: new Date().toISOString(),
    targetPath: `.hadara/store/instances/recovery-${suffix}.sqlite3`, backupPath: `.hadara/backups/recovered-${suffix}`,
    beforeConfig, configText, beforeGuide,
    guideText: storageGuide(), shadow, qualification, restoreBackup: options.backup, restoreManifestDigest: source.manifestDigest, previousBinding };
  preparePrivateNamespaces(root, transition.backupPath);
  fs.mkdirSync(path.join(root, '.hadara/store/instances'), { recursive: true, mode: 0o700 });
  return withTransitionLock(root, transition.operationId, () => {
    const prior = readTransition(root);
    if (prior && !['committed', 'rolled-back'].includes(prior.phase)) fail('STORE_TRANSITION_PENDING', 'Recover the existing interrupted transition before starting another restore.');
    if (previousBinding) {
      replaceExpectedFile(root, `.hadara/store/retired-binding-${suffix}.json`, Buffer.from(previousBinding.base64, 'base64'), null, 0o600, true);
      try {
        const binding = readProjectStoreBinding(root)!.value;
        const saved = ensureBackup(root, binding.dbPath, `.hadara/backups/before-recovery-${suffix}`, binding.store);
        transition.preservedBackup = { path: `.hadara/backups/before-recovery-${suffix}`, digest: saved.manifestDigest, commitSequence: saved.manifest.snapshot.commitSequence };
      } catch (error) {
        // Missing/corrupt source bytes remain untouched; only a verified input may replace authority.
        if (!['STORE_MISSING', 'STORE_CORRUPT', 'STORE_BINDING_INVALID', 'STORE_VERSION_UNSUPPORTED', 'STORE_TRANSFER_INVALID', 'STORE_LEGACY_HISTORY_INVALID'].includes(errorCode(error))) throw error;
      }
    }
    saveTransition(root, transition);
    return finishReport(transition, completeTransition(root, transition, hooks), 'store.recover');
  }, options.lockDigest, options.gateLockDigest);
}

function continueRollback(root: string, transition: Transition, lockDigest?: string, gateLockDigest?: string): ProjectStoreCutoverReport {
  return withTransitionLock(root, transition.operationId, () => completeRollback(root, transition), lockDigest, gateLockDigest);
}
function completeRollback(root: string, transition: Transition): ProjectStoreCutoverReport {
  if (!transition.preservedBackup || !transition.previousBinding) fail('ROLLBACK_BACKUP_REQUIRED', 'The retained rollback journal lacks its verified current-state backup and binding.');
  const previousStore = (JSON.parse(Buffer.from(transition.previousBinding.base64, 'base64').toString('utf8')) as ProjectStoreBinding).store;
  const preserved = inspectOperationalBackupSnapshot(path.join(root, transition.preservedBackup.path), {
    expectedProjectId: transition.projectId, expectedStoreId: previousStore.storeId, expectedGeneration: previousStore.generation
  });
  if (preserved.manifestDigest !== transition.preservedBackup.digest
    || preserved.manifest.snapshot.commitSequence !== transition.preservedBackup.commitSequence) {
    fail('ROLLBACK_BACKUP_CHANGED', 'The latest-state rollback backup no longer matches the exact retained digest and commit sequence. No authority metadata was reverted.');
  }
  readOriginalArchive(root, transition);
  if (captureLegacyShadowInventory(root, transition.shadow.scope).digest !== transition.shadow.digest) fail('LEGACY_SHADOW_WRITE_DETECTED', 'Legacy files changed after rollback review. Preserve and reconcile those files explicitly.');
  const report: ProjectStoreCutoverReport = { ...base('store.rollback', 'execute'), ok: true, authority: 'legacy-files', activationChanged: true,
    projectId: transition.projectId, operationId: transition.operationId, preservedBackup: transition.preservedBackup,
    writes: [CONFIG, GUIDE, PROJECT_STORE_BINDING_PATH],
    recovery: { required: false, instruction: 'Original file authority was restored from the explicitly selected pre-cutover point. Newer DB data remains in its verified snapshot and original database files.', backupPath: transition.preservedBackup.path, backupDigest: transition.preservedBackup.digest } };
  let changed = false;
  try {
    restoreBefore(root, CONFIG, transition.beforeConfig, sha256(transition.configText), () => { changed = true; });
    changed = true;
    restoreBefore(root, GUIDE, transition.beforeGuide, sha256(transition.guideText));
    replaceExpectedFile(root, `.hadara/store/retired-binding-${transition.planHash.slice(7, 27)}.json`, Buffer.from(transition.previousBinding.base64, 'base64'), null, 0o600, true);
    removeIfExpected(root, PROJECT_STORE_BINDING_PATH, transition.previousBinding.sha256);
    transition.phase = 'rolled-back'; saveTransition(root, transition);
    report.transition = transitionSummary(transition);
    return report;
  } catch (error) {
    if (!changed) throw error;
    return { ...report, ok: false, authority: 'unavailable', transition: transitionSummary(transition),
      issues: [issue(error, 'STORE_ROLLBACK_RECOVERY_REQUIRED')],
      recovery: { ...report.recovery!, required: true, instruction: 'Rollback changed authority metadata and retained the latest verified DB backup. Normal work remains blocked until explicit recovery completes the retained rollback journal.' } };
  }
}

function ensureBackup(root: string, dbPath: string, backupPath: string, identity: OperationalStoreIdentity) {
  prepareBackupDirectory(root, backupPath);
  const absolute = path.join(root, backupPath);
  if (!fs.existsSync(absolute)) {
    try { createOperationalBackupSnapshot(path.join(root, dbPath), absolute, { expectedProjectId: identity.projectId, expectedStoreId: identity.storeId, expectedGeneration: identity.generation }); }
    catch (error) { if (!(error instanceof OperationalRecoveryPublicationError)) throw error; syncOperationalDirectory(absolute); }
  }
  const inspected = inspectOperationalBackupSnapshot(absolute, { expectedProjectId: identity.projectId, expectedStoreId: identity.storeId, expectedGeneration: identity.generation });
  syncOperationalDirectory(absolute); syncOperationalDirectory(path.dirname(absolute));
  return inspected;
}
function openAndClose(root: string, dbPath: string, identity: OperationalStoreIdentity): void {
  const store = openOperationalSqliteStore(path.join(root, dbPath), { expectedProjectId: identity.projectId, expectedStoreId: identity.storeId, expectedGeneration: identity.generation, readOnly: true });
  store.close();
}
function inspectCurrent(root: string, dbPath: string, projectId: string) {
  const store = openOperationalSqliteStore(path.join(root, dbPath), { expectedProjectId: projectId, readOnly: true });
  try { return store.inspect({ limit: 1 }); } finally { store.close(); }
}

function writeOriginalArchive(root: string, transition: Transition, capture: LegacySourceCapture): void {
  const relative = transition.originalsPath!; prepareBackupDirectory(root, relative);
  const directory = path.join(root, relative); safe(directory);
  fs.mkdirSync(path.join(directory, 'objects'), { recursive: true, mode: 0o700 });
  const files: OriginalManifest['files'] = capture.sources.map(source => {
    const base = source.owner === 'project' ? root : capture.privateRoot;
    const mode = fs.lstatSync(path.join(base, source.path)).mode & 0o777;
    return { sourceKey: source.sourceKey, owner: source.owner, path: source.path, kind: source.kind, sha256: source.sha256,
      byteLength: source.bytes.length, mode, object: `objects/${source.sha256.slice(7)}` };
  });
  const privatePaths = [...new Set([`${relative}/manifest.json`, ...files.map(f => `${relative}/${f.object}`)])];
  for (let offset = 0; offset < privatePaths.length; offset += 100) {
    assertPrivateOperationalPathIgnored(root, privatePaths.slice(offset, offset + 100));
  }
  for (let i = 0; i < files.length; i++) writeImmutable(path.join(directory, files[i].object), capture.sources[i].bytes);
  const manifest: OriginalManifest = { schemaVersion: 'hadara.cutover.originals.v1', projectId: transition.projectId,
    inventoryDigest: capture.inventoryDigest, inventoryManifest: capture.inventoryManifest, directories: capture.directories, shadow: transition.shadow, files };
  const text = canonicalOperationalJson(manifest) + '\n';
  syncOperationalDirectory(path.join(directory, 'objects'));
  writeImmutable(path.join(directory, 'manifest.json'), Buffer.from(text));
  syncOperationalDirectory(directory); syncOperationalDirectory(path.dirname(directory));
  transition.originalsDigest = sha256(text);
}
function readOriginalArchive(root: string, transition: Transition): LegacySourceCapture {
  if (!transition.originalsPath || !transition.originalsDigest) fail('CUTOVER_ORIGINALS_MISSING', 'The transition has no complete recoverable original archive.');
  const meta = readProjectStoreJson(root, `${transition.originalsPath}/manifest.json`, false)!;
  if (meta.digest !== transition.originalsDigest) fail('CUTOVER_ORIGINALS_CORRUPT', 'The original archive manifest differs from the retained transition.');
  const m = meta.value as OriginalManifest;
  if (m.schemaVersion !== 'hadara.cutover.originals.v1' || m.projectId !== transition.projectId || m.inventoryDigest !== transition.inventoryDigest
    || sha256(m.inventoryManifest) !== m.inventoryDigest || !Array.isArray(m.files) || m.files.length > 100_000
    || !Array.isArray(m.directories) || m.directories.length > 100_000 || m.shadow.digest !== transition.shadow.digest) fail('CUTOVER_ORIGINALS_CORRUPT', 'The original archive has invalid ownership or inventory.');
  let total = 0;
  const sources = m.files.map(file => {
    if (!isSafeRelativePath(file.path) || !['project', 'private-store'].includes(file.owner) || file.sourceKey !== `${file.owner}:${file.path}`
      || !/^sha256:[a-f0-9]{64}$/.test(file.sha256) || file.object !== `objects/${file.sha256.slice(7)}`
      || !Number.isSafeInteger(file.byteLength) || file.byteLength < 0 || file.byteLength > 32 * 1024 * 1024
      || (total += file.byteLength) > ORIGINAL_LIMIT) fail('CUTOVER_ORIGINALS_CORRUPT', 'An archived source reference is invalid or exceeds its bounds.');
    const bytes = readStableProjectStoreFile(path.join(root, transition.originalsPath!, file.object), 32 * 1024 * 1024);
    if (bytes.length !== file.byteLength || sha256(bytes) !== file.sha256) fail('CUTOVER_ORIGINALS_CORRUPT', 'Archived source bytes differ from their immutable inventory.');
    const { byteLength: _length, mode: _mode, object: _object, ...source } = file;
    return { ...source, bytes };
  });
  return { sources, directories: m.directories, inventoryDigest: m.inventoryDigest, inventoryManifest: m.inventoryManifest,
    privateRoot: resolveHadaraPaths({ projectRoot: root }).portableRoot };
}

function assertFinalMigrationInventory(root: string, transition: Transition): void {
  const original = readOriginalArchive(root, transition);
  const current = captureLegacySources(root);
  const originalInventory = JSON.parse(original.inventoryManifest) as { privateOwner: string };
  const currentInventory = JSON.parse(current.inventoryManifest) as { privateOwner: string };
  const expected = new Map(original.sources.filter(file => file.sourceKey !== `project:${CONFIG}`).map(file => [file.sourceKey, file.sha256]));
  expected.set(`project:${CONFIG}`, sha256(transition.configText));
  if (currentInventory.privateOwner !== originalInventory.privateOwner
    || canonicalOperationalJson(current.directories) !== canonicalOperationalJson(original.directories)
    || current.sources.length !== expected.size || current.sources.some(file => expected.get(file.sourceKey) !== file.sha256)) {
    fail('CUTOVER_SOURCE_CHANGED', 'Legacy or selected private source bytes changed at final binding publication. Review their delta before recovery.');
  }
}

function preparePrivateNamespaces(root: string, backup: string): void {
  const directory = path.join(root, '.hadara/store'); safe(directory); fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const ignore = path.join(directory, '.gitignore');
  if (!fs.existsSync(ignore)) writeImmutable(ignore, Buffer.from(STORE_IGNORE));
  // Existing S5 attachment policies are compatible only when the actual private paths are excluded.
  assertPrivateOperationalPathIgnored(root, [PROJECT_STORE_BINDING_PATH, PROJECT_STORE_PATH, `${PROJECT_STORE_PATH}-wal`, `${PROJECT_STORE_PATH}-shm`, PROJECT_STORE_TRANSITION_PATH, `${LOCK}/owner.json`]);
  prepareBackupDirectory(root, backup);
  syncOperationalDirectory(directory);
}
function saveTransition(root: string, transition: Transition): void {
  const previous = currentFileDigest(root, PROJECT_STORE_TRANSITION_PATH);
  replaceExpectedFile(root, PROJECT_STORE_TRANSITION_PATH, canonicalOperationalJson(transition) + '\n', previous, 0o600, false);
}
function readTransition(root: string): Transition | undefined {
  const raw = readProjectStoreJson(root, PROJECT_STORE_TRANSITION_PATH, true); if (!raw) return undefined;
  assertProjectStoreTransition(raw.value);
  const t = raw.value;
  if (raw.text !== canonicalOperationalJson(t) + '\n') fail('STORE_TRANSITION_INVALID', 'The retained transition journal is not in its complete canonical representation.');
  return t;
}
function withTransitionLock<T>(root: string, operationId: string, callback: () => T, expectedLockDigest?: string, expectedGateLockDigest?: string): T {
  const directory = path.join(root, LOCK); safe(directory);
  if (fs.existsSync(directory)) {
    const lock = inspectTransitionLock(root)!;
    if (!expectedLockDigest || lock.digest !== expectedLockDigest || lock.active || !lock.sameEnvironment) fail('STORE_TRANSITION_LOCKED', 'The transition lock is active or was not explicitly reviewed. Inspect store authority and use its exact inactive lock digest for recovery.');
    const names = fs.readdirSync(directory); if (names.length !== 1 || names[0] !== 'owner.json') fail('STORE_TRANSITION_LOCKED', 'The lock contains unexpected data and was preserved.');
    fs.unlinkSync(path.join(directory, 'owner.json')); fs.rmdirSync(directory);
  }
  fs.mkdirSync(directory, { mode: 0o700 });
  const owner = canonicalOperationalJson({ schemaVersion: 'hadara.cutover.lock.v1', operationId, pid: process.pid, environment: projectStoreEnvironment(), nonce: crypto.randomUUID() }) + '\n';
  const filename = path.join(directory, 'owner.json'); writeImmutable(filename, Buffer.from(owner));
  let result: T;
  try {
    try { result = withProjectStoreGate(root, { operationId, expectedLockDigest: expectedGateLockDigest }, callback); }
    catch (error) {
      if (!(error instanceof ProjectStoreGateReleaseError)) throw error;
      result = retainedResult(error.result as T, error);
    }
  }
  catch (error) {
    try {
      if (fs.existsSync(filename) && sha256(readStableProjectStoreFile(filename, 32 * 1024)) === sha256(owner)) { fs.unlinkSync(filename); fs.rmdirSync(directory); syncOperationalDirectory(path.dirname(directory)); }
    } catch { /* Keep the original operation failure; any retained lock requires explicit recovery. */ }
    throw error;
  }
  try {
    if (fs.existsSync(filename) && sha256(readStableProjectStoreFile(filename, 32 * 1024)) === sha256(owner)) {
      fs.unlinkSync(filename); fs.rmdirSync(directory); syncOperationalDirectory(path.dirname(directory));
    }
  } catch (error) {
    return retainedResult(result, error);
  }
  return result;
}
function retainedResult<T>(result: T, error: unknown): T {
  if (result && typeof result === 'object') {
    if ('committed' in result && result.committed === true) {
      const actual = result as unknown as ProjectStoreInitializationResult;
      return { ...actual, recoveryRequired: true, issues: [...actual.issues, issue(error, 'STORE_COMMITTED_RECOVERY_REQUIRED')] } as T;
    }
    if ('activationChanged' in result) {
      const actual = result as unknown as ProjectStoreCutoverReport;
      return { ...actual, ok: false, issues: [...actual.issues, issue(error, 'STORE_COMMITTED_RECOVERY_REQUIRED')],
        recovery: { ...actual.recovery, required: true, instruction: 'The protected authority operation completed. Preserve its reported outcome and explicitly inspect recovery to finish lock cleanup.' } } as T;
    }
  }
  throw error;
}
function inspectTransitionLock(root: string): ProjectStoreCutoverReport['lock'] {
  const filename = `${LOCK}/owner.json`; const input = readProjectStoreJson(root, filename, true, 32 * 1024);
  if (!input) {
    if (fs.existsSync(path.join(root, LOCK))) fail('STORE_TRANSITION_LOCKED', 'An incomplete lock directory requires deliberate inspection; it cannot be automatically removed.');
    return undefined;
  }
  const owner = input.value as { pid: number; environment: unknown };
  const sameEnvironment = canonicalOperationalJson(owner.environment) === canonicalOperationalJson(projectStoreEnvironment());
  let active = true;
  if (sameEnvironment && Number.isSafeInteger(owner.pid) && owner.pid > 0) {
    try { process.kill(owner.pid, 0); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') active = false; }
  }
  return { digest: input.digest, active, sameEnvironment };
}

function qualifyWriter(root: string): WriterQualification {
  const driver = sqliteDriver({ operational: true }); const db = new driver.DatabaseSync(':memory:');
  let version: string; try { version = sqliteVersion(db); } finally { db.close(); }
  if (projectStoreEnvironment().wsl) fail('STORE_RUNTIME_UNQUALIFIED', 'Default SQLite activation under WSL requires separate execution qualification; native Linux observations cannot establish that gate.');
  const compiled = path.resolve(__dirname, '../cli/main.js');
  const source = path.resolve(__dirname, '../cli/main.ts');
  const entry = fs.existsSync(compiled) ? compiled : __filename.endsWith('.ts') && fs.existsSync(source) ? source : undefined;
  if (!entry) fail('STORE_WRITER_UNQUALIFIED', 'The actual runtime CLI entry cannot be inspected; rebuild or select a qualified installation before activation.');
  const bytes = readStableProjectStoreFile(entry, 4 * 1024 * 1024);
  const relative = path.relative(path.resolve(root), entry).split(path.sep).join('/');
  return { protocol: 1, nodeVersion: process.version, sqliteVersion: version, platform: process.platform,
    entry: relative.startsWith('../') || path.isAbsolute(relative) ? 'installed-cli-entry' : relative, entryDigest: sha256(bytes) };
}
function reviewResumeWriter(root: string, transition: Transition): { planHash: string; writer: WriterQualification } {
  const writer = qualifyWriter(root);
  const selected = transition.resumeQualification ?? transition.qualification;
  return { writer, planHash: canonicalOperationalJson(writer) === canonicalOperationalJson(selected) ? transition.planHash
    : sha256(canonicalOperationalJson({ transitionPlan: transition.planHash, retainedWriter: selected, currentWriter: writer })) };
}
function readBefore(root: string, relative: string): FileBefore {
  const absolute = path.join(root, relative); safe(absolute);
  if (!fs.existsSync(absolute)) return null;
  const bytes = readStableProjectStoreFile(absolute, 32 * 1024 * 1024);
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  return { text, sha256: sha256(bytes), mode: fs.lstatSync(absolute).mode & 0o777 };
}
function readBindingBefore(root: string): BindingBefore {
  const absolute = path.join(root, PROJECT_STORE_BINDING_PATH); safe(absolute);
  if (!fs.existsSync(absolute)) return null;
  const bytes = readStableProjectStoreFile(absolute, 32 * 1024 * 1024);
  return { base64: bytes.toString('base64'), sha256: sha256(bytes), mode: fs.lstatSync(absolute).mode & 0o777 };
}
function currentFileDigest(root: string, relative: string): string | null {
  const absolute = path.join(root, relative); safe(absolute);
  return fs.existsSync(absolute) ? sha256(readStableProjectStoreFile(absolute, 32 * 1024 * 1024)) : null;
}
function replaceExpectedFile(root: string, relative: string, text: string | Buffer, before: string | null, mode: number, allowSame: boolean, onPublished?: () => void): void {
  if (!isSafeRelativePath(relative)) fail('STORE_PATH_UNSAFE', 'A transition path must remain project-relative.');
  const absolute = path.join(root, relative); safe(absolute);
  const current = currentFileDigest(root, relative), after = sha256(text);
  if (allowSame && current === after) { syncOperationalDirectory(path.dirname(absolute)); return; }
  if (current !== before) fail('CUTOVER_FILE_CONFLICT', 'A transition-owned metadata file changed; its current bytes were preserved.');
  fs.mkdirSync(path.dirname(absolute), { recursive: true, mode: 0o700 }); safe(absolute);
  const temporary = path.join(path.dirname(absolute), `.${path.basename(absolute)}-${crypto.randomUUID()}.tmp`);
  if (relative.startsWith('.hadara/store/') || relative.startsWith('.hadara/backups/')) assertPrivateOperationalPathIgnored(root, [relative, path.relative(root, temporary).split(path.sep).join('/')]);
  try {
    const fd = fs.openSync(temporary, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), mode);
    try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    if (currentFileDigest(root, relative) !== before) fail('CUTOVER_FILE_CONFLICT', 'Metadata changed immediately before publication.');
    if (before === null) fs.linkSync(temporary, absolute); else fs.renameSync(temporary, absolute);
    onPublished?.(); syncOperationalDirectory(path.dirname(absolute));
  } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}
function restoreBefore(root: string, relative: string, before: FileBefore, expected: string, onPublished?: () => void): void {
  if (before) replaceExpectedFile(root, relative, before.text, expected, before.mode, true, onPublished);
  else removeIfExpected(root, relative, expected, onPublished);
}
function removeIfExpected(root: string, relative: string, expected: string, onPublished?: () => void): void {
  const current = currentFileDigest(root, relative); if (current === null) return;
  if (current !== expected) fail('CUTOVER_FILE_CONFLICT', 'A metadata path differs from the transaction-owned bytes and was retained.');
  fs.unlinkSync(path.join(root, relative)); onPublished?.(); syncOperationalDirectory(path.dirname(path.join(root, relative)));
}
function writeImmutable(filename: string, bytes: Uint8Array): void {
  safe(filename);
  if (fs.existsSync(filename)) {
    if (sha256(readStableProjectStoreFile(filename, ORIGINAL_LIMIT)) !== sha256(bytes)) fail('CUTOVER_ARCHIVE_CONFLICT', 'An existing retained artifact contains different bytes and was not replaced.');
    return;
  }
  const descriptor = fs.openSync(filename, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), 0o600);
  try { fs.writeFileSync(descriptor, bytes); fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
}
function removeVerifiedFile(filename: string, expected: string, limit: number): void {
  if (sha256(readStableProjectStoreFile(filename, limit)) !== expected) fail('CUTOVER_PROBE_CHANGED', 'The verification copy changed and was retained for inspection.');
  fs.unlinkSync(filename); syncOperationalDirectory(path.dirname(filename));
}
function ensureDestinationAbsent(root: string, relative: string): void {
  safe(path.join(root, relative));
  if (['', '-wal', '-shm', '-journal'].some(suffix => fs.existsSync(path.join(root, relative + suffix)))) fail('STORE_TARGET_EXISTS', 'The destination or a SQLite sidecar already exists. Recovery never overwrites it implicitly.');
}
function safe(absolute: string): void { try { assertNoSymlinkComponents(absolute); } catch { fail('STORE_PATH_UNSAFE', 'Transition paths cannot traverse symbolic links.'); } }
function requireStopped(value: boolean | undefined): void { if (value !== true) fail('LEGACY_WRITERS_STOP_CONFIRMATION_REQUIRED', 'Execution requires --known-writers-stopped. Already-published binaries can ignore new markers; stop known writers before changing authority.'); }
function gitBytes(root: string, args: string[]): Buffer {
  const result = spawnSync('git', ['-c', `safe.directory=${root}`, ...args], { cwd: root, timeout: 30_000, maxBuffer: 32 * 1024 * 1024 });
  if (result.error || result.status !== 0) fail('CLEANUP_GIT_UNAVAILABLE', 'Git inventory could not be inspected reliably. No index cleanup was authorized.');
  return result.stdout;
}
function git(root: string, args: string[]): string { return gitBytes(root, args).toString('utf8'); }
function storageGuide(): string {
  return '# SQLite project authority\n\nThis project uses a qualified HADARA storage protocol 1 writer. Check `hadara version --json` and its actual `cliEntry` before agent work; published older binaries may ignore this declaration.\n\nUse `hadara task status --json`, then logical capsule references and ordinary task/evidence/validation commands. Retained `tasks/` and Board files are historical originals, not current authoring targets. Use explicit task edit/apply-edit or typed updates; render/export documents only when needed.\n\nMissing stores and conflicting bindings require explicit `hadara store authority --json` inspection and reviewed recovery or attachment. Reads never migrate or choose legacy fallback. Stop known older writers before transitions; later shadow writes are detected and never auto-imported.\n\nThe ignored project DB, binding, original archive and recovery snapshots are durable private data. Git clone carries static configuration, not those records. Preserve verified private backups separately. Native Windows directory synchronization is limited; WSL and shared network/live mixed-environment DB use remain unqualified.\n';
}
function base(command: ProjectStoreCutoverReport['command'], mode: ProjectStoreCutoverReport['mode']): ProjectStoreCutoverReport {
  return { schemaVersion: 'hadara.store.cutover.v1', command, mode, ok: false, authority: 'unavailable', activationChanged: false,
    domainWrites: false, readEffects: 'none', writes: [], issues: [] };
}
function migrationReport(t: Transition, input: SqliteLegacyImportInput, mode: 'plan' | 'execute'): ProjectStoreCutoverReport {
  return { ...base('store.migrate', mode), ok: true, authority: 'legacy-files', projectId: t.projectId, operationId: t.operationId,
    planHash: t.planHash, inventoryDigest: t.inventoryDigest, writer: t.qualification, requiresStoppedWriters: true,
    resolutionState: input.unresolved.length ? 'needs-resolution' : 'complete',
    counts: { tasks: input.capsules.length, evidence: input.evidence.length, sourceFiles: input.sources.length,
      sourceBytes: input.sources.reduce((sum, file) => sum + file.bytes.length, 0), unresolved: input.unresolved.length },
    recovery: { required: false, instruction: 'Execution preserves original bytes and verifies a new-path restore before publishing the binding.', backupPath: t.backupPath, originalsPath: t.originalsPath },
    issues: input.unresolved.length ? [{ severity: 'warning', code: 'LEGACY_HISTORY_NEEDS_RESOLUTION', message: 'Historical incomplete conditions are preserved; adoption and current close require explicit resolution and new applicable evidence.' }] : [] };
}
function finishReport(t: Transition, r: ProjectStoreInitializationResult, command: ProjectStoreCutoverReport['command'], input?: SqliteLegacyImportInput): ProjectStoreCutoverReport {
  return { ...(input ? migrationReport(t, input, 'execute') : base(command, 'execute')), command, ok: !r.recoveryRequired,
    authority: r.authorityAvailable ? 'project' : 'unavailable', activationChanged: !r.replayed, domainWrites: !r.replayed, replayed: r.replayed,
    readEffects: 'sqlite-wal-coordination', projectId: t.projectId,
    operationId: t.operationId, planHash: t.planHash, store: r.identity, workspaceId: r.binding.workspaceId, dbPath: r.binding.dbPath,
    bindingDigest: sha256(canonicalOperationalJson(r.binding) + '\n'), writes: r.createdPaths, writer: t.resumeQualification ?? t.qualification,
    transition: transitionSummary(t), preservedBackup: t.preservedBackup,
    recovery: { required: r.recoveryRequired, instruction: r.recoveryRequired ? 'The binding committed. Preserve configuration and retry this exact transition to complete synchronization; do not revert only a flag.' : 'The selected authority is active and its initial recovery snapshot was restored and verified.',
      backupPath: t.backupPath, backupDigest: t.backupDigest, originalsPath: t.originalsPath, originalsDigest: t.originalsDigest }, issues: r.issues };
}
function transitionSummary(t: Transition): NonNullable<ProjectStoreCutoverReport['transition']> { return { operationId: t.operationId, kind: t.kind, phase: t.phase, planHash: t.planHash }; }
function errorCode(error: unknown): string { return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : 'STORE_CUTOVER_FAILED'; }
function issue(error: unknown, fallback = 'STORE_CUTOVER_FAILED'): Issue { return { severity: 'error', code: errorCode(error) === 'STORE_CUTOVER_FAILED' ? fallback : errorCode(error),
  message: error instanceof Error && errorCode(error) !== 'STORE_CUTOVER_FAILED' ? redactSecrets(error.message).slice(0, 2048) : 'The storage transition did not finish. Retained data and its journal are available for explicit recovery.' }; }
function failed(report: ProjectStoreCutoverReport, error: unknown, root?: string): ProjectStoreCutoverReport {
  report.ok = false; report.issues.push(issue(error));
  if (root) {
    try { const transition = readTransition(root); if (transition) {
      report.transition = transitionSummary(transition); report.planHash = transition.planHash;
      if (!['committed', 'rolled-back'].includes(transition.phase)) report.recovery = { required: true, instruction: 'The incomplete authority preparation and journal were retained. Inspect and explicitly resume this transition; normal work stays blocked.', backupPath: transition.backupPath, backupDigest: transition.backupDigest, originalsPath: transition.originalsPath, originalsDigest: transition.originalsDigest };
    } } catch { /* Preserve the original failure. */ }
    try { report.lock = inspectTransitionLock(root); } catch { /* The original diagnosis remains authoritative. */ }
    try { report.gateLock = inspectProjectStoreGate(root); } catch { /* Preserve the operation diagnosis. */ }
  }
  return report;
}
function fail(code: string, message: string): never { throw new OperationalInputError(code, message); }
