import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { argvReportFields } from '../../src/services/validation-execution';
import type { OperationalCapsuleContent } from '../../src/storage/operational-domain';

export interface TerminalLifecycleCommandResult {
  status: number | null;
  signal?: string | null;
  stdout: string;
  stderr: string;
  elapsedMs: number;
  timedOut?: boolean;
}

export type TerminalLifecycleCommandRunner = (
  command: string,
  args: string[],
  options: { cwd: string; timeoutMs: number; env?: NodeJS.ProcessEnv }
) => TerminalLifecycleCommandResult;

export interface TerminalLifecycleCommandObservation {
  command: string;
  exitCode: number | null;
  elapsedMs: number;
  reportSchemaVersion: string | null;
  planHash: string | null;
  ok: boolean;
  closeState: string | null;
  terminal: boolean;
  writesExecuted: number;
  writeUnit?: 'domain-transaction';
  closeProofAppended: boolean;
  idempotentNoop: boolean;
  reason: string | null;
}

export interface PublicLifecycleAcceptanceReport {
  schemaVersion: 'hadara.publicLifecycleAcceptance.v1';
  ok: boolean;
  taskId: string;
  packageVersion: string | null;
  storageBackend?: 'files' | 'sqlite';
  idempotencyScope?: 'zero-write' | 'revision-and-proof';
  validation?: { executed: boolean; executions: number; evidenceId: string; retryCommandExecuted?: boolean; retryReceiptMatches?: boolean };
  native?: {
    initialRevision: number | null;
    finalRevision: number | null;
    initialProofId: string | null;
    finalProofId: string | null;
    initialProofCount: number | null;
    finalProofCount: number | null;
    namedCloseRetryMatches: boolean;
    namedCloseRetryWrites: boolean;
    noCapsuleFiles: boolean;
  };
  initialDryRun: TerminalLifecycleCommandObservation;
  initialExecute: TerminalLifecycleCommandObservation;
  stalePlanProbe: TerminalLifecycleCommandObservation & { expectedRefusal: boolean };
  freshTerminalDryRun: TerminalLifecycleCommandObservation;
  freshTerminalExecute: TerminalLifecycleCommandObservation;
  audit: {
    command: string;
    exitCode: number | null;
    elapsedMs: number;
    ok: boolean;
    verdict: string | null;
  };
  freshStatus: {
    command: string;
    exitCode: number | null;
    elapsedMs: number;
    ok: boolean;
    phase: string | null;
    recommendations: number | null;
    noStaleContinuation: boolean;
  };
  assertions: {
    initialClose: boolean;
    stalePlanFencing: boolean;
    freshPlanIdempotency: boolean;
    finalAudit: boolean;
    freshRouting: boolean;
    executedValidation?: boolean;
    validationRetry?: boolean;
    namedCloseRetry?: boolean;
    noCapsuleFiles?: boolean;
  };
  issues: Array<{ severity: 'error'; code: string; message: string }>;
}

export interface RunTerminalLifecycleAcceptanceInput {
  runner: TerminalLifecycleCommandRunner;
  installedBin: string;
  installPrefix: string;
  disposableProject: string;
  taskId: string;
  taskCapsule?: string;
  storageBackend?: 'files' | 'sqlite';
  packageVersion: string | null;
  timeoutMs: number;
  env: NodeJS.ProcessEnv;
}

export type TerminalLifecycleAssertions = PublicLifecycleAcceptanceReport['assertions'];
export type TerminalLifecycleIssue = PublicLifecycleAcceptanceReport['issues'][number];

export function deriveTerminalLifecycleAssertions(input: Pick<PublicLifecycleAcceptanceReport,
  'initialExecute' | 'stalePlanProbe' | 'freshTerminalDryRun' | 'freshTerminalExecute' | 'audit' | 'freshStatus'
>): TerminalLifecycleAssertions {
  return {
    initialClose:
      input.initialExecute.ok
      && input.initialExecute.closeState === 'closed-valid'
      && input.initialExecute.terminal
      && input.initialExecute.closeProofAppended,
    stalePlanFencing: input.stalePlanProbe.expectedRefusal,
    freshPlanIdempotency:
      input.freshTerminalDryRun.ok
      && input.freshTerminalDryRun.closeState === 'closed-valid'
      && input.freshTerminalDryRun.terminal
      && input.freshTerminalDryRun.planHash !== null
      && input.freshTerminalDryRun.planHash === input.freshTerminalExecute.planHash
      && input.freshTerminalExecute.ok
      && input.freshTerminalExecute.closeState === 'closed-valid'
      && input.freshTerminalExecute.terminal
      && input.freshTerminalExecute.writesExecuted === 0
      && input.freshTerminalExecute.closeProofAppended === false
      && input.freshTerminalExecute.idempotentNoop,
    finalAudit: input.audit.ok,
    freshRouting: input.freshStatus.ok && input.freshStatus.noStaleContinuation
  };
}

