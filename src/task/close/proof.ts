import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { appendEvidenceWithResult, CloseEvidenceSnapshot } from '../../evidence/evidence';
import { normalizeEvidenceRecordsWithSourceLines } from '../../evidence/normalizer';
import { resolveTaskEvidenceReferences } from '../../evidence/reference-resolver';
import { findUnexplainedBlockedEvidence, findUnresolvedFailedEvidence } from '../../evidence/semantics';
import { createEvidenceLintReport, EvidenceLintReport, readTaskDocs, readValidPersistedEvidenceRecords } from '../../services/evidence-lint';
import { createTaskValidationReport, TaskValidationResult } from '../../services/task-validation';
import type { RemediationHint } from '../../services/task-validation';
import { createTaskProtocolConsistencyReport, ProtocolConsistencyReport } from '../../services/protocol-consistency';
import type { HadaraActorContext } from '../../core/actor-context';
import { isInside } from '../../core/paths';
import { parseTaskBoard } from '../task-board';
import { parseMarkdownRows, readMarkdownSection } from '../../services/markdown-table';
import { analyzeAcceptanceReadiness } from '../acceptance';
import { findTaskCapsule } from '../task-capsule';
import { createTaskLifecycleNextAction, defaultTaskLifecycleActor, selectPrimaryNextAction, TaskLifecycleNextAction } from '../lifecycle-next-actions';
import type { CloseGuardedWrite } from './guardedWrites';
import type { TaskCloseIssue } from './model';
import { readHandoffContinuationSection } from '../handoff-sections';

export type { TaskCloseIssue } from './model';

export type TaskCloseMode = 'dry-run' | 'execute';

export interface TaskCloseReport {
  schemaVersion: 'hadara.task.close.v1';
  command: 'task.close';
  ok: boolean;
  mode: TaskCloseMode;
  taskId: string;
  projectRoot: string;
  actor: HadaraActorContext;
  summary: {
    blockers: number;
    warnings: number;
    nextActions: number;
  };
  validation: {
    ok: boolean;
    level: 'done';
    issueCount: number;
    validatedBeforeCloseEvidenceReportHash: string;
    validatedBeforeCloseEvidenceSourceHash: string;
    slotRegistryVersion?: number;
    slotRegistryHash: string;
    /** @deprecated Use validatedBeforeCloseEvidenceReportHash. This hashes diagnostic report output, not raw source file content. */
    validatedBeforeCloseEvidenceHash: string;
  };
  evidenceLint: {
    ok: boolean;
    issueCount: number;
  };
  protocolDoctor: {
    ok: boolean;
    issueCount: number;
  };
  closeEvidence: {
    planned: boolean;
    appended: boolean;
    kind: 'command-log';
    result: 'passed' | 'blocked';
    summary: string;
    excludedFromCurrentValidationLoop: true;
    validationReportHash?: string;
    sourceHash?: string;
    slotRegistryVersion?: number;
    slotRegistryHash?: string;
    closeEvidenceSnapshot?: CloseEvidenceSnapshot;
    markdownPath?: string;
    evidencePath?: string;
  };
  closeEvidenceWrite?: TaskCloseEvidenceWrite;
  lifecycle: TaskCloseLifecycleGuidance;
  nextActions: TaskCloseNextAction[];
  primaryNextAction?: TaskCloseNextAction;
  issues: TaskCloseIssue[];
}

export interface TaskCloseEvidenceWrite {
  idempotencyKey: string;
  duplicateFound: boolean;
  duplicateAction: 'no-op' | 'append' | 'warning';
  supersedes?: string[];
  executeRecheck?: {
    performed: boolean;
    duplicateFound: boolean;
    action: 'no-op' | 'append';
  };
}

export interface TaskCloseProofAppendGuard {
  markerPath: string;
  taskId: string;
  operationId: string;
  operationIdempotencyKey: string;
  closeBasisHash: string;
  planHash: string;
  writeSetHash: string;
  expectedWrites: PersistedTaskLocalExpectedWrite[];
  proofIdempotencyKey?: string;
}

export class TaskCloseProofAppendRevalidationError extends Error {
  constructor(public readonly issue: TaskCloseIssue) {
    super(issue.message);
    this.name = 'TaskCloseProofAppendRevalidationError';
  }
}

export interface TaskCloseLifecycleGuidance {
  model: 'validation-close-audit';
  reportPhase: 'pre-close-plan' | 'close-execute';
  nextPhaseAfterSuccess: 'close-execute' | 'post-close-audit';
  validationPhase: {
    role: 'prove-readiness';
    command: string;
    includesCloseEvidenceAppend: false;
  };
  closePhase: {
    role: 'record-proof';
    command: string;
    writes: 'close-evidence-only';
  };
  auditPhase: {
    role: 'check-close-record';
    command: string;
    writes: 'none';
  };
  closeEvidenceLoopBoundary: {
    excludedFromCurrentValidationLoop: true;
    reason: string;
  };
}

export type TaskCloseNextAction = TaskLifecycleNextAction;

export interface TaskCloseOptions {
  actor?: HadaraActorContext;
  /** @internal Virtual bookkeeping previews only; actual close always checks its own project root. */
  validationSourceRoot?: string;
}

export type CloseSourceUnitKind = 'file' | 'registry' | 'derived-projection';
export type CloseSourceRole = 'included' | 'consistency-check' | 'snapshot';

export interface CloseSourceUnit {
  kind: CloseSourceUnitKind;
  path: string;
  selector?: string;
  sha256: string;
  closeSourceRole: CloseSourceRole;
}

export interface CloseSourceReport {
  schemaVersion: 'hadara.closeSource.v1';
  command: 'task.close-source';
  ok: boolean;
  taskId: string;
  protocol: '0.4';
  sourceHash: string;
  sourceUnits: CloseSourceUnit[];
  excludedRawInputs: string[];
  issues: TaskCloseIssue[];
}

export function createTaskCloseReport(projectRoot: string, taskId: string, mode: TaskCloseMode, options: TaskCloseOptions = {}): TaskCloseReport {
  const actor = options.actor ?? defaultTaskLifecycleActor();
  const issues: TaskCloseIssue[] = [];
  const task = findTaskCapsule(projectRoot, taskId);
  if (!task) {
    issues.push({ severity: 'error', code: 'TASK_NOT_FOUND', message: `Task Capsule not found: ${taskId}` });
    return buildMissingTaskReport(projectRoot, taskId, mode, issues, actor);
  }

  const validation = createTaskValidationReport(projectRoot, taskId, {
    level: 'done',
    validationSourceRoot: mode === 'dry-run' ? options.validationSourceRoot ?? projectRoot : projectRoot
  });
  const evidenceLint = createEvidenceLintReport(projectRoot, taskId);
  const protocolDoctor = createTaskProtocolConsistencyReport(projectRoot, taskId);
  const validationReportHash = hashValidationInputs(validation, evidenceLint, protocolDoctor);
  const sourceHash = hashCloseRelevantSource(projectRoot, task.dir);
  const slotRegistry = readSlotRegistryMetadata(projectRoot);
  const closeEvidenceSnapshot = createCloseEvidenceSnapshot(projectRoot, task.dir, taskId);
  const slotRegistryVersion = slotRegistry.slotRegistryVersion == null ? 'unknown' : String(slotRegistry.slotRegistryVersion);
  const closeEvidenceSummary = `Task close validation for ${taskId} returned ${validation.ok ? 'ok:true' : 'ok:false'} before close evidence append; reportHash ${validationReportHash}; sourceHash ${sourceHash}; slotRegistryVersion ${slotRegistryVersion}; slotRegistryHash ${slotRegistry.slotRegistryHash}.`;

  collectCloseSourceQualityIssues(projectRoot, task.dir, issues);
  collectBlockingIssues(validation, evidenceLint, protocolDoctor, issues);
  const ok = !issues.some((issue) => issue.severity === 'error');
  const closeEvidenceWrite = createCloseEvidenceWritePlan(path.join(task.dir, 'evidence.jsonl'), taskId, sourceHash, validationReportHash, ok);
  const nextActions = createNextActions(taskId, ok, mode, closeEvidenceWrite);
  return {
    schemaVersion: 'hadara.task.close.v1',
    command: 'task.close',
    ok,
    mode,
    taskId,
    projectRoot,
    actor,
    summary: {
      blockers: issues.filter((issue) => issue.severity === 'error').length,
      warnings: issues.filter((issue) => issue.severity === 'warning').length,
      nextActions: nextActions.length
    },
    validation: {
      ok: validation.ok,
      level: 'done',
      issueCount: validation.issues.length,
      validatedBeforeCloseEvidenceReportHash: validationReportHash,
      validatedBeforeCloseEvidenceSourceHash: sourceHash,
      ...(slotRegistry.slotRegistryVersion == null ? {} : { slotRegistryVersion: slotRegistry.slotRegistryVersion }),
      slotRegistryHash: slotRegistry.slotRegistryHash,
      validatedBeforeCloseEvidenceHash: validationReportHash
    },
    evidenceLint: {
      ok: evidenceLint.ok,
      issueCount: evidenceLint.issues.length
    },
    protocolDoctor: {
      ok: protocolDoctor.ok,
      issueCount: protocolDoctor.issues.length
    },
    closeEvidence: {
      planned: ok && closeEvidenceWrite.duplicateAction !== 'no-op',
      appended: false,
      kind: 'command-log',
      result: ok ? 'passed' : 'blocked',
      summary: closeEvidenceSummary,
      excludedFromCurrentValidationLoop: true,
      validationReportHash,
      sourceHash,
      ...(slotRegistry.slotRegistryVersion == null ? {} : { slotRegistryVersion: slotRegistry.slotRegistryVersion }),
      slotRegistryHash: slotRegistry.slotRegistryHash,
      closeEvidenceSnapshot
    },
    closeEvidenceWrite,
    lifecycle: createCloseLifecycleGuidance(taskId, mode),
    nextActions,
    ...(selectPrimaryNextAction(nextActions) ? { primaryNextAction: selectPrimaryNextAction(nextActions) } : {}),
    issues
  };
}

