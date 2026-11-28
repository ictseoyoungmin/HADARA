import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type EvidenceAppendResult, persistedEvidenceKind, persistedEvidenceResult } from '../evidence/evidence';
import { canResolveEvidence } from '../evidence/domain-policy';
import { VALIDATION_SOURCE_POLICY, type ValidationAttemptMetadata } from '../evidence/validation-attempt';
import { createLegacyFileStore } from '../storage/legacy-file-store';
import { findTaskCapsule } from '../task/task-capsule';
import { parseEvidenceIndexFile, EvidenceListRecord } from './evidence-list';
import { formatMarkdownTableRow, isSafeMarkdownTableCell } from './markdown-table';
import {
  argvReportFields, executeValidationObservation, redactValidationDiagnostic, unstartedValidationExecution,
  validationCheckKey, validationCommandText,
  type ValidationArgvReport, type ValidationExecutionOptions, type ValidationExecutionResult
} from './validation-execution';

export interface ValidationRunReport extends ValidationArgvReport {
  schemaVersion: 'hadara.validation.run.v2';
  command: 'validation.run';
  ok: boolean;
  taskId: string;
  check: string;
  cwd: string;
  execution: ValidationExecutionResult;
  status: 'Passed' | 'Failed' | 'Blocked';
  detail: string;
  /** @deprecated Use status. */
  result: 'Passed' | 'Failed' | 'Blocked';
  attempt: {
    /** Absent only when input validation prevented any observation or spawn. */
    id?: string;
    recordingRequestId?: string;
    provenance?: ValidationAttemptMetadata['provenance'];
    subject?: ValidationAttemptMetadata['subject'];
    checkKey: string;
    previousFailedOrBlockedEvidenceIds: string[];
    autoResolvedEvidenceIds: string[];
  };
  evidence?: {
    id: string;
    result: string;
    kind: string;
    tags: string[];
    markdownPath: string;
    jsonlAppended: boolean;
    markdownAppended: boolean;
    appendLock: EvidenceAppendResult['appendLock'];
  };
  taskValidationRow: {
    mode: 'skipped' | 'updated';
    updated: boolean;
    appended: boolean;
    path?: string;
    reason?: string;
  };
  acceptanceRows: {
    updated: false;
    reason: string;
  };
  issues: Array<{
    severity: 'error' | 'warning' | 'info';
    code: string;
    message: string;
    path?: string;
  }>;
  nextActions: Array<{
    id: string;
    kind: 'command' | 'guidance';
    message: string;
    command?: string;
  }>;
}

export type ValidationRunV1CompatReport = Omit<ValidationRunReport, 'schemaVersion' | 'rawArgv'> & {
  schemaVersion: 'hadara.validation.run.v1';
  argv: string[];
};

export interface ValidationRunOptions extends Omit<ValidationExecutionOptions, 'attemptId' | 'sourcePolicy'> {
  taskId: string;
  tags?: string[];
  updateTask?: boolean;
}