export function terminalLifecycleAssertionIssues(assertions: TerminalLifecycleAssertions): TerminalLifecycleIssue[] {
  return Object.entries(assertions)
    .filter(([, passed]) => !passed)
    .map(([name]) => ({
      severity: 'error',
      code: `PUBLIC_LIFECYCLE_${name.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase()}_FAILED`,
      message: `Required terminal lifecycle assertion ${name} did not pass.`
    }));
}

export function runTerminalLifecycleAcceptance(input: RunTerminalLifecycleAcceptanceInput): PublicLifecycleAcceptanceReport {
  if (input.storageBackend === 'sqlite') return runNativeTerminalLifecycle(input);
  const evidenceId = prepareDisposableLifecycleTask(input);
  if (!evidenceId) return failedPreparationReport(input);

  const run = (args: string[]) => input.runner(input.installedBin, args[0] === 'task' && args[1] === 'close' ? [...args, '--detail', 'full'] : args, {
    cwd: input.disposableProject,
    timeoutMs: input.timeoutMs,
    env: input.env
  });

  const initialDryRunResult = run(['task', 'close', '--task', input.taskId, '--dry-run', '--json']);
  const initialDryRun = closeObservation('hadara task close --dry-run', initialDryRunResult);
  const initialPlanHash = initialDryRun.planHash;

  const initialExecuteResult = initialPlanHash
    ? run(['task', 'close', '--task', input.taskId, '--execute', '--plan-hash', initialPlanHash, '--json'])
    : missingCommandResult();
  const initialExecute = closeObservation('hadara task close --execute <initial-plan>', initialExecuteResult);

  const stalePlanResult = initialPlanHash
    ? run(['task', 'close', '--task', input.taskId, '--execute', '--plan-hash', initialPlanHash, '--json'])
    : missingCommandResult();
  const staleObservation = closeObservation('hadara task close --execute <stale-initial-plan>', stalePlanResult);
  const stalePlanProbe = {
    ...staleObservation,
    expectedRefusal:
      staleObservation.ok === false
      && staleObservation.reason === 'TASK_CLOSE_PLAN_PLAN_HASH_MISMATCH'
      && staleObservation.writesExecuted === 0
      && staleObservation.closeProofAppended === false
  };

  const freshDryRunResult = run(['task', 'close', '--task', input.taskId, '--dry-run', '--json']);
  const freshTerminalDryRun = closeObservation('hadara task close --dry-run <post-close>', freshDryRunResult);
  const freshPlanHash = freshTerminalDryRun.planHash;
  const freshExecuteResult = freshPlanHash
    ? run(['task', 'close', '--task', input.taskId, '--execute', '--plan-hash', freshPlanHash, '--json'])
    : missingCommandResult();
  const freshTerminalExecute = closeObservation('hadara task close --execute <fresh-terminal-plan>', freshExecuteResult);

  const auditResult = run(['task', 'status', '--task', input.taskId, '--detail', 'full', '--json']);
  const auditJson = parseJsonObject(auditResult.stdout);
  const auditVerdict = stringAt(auditJson, ['phase']) === 'closed-valid' && booleanAt(auditJson, ['readiness', 'closeProofValid']) === true ? 'closed-valid'
    : stringAt(auditJson, ['state', 'closeState']) ?? stringAt(auditJson, ['auditVerdict', 'verdict']) ?? stringAt(auditJson, ['closeEvidenceAudit', 'verdict']) ?? stringAt(auditJson, ['verdict']);
  const audit = {
    command: 'hadara task status --task <task-id> --detail full',
    exitCode: auditResult.status,
    elapsedMs: auditResult.elapsedMs,
    ok: auditResult.status === 0 && auditVerdict === 'closed-valid',
    verdict: auditVerdict
  };

  const statusResult = run(['task', 'status', '--detail', 'full', '--json']);
  const statusJson = parseJsonObject(statusResult.stdout);
  const phase = stringAt(statusJson, ['phase']);
  const recommendations = numberAt(statusJson, ['recommendations']) ?? (Array.isArray(statusJson?.recommendations) ? statusJson.recommendations.length : null);
  const freshStatus = {
    command: 'hadara task status',
    exitCode: statusResult.status,
    elapsedMs: statusResult.elapsedMs,
    ok: statusResult.status === 0 && booleanAt(statusJson, ['ok']) === true,
    phase,
    recommendations,
    noStaleContinuation: phase === 'idle' && recommendations === 0
  };

  const assertions = deriveTerminalLifecycleAssertions({ initialExecute, stalePlanProbe, freshTerminalDryRun, freshTerminalExecute, audit, freshStatus });
  const executions = validationExecutions(input.disposableProject);
  assertions.executedValidation = executions === 1;
  const issues = terminalLifecycleAssertionIssues(assertions);

  return {
    schemaVersion: 'hadara.publicLifecycleAcceptance.v1',
    ok: issues.length === 0,
    taskId: input.taskId,
    packageVersion: input.packageVersion,
    storageBackend: 'files',
    idempotencyScope: 'zero-write',
    validation: { executed: true, executions, evidenceId },
    initialDryRun,
    initialExecute,
    stalePlanProbe,
    freshTerminalDryRun,
    freshTerminalExecute,
    audit,
    freshStatus,
    assertions,
    issues
  };
}