function collectBlockingIssues(validation: TaskValidationResult, evidenceLint: EvidenceLintReport, protocolDoctor: ProtocolConsistencyReport, issues: TaskCloseIssue[]): void {
  for (const issue of validation.issues) {
    issues.push({
      severity: issue.severity,
      code: `TASK_VALIDATION_${issue.code}`,
      message: issue.message,
      path: issue.path,
      heading: issue.heading,
      fixHint: issue.fixHint,
      example: issue.example,
      remediationHint: issue.remediationHint
    });
  }
  for (const issue of evidenceLint.issues) {
    issues.push({ severity: issue.severity, code: `EVIDENCE_LINT_${issue.code}`, message: issue.message, path: issue.path });
  }
  for (const issue of protocolDoctor.issues) {
    if (issue.severity !== 'error') continue;
    issues.push({ severity: 'error', code: `PROTOCOL_${issue.code}`, message: issue.message, path: issue.path });
  }
}

export function collectCloseSourceQualityIssues(projectRoot: string, taskDir: string, issues: TaskCloseIssue[]): void {
  const taskPath = path.join(taskDir, 'TASK.md');
  let content: string;
  try {
    content = fs.readFileSync(taskPath, 'utf8');
  } catch {
    return;
  }

  const closeSummary = readMarkdownSection(content, '## Close Summary').trim();
  if (!closeSummary) {
    issues.push({
      severity: 'warning',
      code: 'TASK_CLOSE_SUMMARY_EMPTY',
      message: 'TASK.md Close Summary is empty; record the capsule outcome before close.',
      path: toPortablePath(path.relative(projectRoot, taskPath)),
      heading: '## Close Summary'
    });
  }

  const risksSection = readMarkdownSection(content, '## Risks / Follow-ups');
  if (hasUnstructuredSectionProse(risksSection)) {
    issues.push({
      severity: 'warning',
      code: 'TASK_CLOSE_SUMMARY_MISPLACED',
      message: 'TASK.md contains prose after the Risks / Follow-ups table; move close outcome text into Close Summary.',
      path: toPortablePath(path.relative(projectRoot, taskPath)),
      heading: '## Risks / Follow-ups'
    });
  }

  const validationRows = parseMarkdownRows(readMarkdownSection(content, '## Validation'));
  const header = validationRows[0] ?? [];
  const checkIndex = header.findIndex((entry) => entry.trim().toLowerCase() === 'check');
  if (checkIndex >= 0) {
    const seen = new Set<string>();
    for (const row of validationRows.slice(1)) {
      const check = (row[checkIndex] ?? '').trim();
      if (!check || /^tbd$/i.test(check)) continue;
      if (seen.has(check)) {
        issues.push({
          severity: 'warning',
          code: 'TASK_VALIDATION_ROW_DUPLICATE',
          message: `TASK.md Validation contains duplicate check row: ${check}.`,
          path: toPortablePath(path.relative(projectRoot, taskPath)),
          heading: '## Validation'
        });
      }
      seen.add(check);
    }
  }

  const identityRows = parseMarkdownRows(readMarkdownSection(content, '## Identity'));
  const identityHeader = identityRows[0] ?? [];
  const statusIndex = identityHeader.findIndex((entry) => entry.trim().toLowerCase() === 'field');
  const identityStatus = statusIndex >= 0
    ? (identityRows.slice(1).find((row) => (row[statusIndex] ?? '').trim().toLowerCase() === 'status')?.[statusIndex + 1] ?? '').trim()
    : '';
  if (/^done$/i.test(identityStatus)) {
    const handoffPath = path.join(taskDir, 'HANDOFF.md');
    try {
      const handoff = fs.readFileSync(handoffPath, 'utf8');
      const handoffSection = readHandoffContinuationSection(handoff, 'post-close');
      const handoffRows = parseMarkdownRows(handoffSection.content);
      const handoffHeader = handoffRows[0] ?? [];
      const stepIndex = handoffHeader.findIndex((entry) => entry.trim().toLowerCase() === 'step');
      const dispositionIndex = handoffHeader.findIndex((entry) => entry.trim().toLowerCase() === 'disposition');
      const nextRow = handoffRows.find((row, index) => index > 0 && row.some(Boolean));
      const nextStep = stepIndex >= 0 ? (nextRow?.[stepIndex] ?? '').trim() : '';
      const disposition = dispositionIndex >= 0 ? (nextRow?.[dispositionIndex] ?? '').trim().toLowerCase() : '';
      if (nextStep && isCloseReviewGuidance(nextStep) && disposition !== 'terminal') {
        issues.push({
          severity: 'warning',
          code: 'HANDOFF_PRE_CLOSE_ACTION_STALE_AFTER_DONE',
          message: 'Done task HANDOFF still requests close or close review; replace it with terminal continuation guidance.',
          path: toPortablePath(path.relative(projectRoot, handoffPath)),
          heading: handoffSection.heading
        });
      }
    } catch {
      // Missing HANDOFF is reported by the broader task protocol checks.
    }
  }
}

function isCloseReviewGuidance(step: string): boolean {
  return /\b(?:close|finalize|closed-valid|close-proof|audit-close)\b/i.test(step)
    || /\breview(?:ed|ing)?\b[^.\n]{0,100}\b(?:close|finalize|audit)\b/i.test(step);
}

function hasUnstructuredSectionProse(section: string): boolean {
  return section
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .some((line) => !line.startsWith('|') && !/^<!--/.test(line) && !/^[-: ]+$/.test(line));
}

function createNextActions(taskId: string, ok: boolean, mode: TaskCloseMode, closeEvidenceWrite?: TaskCloseEvidenceWrite): TaskCloseNextAction[] {
  if (mode === 'execute') {
    if (ok) {
      if (closeEvidenceWrite?.duplicateAction === 'no-op') {
        return [
          createTaskLifecycleNextAction({
            id: 'close-evidence-duplicate-noop',
            kind: 'review',
            required: false,
            message: 'Matching close evidence already exists; no duplicate close evidence was appended.',
            writeBoundary: 'read-only',
            recommendedActorRole: 'reviewer',
            requiresBeforeHash: false,
            stalePlanRisk: 'none',
            loopBoundary: true
          }),
          createTaskLifecycleNextAction({
            id: 'audit-close',
            required: false,
            command: `hadara task status --task ${taskId} --detail full --json`,
            message: 'Optionally inspect the existing close record in a later read-only status pass.',
            writeBoundary: 'read-only',
            recommendedActorRole: 'reviewer',
            requiresBeforeHash: false,
            stalePlanRisk: 'none',
            kind: 'command'
          })
        ];
      }
      return [
        createTaskLifecycleNextAction({
          id: 'close-evidence-appended',
          kind: 'review',
          required: false,
          message: 'Close audit evidence was appended through the canonical evidence writer.',
          writeBoundary: 'read-only',
          recommendedActorRole: 'reviewer',
          requiresBeforeHash: false,
          stalePlanRisk: 'none',
          loopBoundary: true
        }),
        createTaskLifecycleNextAction({
          id: 'audit-close',
          required: false,
          command: `hadara task status --task ${taskId} --detail full --json`,
          message: 'Optionally inspect the close record in a later read-only status pass.',
          writeBoundary: 'read-only',
          recommendedActorRole: 'reviewer',
          requiresBeforeHash: false,
          stalePlanRisk: 'none',
          kind: 'command'
        })
      ];
    }
    return [
      createTaskLifecycleNextAction({
        id: 'resolve-close-blockers',
        kind: 'review',
        required: true,
        message: 'Resolve blocking issues before appending close evidence.',
        writeBoundary: 'read-only',
        recommendedActorRole: 'worker',
        requiresBeforeHash: false,
        stalePlanRisk: 'none'
      })
    ];
  }

  if (ok) {
    if (closeEvidenceWrite?.duplicateAction === 'no-op') {
      return [
        createTaskLifecycleNextAction({
          id: 'audit-close',
          required: false,
          command: `hadara task status --task ${taskId} --detail full --json`,
          message: 'Matching close evidence already exists; inspect the existing close record.',
          writeBoundary: 'read-only',
          recommendedActorRole: 'reviewer',
          requiresBeforeHash: false,
          stalePlanRisk: 'none'
        })
      ];
    }
    return [
      createTaskLifecycleNextAction({
        id: 'append-close-evidence',
        required: true,
        command: `hadara task close --task ${taskId} --json`,
        message: 'Append close evidence through guarded task close after reviewing this dry-run plan when needed.',
        writeBoundary: 'evidence-append',
        recommendedActorRole: 'worker',
        requiresBeforeHash: false,
        stalePlanRisk: 'low',
        loopBoundary: true
      })
    ];
  }

  return [
    createTaskLifecycleNextAction({
      id: 'run-done-validation',
      required: true,
      command: `hadara task status --task ${taskId} --detail full --json`,
      message: 'Inspect task-scoped readiness and validation gaps before closing; record substantive checks with validation run.',
      writeBoundary: 'read-only',
      recommendedActorRole: 'worker',
      requiresBeforeHash: false,
      stalePlanRisk: 'none'
    }),
    createTaskLifecycleNextAction({
      id: 'run-evidence-lint',
      required: true,
      command: `hadara evidence lint --task ${taskId} --json`,
      message: 'Verify evidence index syntax, enums, task ids, and rough Markdown/JSONL alignment.',
      writeBoundary: 'read-only',
      recommendedActorRole: 'worker',
      requiresBeforeHash: false,
      stalePlanRisk: 'none'
    }),
    createTaskLifecycleNextAction({
      id: 'resolve-close-blockers',
      required: true,
      message: 'Resolve blocking issues before appending close evidence.',
      writeBoundary: 'read-only',
      recommendedActorRole: 'worker',
      requiresBeforeHash: false,
      stalePlanRisk: 'none',
      kind: 'review'
    })
  ];
}