export function createValidationRunReport(projectRoot: string, options: ValidationRunOptions): ValidationRunReport {
  const task = findTaskCapsule(projectRoot, options.taskId);
  const issues: ValidationRunReport['issues'] = [];
  if (!task) {
    return failedInputReport(projectRoot, options, 'TASK_NOT_FOUND', `Task Capsule not found: ${options.taskId}`);
  }
  if (options.argv.length === 0 && !options.directResult) {
    return failedInputReport(projectRoot, options, 'VALIDATION_COMMAND_REQUIRED', 'validation run requires a command after --.');
  }

  const recordingRequestId = `validation-record:${crypto.randomUUID()}`;
  const observation = executeValidationObservation(projectRoot, { ...options, sourcePolicy: VALIDATION_SOURCE_POLICY });
  const { validation, summary, detail } = observation;
  const { id: attemptId, subject, checkKey } = validation;
  const result = observation.status;
  issues.push(...observation.issues);
  const commandPreview = validationCommandText(observation.argvPreview);
  const legacyResult = result === 'Passed' ? 'passed' : result === 'Failed' ? 'failed' : 'blocked';
  const previousFailedOrBlockedEvidenceIds = findUnresolvedFailedOrBlockedAttempts(task.dir, options.check, checkKey, validationCommandText(options.argv), validation.provenance.kind, validation.argvHash);
  const canResolve = subject.state === 'stable' || (subject.state === 'unavailable' && subject.before.state === 'unavailable' && subject.after.state === 'unavailable');
  const autoResolvedEvidenceIds = result === 'Passed' && canResolve ? previousFailedOrBlockedEvidenceIds : [];
  const tags = Array.from(
    new Set([...(options.tags ?? []), `validation-check:${checkKey}`, ...autoResolvedEvidenceIds.map((id) => `resolves:${id}`)])
  );
  const evidence = createLegacyFileStore(projectRoot).mutate({ kind: 'legacy.evidence.append', record: {
    taskId: options.taskId,
    kind: 'command-log',
    summary,
    result: legacyResult,
    category: 'validation',
    outcome: legacyResult,
    tags,
    visibility: 'public',
    recordingRequestId,
    validation
  } });
  const evidenceId = evidence.evidence.schemaVersion === 'hadara.evidence.v2' ? evidence.evidence.id : 'evidence.jsonl';
  if (evidence.appendLock.contended) {
    issues.push({
      severity: 'warning',
      code: 'EVIDENCE_APPEND_LOCK_CONTENDED',
      message: `Evidence append waited ${evidence.appendLock.waitedMs}ms for the task-scoped lock at ${evidence.appendLock.path}; the append completed under internal serialization.`
    });
  }
  const taskValidationRow = options.updateTask
    ? updateTaskValidationRow(projectRoot, task.dir, options.check, commandPreview, result, detail, evidenceId)
    : {
        mode: 'skipped' as const,
        updated: false,
        appended: false,
        path: path.relative(projectRoot, path.join(task.dir, 'TASK.md')).split(path.sep).join('/'),
        reason: 'TASK.md Validation row sync is opt-in; rerun with --update-task or update task prose deliberately before finalize.'
      };

  return {
    schemaVersion: 'hadara.validation.run.v2',
    command: 'validation.run',
    ok: result === 'Passed',
    taskId: options.taskId,
    check: redactValidationDiagnostic(options.check, 4096),
    cwd: projectRoot,
    argvHash: observation.argvHash,
    argvPreview: observation.argvPreview,
    argvRedacted: observation.argvRedacted,
    argvPreviewLimitBytes: observation.argvPreviewLimitBytes,
    argvPreviewTruncated: observation.argvPreviewTruncated,
    argvOmittedBytes: observation.argvOmittedBytes,
    ...(observation.rawArgv ? { rawArgv: observation.rawArgv } : {}),
    execution: observation.execution,
    status: result,
    detail,
    result,
    attempt: {
      id: attemptId,
      recordingRequestId,
      provenance: validation.provenance,
      subject,
      checkKey,
      previousFailedOrBlockedEvidenceIds,
      autoResolvedEvidenceIds
    },
    evidence: {
      id: evidenceId,
      result: persistedEvidenceResult(evidence.evidence),
      kind: persistedEvidenceKind(evidence.evidence),
      tags: evidence.evidence.schemaVersion === 'hadara.evidence.v2' ? evidence.evidence.tags : [],
      markdownPath: evidence.markdownPath,
      jsonlAppended: evidence.jsonlAppended,
      markdownAppended: evidence.markdownAppended,
      appendLock: evidence.appendLock
    },
    taskValidationRow,
    acceptanceRows: {
      updated: false,
      reason: 'Acceptance rows are not updated unless an explicit validation-to-acceptance mapping exists.'
    },
    issues,
    nextActions: createValidationRunNextActions(options, result, observation.execution.failureKind)
  };
}

export function createValidationRunV1CompatReport(projectRoot: string, options: ValidationRunOptions): ValidationRunV1CompatReport {
  const report = createValidationRunReport(projectRoot, options);
  const { rawArgv: _rawArgv, ...rest } = report;
  return {
    ...rest,
    schemaVersion: 'hadara.validation.run.v1',
    argv: options.argv
  };
}

