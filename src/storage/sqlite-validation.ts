import { isEvidenceRecordingReceipt, isValidationAttemptMetadata } from '../evidence/validation-attempt';
import { TASK_STATUS_TOKENS } from '../services/controlled-vocabulary';
import type { AcceptanceStatus } from '../task/acceptance';
import type { TaskHandoffContinuationDisposition } from '../task/handoff-continuation';
import type { CapsuleEvidence, CapsuleSnapshot, CapsuleSummary } from './capsule-domain';
import { SQLITE_STAGING_LIMITS, type SqliteImportArtifactRef } from './sqlite-import-types';
import { sha256 } from './sqlite-runtime';

const acceptanceStatuses: Record<AcceptanceStatus, true> = {
  Met: true, 'Not Met': true, 'In Progress': true, Pending: true, TBD: true,
  Deferred: true, Blocked: true, Partial: true, 'Not Applicable': true,
  Superseded: true, 'Follow-up Created': true, 'Accepted Risk': true, Unknown: true
};
const artifactTypes = ['test-log', 'command-log', 'diff-summary', 'screenshot', 'note', 'unknown'];
const handoffDispositions: Record<TaskHandoffContinuationDisposition, true> = { actionable: true, 'waiting-for-operator': true, blocked: true, terminal: true, unresolved: true };

export function isCapsuleLifecycle(value: unknown): value is CapsuleSummary['lifecycle'] {
  return object(value) && only(value, ['owner', 'recordedStatus', 'rawStatus']) && value.owner === 'lifecycle-writer'
    && (value.recordedStatus === null || TASK_STATUS_TOKENS.some((status) => status === value.recordedStatus)) && typeof value.rawStatus === 'string';
}

/** Validate the persisted typed projection; arbitrary legacy bytes belong only in import_sources. */
export function isCapsuleAuthored(value: unknown): value is CapsuleSnapshot['authored'] {
  const markdown = ['goalMarkdown', 'scopeMarkdown', 'planMarkdown', 'risksMarkdown', 'acceptanceMarkdown', 'validationMarkdown', 'handoffMarkdown'];
  if (!object(value) || !only(value, [...markdown, 'acceptance', 'validation', 'handoff']) || !strings(value, markdown)
    || !Array.isArray(value.acceptance) || !Array.isArray(value.validation) || !Array.isArray(value.handoff)) return false;
  const acceptance = value.acceptance.every((row: unknown) => object(row)
    && only(row, ['id', 'criterion', 'origin', 'required', 'deferrable', 'status', 'rawStatus', 'evidenceRefs', 'decisionRefs', 'riskRefs', 'followUpRefs'])
    && strings(row, ['id', 'criterion', 'rawStatus']) && typeof row.status === 'string' && Object.hasOwn(acceptanceStatuses, row.status)
    && ['original', 'planned', 'discovered', 'reviewer-feedback', 'generated', 'migration'].includes(String(row.origin))
    && typeof row.required === 'boolean' && typeof row.deferrable === 'boolean'
    && ['evidenceRefs', 'decisionRefs', 'riskRefs', 'followUpRefs'].every((key) => stringArray(row[key])));
  const validation = value.validation.every((row: unknown) => object(row)
    && only(row, ['label', 'command', 'gate', 'rawGate', 'rawStatus', 'evidenceText', 'cells'])
    && strings(row, ['label', 'rawGate', 'rawStatus', 'evidenceText']) && optionalString(row.command)
    && (row.gate === null || typeof row.gate === 'boolean') && stringCells(row.cells));
  const handoff = value.handoff.every((row: unknown) => object(row)
    && only(row, ['phase', 'step', 'reason', 'requiredReading', 'rawDisposition', 'rawCreateTask', 'normalized', 'legacyFallback', 'cells'])
    && ['pre-close', 'post-close'].includes(String(row.phase))
    && strings(row, ['step', 'reason', 'requiredReading', 'rawDisposition', 'rawCreateTask'])
    && typeof row.legacyFallback === 'boolean' && stringCells(row.cells)
    && (row.normalized === null || (object(row.normalized) && only(row.normalized, ['disposition', 'createTaskAllowed'])
      && typeof row.normalized.disposition === 'string' && Object.hasOwn(handoffDispositions, row.normalized.disposition)
      && typeof row.normalized.createTaskAllowed === 'boolean')));
  return acceptance && validation && handoff;
}

export function validArtifactObservation(artifact: SqliteImportArtifactRef, source?: { sha256: string; byteLength: number }): boolean {
  if (artifact.sourceKey !== undefined && (!source || source.sha256 !== artifact.observedSha256 || source.byteLength !== artifact.observedByteLength)) return false;
  if (['verified', 'present-unverified'].includes(artifact.availability) && !source) return false;
  return artifact.availability !== 'verified' || (source !== undefined && artifact.expectedSha256 === source.sha256 && artifact.expectedByteLength === source.byteLength);
}

