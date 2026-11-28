import path from 'node:path';
import {
  type EvidenceAppendResult,
  EvidenceAppendLockError,
  EvidenceArtifactPolicyError,
  EvidenceIdempotencyArtifactConflictError,
  EvidenceRecordingPayloadConflictError,
  EvidenceRecordingAttachmentUnsupportedError,
  EvidenceValidationMetadataError,
  EvidenceRecord,
  EvidenceResultOutcomeMismatchError,
  EvidenceTaskDirectoryError,
  toPublicEvidenceRecord,
  PublicEvidenceRecord
} from '../evidence/evidence';
import { PrivateEvidenceStorageError } from '../evidence/private-manifest';
import { listTaskCapsules } from '../task/task-capsule';
import { WorkspaceFileError } from '../core/workspace';
import { createLegacyFileStore } from '../storage/legacy-file-store';

export interface EvidenceCollectInput {
  taskId: string;
  kind: EvidenceRecord['kind'];
  path?: string;
  summary: string;
  result: EvidenceRecord['result'];
  visibility: NonNullable<EvidenceRecord['visibility']>;
  category?: EvidenceRecord['category'];
  outcome?: EvidenceRecord['outcome'];
  tags?: string[];
  idempotencyKey?: string;
}

export interface EvidenceCollectReport {
  schemaVersion: 'hadara.evidence.collect.v1';
  command: 'evidence.collect';
  ok: boolean;
  taskId: string;
  evidence?: PublicEvidenceRecord & {
    markdownPath: string;
    markdownAppended: boolean;
    jsonlAppended: boolean;
    existing: boolean;
    appendLock: EvidenceAppendResult['appendLock'];
  };
  issues: Array<{
    severity: 'error' | 'warning';
    code: string;
    message: string;
  }>;
}

export function createEvidenceCollectReport(projectRoot: string, input: EvidenceCollectInput): EvidenceCollectReport {
  const task = listTaskCapsules(projectRoot).find((item) => item.id === input.taskId);
  if (!task) {
    return {
      schemaVersion: 'hadara.evidence.collect.v1',
      command: 'evidence.collect',
      ok: false,
      taskId: input.taskId,
      issues: [
        {
          severity: 'error',
          code: 'TASK_NOT_FOUND',
          message: `Task Capsule not found: ${input.taskId}`
        }
      ]
    };
  }

  let appendResult: EvidenceAppendResult;
  try {
    appendResult = createLegacyFileStore(projectRoot).mutate({ kind: 'legacy.evidence.append', record: {
      taskId: input.taskId,
      kind: input.kind,
      path: input.path,
      summary: input.summary,
      result: input.result,
      visibility: input.visibility,
      category: input.category,
      outcome: input.outcome,
      tags: input.tags,
      idempotencyKey: input.idempotencyKey
    } });
  } catch (error) {
    if (
      error instanceof WorkspaceFileError ||
      error instanceof EvidenceArtifactPolicyError ||
      error instanceof EvidenceIdempotencyArtifactConflictError ||
      error instanceof EvidenceRecordingPayloadConflictError ||
      error instanceof EvidenceRecordingAttachmentUnsupportedError ||
      error instanceof EvidenceValidationMetadataError ||
      error instanceof EvidenceAppendLockError ||
      error instanceof EvidenceResultOutcomeMismatchError ||
      error instanceof EvidenceTaskDirectoryError ||
      error instanceof PrivateEvidenceStorageError
    ) {
      return {
        schemaVersion: 'hadara.evidence.collect.v1',
        command: 'evidence.collect',
        ok: false,
        taskId: input.taskId,
        issues: [
          {
            severity: 'error',
            code: error.code,
            message: error.message
          }
        ]
      };
    }
    throw error;
  }

  const issues: EvidenceCollectReport['issues'] = [];
  if (input.visibility === 'private' && input.path
    && (appendResult.evidence.schemaVersion !== 'hadara.evidence.v2' || !appendResult.evidence.privateArtifact)) {
    issues.push({
      severity: 'warning',
      code: 'PRIVATE_EVIDENCE_SOURCE_UNAVAILABLE',
      message: 'The record has no bound private artifact; source bytes are unavailable through this evidence reference.'
    });
  }
  if (appendResult.appendLock.contended) {
    issues.push({
      severity: 'warning',
      code: 'EVIDENCE_APPEND_LOCK_CONTENDED',
      message: `Evidence append waited ${appendResult.appendLock.waitedMs}ms for the task-scoped lock at ${appendResult.appendLock.path}; the append completed under internal serialization.`
    });
  }

  return {
    schemaVersion: 'hadara.evidence.collect.v1',
    command: 'evidence.collect',
    ok: true,
    taskId: input.taskId,
    evidence: {
      ...toPublicEvidenceRecord(appendResult.evidence),
      markdownPath: toPortablePath(path.relative(projectRoot, appendResult.markdownPath)),
      markdownAppended: appendResult.markdownAppended,
      jsonlAppended: appendResult.jsonlAppended,
      existing: appendResult.existing,
      appendLock: appendResult.appendLock
    },
    issues
  };
}

function toPortablePath(value: string): string {
  return value.split(path.sep).join('/');
}
