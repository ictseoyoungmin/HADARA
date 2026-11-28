import crypto from 'node:crypto';
import { redactSecrets } from '../core/redaction';
import type { EvidenceCategory, EvidenceOutcome } from '../evidence/evidence';
import { VALIDATION_OPERATIONAL_SOURCE_POLICY } from '../evidence/validation-attempt';
import { OperationalDomainError, operationalDigest, type OperationalCapsuleContent, type OperationalCloseEvaluation, type OperationalHandoffItem } from '../storage/operational-domain';
import { evaluateOperationalClose } from '../storage/operational-policy';
import type { OperationalCapsuleSnapshot, OperationalMutationCommand, OperationalMutationContext, OperationalStoreIdentity } from '../storage/sqlite-operational-types';
import { applyOperationalEditRequestReport, exportOperationalStoreReport, prepareOperationalEditReport, renderOperationalStoreReport, type OperationalDocumentReport } from './operational-documents';
import { operationalCapsuleReference, readOperationalReadModel, type OperationalReadModel } from './operational-read-model';
import type { OperationalDocumentView } from './operational-render';
import { assertOperationalMutationContext, OperationalInputError, readOperationalRequest, readOperationalText } from './operational-store-input';
import { openSelectedOperationalStore } from './operational-store-selection';
import { validateOperationalRequestReport, writeOperationalRequestReport, type OperationalStoreReport } from './operational-store';
import { resolveProjectStoreAuthority } from './project-store-authority';
import { captureValidationSubject } from './validation-subject';
import { argvReportFields } from './validation-execution';

type Issue = { severity: 'error' | 'warning'; code: string; message: string };
export interface ProjectWorkflowReport {
  schemaVersion: 'hadara.project.workflow.v1';
  command: string;
  ok: boolean;
  authority: 'project';
  domainWrites: boolean;
  readEffects: 'none' | 'sqlite-wal-coordination';
  store?: OperationalStoreIdentity;
  reference?: string;
  request?: { operationId: string; requestKey: string; expectedRevision?: number };
  readModel?: OperationalReadModel;
  detail?: 'fast' | 'full';
  detailCommand?: string;
  summary?: ProjectWorkflowSummary;
  operation?: OperationalStoreReport;
  document?: OperationalDocumentReport;
  phase?: string;
  close?: { mode: 'dry-run' | 'execute'; closeState: 'ready' | 'blocked' | 'closed-valid' | 'closed-stale'; planHash: string; expectedRevision: number; evaluation?: OperationalCloseEvaluation };
  issues: Issue[];
  nextActions: Array<{ command: string; message: string }>;
}
export interface ProjectRequestOptions { requestKey?: string; actorId?: string; expectedRevision?: number }

export interface ProjectWorkflowSummary {
  selection: 'task' | 'board';
  taskCount: number;
  truncated: boolean;
  snapshotDigest: string;
  tasks: Array<{ taskId: string; alias: string; title: string; revision: number; recordedStatus: string | null; historical: boolean;
    proofApplicability?: 'current' | 'stale' | 'not-evaluated' | 'unverifiable'; evidenceCount?: number; attemptCount?: number; unresolvedReferences?: number }>;
}