export interface InventorySourceBinding { sourceKey: string; kind: string; sha256: string; byteLength: number }

export function validInventoryManifest(text: unknown, digest: string, parser: string, sources: InventorySourceBinding[]): boolean {
  if (typeof text !== 'string' || Buffer.byteLength(text) > SQLITE_STAGING_LIMITS.fileBytes || sha256(text) !== digest) return false;
  let manifest: unknown;
  try { manifest = JSON.parse(text); } catch { return false; }
  if (!object(manifest) || !only(manifest, ['schemaVersion', 'parser', 'privateOwner', 'privateScope', 'directories', 'files'])
    || manifest.schemaVersion !== 'hadara.legacy-source-inventory.v1' || manifest.parser !== parser
    || typeof manifest.privateOwner !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(manifest.privateOwner)
    || manifest.privateScope !== 'explicit-identity-bound-references-only' || !stringArray(manifest.directories)
    || !Array.isArray(manifest.files) || manifest.files.length !== sources.length) return false;
  const directories = manifest.directories as string[];
  if (directories.length > SQLITE_STAGING_LIMITS.directories || new Set(directories).size !== directories.length) return false;
  const byKey = new Map(sources.map((source) => [source.sourceKey, source]));
  for (const file of manifest.files) {
    if (!object(file) || !only(file, ['sourceKey', 'kind', 'sha256', 'byteLength']) || typeof file.sourceKey !== 'string') return false;
    const source = byKey.get(file.sourceKey);
    if (!source || source.kind !== file.kind || source.sha256 !== file.sha256 || source.byteLength !== file.byteLength) return false;
    byKey.delete(file.sourceKey);
  }
  return byKey.size === 0;
}

export function isCapsuleEvidenceProjection(value: unknown): value is CapsuleEvidence {
  if (!object(value) || !only(value, ['schemaVersion', 'persistedSchemaVersion', 'id', 'idSource', 'idStability', 'fingerprint', 'time', 'taskId', 'category', 'artifactType', 'outcome', 'visibility', 'summary', 'artifacts', 'issues', 'tags', 'recording', 'validation'])
    || value.schemaVersion !== 'hadara.evidence.normalized.v1' || !['hadara.evidence.v1', 'hadara.evidence.v2'].includes(String(value.persistedSchemaVersion))
    || !strings(value, ['id', 'fingerprint', 'time', 'taskId', 'summary'])
    || !['persisted', 'content-fingerprint', 'line-fallback'].includes(String(value.idSource))
    || !['durable', 'stable-unless-edited', 'unstable-on-reorder'].includes(String(value.idStability))
    || !['validation', 'implementation', 'release', 'security', 'policy', 'operation', 'decision', 'handoff', 'audit', 'note', 'observation'].includes(String(value.category))
    || !artifactTypes.includes(String(value.artifactType))
    || !['passed', 'failed', 'blocked', 'unknown', 'recorded', 'not-applicable'].includes(String(value.outcome))
    || !['public', 'private'].includes(String(value.visibility)) || !stringArray(value.tags)
    || !Array.isArray(value.issues) || !Array.isArray(value.artifacts)
    || (value.recording !== undefined && !isEvidenceRecordingReceipt(value.recording))
    || (value.validation !== undefined && !isValidationAttemptMetadata(value.validation))) return false;
  return value.issues.every((issue: unknown) => object(issue) && only(issue, ['severity', 'code', 'message'])
    && strings(issue, ['code', 'message']) && ['error', 'warning', 'info'].includes(String(issue.severity)))
    && value.artifacts.every((artifact: unknown) => object(artifact)
      && only(artifact, ['reference', 'visibility', 'artifactType', 'sha256', 'byteLength', 'availability'])
      && typeof artifact.reference === 'string' && ['public', 'private'].includes(String(artifact.visibility))
      && artifactTypes.includes(String(artifact.artifactType)) && optionalString(artifact.sha256)
      && (artifact.byteLength === undefined || (Number.isSafeInteger(artifact.byteLength) && Number(artifact.byteLength) >= 0))
      && ['unchecked', 'present-unverified', 'missing', 'withheld', 'verified', 'corrupt'].includes(String(artifact.availability)));
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function only(value: Record<string, unknown>, keys: string[]): boolean { return Object.keys(value).every((key) => keys.includes(key)); }
function strings(value: Record<string, unknown>, keys: string[]): boolean { return keys.every((key) => typeof value[key] === 'string'); }
function optionalString(value: unknown): boolean { return value === undefined || typeof value === 'string'; }
function stringArray(value: unknown): boolean { return Array.isArray(value) && value.every((item: unknown) => typeof item === 'string'); }
function stringCells(value: unknown): boolean { return object(value) && Object.values(value).every((item) => typeof item === 'string'); }