function buildMissingTaskReport(projectRoot: string, taskId: string, mode: TaskCloseMode, issues: TaskCloseIssue[], actor: HadaraActorContext = defaultTaskLifecycleActor()): TaskCloseReport {
  return {
    schemaVersion: 'hadara.task.close.v1',
    command: 'task.close',
    ok: false,
    mode,
    taskId,
    projectRoot,
    actor,
    summary: { blockers: issues.length, warnings: 0, nextActions: 0 },
    validation: {
      ok: false,
      level: 'done',
      issueCount: 0,
      validatedBeforeCloseEvidenceReportHash: 'sha256:missing-task',
      validatedBeforeCloseEvidenceSourceHash: 'sha256:missing-task',
      slotRegistryHash: 'sha256:missing-task',
      validatedBeforeCloseEvidenceHash: 'sha256:missing-task'
    },
    evidenceLint: { ok: false, issueCount: 0 },
    protocolDoctor: { ok: false, issueCount: 0 },
    closeEvidence: {
      planned: false,
      appended: false,
      kind: 'command-log',
      result: 'blocked',
      summary: `Task close validation for ${taskId} could not run because the task was not found.`,
      excludedFromCurrentValidationLoop: true
    },
    lifecycle: createCloseLifecycleGuidance(taskId, mode),
    nextActions: [],
    issues
  };
}

function createCloseLifecycleGuidance(taskId: string, mode: TaskCloseMode): TaskCloseLifecycleGuidance {
  return {
    model: 'validation-close-audit',
    reportPhase: mode === 'execute' ? 'close-execute' : 'pre-close-plan',
    nextPhaseAfterSuccess: mode === 'execute' ? 'post-close-audit' : 'close-execute',
    validationPhase: {
      role: 'prove-readiness',
      command: `hadara task close --task ${taskId} --dry-run --json`,
      includesCloseEvidenceAppend: false
    },
    closePhase: {
      role: 'record-proof',
      command: `hadara task close --task ${taskId} --json`,
      writes: 'close-evidence-only'
    },
    auditPhase: {
      role: 'check-close-record',
      command: `hadara task status --task ${taskId} --detail full --json`,
      writes: 'none'
    },
    closeEvidenceLoopBoundary: {
      excludedFromCurrentValidationLoop: true,
      reason: 'Close evidence is appended after validation, so the same validation run must not require the evidence it is about to create.'
    }
  };
}

function hashValidationInputs(validation: TaskValidationResult, evidenceLint: EvidenceLintReport, protocolDoctor: ProtocolConsistencyReport): string {
  const payload = JSON.stringify({
    validationOk: validation.ok,
    validationIssues: validation.issues,
    evidenceOk: evidenceLint.ok,
    evidenceIssues: evidenceLint.issues,
    protocolOk: protocolDoctor.ok,
    protocolIssues: protocolDoctor.issues
  });
  return `sha256:${crypto.createHash('sha256').update(payload, 'utf8').digest('hex')}`;
}

export function closeRelevantSourceRelativePaths(projectRoot: string, taskDir: string): string[] {
  return createTaskCloseSourceReport(projectRoot, path.basename(taskDir).match(/^(T-\d{4})-/)?.[1] ?? '').sourceUnits.map((unit) => unit.path).sort();
}

export function createTaskCloseSourceReport(projectRoot: string, taskId: string): CloseSourceReport {
  const task = findTaskCapsule(projectRoot, taskId);
  const issues: TaskCloseIssue[] = [];
  if (!task) {
    issues.push({ severity: 'error', code: 'CLOSE_SOURCE_TASK_MISSING', message: `Task Capsule not found: ${taskId}` });
    return {
      schemaVersion: 'hadara.closeSource.v1',
      command: 'task.close-source',
      ok: false,
      taskId,
      protocol: '0.4',
      sourceHash: 'sha256:missing-task',
      sourceUnits: [],
      excludedRawInputs: closeSourceExcludedRawInputs(`tasks/${taskId}`),
      issues
    };
  }

  const taskMd = toPortablePath(path.relative(projectRoot, path.join(task.dir, 'TASK.md')));
  const registryPath = path.join('.hadara', 'slot-registry.json');
  const taskBoardPath = path.join('docs', 'TASK_BOARD.md');
  const evidencePath = toPortablePath(path.relative(projectRoot, path.join(task.dir, 'evidence.jsonl')));
  const handoffPath = toPortablePath(path.relative(projectRoot, path.join(task.dir, 'HANDOFF.md')));
  const sourceUnits = ([
    {
      kind: 'file',
      path: taskMd,
      sha256: hashFileIfPresent(projectRoot, taskMd),
      closeSourceRole: 'included'
    },
    {
      kind: 'registry',
      path: registryPath,
      sha256: readSlotRegistryMetadata(projectRoot).slotRegistryHash,
      closeSourceRole: 'included'
    },
    {
      kind: 'derived-projection',
      path: taskBoardPath,
      selector: `task:${taskId}:command-owned-cells`,
      sha256: hashText(JSON.stringify(taskBoardRowSnapshot(projectRoot, taskId))),
      closeSourceRole: 'consistency-check'
    },
    {
      kind: 'derived-projection',
      path: evidencePath,
      selector: 'readiness-summary',
      sha256: createCloseEvidenceSnapshot(projectRoot, task.dir, taskId).evidenceSummaryHash,
      closeSourceRole: 'snapshot'
    },
    {
      kind: 'derived-projection',
      path: handoffPath,
      selector: 'handoff-summary',
      sha256: hashText(JSON.stringify(handoffSummarySnapshot(path.join(task.dir, 'HANDOFF.md')))),
      closeSourceRole: 'snapshot'
    }
  ] satisfies CloseSourceUnit[]).sort((a, b) => `${a.path}:${a.selector ?? ''}`.localeCompare(`${b.path}:${b.selector ?? ''}`));

  if (sourceUnits.some((unit) => unit.path === evidencePath && unit.selector !== 'readiness-summary')) {
    issues.push({ severity: 'error', code: 'CLOSE_SOURCE_EVIDENCE_RAW_HASH', message: 'Close source must use evidence readiness summary, not raw evidence files.', path: evidencePath });
  }
  if (sourceUnits.some((unit) => unit.path === handoffPath && !unit.selector)) {
    issues.push({ severity: 'error', code: 'CLOSE_SOURCE_HANDOFF_RAW_HASH', message: 'Close source must use handoff summary snapshot, not raw HANDOFF.md hash.', path: handoffPath });
  }
  if (sourceUnits.some((unit) => unit.path === taskBoardPath && !unit.selector)) {
    issues.push({ severity: 'error', code: 'CLOSE_SOURCE_TASK_BOARD_WHOLE_FILE', message: 'Close source must use a task-board row selector, not the whole file.', path: taskBoardPath });
  }

  return {
    schemaVersion: 'hadara.closeSource.v1',
    command: 'task.close-source',
    ok: !issues.some((issue) => issue.severity === 'error'),
    taskId,
    protocol: '0.4',
    sourceHash: hashText(JSON.stringify({ taskId, protocol: '0.4', sourceUnits })),
    sourceUnits,
    excludedRawInputs: closeSourceExcludedRawInputs(toPortablePath(path.relative(projectRoot, task.dir))),
    issues
  };
}

function legacyCloseRelevantSourceRelativePaths(projectRoot: string, taskDir: string): string[] {
  return [
    path.relative(projectRoot, path.join(taskDir, 'TASK.md')),
    path.relative(projectRoot, path.join(taskDir, 'PLAN.md')),
    path.relative(projectRoot, path.join(taskDir, 'CONTEXT.md')),
    path.relative(projectRoot, path.join(taskDir, 'FILES.md')),
    path.relative(projectRoot, path.join(taskDir, 'ACCEPTANCE.md')),
    path.relative(projectRoot, path.join(taskDir, 'TESTS.md')),
    path.relative(projectRoot, path.join(taskDir, 'RISKS.md')),
    path.relative(projectRoot, path.join(taskDir, 'DECISIONS.md')),
    path.relative(projectRoot, path.join(taskDir, 'HANDOFF.md')),
    path.join('docs', 'TASK_BOARD.md')
  ]
    .map(toPortablePath)
    .sort();
}