const VALIDATION_ARGV = ['node', 'consumer-validation.cjs'];
const VALIDATION_COUNT = '.hadara/local/terminal-validation-executions';

function prepareValidationSource(input: RunTerminalLifecycleAcceptanceInput): boolean {
  const git = input.runner('git', ['init', '--quiet'], { cwd: input.disposableProject, timeoutMs: input.timeoutMs, env: input.env });
  if (git.status !== 0) return false;
  fs.mkdirSync(path.join(input.disposableProject, '.hadara/local'), { recursive: true });
  fs.writeFileSync(path.join(input.disposableProject, 'consumer-validation.cjs'),
    "const assert = require('node:assert/strict');\nconst fs = require('node:fs');\n" +
    "const ordered = [3, 1, 2].toSorted((a, b) => a - b);\nassert.deepEqual(ordered, [1, 2, 3]);\n" +
    `fs.appendFileSync(${JSON.stringify(VALIDATION_COUNT)}, 'x');\n`, { flag: 'wx' });
  return true;
}

function validationExecutions(project: string): number {
  try { return fs.readFileSync(path.join(project, VALIDATION_COUNT), 'utf8').length; } catch { return 0; }
}

function runNativeTerminalLifecycle(input: RunTerminalLifecycleAcceptanceInput): PublicLifecycleAcceptanceReport {
  const run = (args: string[]) => input.runner(input.installedBin, args, { cwd: input.disposableProject, timeoutMs: input.timeoutMs, env: input.env });
  if (!prepareValidationSource(input)) return failedPreparationReport(input);
  const content: OperationalCapsuleContent = {
    title: 'Installed package recycle smoke', goalMarkdown: 'Validate the installed SQLite consumer lifecycle with actual executed evidence.',
    scopeMarkdown: 'A disposable consumer project and its selected project authority.', planMarkdown: 'Author, execute, review acceptance, hand off and close.', notesMarkdown: '',
    acceptance: [{ id: 'AC-1', criterion: 'The declared consumer validation actually passes.', origin: 'original', required: true, deferrable: false,
      status: 'Pending', rawStatus: 'Pending', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] }],
    validationChecks: [{ id: 'VC-1', label: 'Terminal lifecycle fixture validation', required: true, requiredProvenance: 'executed', argvHash: argvReportFields(VALIDATION_ARGV, false).argvHash, evidenceRefs: [] }],
    risks: [], handoff: []
  };
  const contentFile = '.hadara/local/terminal-content.json';
  const writeContent = () => fs.writeFileSync(path.join(input.disposableProject, contentFile), JSON.stringify(content));
  writeContent();
  const authored = run(['task', 'update', '--task', input.taskId, '--expected-revision', '1', '--content-file', contentFile, '--json']);
  if (authored.status !== 0 || parseJsonObject(authored.stdout)?.ok !== true) return failedPreparationReport(input);
  const validationArgs = ['validation', 'run', '--task', input.taskId, '--check', 'VC-1', '--expected-revision', '2', '--request-key', 'terminal-validation', '--json', '--', ...VALIDATION_ARGV];
  const validationResult = run(validationArgs);
  const validationJson = parseJsonObject(validationResult.stdout);
  const evidenceId = stringAt(validationJson, ['operation', 'validation', 'evidenceId']);
  if (validationResult.status !== 0 || validationJson?.ok !== true || !evidenceId || booleanAt(validationJson, ['operation', 'validation', 'commandExecuted']) !== true) return failedPreparationReport(input);
  const retryResult = run(validationArgs);
  const retryJson = parseJsonObject(retryResult.stdout);
  const validation = { executed: true, executions: validationExecutions(input.disposableProject), evidenceId,
    retryCommandExecuted: booleanAt(retryJson, ['operation', 'validation', 'commandExecuted']) !== false,
    retryReceiptMatches: retryResult.status === 0 && retryJson?.ok === true
      && sameObject(valueAt(validationJson, ['operation', 'resultReceipt']), valueAt(retryJson, ['operation', 'resultReceipt'])) };
  content.acceptance[0] = { ...content.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [evidenceId] };
  writeContent();
  const accepted = run(['task', 'update', '--task', input.taskId, '--expected-revision', '2', '--content-file', contentFile, '--json']);
  const handoffFile = '.hadara/local/terminal-handoff.json';
  fs.writeFileSync(path.join(input.disposableProject, handoffFile), JSON.stringify([{ id: 'H-1', phase: 'post-close', action: 'No remaining consumer work.',
    disposition: 'terminal', createTaskAllowed: false, reason: 'The bounded installed lifecycle is complete.', requiredReading: [], resolutionRefs: [] }]));
  const handedOff = run(['task', 'handoff', '--task', input.taskId, '--expected-revision', '3', '--content-file', handoffFile, '--json']);
  if (accepted.status !== 0 || parseJsonObject(accepted.stdout)?.ok !== true || handedOff.status !== 0 || parseJsonObject(handedOff.stdout)?.ok !== true) return failedPreparationReport(input);

  const initialDryRun = closeObservation('hadara task close --dry-run', run(['task', 'close', '--task', input.taskId, '--dry-run', '--json']));
  const initialArgs = ['task', 'close', '--task', input.taskId, '--execute', '--expected-revision', '4', '--request-key', 'terminal-close', '--plan-hash', initialDryRun.planHash ?? '', '--json'];
  const initialResult = initialDryRun.planHash ? run(initialArgs) : missingCommandResult();
  const initialExecute = closeObservation('hadara task close --execute <initial-plan>', initialResult);
  const initialJson = parseJsonObject(initialResult.stdout);
  const namedRetry = initialDryRun.planHash ? run(initialArgs) : missingCommandResult();
  const namedRetryJson = parseJsonObject(namedRetry.stdout);
  const before = parseJsonObject(run(['task', 'status', '--task', input.taskId, '--detail', 'full', '--json']).stdout);
  const staleObservation = closeObservation('hadara task close --execute <stale-initial-plan>', initialDryRun.planHash
    ? run(['task', 'close', '--task', input.taskId, '--execute', '--plan-hash', initialDryRun.planHash, '--json']) : missingCommandResult());
  const stalePlanProbe = { ...staleObservation, expectedRefusal: !staleObservation.ok && staleObservation.reason === 'CLOSE_PLAN_STALE'
    && staleObservation.writesExecuted === 0 && !staleObservation.closeProofAppended };
  const freshTerminalDryRun = closeObservation('hadara task close --dry-run <post-close>', run(['task', 'close', '--task', input.taskId, '--dry-run', '--json']));
  const freshTerminalExecute = closeObservation('hadara task close --execute <fresh-terminal-plan>', freshTerminalDryRun.planHash
    ? run(['task', 'close', '--task', input.taskId, '--execute', '--plan-hash', freshTerminalDryRun.planHash, '--json']) : missingCommandResult(),
    stringAt(before, ['readModel', 'snapshot', 'proof', 'id']));
  const auditResult = run(['task', 'status', '--task', input.taskId, '--detail', 'full', '--json']);
  const after = parseJsonObject(auditResult.stdout);
  const audit = { command: 'hadara task status --task <task-id> --detail full', exitCode: auditResult.status, elapsedMs: auditResult.elapsedMs,
    ok: auditResult.status === 0 && after?.ok === true && after.phase === 'closed-valid'
      && stringAt(after, ['readModel', 'snapshot', 'proofApplicability']) === 'current', verdict: stringAt(after, ['phase']) };
  const native: NonNullable<PublicLifecycleAcceptanceReport['native']> = {
    initialRevision: numberAt(before, ['readModel', 'snapshot', 'contentRevision', 'revision']), finalRevision: numberAt(after, ['readModel', 'snapshot', 'contentRevision', 'revision']),
    initialProofId: stringAt(before, ['readModel', 'snapshot', 'proof', 'id']), finalProofId: stringAt(after, ['readModel', 'snapshot', 'proof', 'id']),
    initialProofCount: numberAt(before, ['readModel', 'inspection', 'counts', 'proofs']), finalProofCount: numberAt(after, ['readModel', 'inspection', 'counts', 'proofs']),
    namedCloseRetryMatches: namedRetry.status === 0 && namedRetryJson?.ok === true && booleanAt(namedRetryJson, ['operation', 'replayed']) === true
      && sameObject(valueAt(initialJson, ['operation', 'receipt']), valueAt(namedRetryJson, ['operation', 'receipt'])),
    namedCloseRetryWrites: namedRetryJson?.domainWrites !== false,
    noCapsuleFiles: !fs.existsSync(path.join(input.disposableProject, 'tasks')) && !fs.existsSync(path.join(input.disposableProject, 'docs/TASK_BOARD.md'))
  };
  const statusResult = run(['task', 'status', '--detail', 'full', '--json']);
  const statusJson = parseJsonObject(statusResult.stdout);
  const board = valueAt(statusJson, ['readModel', 'inspection', 'tasks']);
  const freshStatus = { command: 'hadara task status --detail full', exitCode: statusResult.status, elapsedMs: statusResult.elapsedMs,
    ok: statusResult.status === 0 && statusJson?.ok === true, phase: stringAt(statusJson, ['phase']), recommendations: null,
    noStaleContinuation: statusJson?.phase === 'select-task' && booleanAt(statusJson, ['readModel', 'inspection', 'truncated']) === false
      && Array.isArray(board) && board.length === 1 && stringAt(board[0], ['lifecycle', 'recordedStatus']) === 'Done'
      && stringAt(board[0], ['identity', 'alias']) === input.taskId && stringAt(board[0], ['proofId']) === native.finalProofId };
  const assertions: TerminalLifecycleAssertions = {
    initialClose: initialExecute.ok && initialExecute.closeState === 'closed-valid' && initialExecute.closeProofAppended,
    stalePlanFencing: stalePlanProbe.expectedRefusal,
    freshPlanIdempotency: freshTerminalDryRun.ok && freshTerminalExecute.ok && freshTerminalExecute.planHash === freshTerminalDryRun.planHash
      && native.initialRevision !== null && native.initialRevision === native.finalRevision && native.initialProofId !== null && native.initialProofId === native.finalProofId
      && native.initialProofCount === 1 && native.finalProofCount === 1 && !freshTerminalExecute.closeProofAppended,
    finalAudit: audit.ok, freshRouting: freshStatus.ok && freshStatus.noStaleContinuation,
    executedValidation: validation.executed && validation.executions === 1,
    validationRetry: validation.retryReceiptMatches && !validation.retryCommandExecuted,
    namedCloseRetry: native.namedCloseRetryMatches && !native.namedCloseRetryWrites, noCapsuleFiles: native.noCapsuleFiles
  };
  const issues = terminalLifecycleAssertionIssues(assertions);
  return { schemaVersion: 'hadara.publicLifecycleAcceptance.v1', ok: issues.length === 0, taskId: input.taskId, packageVersion: input.packageVersion,
    storageBackend: 'sqlite', idempotencyScope: 'revision-and-proof', validation, native,
    initialDryRun, initialExecute, stalePlanProbe, freshTerminalDryRun, freshTerminalExecute, audit, freshStatus, assertions, issues };
}

