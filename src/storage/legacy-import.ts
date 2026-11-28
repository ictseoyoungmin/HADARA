import fs from 'node:fs';
import path from 'node:path';
import { redactSecrets } from '../core/redaction';
import { captureLegacySources, digest, LEGACY_IMPORT_PARSER_VERSION, LegacyImportError, resolveLegacyImportTarget } from './legacy-import-capture';
import { projectLegacyImport } from './legacy-import-project';
import { SqliteStoreError } from './sqlite-runtime';
import { openSqliteCapsuleReader } from './sqlite-reader';
import { importPayloadDigest, SqliteStorePublishedError, writeStagedLegacyImport } from './sqlite-store';
import type { SqliteImportCounts, SqliteImportReceipt, SqliteLegacyImportInput } from './sqlite-import-types';

export { LegacyImportError } from './legacy-import-capture';

export interface LegacyImportOptions { projectId: string; dbPath: string }
export interface LegacyImportIssue { severity: 'warning' | 'error'; code: string; count?: number; message: string }
export interface LegacyImportCounts extends SqliteImportCounts {
  validEvidence: number;
  invalidEvidence: number;
  legacyV1: number;
  legacyV2: number;
  privateEvidence: number;
  privateSourcesUnresolved: number;
  missingArtifacts: number;
  corruptArtifacts: number;
}
export interface LegacyImportReport {
  schemaVersion: 'hadara.store.import_legacy.v1';
  command: 'store.import-legacy';
  mode: 'plan' | 'execute';
  ok: boolean;
  authority: 'legacy-files';
  stagedOnly: true;
  restoreQualified: false;
  writes: string[];
  reused?: boolean;
  projectId: string;
  dbPath: string;
  parserVersion: string;
  planHash?: string;
  inventoryDigest?: string;
  counts?: LegacyImportCounts;
  resolutionState?: 'complete' | 'needs-resolution';
  targetState?: 'absent' | 'exists';
  receipt?: SqliteImportReceipt;
  issues: LegacyImportIssue[];
}

/** A plan captures source bytes in memory and has no filesystem mutations. */
export function planLegacyImport(projectRoot: string, options: LegacyImportOptions): LegacyImportReport {
  try {
    const prepared = prepare(projectRoot, options);
    validateExistingTarget(prepared);
    return report(options, 'plan', prepared);
  } catch (error) { return failed(options, 'plan', error); }
}

/** The reviewed plan binds all source bytes and the explicit destination. */
export function executeLegacyImport(projectRoot: string, options: LegacyImportOptions & { planHash: string }): LegacyImportReport {
  try {
    const prepared = prepare(projectRoot, options);
    if (options.planHash !== prepared.planHash) throw new LegacyImportError('IMPORT_PLAN_STALE', 'The reviewed plan no longer matches the legacy source inventory or selected destination.');
    validateExistingTarget(prepared);
    let published = false;
    const receipt = writeStagedLegacyImport(prepared.target, prepared.input, {
      onPublished: () => { published = true; },
      beforePublish: () => {
        const current = captureLegacySources(projectRoot);
        if (current.inventoryDigest !== prepared.input.inventoryDigest) throw new LegacyImportError('IMPORT_SOURCE_CHANGED', 'Legacy sources changed before staging publication. Review a new import plan.');
        // Recheck configuration as well as byte identity before publication.
        projectLegacyImport(current, options.projectId);
      }
    });
    return { ...report(options, 'execute', prepared), receipt, writes: published ? [options.dbPath] : [], reused: !published };
  } catch (error) { return failed(options, 'execute', error); }
}

interface PreparedImport { target: string; targetState: 'absent' | 'exists'; planHash: string; input: SqliteLegacyImportInput }

function prepare(projectRoot: string, options: LegacyImportOptions): PreparedImport {
  if (redactSecrets(options.projectId) !== options.projectId || redactSecrets(options.dbPath) !== options.dbPath) {
    throw new LegacyImportError('IMPORT_INPUT_SECRET_REJECTED', 'Project identity and staging destination must not contain secret-like text.');
  }
  const target = resolveLegacyImportTarget(projectRoot, options.dbPath);
  const captured = captureLegacySources(projectRoot);
  if (captured.sources.some((source) => source.owner === 'project' && path.resolve(projectRoot, source.path) === target)) {
    throw new LegacyImportError('IMPORT_TARGET_OVERLAPS_SOURCE', 'The staging destination is already a captured source.');
  }
  const input = projectLegacyImport(captured, options.projectId);
  const planHash = digest(JSON.stringify({ schemaVersion: 'hadara.legacy-import-plan.v1', parserVersion: input.parserVersion, projectId: input.projectId, dbPath: options.dbPath, inventoryDigest: input.inventoryDigest }));
  return { target, targetState: fs.existsSync(target) ? 'exists' : 'absent', planHash, input };
}