function hashCloseRelevantSource(projectRoot: string, taskDir: string): string {
  const taskId = path.basename(taskDir).match(/^(T-\d{4})-/)?.[1];
  if (!taskId) return hashText(JSON.stringify({ legacyPaths: legacyCloseRelevantSourceRelativePaths(projectRoot, taskDir) }));
  return createTaskCloseSourceReport(projectRoot, taskId).sourceHash;
}

function hashFileIfPresent(projectRoot: string, relativePath: string): string {
  const absolutePath = path.join(projectRoot, relativePath);
  if (!fs.existsSync(absolutePath)) return hashText(JSON.stringify({ path: relativePath, missing: true }));
  return `sha256:${crypto.createHash('sha256').update(fs.readFileSync(absolutePath)).digest('hex')}`;
}

function taskBoardRowSnapshot(projectRoot: string, taskId: string): Record<string, string | boolean> {
  const taskBoardPath = path.join(projectRoot, 'docs', 'TASK_BOARD.md');
  const row = fs.existsSync(taskBoardPath) ? parseTaskBoard(fs.readFileSync(taskBoardPath, 'utf8')).rows.find((candidate) => candidate.id === taskId) : undefined;
  return {
    selector: `task:${taskId}:command-owned-cells`,
    present: row !== undefined,
    id: row?.id ?? taskId,
    title: row?.title ?? '',
    status: row?.status ?? '',
    targets: row?.targets ?? '',
    capsule: row?.capsule ?? '',
    result: row?.result ?? ''
  };
}

function handoffSummarySnapshot(handoffPath: string): Record<string, string> {
  if (!fs.existsSync(handoffPath)) return { present: 'false' };
  const content = fs.readFileSync(handoffPath, 'utf8');
  return {
    present: 'true',
    lastCompleted: normalizeSnapshotText(readMarkdownSection(content, '## Last Completed')),
    preCloseOperatorAction: normalizeSnapshotText(readHandoffContinuationSection(content, 'pre-close').content),
    postCloseContinuation: normalizeSnapshotText(readHandoffContinuationSection(content, 'post-close').content),
    nextRecommendedStep: normalizeSnapshotText(readMarkdownSection(content, '## Next Recommended Step')),
    carryForwardWarnings: normalizeSnapshotText(readMarkdownSection(content, '## Carry Forward Warnings'))
  };
}

function normalizeSnapshotText(value: string): string {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
}

function closeSourceExcludedRawInputs(taskPath: string): string[] {
  return [
    `${taskPath}/EVIDENCE.md`,
    `${taskPath}/evidence.jsonl`,
    `${taskPath}/HANDOFF.md`,
    'docs/TASK_BOARD.md'
  ];
}

interface SlotRegistryMetadata {
  slotRegistryVersion?: number;
  slotRegistryHash: string;
}

function readSlotRegistryMetadata(projectRoot: string): SlotRegistryMetadata {
  const registryPath = path.join(projectRoot, '.hadara', 'slot-registry.json');
  if (!fs.existsSync(registryPath)) {
    return { slotRegistryHash: hashText(JSON.stringify({ path: '.hadara/slot-registry.json', missing: true })) };
  }
  const content = fs.readFileSync(registryPath, 'utf8');
  let slotRegistryVersion: number | undefined;
  try {
    const parsed = JSON.parse(content) as { registryVersion?: unknown };
    if (typeof parsed.registryVersion === 'number') slotRegistryVersion = parsed.registryVersion;
  } catch {
    // Hash still records the exact registry bytes even when the registry is malformed.
  }
  return {
    ...(slotRegistryVersion == null ? {} : { slotRegistryVersion }),
    slotRegistryHash: hashText(content)
  };
}

function hashText(content: string): string {
  return `sha256:${crypto.createHash('sha256').update(content, 'utf8').digest('hex')}`;
}

function hashObject(value: unknown): string {
  return hashText(JSON.stringify(value));
}

export function executeGuardedTaskCloseEvidence(projectRoot: string, report: TaskCloseReport, guard: TaskCloseProofAppendGuard): void {
  if (report.closeEvidenceWrite?.duplicateAction === 'no-op') {
    report.closeEvidence.appended = false;
    return;
  }
  revalidateCloseProofAppendState(projectRoot, report, guard);
  const task = findTaskCapsule(projectRoot, report.taskId);
  const recheckedWrite = task
    ? createCloseEvidenceWritePlan(
        path.join(task.dir, 'evidence.jsonl'),
        report.taskId,
        report.validation.validatedBeforeCloseEvidenceSourceHash,
        report.validation.validatedBeforeCloseEvidenceReportHash,
        report.ok
      )
    : undefined;
  if (recheckedWrite) {
    if (recheckedWrite.duplicateAction === 'no-op') {
      report.closeEvidenceWrite = {
        ...recheckedWrite,
        executeRecheck: {
          performed: true,
          duplicateFound: true,
          action: 'no-op'
        }
      };
      report.closeEvidence.planned = false;
      report.closeEvidence.appended = false;
      report.nextActions = createNextActions(report.taskId, report.ok, report.mode, report.closeEvidenceWrite);
      const primaryNextAction = selectPrimaryNextAction(report.nextActions);
      if (primaryNextAction) report.primaryNextAction = primaryNextAction;
      return;
    }
    report.closeEvidenceWrite = {
      ...recheckedWrite,
      executeRecheck: {
        performed: true,
        duplicateFound: false,
        action: 'append'
      }
    };
  }
  const result = appendEvidenceWithResult(projectRoot, {
    taskId: report.taskId,
    kind: 'command-log',
    summary: report.closeEvidence.summary,
    result: report.closeEvidence.result,
    visibility: 'public',
    tags: createCloseEvidenceTags(report),
    idempotencyKey: report.closeEvidenceWrite?.idempotencyKey,
    actor: report.actor,
    closeEvidenceSnapshot: report.closeEvidence.closeEvidenceSnapshot
  });
  report.closeEvidence.appended = true;
  report.closeEvidence.markdownPath = toPortablePath(path.relative(projectRoot, result.markdownPath));
  if (task) {
    report.closeEvidence.evidencePath = toPortablePath(path.relative(projectRoot, path.join(task.dir, 'evidence.jsonl')));
  }
}

export function assertTaskCloseProofAppendGuardAuthorityBeforeMutation(
  projectRoot: string,
  taskId: string,
  guard: TaskCloseProofAppendGuard,
  currentPlan: {
    planHash: string;
    guardedWrites: CloseGuardedWrite[];
  }
): void {
  const marker = readRequiredCloseOperationMarker(projectRoot, taskId, guard, {
    allowedPhases: ['applying', 'verifying', 'proof-pending'],
    proofRequired: false,
    missingMessage: 'Task close operation marker is missing before guarded writes.',
    malformedMessage: 'Task close operation marker is missing or malformed before guarded writes.'
  });
  const markerHasAppliedTaskLocalWrites = marker.expectedWrites
    .filter((write) => write.writeBoundary === 'task-local')
    .some((write) => classifyPersistedTaskLocalWrite(projectRoot, write) === 'after');
  if (!markerHasAppliedTaskLocalWrites && guard.planHash !== currentPlan.planHash) {
    throw new TaskCloseProofAppendRevalidationError({
      severity: 'error',
      code: 'TASK_CLOSE_PROOF_APPEND_PLAN_HASH_MISMATCH',
      message: `Task close proof append guard plan hash does not match the reviewed close plan for ${taskId}; refusing before mutation.`,
      path: toPortablePath(path.relative(projectRoot, path.join(projectRoot, guard.markerPath))),
      fixHint: 'Rerun task close so the persisted operation marker and reviewed close plan are created from the same current filesystem state.',
      example: `hadara task close --task ${taskId} --json`
    });
  }
  const reviewedTaskLocalWrites = normalizeReviewedTaskLocalWrites(currentPlan.guardedWrites);
  const markerTaskLocalWrites = normalizePersistedPendingTaskLocalWrites(projectRoot, marker.expectedWrites);
  const guardTaskLocalWrites = normalizePersistedPendingTaskLocalWrites(projectRoot, guard.expectedWrites);
  if (JSON.stringify(markerTaskLocalWrites) !== JSON.stringify(reviewedTaskLocalWrites)) {
    throw new TaskCloseProofAppendRevalidationError({
      severity: 'error',
      code: 'TASK_CLOSE_PROOF_APPEND_GUARDED_WRITES_MISMATCH',
      message: `Task close operation marker task-local expected writes do not match the reviewed guarded writes for ${taskId}; refusing before mutation.`,
      path: toPortablePath(path.relative(projectRoot, path.join(projectRoot, guard.markerPath))),
      fixHint: 'Rerun task close so the operation marker write set is bound to the reviewed close plan.',
      example: `hadara task close --task ${taskId} --json`
    });
  }
  if (JSON.stringify(guardTaskLocalWrites) !== JSON.stringify(reviewedTaskLocalWrites)) {
    throw new TaskCloseProofAppendRevalidationError({
      severity: 'error',
      code: 'TASK_CLOSE_PROOF_APPEND_GUARD_WRITES_MISMATCH',
      message: `Task close proof append guard task-local expected writes do not match the reviewed guarded writes for ${taskId}; refusing before mutation.`,
      path: toPortablePath(path.relative(projectRoot, path.join(projectRoot, guard.markerPath))),
      fixHint: 'Rerun task close through the public transaction route so the guard is derived from the reviewed close plan.',
      example: `hadara task close --task ${taskId} --json`
    });
  }
}