export function readProjectWorkflow(projectRoot: string, command: string, options: { taskId?: string; limit?: number; detail?: 'fast' | 'full' } = {}): ProjectWorkflowReport {
  return run(command, (report) => {
    const authority = selected(projectRoot);
    report.readModel = readOperationalReadModel(projectRoot, { dbPath: '@project', projectId: authority.projectId, ...options });
    report.ok = report.readModel.ok;
    report.readEffects = report.readModel.readEffects;
    report.store = report.readModel.store;
    report.issues.push(...report.readModel.issues);
    if (!report.ok) return;
    const snapshot = report.readModel.snapshot;
    const historical = report.readModel.historical;
    if (snapshot) {
      report.reference = operationalCapsuleReference(snapshot.identity.id, snapshot.contentRevision.revision);
      report.phase = snapshot.lifecycle.recordedStatus === 'Done'
        ? snapshot.proofApplicability === 'current' ? 'closed-valid' : 'closed-stale'
        : snapshot.content.goalMarkdown.trim() ? 'work' : 'author-task';
      if (report.phase === 'author-task') report.nextActions.push({ command: `hadara task edit --task ${snapshot.identity.alias} --output .hadara/local/edits/${snapshot.identity.alias}.md --json`, message: 'Author goal, acceptance, declared checks and handoff in a revision-bound draft.' });
      else if (report.phase === 'work') report.nextActions.push({ command: `hadara task close --task ${snapshot.identity.alias} --dry-run --json`, message: 'Inspect completion readiness without changing the capsule.' });
      else if (report.phase === 'closed-stale') report.nextActions.push({ command: `hadara task reopen --task ${snapshot.identity.alias} --expected-revision ${snapshot.contentRevision.revision} --reason "Describe the new work" --json`, message: 'Recorded completion remains history; explicitly reopen before authoring further work.' });
    } else if (historical) {
      report.reference = operationalCapsuleReference(historical.identity.id, historical.contentRevision.revision);
      report.phase = 'historical';
      report.nextActions.push({ command: `hadara task adopt-legacy --task ${historical.identity.alias} --expected-revision 1 --content-file <authored-content.json> --json`, message: 'Historical content and proofs are preserved. Explicitly author a native revision before resuming; unresolved references remain blockers.' });
    } else if (report.readModel.inspection?.taskCount === 0) {
      report.phase = 'create-task';
      report.nextActions.push({ command: 'hadara task create "Describe the scoped work" --json', message: 'This project has no capsules. Create one to record the intended work.' });
    } else {
      report.phase = 'select-task';
      report.nextActions.push({ command: 'hadara task status --task <task-id> --json', message: 'Select a capsule from the bounded Board; truncation is reported explicitly.' });
    }
    if (command === 'task.status') {
      report.detail = options.detail ?? 'full';
      if (report.detail === 'fast') {
        report.summary = summarizeWorkflow(report.readModel);
        report.detailCommand = options.taskId
          ? `hadara task read --task ${(snapshot ?? historical)!.identity.alias} --json`
          : `hadara task status --detail full --limit ${options.limit ?? 20} --json`;
        delete report.readModel;
      }
    }
  });
}

/** Presentation only: compact status uses the same verified snapshot and proof evaluation. */
function summarizeWorkflow(model: OperationalReadModel): ProjectWorkflowSummary {
  const selected = model.snapshot ?? model.historical;
  const inspection = model.inspection!;
  const tasks: ProjectWorkflowSummary['tasks'] = selected ? [{ taskId: selected.identity.id, alias: selected.identity.alias,
    title: selected.title, revision: selected.contentRevision.revision, recordedStatus: selected.lifecycle.recordedStatus,
    historical: !model.snapshot, evidenceCount: selected.evidence.length,
    unresolvedReferences: selected.importedHistory?.unresolvedReferences.filter(ref => !ref.resolved).length ?? 0,
    ...(model.snapshot ? { proofApplicability: model.snapshot.proofApplicability, attemptCount: model.snapshot.attempts.length } : {}) }]
    : inspection.tasks.map(task => ({ taskId: task.identity.id, alias: task.identity.alias, title: task.title,
      revision: task.contentRevision.revision, recordedStatus: task.lifecycle.recordedStatus, historical: task.historical === true }));
  return { selection: selected ? 'task' : 'board', taskCount: inspection.taskCount,
    truncated: selected ? false : inspection.truncated, snapshotDigest: model.snapshotDigest!, tasks };
}

export function createProjectTask(projectRoot: string, title: string, options: ProjectRequestOptions = {}): ProjectWorkflowReport {
  const report = mutateProject(projectRoot, 'task.create', { kind: 'capsule.create', content: {
    title, goalMarkdown: '', scopeMarkdown: '', planMarkdown: '', notesMarkdown: '', acceptance: [], validationChecks: [], risks: [], handoff: []
  } }, options);
  const receipt = report.operation?.receipt;
  if (report.ok && receipt) report.nextActions.push(report.operation?.replayed
    ? { command: `hadara task status --task ${receipt.alias} --json`, message: 'This request already created the capsule. Inspect its current state before further work.' }
    : { command: `hadara task edit --task ${receipt.alias} --output .hadara/local/edits/${receipt.alias}.md --json`,
      message: 'Author goal, acceptance, declared checks and handoff in a revision-bound draft.' });
  return report;
}