function validateExistingTarget(prepared: PreparedImport): void {
  const { target, input } = prepared;
  if (fs.existsSync(target)) {
    const reader = openSqliteCapsuleReader(target, { expectedProjectId: input.projectId });
    try {
      const receipt = reader.receipt();
      if (receipt.importId !== input.importId || receipt.inventoryDigest !== input.inventoryDigest || receipt.parserVersion !== input.parserVersion || receipt.payloadDigest !== importPayloadDigest(input)) {
        throw new LegacyImportError('IMPORT_TARGET_CONFLICT', 'The staging destination holds a different import. Select a new destination.');
      }
    } finally { reader.close(); }
  }
}

function report(options: LegacyImportOptions, mode: LegacyImportReport['mode'], prepared: PreparedImport): LegacyImportReport {
  const { input } = prepared;
  const valid = input.evidence.filter((record) => record.projection !== null);
  const counts: LegacyImportCounts = {
    tasks: input.capsules.length,
    revisions: input.capsules.length,
    evidence: input.evidence.length,
    sources: input.sources.length,
    sourceBytes: input.sources.reduce((sum, source) => sum + source.bytes.byteLength, 0),
    artifactReferences: input.artifactRefs.length,
    evidenceRelations: input.relations?.length ?? 0,
    unresolvedReferences: input.unresolved.length,
    validEvidence: valid.length,
    invalidEvidence: input.evidence.length - valid.length,
    legacyV1: valid.filter((record) => record.projection?.persistedSchemaVersion === 'hadara.evidence.v1').length,
    legacyV2: valid.filter((record) => record.projection?.persistedSchemaVersion === 'hadara.evidence.v2').length,
    privateEvidence: valid.filter((record) => record.projection?.visibility === 'private').length,
    privateSourcesUnresolved: input.unresolved.filter((ref) => ref.reason.startsWith('PRIVATE_')).length,
    missingArtifacts: input.artifactRefs.filter((ref) => ref.availability === 'missing').length,
    corruptArtifacts: input.artifactRefs.filter((ref) => ref.availability === 'corrupt').length
  };
  const grouped = new Map<string, number>();
  for (const item of input.unresolved) grouped.set(item.reason, (grouped.get(item.reason) ?? 0) + 1);
  return {
    schemaVersion: 'hadara.store.import_legacy.v1', command: 'store.import-legacy', mode, ok: true,
    authority: 'legacy-files', stagedOnly: true, restoreQualified: false, writes: [],
    projectId: options.projectId, dbPath: options.dbPath, parserVersion: input.parserVersion,
    planHash: prepared.planHash, inventoryDigest: input.inventoryDigest, targetState: prepared.targetState, counts,
    resolutionState: input.unresolved.length ? 'needs-resolution' : 'complete',
    issues: [...grouped].sort(([a], [b]) => a.localeCompare(b)).map(([code, count]) => ({ severity: 'warning', code, count, message: 'Preserved as an explicit unresolved legacy import condition.' }))
  };
}

function failed(options: LegacyImportOptions, mode: LegacyImportReport['mode'], error: unknown): LegacyImportReport {
  const known = error instanceof LegacyImportError || error instanceof SqliteStoreError;
  const published = error instanceof SqliteStorePublishedError;
  return {
    schemaVersion: 'hadara.store.import_legacy.v1', command: 'store.import-legacy', mode, ok: false,
    authority: 'legacy-files', stagedOnly: true, restoreQualified: false, writes: published ? [redactSecrets(options.dbPath)] : [],
    ...(published ? { reused: false, receipt: error.receipt } : {}),
    projectId: redactSecrets(options.projectId), dbPath: redactSecrets(options.dbPath), parserVersion: LEGACY_IMPORT_PARSER_VERSION,
    issues: [{ severity: published ? 'warning' : 'error', code: known ? error.code : 'IMPORT_SOURCE_CAPTURE_FAILED', message: known ? error.message : 'Legacy import could not capture or preserve the selected source inventory.' }]
  };
}