interface PersistedTaskLocalExpectedWrite {
  path: string;
  writeBoundary: string;
  action?: string;
  field?: string;
  expectedBeforeExists?: boolean;
  expectedBeforeHash?: string;
  afterHash?: string;
}

interface NormalizedTaskLocalWrite {
  path: string;
  action: string | null;
  field: string | null;
  expectedBeforeExists: boolean | null;
  expectedBeforeHash: string | null;
  afterHash: string | null;
}

function normalizeReviewedTaskLocalWrites(writes: CloseGuardedWrite[]): NormalizedTaskLocalWrite[] {
  return writes.map((write) => ({
    path: write.path,
    action: write.action,
    field: write.field,
    expectedBeforeExists: write.expectedBeforeExists,
    expectedBeforeHash: write.expectedBeforeHash,
    afterHash: write.afterHash
  })).sort(compareNormalizedTaskLocalWrite);
}

function normalizePersistedTaskLocalWrites(writes: PersistedTaskLocalExpectedWrite[]): NormalizedTaskLocalWrite[] {
  return writes
    .filter((write) => write.writeBoundary === 'task-local')
    .map((write) => ({
      path: write.path,
      action: write.action ?? null,
      field: write.field ?? null,
      expectedBeforeExists: typeof write.expectedBeforeExists === 'boolean' ? write.expectedBeforeExists : null,
      expectedBeforeHash: typeof write.expectedBeforeHash === 'string' ? write.expectedBeforeHash : null,
      afterHash: typeof write.afterHash === 'string' ? write.afterHash : null
    }))
    .sort(compareNormalizedTaskLocalWrite);
}

function normalizePersistedPendingTaskLocalWrites(projectRoot: string, writes: PersistedTaskLocalExpectedWrite[]): NormalizedTaskLocalWrite[] {
  return normalizePersistedTaskLocalWrites(
    writes.filter((write) => write.writeBoundary === 'task-local' && classifyPersistedTaskLocalWrite(projectRoot, write) !== 'after')
  );
}

function compareNormalizedTaskLocalWrite(left: NormalizedTaskLocalWrite, right: NormalizedTaskLocalWrite): number {
  return JSON.stringify(left).localeCompare(JSON.stringify(right));
}

function revalidateCloseProofAppendState(projectRoot: string, report: TaskCloseReport, guard: TaskCloseProofAppendGuard): void {
  const task = findTaskCapsule(projectRoot, report.taskId);
  if (!task) {
    throw new TaskCloseProofAppendRevalidationError({
      severity: 'error',
      code: 'TASK_CLOSE_PROOF_APPEND_TASK_MISSING',
      message: `Task Capsule disappeared before proof append for ${report.taskId}; refusing to append close proof.`,
      path: toPortablePath(path.relative(projectRoot, path.join(projectRoot, guard.markerPath))),
      fixHint: 'Inspect the task-close operation marker and restore or intentionally clean up the missing Task Capsule before retrying close.',
      example: `hadara task close --task ${report.taskId} --json`
    });
  }

  const actualSourceHash = hashCloseRelevantSource(projectRoot, task.dir);
  const expectedSourceHash = report.validation.validatedBeforeCloseEvidenceSourceHash;
  if (actualSourceHash !== expectedSourceHash) {
    throw new TaskCloseProofAppendRevalidationError({
      severity: 'error',
      code: 'TASK_CLOSE_PROOF_APPEND_SOURCE_HASH_CHANGED',
      message: `Close source changed before proof append for ${report.taskId}; refusing to append stale close proof.`,
      path: toPortablePath(path.relative(projectRoot, task.dir)),
      fixHint: 'Rerun task close so validation and close proof are computed from the current filesystem state.',
      example: `hadara task close --task ${report.taskId} --json`
    });
  }

  const marker = readRequiredCloseOperationMarker(projectRoot, report.taskId, guard);
  const taskLocalWrites = marker.expectedWrites
    .map((write, index) => ({ write, sequence: index + 1 }))
    .filter((entry) => entry.write.writeBoundary === 'task-local');
  const notAfter = taskLocalWrites
    .map(({ write, sequence }) => ({ sequence, status: classifyPersistedTaskLocalWrite(projectRoot, write) }))
    .filter((entry) => entry.status !== 'after');
  if (notAfter.length > 0) {
    throw new TaskCloseProofAppendRevalidationError({
      severity: 'error',
      code: 'TASK_CLOSE_PROOF_APPEND_EXPECTED_WRITES_NOT_AFTER',
      message: `Task-local expected writes were not all applied before proof append for ${report.taskId}; refusing to append stale close proof.`,
      path: toPortablePath(path.relative(projectRoot, path.join(projectRoot, '.hadara', 'local', 'task-close', `${safeFilePart(report.taskId)}.json`))),
      fixHint: 'Rerun task close and inspect recovery details if the operation cannot resume safely.',
      example: `hadara task close --task ${report.taskId} --json`
    });
  }
}

function readRequiredCloseOperationMarker(
  projectRoot: string,
  taskId: string,
  guard: TaskCloseProofAppendGuard,
  options: {
    allowedPhases: string[];
    proofRequired: boolean;
    missingMessage: string;
    malformedMessage: string;
  } = {
    allowedPhases: ['proof-pending'],
    proofRequired: true,
    missingMessage: 'Task close operation marker is missing before proof append.',
    malformedMessage: 'Task close operation marker is missing or malformed before proof append.'
  }
): { expectedWrites: PersistedTaskLocalExpectedWrite[] } {
  const markerPath = path.join(projectRoot, guard.markerPath);
  if (!fs.existsSync(markerPath)) {
    throwProofAppendGuardIssue(projectRoot, taskId, guard, 'TASK_CLOSE_PROOF_APPEND_MARKER_MISSING', options.missingMessage);
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(fs.readFileSync(markerPath, 'utf8')) as Record<string, unknown>;
  } catch {
    throwProofAppendGuardIssue(projectRoot, taskId, guard, 'TASK_CLOSE_PROOF_APPEND_MARKER_MALFORMED', options.malformedMessage);
  }
  const expectedWrites = parsed.expectedWrites;
  const proof = parsed.proof && typeof parsed.proof === 'object' ? parsed.proof as { idempotencyKey?: unknown; outcome?: unknown } : undefined;
  const mismatches: string[] = [];
  if (parsed.taskId !== guard.taskId) mismatches.push('taskId');
  if (parsed.operationId !== guard.operationId) mismatches.push('operationId');
  if (parsed.idempotencyKey !== guard.operationIdempotencyKey) mismatches.push('idempotencyKey');
  if (parsed.closeBasisHash !== guard.closeBasisHash) mismatches.push('closeBasisHash');
  if (parsed.planHash !== guard.planHash) mismatches.push('planHash');
  if (parsed.writeSetHash !== guard.writeSetHash) mismatches.push('writeSetHash');
  if (typeof parsed.phase !== 'string' || !options.allowedPhases.includes(parsed.phase)) mismatches.push('phase');
  if (options.proofRequired && guard.proofIdempotencyKey && proof?.idempotencyKey !== guard.proofIdempotencyKey) mismatches.push('proof.idempotencyKey');
  if (!Array.isArray(expectedWrites)) mismatches.push('expectedWrites');
  if (Array.isArray(expectedWrites)) {
    if (hashObject(expectedWrites) !== guard.writeSetHash) mismatches.push('hash(expectedWrites)');
    if (hashObject(expectedWrites) !== hashObject(guard.expectedWrites)) mismatches.push('expectedWrites');
  }
  if (mismatches.length > 0) {
    throwProofAppendGuardIssue(
      projectRoot,
      taskId,
      guard,
      'TASK_CLOSE_PROOF_APPEND_MARKER_MISMATCH',
      `Task close operation marker no longer matches proof append guard (${mismatches.join(', ')}).`
    );
  }
  const markerExpectedWrites = Array.isArray(expectedWrites) ? expectedWrites : [];
  return {
    expectedWrites: markerExpectedWrites
      .filter((write): write is PersistedTaskLocalExpectedWrite =>
        Boolean(write && typeof write === 'object' && typeof (write as PersistedTaskLocalExpectedWrite).path === 'string')
      )
  };
}

function throwProofAppendGuardIssue(
  projectRoot: string,
  taskId: string,
  guard: TaskCloseProofAppendGuard,
  code: string,
  message: string
): never {
  throw new TaskCloseProofAppendRevalidationError({
    severity: 'error',
    code,
    message,
    path: toPortablePath(path.relative(projectRoot, path.join(projectRoot, guard.markerPath))),
    fixHint: 'Inspect the local task-close operation marker and rerun task close only after the recovery state is understood.',
    example: `hadara task close --task ${taskId} --json`
  });
}