function createValidationRunNextActions(options: ValidationRunOptions, result: ValidationRunReport['result'], failureKind: ValidationRunReport['execution']['failureKind']): ValidationRunReport['nextActions'] {
  if (result !== 'Blocked') return [];
  const timedOut = failureKind === 'timeout';
  const check = redactValidationDiagnostic(options.check, 4096);
  const checkRequiresReentry = check !== options.check;
  const summary = `Validation "${check}" was blocked by ${failureKind}.`;
  const argvContainsSensitiveValue = argvReportFields(options.argv, false).argvRedacted;
  const originalCommandArgv = options.argv.length > 0 && !argvContainsSensitiveValue
    ? ` -- ${options.argv.map(shellSingleQuote).join(' ')}`
    : '';
  const directResultMessage = argvContainsSensitiveValue
    ? 'The original command argv contains sensitive values and was omitted from the printed recovery command; re-enter the exact argv locally after `--` to preserve check identity.'
    : 'Record an already-run direct result through validation run so TASK.md row sync and validation-check resolution tags remain consistent.';
  return [
    {
      id: 'run-direct-command',
      kind: 'guidance',
      message: timedOut
        ? 'Rerun with a suitable --timeout-ms or run the command directly to diagnose why it exceeded the deadline.'
        : 'Run the validation command directly in the current environment to distinguish command failure from wrapper launch failure.'
    },
    {
      id: 'record-direct-validation-result',
      kind: checkRequiresReentry ? 'guidance' : 'command',
      message: checkRequiresReentry
        ? 'The check label was redacted or bounded; re-enter the original check and command locally when recording a direct result to preserve its identity.'
        : directResultMessage,
      ...(!checkRequiresReentry ? { command: `hadara validation run --task ${options.taskId} --check ${shellSingleQuote(check)} --direct-result passed --direct-summary ${shellSingleQuote(timedOut ? 'Direct command completed after wrapper timeout.' : 'Direct command passed after wrapper launch failure.')}${options.updateTask ? ' --update-task' : ''} --json${originalCommandArgv}` } : {})
    },
    {
      id: 'record-direct-result',
      kind: 'command',
      message: 'Record the direct result without rerunning through validation run; adjust --result and --summary if the direct command passed or failed instead of staying blocked.',
      command: `hadara evidence add-command --task ${options.taskId} --summary ${shellSingleQuote(summary)} --result blocked --category validation --json`
    }
  ];
}

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function failedInputReport(projectRoot: string, options: ValidationRunOptions, code: string, message: string): ValidationRunReport {
  return {
    schemaVersion: 'hadara.validation.run.v2',
    command: 'validation.run',
    ok: false,
    taskId: options.taskId,
    check: redactValidationDiagnostic(options.check, 4096),
    cwd: projectRoot,
    ...argvReportFields(options.argv, Boolean(options.showRawArgv)),
    execution: unstartedValidationExecution(),
    status: 'Blocked',
    detail: redactValidationDiagnostic(message, 160),
    result: 'Blocked',
    attempt: {
      checkKey: validationCheckKey(options.check, options.argv),
      previousFailedOrBlockedEvidenceIds: [],
      autoResolvedEvidenceIds: []
    },
    taskValidationRow: { mode: 'skipped', updated: false, appended: false, reason: 'Validation command did not run.' },
    acceptanceRows: {
      updated: false,
      reason: 'Validation command did not run.'
    },
    issues: [{ severity: 'error', code, message: redactValidationDiagnostic(message) }],
    nextActions: []
  };
}

function findUnresolvedFailedOrBlockedAttempts(taskDir: string, check: string, checkKey: string, commandText: string, provenance: ValidationAttemptMetadata['provenance']['kind'], argvHash: string): string[] {
  const parsed = parseEvidenceIndexFile(path.join(taskDir, 'evidence.jsonl'), taskIdFromTaskDir(taskDir));
  const records = parsed.records;
  const recordsById = new Map(records.map((record) => [record.id, record]));
  const unresolved: string[] = [];
  for (const record of records) {
    if (!isValidationAttemptForCheck(record, check, checkKey, commandText, argvHash)) continue;
    // An assertion cannot erase an executed failure (or upgrade an unbound historical observation).
    const previousProvenance = record.schemaVersion === 'hadara.evidence.v2' ? record.validation?.provenance.kind : undefined;
    if (previousProvenance ? previousProvenance !== provenance : provenance === 'asserted') continue;
    if (record.outcome === 'passed' || record.outcome === 'recorded') {
      for (const tag of record.tags) {
        if (!tag.startsWith('resolves:') && !tag.startsWith('supersedes:')) continue;
        const resolvedId = tag.replace(/^(resolves|supersedes):/, '');
        const index = unresolved.indexOf(resolvedId);
        const previous = recordsById.get(resolvedId);
        if (index >= 0 && previous && canResolveEvidence(previous, record)) unresolved.splice(index, 1);
      }
      continue;
    }
    if ((record.outcome === 'failed' || record.outcome === 'blocked') && !unresolved.includes(record.id)) {
      unresolved.push(record.id);
    }
  }
  return unresolved;
}