export function updateProjectTask(projectRoot: string, options: ProjectRequestOptions & { taskId: string; contentFile: string; kind: 'update' | 'handoff' | 'adopt-legacy' }): ProjectWorkflowReport {
  return run(`task.${options.kind}`, (report) => {
    const content = readOperationalRequest(projectRoot, options.contentFile);
    const expectedRevision = requiredRevision(options.expectedRevision);
    const command = options.kind === 'handoff'
      ? { kind: 'capsule.handoff' as const, taskId: options.taskId, expectedRevision, items: content as OperationalHandoffItem[] }
      : { kind: options.kind === 'adopt-legacy' ? 'capsule.adopt-legacy' as const : 'capsule.update' as const,
        taskId: options.taskId, expectedRevision, content: content as OperationalCapsuleContent };
    applyMutation(projectRoot, report, command, options);
  });
}

export function transitionProjectTask(projectRoot: string, options: ProjectRequestOptions & { taskId: string; kind: 'transition' | 'reopen'; status?: string; reason: string }): ProjectWorkflowReport {
  return run(`task.${options.kind}`, (report) => {
    const expectedRevision = requiredRevision(options.expectedRevision);
    const command = options.kind === 'reopen'
      ? { kind: 'capsule.reopen' as const, taskId: options.taskId, expectedRevision, reason: options.reason }
      : { kind: 'capsule.transition' as const, taskId: options.taskId, expectedRevision, reason: options.reason, status: options.status as 'Draft' | 'In Progress' | 'Blocked' };
    applyMutation(projectRoot, report, command, options);
  });
}

export function resolveProjectLegacy(projectRoot: string, options: ProjectRequestOptions & { taskId: string; referenceIds: string[]; evidenceRefs: string[]; reason: string }): ProjectWorkflowReport {
  return run('task.resolve-legacy', report => applyMutation(projectRoot, report, { kind: 'capsule.resolve-legacy', taskId: options.taskId,
    expectedRevision: requiredRevision(options.expectedRevision), referenceIds: options.referenceIds, evidenceRefs: options.evidenceRefs, reason: options.reason }, options));
}

export function appendProjectEvidence(projectRoot: string, options: ProjectRequestOptions & {
  taskId: string; summary: string; category: EvidenceCategory; outcome: EvidenceOutcome; visibility: 'public' | 'private';
  artifactFile?: string; checkId?: string; resolves?: string[]; supersedes?: string[];
}): ProjectWorkflowReport {
  return run('evidence.add-command', (report) => {
    const text = options.artifactFile === undefined ? undefined : readOperationalText(projectRoot, options.artifactFile, 1024 * 1024);
    applyMutation(projectRoot, report, { kind: 'evidence.append', taskId: options.taskId, evidence: {
      category: options.category, outcome: options.outcome, summary: options.summary, visibility: options.visibility,
      ...(options.checkId ? { checkId: options.checkId } : {}), resolves: options.resolves ?? [], supersedes: options.supersedes ?? [],
      ...(text === undefined ? {} : { attachments: [{ text, visibility: options.visibility, artifactType: 'command-log' }] })
    } }, options);
  });
}