function classifyPersistedTaskLocalWrite(
  projectRoot: string,
  write: PersistedTaskLocalExpectedWrite
): 'before' | 'after' | 'conflict' | 'missing-conflict' {
  if (write.writeBoundary !== 'task-local') return 'conflict';
  if (typeof write.expectedBeforeExists !== 'boolean' || typeof write.expectedBeforeHash !== 'string' || typeof write.afterHash !== 'string') return 'conflict';
  const absolutePath = path.resolve(projectRoot, write.path);
  if (!isInside(projectRoot, absolutePath)) return 'conflict';
  const exists = fs.existsSync(absolutePath);
  if (!exists && write.expectedBeforeExists) return 'missing-conflict';
  const content = exists ? fs.readFileSync(absolutePath, 'utf8') : '';
  const currentHash = hashText(content);
  if (currentHash === write.afterHash) return 'after';
  if (exists === write.expectedBeforeExists && currentHash === write.expectedBeforeHash) return 'before';
  return exists ? 'conflict' : 'missing-conflict';
}

function safeFilePart(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, '_');
}

export interface TaskAuditCloseReport {
  schemaVersion: 'hadara.task.audit_close.v1';
  command: 'task.audit-close';
  ok: boolean;
  taskId: string;
  projectRoot: string;
  actor: HadaraActorContext;
  summary: {
    closeEvidenceRecords: number;
    blockers: number;
    warnings: number;
  };
  currentValidationReportHash: string;
  currentSourceHash: string;
  currentSlotRegistryHash: string;
  currentSlotRegistryVersion?: number;
  currentCloseEvidenceSnapshot?: CloseEvidenceSnapshot;
  latestCloseEvidence?: {
    time: string;
    id?: string;
    summary: string;
    result: string;
    validationReportHash?: string;
    sourceHash?: string;
    slotRegistryHash?: string;
    slotRegistryVersion?: number;
    closeEvidenceSnapshot?: CloseEvidenceSnapshot;
  };
  auditVerdict: TaskAuditCloseVerdict;
  closeEvidenceAudit?: TaskCloseEvidenceAudit;
  nextActions: TaskCloseNextAction[];
  primaryNextAction?: TaskCloseNextAction;
  issues: TaskCloseIssue[];
}

export interface TaskCloseEvidenceAudit {
  latestCloseEvidenceId?: string;
  supersededCloseEvidenceIds: string[];
  duplicateCloseEvidenceCount: number;
  verdict: 'valid' | 'not-closed' | 'duplicate-warning' | 'stale' | 'unknown';
}

export interface TaskAuditCloseVerdict {
  phase: 'post-close-audit';
  verdict: 'closed-valid' | 'not-closed' | 'close-evidence-invalid' | 'closed-with-drift-warnings';
  closeEvidenceFound: boolean;
  closeEvidenceValid: boolean;
  reportHashMatches?: boolean;
  sourceHashMatches?: boolean;
  slotRegistryHashMatches?: boolean;
  recordedValidationReportHash?: string;
  recordedSourceHash?: string;
  recordedSlotRegistryHash?: string;
  recordedSlotRegistryVersion?: number;
  currentValidationReportHash: string;
  currentSourceHash: string;
  currentSlotRegistryHash: string;
  currentSlotRegistryVersion?: number;
  blockers: number;
  warnings: number;
  writeBoundary: 'read-only';
  model: 'validation-close-audit';
}

export interface TaskAuditCloseOptions {
  actor?: HadaraActorContext;
  closePlan?: TaskCloseReport;
}

export function createTaskAuditCloseReport(projectRoot: string, taskId: string, options: TaskAuditCloseOptions = {}): TaskAuditCloseReport {
  const actor = options.actor ?? defaultTaskLifecycleActor();
  const issues: TaskCloseIssue[] = [];
  const task = findTaskCapsule(projectRoot, taskId);
  if (!task) {
    issues.push({ severity: 'error', code: 'TASK_NOT_FOUND', message: `Task Capsule not found: ${taskId}` });
    return buildAuditReport(projectRoot, taskId, 'sha256:missing-task', 'sha256:missing-task', 'sha256:missing-task', undefined, undefined, [], issues, undefined, actor);
  }

  const closePlan = options.closePlan ?? createTaskCloseReport(projectRoot, taskId, 'dry-run', { actor });
  const evidencePath = path.join(task.dir, 'evidence.jsonl');
  const records = readCloseEvidenceRecords(evidencePath);
  const closeEvidenceAudit = createCloseEvidenceAudit(records, taskId);
  if (records.length === 0) {
    issues.push({
      severity: 'error',
      code: 'TASK_CLOSE_EVIDENCE_MISSING',
      message: 'No command-log close evidence record was found for this task.',
      path: toPortablePath(path.relative(projectRoot, evidencePath))
    });
  }
  const latest = closeEvidenceAudit.latestRecord;
  const latestHash = latest ? extractReportHash(latest.summary) : undefined;
  const latestSourceHash = latest ? extractSourceHash(latest.summary) : undefined;
  const latestSlotRegistryHash = latest ? extractSlotRegistryHash(latest.summary) : undefined;
  const currentSnapshot = closePlan.closeEvidence.closeEvidenceSnapshot ?? createCloseEvidenceSnapshot(projectRoot, task.dir, taskId);
  if (latest && latest.kind !== 'command-log') {
    issues.push({
      severity: 'error',
      code: 'TASK_CLOSE_EVIDENCE_KIND_INVALID',
      message: 'Close evidence must use command-log kind.',
      path: toPortablePath(path.relative(projectRoot, evidencePath))
    });
  }
  if (latest && latest.result !== 'passed') {
    issues.push({
      severity: 'error',
      code: 'TASK_CLOSE_EVIDENCE_RESULT_INVALID',
      message: 'Close evidence should record a passed result.',
      path: toPortablePath(path.relative(projectRoot, evidencePath))
    });
  }
  if (latest && !latestHash) {
    issues.push({
      severity: 'warning',
      code: 'TASK_CLOSE_EVIDENCE_HASH_MISSING',
      message: 'Latest close evidence does not include a validation report hash.',
      path: toPortablePath(path.relative(projectRoot, evidencePath))
    });
  } else if (latestHash && latestHash !== closePlan.validation.validatedBeforeCloseEvidenceReportHash) {
    issues.push({
      severity: 'warning',
      code: 'TASK_CLOSE_AUDIT_CURRENT_REPORT_HASH_DRIFT',
      message: 'Current diagnostic report hash differs from the latest close evidence hash.',
      path: toPortablePath(path.relative(projectRoot, evidencePath))
    });
  }
  if (latest && !latestSourceHash) {
    issues.push({
      severity: 'warning',
      code: 'TASK_CLOSE_EVIDENCE_SOURCE_HASH_MISSING',
      message: 'Latest close evidence does not include a close-relevant source hash.',
      path: toPortablePath(path.relative(projectRoot, evidencePath))
    });
  } else if (latestSourceHash && latestSourceHash !== closePlan.validation.validatedBeforeCloseEvidenceSourceHash) {
    issues.push({
      severity: 'warning',
      code: 'TASK_CLOSE_AUDIT_SOURCE_HASH_DRIFT',
      message: 'Current close-relevant source hash differs from the latest close evidence source hash.',
      path: toPortablePath(path.relative(projectRoot, evidencePath))
    });
  }
  if (latest && !latestSlotRegistryHash) {
    issues.push({
      severity: 'warning',
      code: 'SLOT_REGISTRY_HASH_MISSING_IN_CLOSE_PROOF',
      message: 'Latest close evidence does not include a slot registry hash.',
      path: toPortablePath(path.relative(projectRoot, evidencePath))
    });
  } else if (latestSlotRegistryHash && latestSlotRegistryHash !== closePlan.validation.slotRegistryHash) {
    issues.push({
      severity: 'warning',
      code: 'TASK_CLOSE_AUDIT_SLOT_REGISTRY_HASH_DRIFT',
      message: 'Current slot registry hash differs from the latest close evidence slot registry hash.',
      path: toPortablePath(path.relative(projectRoot, evidencePath))
    });
  }
  if (latest && !latest.closeEvidenceSnapshot) {
    issues.push({
      severity: 'warning',
      code: 'EVIDENCE_SNAPSHOT_MISSING',
      message: 'Latest close evidence does not include a normalized evidence readiness snapshot.',
      path: toPortablePath(path.relative(projectRoot, evidencePath))
    });
  } else if (latest?.closeEvidenceSnapshot && latest.closeEvidenceSnapshot.evidenceSummaryHash !== currentSnapshot.evidenceSummaryHash) {
    issues.push({
      severity: 'warning',
      code: 'EVIDENCE_SNAPSHOT_DRIFT',
      message: 'Current evidence readiness snapshot differs from the latest close evidence snapshot.',
      path: toPortablePath(path.relative(projectRoot, evidencePath))
    });
  }

  return buildAuditReport(
    projectRoot,
    taskId,
    closePlan.validation.validatedBeforeCloseEvidenceReportHash,
    closePlan.validation.validatedBeforeCloseEvidenceSourceHash,
    closePlan.validation.slotRegistryHash,
    closePlan.validation.slotRegistryVersion,
    currentSnapshot,
    records,
    issues,
    closeEvidenceAudit,
    actor
  );
}

