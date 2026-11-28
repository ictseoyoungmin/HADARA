import { createPublicEvidenceArtifactPolicyReport } from '../evidence/evidence';
import { redactSecrets } from '../core/redaction';
import { isValidationSubjectSnapshot, VALIDATION_OPERATIONAL_SOURCE_POLICY, type ValidationSubjectSnapshot } from '../evidence/validation-attempt';
import { assertOperationalContent } from './operational-policy';
import { OperationalStoreError } from './sqlite-operational-runtime';
import { OPERATIONAL_ATTACHMENT_LIMITS, type OperationalAssertedEvidenceInput, type OperationalInlineAttachment, type OperationalMutationCommand, type OperationalMutationContext } from './sqlite-operational-types';
import { sha256 } from './sqlite-runtime';

export interface PreparedInlineObject {
  bytes: Buffer;
  sha256: string;
  byteLength: number;
  visibility: 'public' | 'private';
  artifactType: OperationalInlineAttachment['artifactType'];
}

export function assertMutationContext(value: unknown): asserts value is OperationalMutationContext {
  if (!object(value)) throw new OperationalStoreError('MUTATION_CONTEXT_INVALID', 'Mutation identity and request context are required.');
  if (['fencingEpoch', 'leaseId', 'lease', 'leaseToken'].some((key) => key in value)) throw new OperationalStoreError('CAPABILITY_UNAVAILABLE', 'Workspace leases and fencing are not implemented by the S3 development store.');
  if (!only(value, ['projectId', 'storeId', 'storeGeneration', 'actorId', 'workspaceId', 'runId', 'operationId', 'requestKey'])
    || !['projectId', 'storeId', 'storeGeneration', 'actorId', 'workspaceId', 'operationId', 'requestKey'].every((key) => identityText(value[key]))
    || (value.runId !== undefined && !identityText(value.runId))) throw new OperationalStoreError('MUTATION_CONTEXT_INVALID', 'Explicit project, store, generation, actor, workspace, operation and request identities are required.');
}

export function assertMutationCommand(value: unknown): asserts value is OperationalMutationCommand {
  if (!object(value) || typeof value.kind !== 'string') throw new OperationalStoreError('STORE_COMMAND_INVALID', 'A typed operational command is required.');
  const keys: Record<string, string[]> = {
    'capsule.create': ['kind', 'alias', 'content'],
    'capsule.adopt-legacy': ['kind', 'taskId', 'expectedRevision', 'content'],
    'capsule.resolve-legacy': ['kind', 'taskId', 'expectedRevision', 'referenceIds', 'reason', 'evidenceRefs'],
    'capsule.update': ['kind', 'taskId', 'expectedRevision', 'content'],
    'capsule.handoff': ['kind', 'taskId', 'expectedRevision', 'items'],
    'capsule.transition': ['kind', 'taskId', 'expectedRevision', 'status', 'reason'],
    'capsule.reopen': ['kind', 'taskId', 'expectedRevision', 'reason'],
    'evidence.append': ['kind', 'taskId', 'evidence'],
    'capsule.close': ['kind', 'taskId', 'expectedRevision'],
    'validation.interrupt': ['kind', 'taskId', 'attemptId', 'reason']
  };
  const allowed = keys[value.kind];
  if (!allowed || !only(value, allowed)) throw new OperationalStoreError('STORE_COMMAND_INVALID', 'The command includes unsupported or machine-owned fields.');
  if (value.kind !== 'capsule.create' && !identityText(value.taskId)) throw new OperationalStoreError('STORE_COMMAND_INVALID', 'The command requires an existing task identity or alias.');
  if (allowed.includes('expectedRevision')) assertExpectedRevision(value.expectedRevision);
  if (allowed.includes('reason') && !boundedText(value.reason, true)) throw new OperationalStoreError('STORE_COMMAND_INVALID', 'The transition requires a bounded explicit reason.');
  if (value.kind === 'capsule.create' || value.kind === 'capsule.update' || value.kind === 'capsule.adopt-legacy') assertOperationalContent(value.content);
  if (value.kind === 'capsule.resolve-legacy' && (!Array.isArray(value.referenceIds) || !value.referenceIds.length || !references(value.referenceIds)
    || !Array.isArray(value.evidenceRefs) || !value.evidenceRefs.length || !references(value.evidenceRefs))) throw new OperationalStoreError('STORE_COMMAND_INVALID', 'Legacy resolution requires explicit unresolved identities and current evidence references.');
  if (value.kind === 'capsule.create' && value.alias !== undefined && (typeof value.alias !== 'string' || !/^T-\d{4}$/.test(value.alias))) throw new OperationalStoreError('TASK_ALIAS_INVALID', 'Task aliases use the T-0000 form.');
  if (value.kind === 'capsule.transition' && !['Draft', 'In Progress', 'Blocked'].includes(String(value.status))) throw new OperationalStoreError('LIFECYCLE_TRANSITION_INVALID', 'Completion is owned by guarded close; this transition only selects Draft, In Progress or Blocked.');
  if (value.kind === 'capsule.handoff' && !Array.isArray(value.items)) throw new OperationalStoreError('STORE_COMMAND_INVALID', 'Handoff replacement requires typed items.');
  if (value.kind === 'validation.interrupt' && !identityText(value.attemptId)) throw new OperationalStoreError('STORE_COMMAND_INVALID', 'Interruption requires an existing execution intent.');
  if (value.kind === 'evidence.append') assertAssertedEvidence(value.evidence);
}