function sameObject(left: unknown, right: unknown): boolean {
  return left !== undefined && right !== undefined && isDeepStrictEqual(left, right);
}

function prepareDisposableLifecycleTask(input: RunTerminalLifecycleAcceptanceInput): string | null {
  if (!input.taskCapsule || !prepareValidationSource(input)) return null;
  const taskDir = path.resolve(input.disposableProject, input.taskCapsule);
  const taskPath = path.join(taskDir, 'TASK.md');
  const handoffPath = path.join(taskDir, 'HANDOFF.md');
  if (!inside(input.disposableProject, taskDir) || !fs.existsSync(taskPath) || !fs.existsSync(handoffPath)) return null;
  const originalTask = fs.readFileSync(taskPath, 'utf8');
  fs.writeFileSync(taskPath, originalTask.replace('| TBD | Yes | Not Run | Not executed. | TBD |',
    '| Terminal lifecycle fixture validation | Yes | Not Run | Run the installed validation wrapper. | TBD |'), 'utf8');
  const evidence = input.runner(input.installedBin, [
    'validation', 'run', '--task', input.taskId, '--check', 'Terminal lifecycle fixture validation', '--json', '--', ...VALIDATION_ARGV
  ], {
    cwd: input.disposableProject,
    timeoutMs: input.timeoutMs,
    env: input.env
  });
  const evidenceJson = parseJsonObject(evidence.stdout);
  const evidenceId = stringAt(evidenceJson, ['evidence', 'id']);
  if (evidence.status !== 0 || !evidenceId || evidenceJson?.ok !== true || validationExecutions(input.disposableProject) !== 1) return null;

  const task = fs.readFileSync(taskPath, 'utf8')
    .replace('| Terminal lifecycle fixture validation | Yes | Not Run | Run the installed validation wrapper. | TBD |', `| Terminal lifecycle fixture validation | Yes | Passed | Installed validation command passed. | ${evidenceId} |`)
    .replace('| TBD | Replace with the smallest verifiable outcome. |', '| Verify terminal close lifecycle idempotency in a disposable installed-package consumer. | Package recycle fixture only. |')
    .replace('| In | TBD |', '| In | Disposable task close, audit, and status lifecycle. |')
    .replace('| Out | TBD |', '| Out | Source, package, registry, release, and external mutation. |')
    .replace('| 1 | Define the task contract. | Pending |', '| 1 | Define the task contract. | Done |')
    .replace('| 2 | Implement the smallest useful slice. | Pending |', '| 2 | Prepare deterministic lifecycle evidence. | Done |')
    .replace('| 3 | Validate and record evidence. | Pending |', '| 3 | Validate and record evidence. | Done |')
    .replace('| AC-1 | Scope is implemented. | Pending | TBD | TBD |', `| AC-1 | Terminal lifecycle fixture is prepared. | Met | ${evidenceId} | Installed package recycle |`)
    .replace('| AC-2 | Validation evidence is recorded. | Pending | TBD | TBD |', `| AC-2 | Validation evidence is recorded. | Met | ${evidenceId} | Installed package recycle |`)
    .replace('| TBD | Yes | Not Run | Not executed. | TBD |', `| Terminal lifecycle fixture validation | Yes | Passed | Deterministic fixture preparation passed. | ${evidenceId} |`)
    .replace('| TBD | reference | active | TBD |', '| Installed HADARA package | implementation-source | active | Package recycle target. |')
    .replace('| N/A | TBD |', '| Disposable fixture | Prepared task-owned close source without external mutation. |')
    .replace('| RF-1 | Follow-up | TBD | Open | TBD |', '| RF-1 | Follow-up | No residual fixture follow-up. | Closed | Terminal lifecycle report. |')
    .replace('## Close Summary\n\n', '## Close Summary\n\nDisposable terminal lifecycle fixture is complete and ready for proof-last close.\n\n')
    .replace(/\| ([^|]+) \| Draft \| Initial task scaffold\. \|\s*$/, '| $1 | Draft | Initial task scaffold. |\n| $1 | Done | Disposable terminal lifecycle fixture prepared. |\n');
  const handoff = fs.readFileSync(handoffPath, 'utf8')
    .replace('| TBD | TBD |', `| Disposable terminal lifecycle fixture prepared. | ${evidenceId} |`)
    .replace('| TBD | TBD | TBD | TBD | TBD |', '| No pending same-task action. | terminal | no | Ready for proof-last close. | docs/TASK_WORKFLOW_COMMANDS.md |')
    .replace('| No continuation until this task closes. | terminal | no | Populate this section with only post-close guidance before proof-last close. | docs/TASK_WORKFLOW_COMMANDS.md |', '| No post-close continuation. | terminal | no | Disposable lifecycle fixture ends after close. | docs/TASK_WORKFLOW_COMMANDS.md |');
  fs.writeFileSync(taskPath, task, 'utf8');
  fs.writeFileSync(handoffPath, handoff, 'utf8');
  return evidenceId;
}