export function formatTaskAuditCloseReport(report: TaskAuditCloseReport): string {
  const lines = [
    `[HADARA] Task Close Audit: ${report.taskId}`,
    '',
    'State',
    `- Closed: ${report.summary.closeEvidenceRecords > 0 ? 'yes' : 'no'}`,
    `- Close evidence records: ${report.summary.closeEvidenceRecords}`,
    '',
    'Close Evidence'
  ];
  if (report.latestCloseEvidence) {
    lines.push(`- Latest: ${report.latestCloseEvidence.result} / ${report.latestCloseEvidence.time}`);
    if (report.latestCloseEvidence.validationReportHash) lines.push(`- Report hash: ${report.latestCloseEvidence.validationReportHash}`);
    if (report.latestCloseEvidence.sourceHash) lines.push(`- Source hash: ${report.latestCloseEvidence.sourceHash}`);
    if (report.latestCloseEvidence.slotRegistryHash) lines.push(`- Slot registry hash: ${report.latestCloseEvidence.slotRegistryHash}`);
  } else {
    lines.push('- Latest: none');
  }
  lines.push(
    '',
    'Audit',
    `- Verdict: ${report.auditVerdict.verdict}`,
    `- Blockers: ${report.summary.blockers}`,
    `- Warnings: ${report.summary.warnings}`,
    '',
    'Suggested next'
  );
  if (report.ok) {
    lines.push('- No immediate actions.');
  } else {
    lines.push(`1. hadara task close --task ${report.taskId} --dry-run --json`);
  }
  if (report.issues.length > 0) {
    lines.push('', 'Issues');
    for (const issue of report.issues) lines.push(`- [${issue.severity}] ${issue.code}: ${issue.message}`);
  }
  return lines.join('\n');
}

function buildAuditReport(
  projectRoot: string,
  taskId: string,
  currentHash: string,
  currentSourceHash: string,
  currentSlotRegistryHash: string,
  currentSlotRegistryVersion: number | undefined,
  currentCloseEvidenceSnapshot: CloseEvidenceSnapshot | undefined,
  records: CloseEvidenceRecord[],
  issues: TaskCloseIssue[],
  closeEvidenceAudit?: InternalCloseEvidenceAudit,
  actor: HadaraActorContext = defaultTaskLifecycleActor()
): TaskAuditCloseReport {
  const latest = closeEvidenceAudit?.latestRecord ?? records.at(-1);
  const nextActions = createAuditNextActions(taskId, latest === undefined);
  const auditVerdict = createAuditVerdict(currentHash, currentSourceHash, currentSlotRegistryHash, currentSlotRegistryVersion, latest, issues);
  return {
    schemaVersion: 'hadara.task.audit_close.v1',
    command: 'task.audit-close',
    ok: !issues.some((issue) => issue.severity === 'error'),
    taskId,
    projectRoot,
    actor,
    summary: {
      closeEvidenceRecords: records.length,
      blockers: issues.filter((issue) => issue.severity === 'error').length,
      warnings: issues.filter((issue) => issue.severity === 'warning').length
    },
    currentValidationReportHash: currentHash,
    currentSourceHash,
    currentSlotRegistryHash,
    ...(currentSlotRegistryVersion == null ? {} : { currentSlotRegistryVersion }),
    ...(currentCloseEvidenceSnapshot ? { currentCloseEvidenceSnapshot } : {}),
    ...(latest
      ? {
          latestCloseEvidence: {
            time: latest.time,
            ...(latest.id ? { id: latest.id } : {}),
            summary: latest.summary,
            result: latest.result,
            ...(extractReportHash(latest.summary) ? { validationReportHash: extractReportHash(latest.summary) } : {}),
            ...(extractSourceHash(latest.summary) ? { sourceHash: extractSourceHash(latest.summary) } : {}),
            ...(extractSlotRegistryHash(latest.summary) ? { slotRegistryHash: extractSlotRegistryHash(latest.summary) } : {}),
            ...(extractSlotRegistryVersion(latest.summary) == null ? {} : { slotRegistryVersion: extractSlotRegistryVersion(latest.summary) }),
            ...(latest.closeEvidenceSnapshot ? { closeEvidenceSnapshot: latest.closeEvidenceSnapshot } : {})
          }
        }
      : {}),
    auditVerdict,
    ...(closeEvidenceAudit
      ? {
          closeEvidenceAudit: {
            ...(closeEvidenceAudit.latestRecord?.id ? { latestCloseEvidenceId: closeEvidenceAudit.latestRecord.id } : {}),
            supersededCloseEvidenceIds: closeEvidenceAudit.supersededCloseEvidenceIds,
            duplicateCloseEvidenceCount: closeEvidenceAudit.duplicateCloseEvidenceCount,
            verdict: createCloseEvidenceAuditVerdict(auditVerdict, closeEvidenceAudit.duplicateCloseEvidenceCount)
          }
        }
      : {}),
    nextActions,
    ...(selectPrimaryNextAction(nextActions) ? { primaryNextAction: selectPrimaryNextAction(nextActions) } : {}),
    issues
  };
}

function createAuditNextActions(taskId: string, closeMissing: boolean): TaskCloseNextAction[] {
  if (!closeMissing) return [];
  return [
    createTaskLifecycleNextAction({
      id: 'close-first',
      required: true,
      command: `hadara task close --task ${taskId} --dry-run --json`,
      message: 'Review task close evidence planning before inspecting close proof.',
      writeBoundary: 'read-only',
      recommendedActorRole: 'worker',
      requiresBeforeHash: false,
      stalePlanRisk: 'none'
    })
  ];
}

function createAuditVerdict(
  currentHash: string,
  currentSourceHash: string,
  currentSlotRegistryHash: string,
  currentSlotRegistryVersion: number | undefined,
  latest: CloseEvidenceRecord | undefined,
  issues: TaskCloseIssue[]
): TaskAuditCloseVerdict {
  const blockers = issues.filter((issue) => issue.severity === 'error').length;
  const warnings = issues.filter((issue) => issue.severity === 'warning').length;
  const recordedValidationReportHash = latest ? extractReportHash(latest.summary) : undefined;
  const recordedSourceHash = latest ? extractSourceHash(latest.summary) : undefined;
  const recordedSlotRegistryHash = latest ? extractSlotRegistryHash(latest.summary) : undefined;
  const recordedSlotRegistryVersion = latest ? extractSlotRegistryVersion(latest.summary) : undefined;
  const closeEvidenceFound = latest !== undefined;
  const closeEvidenceValid = closeEvidenceFound && latest.kind === 'command-log' && latest.result === 'passed';
  let verdict: TaskAuditCloseVerdict['verdict'] = 'closed-valid';
  if (!closeEvidenceFound) {
    verdict = 'not-closed';
  } else if (!closeEvidenceValid || blockers > 0) {
    verdict = 'close-evidence-invalid';
  } else if (warnings > 0) {
    verdict = 'closed-with-drift-warnings';
  }

  return {
    phase: 'post-close-audit',
    verdict,
    closeEvidenceFound,
    closeEvidenceValid,
    ...(recordedValidationReportHash ? { recordedValidationReportHash, reportHashMatches: recordedValidationReportHash === currentHash } : {}),
    ...(recordedSourceHash ? { recordedSourceHash, sourceHashMatches: recordedSourceHash === currentSourceHash } : {}),
    ...(recordedSlotRegistryHash ? { recordedSlotRegistryHash, slotRegistryHashMatches: recordedSlotRegistryHash === currentSlotRegistryHash } : {}),
    ...(recordedSlotRegistryVersion == null ? {} : { recordedSlotRegistryVersion }),
    currentValidationReportHash: currentHash,
    currentSourceHash,
    currentSlotRegistryHash,
    ...(currentSlotRegistryVersion == null ? {} : { currentSlotRegistryVersion }),
    blockers,
    warnings,
    writeBoundary: 'read-only',
    model: 'validation-close-audit'
  };
}