export function validateProjectTask(projectRoot: string, options: ProjectRequestOptions & { taskId: string; check: string; argv: string[]; timeoutMs?: number }): ProjectWorkflowReport {
  return run('validation.run', (report) => {
    requireRetryRevision(options);
    const authority = selected(projectRoot);
    const store = openSelectedOperationalStore(projectRoot, '@project', { expectedProjectId: authority.projectId, readOnly: true });
    let snapshot: OperationalCapsuleSnapshot;
    let checks: OperationalCapsuleContent['validationChecks'];
    try {
      snapshot = requireNative(store.readSnapshot({ kind: 'task', taskId: options.taskId }).snapshot);
      // A retry resolves the authored label against its original revision, even
      // after later edits rename or remove that check. The writer owns replay equality.
      checks = options.expectedRevision !== undefined && options.expectedRevision !== snapshot.contentRevision.revision
        ? store.readAuthoredRevision(options.taskId, options.expectedRevision).content.validationChecks
        : snapshot.content.validationChecks;
    }
    finally { store.close(); }
    const matching = checks.filter(check => check.id === options.check || check.label === options.check);
    if (matching.length !== 1) {
      if (matching.length === 0 && boundedCommand(options.argv)) {
        const definition = { id: options.check, label: options.check, required: true,
          argvHash: argvReportFields(options.argv, false).argvHash, requiredProvenance: 'executed', evidenceRefs: [] };
        report.nextActions.push({ command: `hadara task edit --task ${snapshot.identity.alias} --output .hadara/local/edits/${snapshot.identity.alias}.md --json`,
          message: redactSecrets(`Author a validationChecks entry for the supplied command, then apply the revision-bound draft: ${JSON.stringify(definition)}`).slice(0, 2048) });
      }
      throw new OperationalInputError('VALIDATION_CHECK_NOT_FOUND', 'Select one existing check ID or unique label. Author its exact command definition with task update/edit before execution.');
    }
    const expectedRevision = options.expectedRevision ?? snapshot.contentRevision.revision;
    const context = mutationContext(projectRoot, options);
    report.request = { operationId: context.operationId, requestKey: context.requestKey, expectedRevision };
    const operation = validateOperationalRequestReport(projectRoot, { dbPath: '@project', argv: options.argv, timeoutMs: options.timeoutMs,
      request: { schemaVersion: 'hadara.store.request.v1', context, command: { kind: 'validation.begin', taskId: options.taskId, expectedRevision, checkId: matching[0].id } } });
    applyOperation(report, operation);
    if (operation.issues.some(issue => issue.code === 'VALIDATION_ARGV_MISMATCH') && boundedCommand(options.argv)) {
      report.nextActions.push({ command: `hadara task edit --task ${snapshot.identity.alias} --output .hadara/local/edits/${snapshot.identity.alias}.md --json`,
        message: `Review the intended command and explicitly revise check ${matching[0].id} to argvHash ${argvReportFields(options.argv, false).argvHash} before execution.` });
    }
  });
}

export function closeProjectTask(projectRoot: string, options: ProjectRequestOptions & { taskId: string; dryRun?: boolean; planHash?: string }): ProjectWorkflowReport {
  return run('task.close', (report) => {
    if (options.dryRun && options.planHash) throw new OperationalInputError('CLOSE_PLAN_OPTIONS_INVALID', 'A dry run does not execute a previously reviewed plan.');
    if (!options.dryRun) requireRetryRevision(options);
    const authority = selected(projectRoot);
    if (!options.dryRun && options.requestKey !== undefined) {
      const retryContext = mutationContext(projectRoot, options);
      const retryStore = openSelectedOperationalStore(projectRoot, '@project', { expectedProjectId: authority.projectId, readOnly: true });
      let committed = false;
      try { committed = retryStore.hasCommittedRequest(retryContext); } finally { retryStore.close(); }
      if (committed) {
        // Receipt payload comparison belongs to the writer. A completed reviewed request
        // remains replayable after its own commit changed the original plan basis.
        applyMutation(projectRoot, report, { kind: 'capsule.close', taskId: options.taskId,
          expectedRevision: requiredRevision(options.expectedRevision) }, options);
        return;
      }
    }
    const currentSubject = captureValidationSubject(projectRoot, { policy: VALIDATION_OPERATIONAL_SOURCE_POLICY });
    const store = openSelectedOperationalStore(projectRoot, '@project', { expectedProjectId: authority.projectId, readOnly: true });
    let snapshot: OperationalCapsuleSnapshot;
    let evaluation: OperationalCloseEvaluation;
    try {
      const view = store.readView({ taskId: options.taskId, includePrivate: true, currentSubject });
      snapshot = requireNative(view.snapshot);
      if (options.expectedRevision !== undefined && options.expectedRevision !== snapshot.contentRevision.revision) {
        // A committed request may be retried with its original revision. The writer owns equality.
        if (!options.requestKey || !store.hasCommittedRequest(mutationContext(projectRoot, options))) {
          throw new OperationalInputError('REVISION_CONFLICT', 'The selected capsule has a different revision. Read it before preparing a close request.');
        }
      }
      evaluation = snapshot.lifecycle.recordedStatus === 'Done' && snapshot.proof
        ? snapshot.proof.evaluation
        : evaluateOperationalClose({ projectId: authority.projectId, taskId: snapshot.identity.id,
          currentRevision: snapshot.contentRevision.revision, lifecycle: snapshot.lifecycle.recordedStatus!, content: snapshot.content,
          evidenceFrontier: snapshot.evidenceFrontier, evidence: snapshot.evidence, attempts: snapshot.attempts,
          knownTaskIds: store.readSnapshot({ kind: 'list' }).capsules.flatMap(item => [item.snapshot.identity.id, item.snapshot.identity.alias]),
          currentTaskAliases: [snapshot.identity.alias], currentSubject,
          unresolvedReferences: snapshot.importedHistory?.unresolvedReferences.filter(ref => !ref.resolved).length });
    } finally { store.close(); }
    const planHash = operationalDigest({ schemaVersion: 'hadara.project.close-plan.v1', projectId: authority.projectId,
      storeId: authority.identity.storeId, generation: authority.identity.generation, taskId: snapshot.identity.id,
      revision: snapshot.contentRevision, evidenceFrontier: snapshot.evidenceFrontier, attempts: snapshot.attempts,
      basis: evaluation.basisDigest, subject: currentSubject, recordedProof: snapshot.proof?.id ?? null });
    const terminal = snapshot.lifecycle.recordedStatus === 'Done';
    const ready = evaluation.ok && (!terminal || snapshot.proofApplicability === 'current');
    report.store = authority.identity;
    report.readEffects = 'sqlite-wal-coordination';
    report.reference = operationalCapsuleReference(snapshot.identity.id, snapshot.contentRevision.revision);
    report.close = { mode: options.dryRun ? 'dry-run' : 'execute', closeState: terminal ? ready ? 'closed-valid' : 'closed-stale' : ready ? 'ready' : 'blocked',
      planHash, expectedRevision: options.expectedRevision ?? snapshot.contentRevision.revision, evaluation };
    if (options.planHash && options.planHash !== planHash) throw new OperationalInputError('CLOSE_PLAN_STALE', 'The reviewed close plan no longer matches current revision, evidence, execution intents or source.');
    if (options.dryRun) { report.ok = ready; report.issues.push(...evaluation.issues.slice(0, 50).map(issue => ({ severity: issue.severity, code: issue.code, message: issue.message }))); return; }
    applyMutation(projectRoot, report, { kind: 'capsule.close', taskId: options.taskId,
      expectedRevision: options.expectedRevision ?? snapshot.contentRevision.revision }, options, options.planHash ? evaluation.basisDigest : undefined);
    if (report.operation?.receipt?.proofId) report.close.closeState = 'closed-valid';
  });
}