function closeObservation(command: string, result: TerminalLifecycleCommandResult, existingProof: string | null = null): TerminalLifecycleCommandObservation {
  const json = parseJsonObject(result.stdout);
  const issues = Array.isArray(json?.issues) ? json.issues : [];
  const firstCode = issues.map((issue) => isObject(issue) ? issue.code : undefined).find((value): value is string => typeof value === 'string');
  const native = json?.schemaVersion === 'hadara.project.workflow.v1';
  const closeState = stringAt(json, ['closeState']) ?? stringAt(json, ['close', 'closeState']);
  const proof = stringAt(json, ['operation', 'receipt', 'proofId']);
  return {
    command,
    exitCode: result.status,
    elapsedMs: result.elapsedMs,
    reportSchemaVersion: stringAt(json, ['schemaVersion']),
    planHash: stringAt(json, ['planHash']) ?? stringAt(json, ['transaction', 'planHash']) ?? stringAt(json, ['close', 'planHash']),
    ok: result.status === 0 && booleanAt(json, ['ok']) === true,
    closeState,
    terminal: native ? closeState === 'closed-valid' : booleanAt(json, ['terminal']) === true,
    writesExecuted: native ? json?.domainWrites === true ? 1 : 0 : numberAt(json, ['writes', 'executed']) ?? numberAt(json, ['writeSummary', 'executedWrites']) ?? 0,
    ...(native ? { writeUnit: 'domain-transaction' as const } : {}),
    closeProofAppended: native ? proof !== null && proof !== existingProof && json?.domainWrites === true
      : booleanAt(json, ['writes', 'closeProofAppended']) ?? booleanAt(json, ['writeSummary', 'closeProofAppended']) ?? false,
    idempotentNoop: booleanAt(json, ['writeSummary', 'idempotentNoop']) ?? false,
    reason: firstCode ?? stringAt(json, ['reason'])
  };
}