export function assertExpectedRevision(value: unknown): asserts value is number {
  if (value === undefined) throw new OperationalStoreError('EXPECTED_REVISION_REQUIRED', 'This command requires expectedRevision.');
  if (!Number.isSafeInteger(value) || Number(value) <= 0) throw new OperationalStoreError('EXPECTED_REVISION_INVALID', 'expectedRevision must be a positive integer.');
}

export function assertAssertedEvidence(value: unknown): asserts value is OperationalAssertedEvidenceInput {
  if (!object(value) || !only(value, ['category', 'outcome', 'visibility', 'summary', 'checkId', 'resolves', 'supersedes', 'attachments'])
    || !['validation', 'implementation', 'release', 'security', 'policy', 'operation', 'decision', 'handoff', 'audit', 'note', 'observation'].includes(String(value.category))
    || !['passed', 'failed', 'blocked', 'unknown', 'recorded', 'not-applicable'].includes(String(value.outcome))
    || !['public', 'private'].includes(String(value.visibility)) || !boundedText(value.summary, true)
    || (value.checkId !== undefined && !identityText(value.checkId)) || !references(value.resolves) || !references(value.supersedes)) {
    throw new OperationalStoreError('STORE_EVIDENCE_INVALID', 'Generic evidence is an asserted record; execution metadata, IDs, digests, times and availability are recorder-owned.');
  }
  prepareInlineObjects(value.attachments as OperationalInlineAttachment[] | undefined);
}

export function prepareInlineObjects(value?: OperationalInlineAttachment[]): PreparedInlineObject[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > OPERATIONAL_ATTACHMENT_LIMITS.objects) throw new OperationalStoreError('ARTIFACT_LIMIT_EXCEEDED', 'The bounded inline attachment count was exceeded.');
  let total = 0;
  return value.map((attachment) => {
    if (!object(attachment) || !only(attachment, ['text', 'visibility', 'artifactType']) || typeof attachment.text !== 'string'
      || !['public', 'private'].includes(attachment.visibility) || !['test-log', 'command-log', 'diff-summary', 'screenshot', 'note', 'unknown'].includes(attachment.artifactType)) throw new OperationalStoreError('ARTIFACT_INPUT_INVALID', 'S3 attachments accept bounded UTF-8 text with explicit reference visibility and type.');
    const bytes = Buffer.from(attachment.text, 'utf8');
    if (bytes.toString('utf8') !== attachment.text || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(attachment.text)) throw new OperationalStoreError('ARTIFACT_TEXT_REQUIRED', 'Binary and control-byte attachments require the later external-object capability.');
    total += bytes.byteLength;
    if (bytes.byteLength > OPERATIONAL_ATTACHMENT_LIMITS.objectBytes || total > OPERATIONAL_ATTACHMENT_LIMITS.requestBytes) throw new OperationalStoreError('ARTIFACT_LIMIT_EXCEEDED', 'An inline object or combined attachment payload exceeds the S3 byte limit.');
    if (attachment.visibility === 'public' && !createPublicEvidenceArtifactPolicyReport(attachment.text).ok) throw new OperationalStoreError('PUBLIC_ARTIFACT_SECRET_DETECTED', 'Public attachment text contains secret-like material. Provide sanitized text or select a private reference.');
    return { bytes, sha256: sha256(bytes), byteLength: bytes.byteLength, visibility: attachment.visibility, artifactType: attachment.artifactType };
  });
}

export function requireOperationalSubject(value: unknown): ValidationSubjectSnapshot {
  if (!isValidationSubjectSnapshot(value) || value.policy !== VALIDATION_OPERATIONAL_SOURCE_POLICY) throw new OperationalStoreError('VALIDATION_SOURCE_REQUIRED', 'A service-captured operational source observation is required; it cannot be supplied by mutation JSON.');
  return value;
}

export function identityText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 512 && Array.from(value).length <= 256
    && Buffer.from(value, 'utf8').toString('utf8') === value && value.trim() === value
    && !/[\u0000-\u001f\u007f]/.test(value) && redactSecrets(value) === value;
}
export function boundedText(value: unknown, required = false): value is string { return typeof value === 'string' && (!required || value.trim().length > 0) && Buffer.byteLength(value) <= 65_536 && !value.includes('\0'); }
export function object(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
export function only(value: Record<string, unknown>, keys: string[]): boolean { return Object.keys(value).every((key) => keys.includes(key)); }
function references(value: unknown): boolean { return value === undefined || (Array.isArray(value) && value.length <= 1000 && value.every(identityText) && new Set(value).size === value.length); }