export function projectDocument(projectRoot: string, options: ProjectRequestOptions & {
  command: 'task.render' | 'task.export' | 'task.edit' | 'task.apply-edit' | 'evidence.project';
  taskId?: string; view?: OperationalDocumentView; output?: string; editFile?: string; limit?: number;
}): ProjectWorkflowReport {
  return run(options.command, (report) => {
    if (options.command === 'task.render' && options.output !== undefined) throw new OperationalInputError('DOCUMENT_OPTIONS_INVALID', 'Use task export with an explicit output path to publish a document. task render returns content in memory.');
    const authority = selected(projectRoot);
    const selection = { dbPath: '@project', projectId: authority.projectId, taskId: options.taskId, limit: options.limit };
    if (options.command === 'task.edit') {
      if (!options.taskId || !options.output) throw new OperationalInputError('DOCUMENT_SELECTION_REQUIRED', 'task edit requires a task and output path.');
      report.document = prepareOperationalEditReport(projectRoot, { ...selection, taskId: options.taskId, output: options.output });
    } else if (options.command === 'task.apply-edit') {
      if (!options.editFile) throw new OperationalInputError('EDIT_REQUEST_INVALID', 'task apply-edit requires an edit file.');
      const context = mutationContext(projectRoot, options);
      report.request = { operationId: context.operationId, requestKey: context.requestKey };
      report.document = applyOperationalEditRequestReport(projectRoot, { dbPath: '@project', request: { schemaVersion: 'hadara.store.edit.request.v1', context, editFile: options.editFile } });
    } else {
      const render = { ...selection, view: options.view ?? (options.command === 'evidence.project' ? 'EVIDENCE' : options.taskId ? 'TASK' : 'BOARD') };
      report.document = options.command === 'task.export' || options.output !== undefined
        ? exportOperationalStoreReport(projectRoot, { ...render, output: options.output ?? '' })
        : renderOperationalStoreReport(projectRoot, render);
    }
    report.ok = report.document.ok;
    report.store = report.document.store;
    report.domainWrites = report.document.domainWrites;
    report.readEffects = report.document.readEffects;
    report.issues.push(...report.document.issues);
    const receipt = report.document.receipt;
    if (receipt) report.reference = operationalCapsuleReference(receipt.taskId, receipt.revision);
  });
}