// A record only counts as an attempt at the same check when both the check
// name and the underlying command match. Matching on check name alone would
// let a validation run with a swapped command (e.g. a no-op) silently
// auto-resolve an unrelated earlier command's failure under a reused name.
function isValidationAttemptForCheck(record: EvidenceListRecord, check: string, checkKey: string, commandText: string, argvHash: string): boolean {
  if (record.category !== 'validation') return false;
  if (record.schemaVersion === 'hadara.evidence.v2' && record.validation) {
    return record.validation.checkKey === checkKey && record.validation.argvHash === argvHash;
  }
  if (record.tags.includes(`validation-check:${checkKey}`)) return true;
  if (extractValidationCheckFromSummary(record.summary) !== check) return false;
  return extractValidationCommandFromSummary(record.summary) === commandText;
}

function extractValidationCheckFromSummary(summary: string): string | undefined {
  return /^Validation "([^"]+)"\s/.exec(summary)?.[1];
}

function extractValidationCommandFromSummary(summary: string): string | undefined {
  return /;\s*command:\s*([^;]*);/.exec(summary)?.[1]?.trim();
}

function taskIdFromTaskDir(taskDir: string): string {
  const name = path.basename(taskDir);
  return /^T-\d+/.exec(name)?.[0] ?? name;
}

function updateTaskValidationRow(projectRoot: string, taskDir: string, check: string, command: string, status: ValidationRunReport['status'], detail: string, evidenceId: string): ValidationRunReport['taskValidationRow'] {
  const taskPath = path.join(taskDir, 'TASK.md');
  const content = fs.readFileSync(taskPath, 'utf8');
  const bounds = findValidationSectionBounds(content);
  if (!bounds) {
    return {
      mode: 'updated',
      updated: false,
      appended: false,
      path: path.relative(projectRoot, taskPath).split(path.sep).join('/'),
      reason: 'TASK.md has no Validation section.'
    };
  }
  const section = content.slice(bounds.start, bounds.end);
  const lines = section.split(/\r?\n/);
  const headerIndex = lines.findIndex((line) => {
    const cells = parseRow(line);
    return cells[0] === 'Check' && (cells[1] === 'Gate' || cells[1] === 'Command / Method');
  });
  const header = headerIndex >= 0 ? parseRow(lines[headerIndex]) : [];
  const rowIndex = lines.findIndex((line) => {
    const cells = parseRow(line);
    return cells.length > 0 && normalizeValidationCheckLabel(cells[0]) === normalizeValidationCheckLabel(check);
  });
  const safeCommand = isSafeMarkdownTableCell(command) ? command : command.replace(/[|\r\n]/g, ' ');
  const safeCheck = redactValidationDiagnostic(check, 4096);
  const hasDetail = header.includes('Detail');
  const nextRow = header[1] === 'Gate'
    ? formatMarkdownTableRow(hasDetail ? [safeCheck, 'Yes', status, detail, evidenceId] : [safeCheck, 'Yes', status, evidenceId])
    : formatMarkdownTableRow(hasDetail ? [safeCheck, safeCommand, 'Yes', status, detail, evidenceId] : [safeCheck, safeCommand, 'Yes', status, evidenceId]);
  let appended = false;
  if (rowIndex >= 0) {
    lines[rowIndex] = nextRow;
  } else {
    const insertAt = Math.max(0, lines.length - 1);
    lines.splice(insertAt, 0, nextRow);
    appended = true;
  }
  const next = `${content.slice(0, bounds.start)}${lines.join('\n')}${content.slice(bounds.end)}`;
  fs.writeFileSync(taskPath, next, 'utf8');
  return { mode: 'updated', updated: true, appended, path: path.relative(projectRoot, taskPath).split(path.sep).join('/') };
}

function findValidationSectionBounds(content: string): { start: number; end: number } | null {
  const heading = /^## Validation\s*$/m.exec(content);
  if (!heading || heading.index === undefined) return null;
  const afterHeadingStart = heading.index + heading[0].length;
  const afterHeading = content.slice(afterHeadingStart);
  const nextHeading = afterHeading.search(/\n##\s+/);
  return {
    start: afterHeadingStart,
    end: nextHeading >= 0 ? afterHeadingStart + nextHeading : content.length
  };
}

function parseRow(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|') || /^\|\s*:?-+/.test(trimmed)) return [];
  return trimmed.slice(1, -1).split('|').map((cell) => cell.trim());
}

function normalizeValidationCheckLabel(value: string): string {
  let normalized = value.trim();
  if (/^`[^`]+`$/.test(normalized)) normalized = normalized.slice(1, -1).trim();
  return normalized.replace(/\s+/g, ' ').toLowerCase();
}