function createCloseEvidenceSnapshot(projectRoot: string, taskDir: string, taskId: string): CloseEvidenceSnapshot {
  const taskPath = path.join(taskDir, 'TASK.md');
  const taskContent = fs.existsSync(taskPath) ? fs.readFileSync(taskPath, 'utf8') : '';
  const acceptancePath = path.join(taskDir, 'ACCEPTANCE.md');
  const acceptanceContent = fs.existsSync(acceptancePath) ? fs.readFileSync(acceptancePath, 'utf8') : taskContent;
  const acceptance = analyzeAcceptanceReadiness(acceptanceContent);
  const referenceResolution = resolveTaskEvidenceReferences(projectRoot, taskId);
  // Reuse the same resolution-aware analyzer evidence lint uses (resolves:/supersedes:
  // markers, legacy same-category fallback, residual-risk documentation) instead of an
  // independent outcome-only check, so a failure this snapshot has already cleared does
  // not stay flagged as unresolved.
  const validRecords = readValidPersistedEvidenceRecords(path.join(taskDir, 'evidence.jsonl'), taskId);
  const normalizedRecords = normalizeEvidenceRecordsWithSourceLines(validRecords, { taskDir });
  const taskDocs = readTaskDocs(taskDir);
  const unresolvedEvidenceClassifications = [
    ...findUnresolvedFailedEvidence(normalizedRecords, taskDocs).map((record) => ({ evidenceRef: record.id, outcome: 'failed' as const, summary: record.summary })),
    ...findUnexplainedBlockedEvidence(normalizedRecords, taskDocs).map((record) => ({ evidenceRef: record.id, outcome: 'blocked' as const, summary: record.summary }))
  ].filter((item) => !normalizedRecords.find((record) => record.id === item.evidenceRef)?.tags.includes('close-proof'));
  const snapshotWithoutHash = {
    requiredAcceptanceIds: acceptance.rows.filter((row) => row.required).map((row) => row.id).sort(),
    evidenceRefsUsedForReadiness: referenceResolution.resolvedIds,
    evidenceReferenceSources: referenceResolution.references
      .filter((reference) => reference.resolved)
      .map(({ id, sourcePath, section, rowId, field }) => ({ id, sourcePath, section, ...(rowId ? { rowId } : {}), field }))
      .sort((a, b) => `${a.sourcePath}:${a.section}:${a.rowId ?? ''}:${a.field}:${a.id}`.localeCompare(`${b.sourcePath}:${b.section}:${b.rowId ?? ''}:${b.field}:${b.id}`)),
    unresolvedEvidenceRefs: referenceResolution.unresolved,
    latestFailedOrBlockedEvidenceRefs: unresolvedEvidenceClassifications.map((item) => item.evidenceRef).sort(),
    unresolvedEvidenceClassifications: unresolvedEvidenceClassifications.sort((a, b) => a.evidenceRef.localeCompare(b.evidenceRef))
  };
  return {
    ...snapshotWithoutHash,
    evidenceSummaryHash: hashText(JSON.stringify(snapshotWithoutHash))
  };
}

function isCloseEvidenceSnapshot(value: unknown): value is CloseEvidenceSnapshot {
  if (!value || typeof value !== 'object') return false;
  const snapshot = value as CloseEvidenceSnapshot;
  return (
    Array.isArray(snapshot.requiredAcceptanceIds) &&
    Array.isArray(snapshot.evidenceRefsUsedForReadiness) &&
    (snapshot.evidenceReferenceSources === undefined || Array.isArray(snapshot.evidenceReferenceSources)) &&
    (snapshot.unresolvedEvidenceRefs === undefined || (Array.isArray(snapshot.unresolvedEvidenceRefs) && snapshot.unresolvedEvidenceRefs.length === 0)) &&
    Array.isArray(snapshot.latestFailedOrBlockedEvidenceRefs) &&
    Array.isArray(snapshot.unresolvedEvidenceClassifications) &&
    typeof snapshot.evidenceSummaryHash === 'string'
  );
}

function readCloseEvidenceRecords(evidencePath: string): CloseEvidenceRecord[] {
  if (!fs.existsSync(evidencePath)) return [];
  return fs
    .readFileSync(evidencePath, 'utf8')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .flatMap((line) => {
      try {
        const record = JSON.parse(line) as {
          schemaVersion?: unknown;
          id?: unknown;
          time?: unknown;
          kind?: unknown;
          summary?: unknown;
          result?: unknown;
          tags?: unknown;
          idempotencyKey?: unknown;
          closeEvidenceSnapshot?: unknown;
          legacy?: { kind?: unknown; result?: unknown };
        };
        const kind = record.schemaVersion === 'hadara.evidence.v2' ? record.legacy?.kind : record.kind;
        const result = record.schemaVersion === 'hadara.evidence.v2' ? record.legacy?.result : record.result;
        const tags = Array.isArray(record.tags) ? record.tags.map(String) : [];
        if (
          typeof record.time === 'string' &&
          typeof kind === 'string' &&
          typeof record.summary === 'string' &&
          typeof result === 'string' &&
          /Task close validation .* before close evidence append/.test(record.summary)
        ) {
          return [
            {
              ...(typeof record.id === 'string' ? { id: record.id } : {}),
              time: record.time,
              kind,
              summary: record.summary,
              result,
              tags,
              ...(typeof record.idempotencyKey === 'string' ? { idempotencyKey: record.idempotencyKey } : {}),
              ...(isCloseEvidenceSnapshot(record.closeEvidenceSnapshot) ? { closeEvidenceSnapshot: record.closeEvidenceSnapshot } : {})
            }
          ];
        }
      } catch {
        return [];
      }
      return [];
    });
}

interface CloseEvidenceRecord {
  id?: string;
  time: string;
  kind: string;
  summary: string;
  result: string;
  tags: string[];
  idempotencyKey?: string;
  closeEvidenceSnapshot?: CloseEvidenceSnapshot;
}

interface InternalCloseEvidenceAudit {
  latestRecord?: CloseEvidenceRecord;
  supersededCloseEvidenceIds: string[];
  duplicateCloseEvidenceCount: number;
}

function createCloseEvidenceWritePlan(evidencePath: string, taskId: string, sourceHash: string, reportHash: string, ok: boolean): TaskCloseEvidenceWrite {
  const idempotencyKey = createCloseEvidenceIdempotencyKey(taskId, sourceHash, reportHash);
  if (!ok) return { idempotencyKey, duplicateFound: false, duplicateAction: 'warning' };

  const records = readCloseEvidenceRecords(evidencePath);
  const duplicateFound = records.some((record) => closeEvidenceRecordKey(record, taskId) === idempotencyKey);
  if (duplicateFound) return { idempotencyKey, duplicateFound: true, duplicateAction: 'no-op' };

  const audit = createCloseEvidenceAudit(records, taskId);
  const supersedes = audit.latestRecord?.id ? [audit.latestRecord.id] : [];
  return {
    idempotencyKey,
    duplicateFound: false,
    duplicateAction: 'append',
    ...(supersedes.length > 0 ? { supersedes } : {})
  };
}

function createCloseEvidenceIdempotencyKey(taskId: string, sourceHash: string, reportHash: string): string {
  return `close:${taskId}:${sourceHash}:${reportHash}`;
}

function createCloseEvidenceTags(report: TaskCloseReport): string[] {
  const tags = ['close-proof'];
  if (report.closeEvidenceWrite?.idempotencyKey) tags.push(`idempotency:${report.closeEvidenceWrite.idempotencyKey}`);
  for (const supersededId of report.closeEvidenceWrite?.supersedes ?? []) tags.push(`supersedes:${supersededId}`);
  return tags;
}

function closeEvidenceRecordKey(record: CloseEvidenceRecord, taskId: string): string | undefined {
  if (record.idempotencyKey) return record.idempotencyKey;
  const idempotencyTag = record.tags.find((tag) => tag.startsWith('idempotency:close:'));
  if (idempotencyTag) return idempotencyTag.replace(/^idempotency:/, '');
  const sourceHash = extractSourceHash(record.summary);
  const reportHash = extractReportHash(record.summary);
  if (sourceHash && reportHash) return createCloseEvidenceIdempotencyKey(taskId, sourceHash, reportHash);
  return undefined;
}

function createCloseEvidenceAudit(records: CloseEvidenceRecord[], taskId: string): InternalCloseEvidenceAudit {
  const superseded = new Set<string>();
  for (const record of records) {
    for (const tag of record.tags) {
      if (tag.startsWith('supersedes:')) superseded.add(tag.slice('supersedes:'.length));
    }
  }
  const latestRecord = [...records].reverse().find((record) => !record.id || !superseded.has(record.id)) ?? records.at(-1);
  const keyCounts = new Map<string, number>();
  for (const record of records) {
    const key = closeEvidenceRecordKey(record, taskId);
    if (!key) continue;
    keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
  }
  const duplicateCloseEvidenceCount = Array.from(keyCounts.values()).reduce((total, count) => total + Math.max(0, count - 1), 0);
  return {
    latestRecord,
    supersededCloseEvidenceIds: Array.from(superseded),
    duplicateCloseEvidenceCount
  };
}

function createCloseEvidenceAuditVerdict(auditVerdict: TaskAuditCloseVerdict, duplicateCloseEvidenceCount: number): TaskCloseEvidenceAudit['verdict'] {
  if (!auditVerdict.closeEvidenceFound) return 'not-closed';
  if (duplicateCloseEvidenceCount > 0) return 'duplicate-warning';
  if (auditVerdict.verdict === 'closed-valid') return 'valid';
  if (auditVerdict.verdict === 'closed-with-drift-warnings' || auditVerdict.verdict === 'close-evidence-invalid') return 'stale';
  return 'unknown';
}

function extractReportHash(summary: string): string | undefined {
  return summary.match(/reportHash\s+(sha256:[a-f0-9]{64})/)?.[1];
}

function extractSourceHash(summary: string): string | undefined {
  return summary.match(/sourceHash\s+(sha256:[a-f0-9]{64})/)?.[1];
}

function extractSlotRegistryHash(summary: string): string | undefined {
  return summary.match(/slotRegistryHash\s+(sha256:[a-f0-9]{64})/)?.[1];
}

function extractSlotRegistryVersion(summary: string): number | undefined {
  const value = summary.match(/slotRegistryVersion\s+([0-9]+)/)?.[1];
  return value ? Number(value) : undefined;
}

function toPortablePath(value: string): string {
  return value.split(path.sep).join('/');
}