function mutateProject(projectRoot: string, command: string, mutation: OperationalMutationCommand, options: ProjectRequestOptions): ProjectWorkflowReport {
  return run(command, report => applyMutation(projectRoot, report, mutation, options));
}
function applyMutation(projectRoot: string, report: ProjectWorkflowReport, command: OperationalMutationCommand, options: ProjectRequestOptions, expectedCloseBasisDigest?: string): void {
  const context = mutationContext(projectRoot, options);
  report.request = { operationId: context.operationId, requestKey: context.requestKey,
    ...('expectedRevision' in command ? { expectedRevision: command.expectedRevision } : {}) };
  applyOperation(report, writeOperationalRequestReport(projectRoot, { dbPath: '@project', request: { schemaVersion: 'hadara.store.request.v1', context, command }, expectedCloseBasisDigest }));
}
function applyOperation(report: ProjectWorkflowReport, operation: OperationalStoreReport): void {
  report.operation = operation;
  report.ok = operation.ok;
  report.store = operation.store;
  report.domainWrites = operation.domainWrites;
  report.readEffects = operation.readEffects;
  report.issues.push(...operation.issues);
  const receipt = operation.resultReceipt ?? operation.receipt;
  if (receipt) report.reference = operationalCapsuleReference(receipt.taskId, receipt.revision);
}
function selected(projectRoot: string) {
  const authority = resolveProjectStoreAuthority(projectRoot);
  if (authority.backend !== 'sqlite') throw new OperationalInputError('PROJECT_STORE_NOT_ACTIVE', 'This project has not selected SQLite authority.');
  return authority;
}
function mutationContext(projectRoot: string, options: ProjectRequestOptions): OperationalMutationContext {
  const authority = selected(projectRoot);
  const requestKey = options.requestKey ?? `request:${crypto.randomUUID()}`;
  const context = { projectId: authority.projectId, storeId: authority.identity.storeId, storeGeneration: authority.identity.generation,
    actorId: options.actorId ?? 'cli', workspaceId: authority.workspaceId, operationId: requestKey, requestKey };
  assertOperationalMutationContext(context);
  return context;
}
function requiredRevision(revision: number | undefined): number {
  if (!Number.isSafeInteger(revision) || revision! < 1) throw new OperationalInputError('EXPECTED_REVISION_REQUIRED', 'Supply the expected revision from task read/status or the authored edit base.');
  return revision!;
}
function requireRetryRevision(options: ProjectRequestOptions): void {
  if (options.requestKey !== undefined && options.expectedRevision === undefined) throw new OperationalInputError('EXPECTED_REVISION_REQUIRED', 'A named retry key requires --expected-revision so later content changes cannot change the request payload.');
}
function boundedCommand(argv: string[]): boolean {
  return Array.isArray(argv) && argv.length > 0 && argv.length <= 1000 && argv.every(arg => typeof arg === 'string' && !arg.includes('\0'))
    && Buffer.byteLength(JSON.stringify(argv), 'utf8') <= 1024 * 1024;
}
function requireNative(snapshot: OperationalCapsuleSnapshot | undefined): OperationalCapsuleSnapshot {
  if (!snapshot) throw new OperationalInputError('CAPSULE_NATIVE_REQUIRED', 'Select a native capsule. Historical capsules require explicit adoption before new validation or close.');
  return snapshot;
}
function run(command: string, callback: (report: ProjectWorkflowReport) => void): ProjectWorkflowReport {
  const report: ProjectWorkflowReport = { schemaVersion: 'hadara.project.workflow.v1', command, ok: false, authority: 'project',
    domainWrites: false, readEffects: 'none', issues: [], nextActions: [] };
  try { callback(report); }
  catch (error) {
    report.ok = false;
    const known = error instanceof OperationalInputError || error instanceof OperationalDomainError;
    report.issues.push({ severity: 'error', code: known ? error.code : typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : 'PROJECT_WORKFLOW_FAILED',
      message: redactSecrets(error instanceof Error ? error.message : 'The project operation could not be completed.').slice(0, 2048) });
  }
  return report;
}