function failedPreparationReport(input: RunTerminalLifecycleAcceptanceInput): PublicLifecycleAcceptanceReport {
  const missing = closeObservation('not-run', missingCommandResult());
  return {
    schemaVersion: 'hadara.publicLifecycleAcceptance.v1',
    ok: false,
    taskId: input.taskId,
    packageVersion: input.packageVersion,
    storageBackend: input.storageBackend ?? 'files',
    initialDryRun: missing,
    initialExecute: missing,
    stalePlanProbe: { ...missing, expectedRefusal: false },
    freshTerminalDryRun: missing,
    freshTerminalExecute: missing,
    audit: { command: 'not-run', exitCode: null, elapsedMs: 0, ok: false, verdict: null },
    freshStatus: { command: 'not-run', exitCode: null, elapsedMs: 0, ok: false, phase: null, recommendations: null, noStaleContinuation: false },
    assertions: { initialClose: false, stalePlanFencing: false, freshPlanIdempotency: false, finalAudit: false, freshRouting: false },
    issues: [{ severity: 'error', code: 'PUBLIC_LIFECYCLE_FIXTURE_PREPARATION_FAILED', message: 'Disposable terminal lifecycle task could not be prepared safely.' }]
  };
}

function parseJsonObject(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function valueAt(root: Record<string, unknown> | null, keys: string[]): unknown {
  let current: unknown = root;
  for (const key of keys) {
    if (!isObject(current)) return undefined;
    current = current[key];
  }
  return current;
}

function stringAt(root: Record<string, unknown> | null, keys: string[]): string | null {
  const value = valueAt(root, keys);
  return typeof value === 'string' ? value : null;
}

function numberAt(root: Record<string, unknown> | null, keys: string[]): number | null {
  const value = valueAt(root, keys);
  return typeof value === 'number' ? value : null;
}

function booleanAt(root: Record<string, unknown> | null, keys: string[]): boolean | null {
  const value = valueAt(root, keys);
  return typeof value === 'boolean' ? value : null;
}

function isObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function inside(root: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function missingCommandResult(): TerminalLifecycleCommandResult {
  return { status: null, stdout: '', stderr: '', elapsedMs: 0 };
}
