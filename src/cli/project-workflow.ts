import fs from 'node:fs';
import path from 'node:path';
import type { EvidenceCategory, EvidenceOutcome } from '../evidence/evidence';
import { OperationalInputError, readOperationalRequest } from '../services/operational-store-input';
import { PROJECT_STORE_BINDING_PATH, PROJECT_STORE_TRANSITION_PATH, readProjectStoreJson, resolveProjectStoreAuthority } from '../services/project-store-authority';
import { appendProjectEvidence, closeProjectTask, createProjectTask, projectDocument, readProjectWorkflow, resolveProjectLegacy,
  transitionProjectTask, updateProjectTask, validateProjectTask, type ProjectWorkflowReport } from '../services/project-workflow';
import { EVIDENCE_CATEGORY_ALIASES, EVIDENCE_CATEGORY_TOKENS } from '../services/controlled-vocabulary';
import type { OperationalDocumentView } from '../services/operational-render';
import { CliArgsError, getFlag, getIntegerOption, getRequiredStringOption, getStringOption, optionsBeforeSeparator } from './args';
import { renderCommandHelp } from './help';
import { createLegacyMutationBlockedReport, printLegacyMutationBlockedReport } from './legacy-boundary';

interface Input { args: string[]; projectRoot: string; jsonOutput: boolean }
const extraTaskCommands = new Set(['read', 'update', 'handoff', 'transition', 'reopen', 'edit', 'apply-edit', 'render', 'export', 'adopt-legacy', 'resolve-legacy']);

/** DB workflow routing is chosen before any legacy lifecycle/evidence service is entered. */
export function handleProjectWorkflowCommand(input: Input): boolean {
  const [group, sub] = input.args;
  if (!['task', 'evidence', 'validation'].includes(group)) return false;
  const args = optionsBeforeSeparator(input.args);
  if (getFlag(args, '--help') || getFlag(args, '-h')) {
    if (group === 'task' && extraTaskCommands.has(sub)) { console.log(renderCommandHelp(`task.${sub}`)); return true; }
    return false;
  }
  let authority: ReturnType<typeof resolveProjectStoreAuthority>;
  try { authority = resolveProjectStoreAuthority(input.projectRoot); }
  catch (error) {
    if (reportInvalidLegacyMutation(input, args, error)) return true;
    throw error;
  }
  if (authority.backend === 'legacy-files') {
    if (group === 'task' && extraTaskCommands.has(sub)) throw new OperationalInputError('PROJECT_STORE_NOT_ACTIVE', 'This command requires an explicitly activated project store. Existing file projects keep their current workflow.');
    return false;
  }
  if (args.length !== input.args.length && !(group === 'validation' && sub === 'run')) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', 'Only validation run accepts a child command after --.');
  let report: ProjectWorkflowReport;
  const requestOptions = () => ({ requestKey: getStringOption(args, '--request-key'), actorId: getStringOption(args, '--actor-id'),
    expectedRevision: getIntegerOption(args, '--expected-revision', { min: 1 }) });
  const taskId = () => getRequiredStringOption(args, '--task');
  const requestFlags = ['--request-key', '--actor-id', '--expected-revision'];
  if (group === 'task') {
    if (sub === 'create') {
      validateOptions(args, ['--json'], ['--project', '--title', '--request-key', '--actor-id'], true);
      const title = getStringOption(args, '--title') ?? positionalTitle(args);
      if (!title.trim()) throw new CliArgsError('CLI_OPTION_REQUIRED', 'task create requires a title');
      report = createProjectTask(input.projectRoot, title.trim(), requestOptions());
    } else if (['list', 'read', 'status'].includes(sub)) {
      validateOptions(args, ['--json'], ['--project', '--task', '--limit', '--detail']);
      const detail = getStringOption(args, '--detail');
      if (detail && !['fast', 'full'].includes(detail)) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', '--detail must be fast or full.');
      report = readProjectWorkflow(input.projectRoot, `task.${sub}`, { taskId: sub === 'read' ? taskId() : getStringOption(args, '--task'),
        limit: getIntegerOption(args, '--limit', { min: 1, max: 100, fallback: 100 }),
        ...(sub === 'status' ? { detail: (detail ?? 'fast') as 'fast' | 'full' } : {}) });
    } else if (['update', 'handoff', 'adopt-legacy'].includes(sub)) {
      validateOptions(args, ['--json'], ['--project', '--task', '--content-file', ...requestFlags]);
      report = updateProjectTask(input.projectRoot, { ...requestOptions(), taskId: taskId(), contentFile: getRequiredStringOption(args, '--content-file'), kind: sub as 'update' | 'handoff' | 'adopt-legacy' });
    } else if (['transition', 'reopen'].includes(sub)) {
      validateOptions(args, ['--json'], ['--project', '--task', '--reason', ...(sub === 'transition' ? ['--status'] : []), ...requestFlags]);
      report = transitionProjectTask(input.projectRoot, { ...requestOptions(), taskId: taskId(), kind: sub as 'transition' | 'reopen',
        reason: getRequiredStringOption(args, '--reason'), status: sub === 'transition' ? getRequiredStringOption(args, '--status') : undefined });
    } else if (sub === 'resolve-legacy') {
      validateOptions(args, ['--json'], ['--project', '--task', '--content-file', ...requestFlags]);
      const value = readOperationalRequest(input.projectRoot, getRequiredStringOption(args, '--content-file'));
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['referenceIds', 'evidenceRefs', 'reason'].includes(key))) throw new OperationalInputError('STORE_REQUEST_INVALID', 'Legacy resolution content contains referenceIds, evidenceRefs and reason.');
      const resolution = value as { referenceIds: string[]; evidenceRefs: string[]; reason: string };
      report = resolveProjectLegacy(input.projectRoot, { ...resolution, ...requestOptions(), taskId: taskId() });
    } else if (sub === 'close') {
      validateOptions(args, ['--json', '--dry-run', '--execute'], ['--project', '--task', '--plan-hash', '--detail', ...requestFlags]);
      if (getFlag(args, '--execute') && !getStringOption(args, '--plan-hash')) throw new CliArgsError('CLI_OPTION_REQUIRED', '--execute requires the reviewed --plan-hash. Ordinary close needs neither flag.');
      const detail = getStringOption(args, '--detail');
      if (detail && detail !== 'full') throw new CliArgsError('CLI_OPTION_INVALID_VALUE', 'task close --detail must be full.');
      report = closeProjectTask(input.projectRoot, { ...requestOptions(), taskId: taskId(), dryRun: getFlag(args, '--dry-run'), planHash: getStringOption(args, '--plan-hash') });
    } else if (['edit', 'apply-edit', 'render', 'export'].includes(sub)) {
      const options = sub === 'apply-edit' ? ['--edit-file', '--request-key', '--actor-id']
        : ['--task', ...(sub === 'render' ? [] : ['--output']), ...(sub === 'edit' ? [] : ['--view', '--limit'])];
      validateOptions(args, ['--json'], ['--project', ...options]);
      const view = getStringOption(args, '--view') as OperationalDocumentView | undefined;
      if (view && !['TASK', 'HANDOFF', 'EVIDENCE', 'BOARD'].includes(view)) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', '--view must be TASK, HANDOFF, EVIDENCE or BOARD.');
      report = projectDocument(input.projectRoot, { ...requestOptions(), command: `task.${sub}` as 'task.edit' | 'task.apply-edit' | 'task.render' | 'task.export',
        taskId: getStringOption(args, '--task'), output: getStringOption(args, '--output'), editFile: getStringOption(args, '--edit-file'), view,
        limit: getIntegerOption(args, '--limit', { min: 1, max: 100 }) });
    } else throw new OperationalInputError('CAPABILITY_UNAVAILABLE', 'This file-oriented task command is unavailable with project DB authority. Use task read/status, edit/update or close.');
  } else if (group === 'evidence') {
    if (sub === 'list' || sub === 'lint') {
      validateOptions(args, ['--json'], ['--project', '--task', '--limit']);
      report = readProjectWorkflow(input.projectRoot, `evidence.${sub}`, { taskId: taskId(), limit: getIntegerOption(args, '--limit', { min: 1, max: 100 }) });
    } else if (sub === 'project') {
      validateOptions(args, ['--json', '--execute'], ['--project', '--task', '--output']);
      const output = getStringOption(args, '--output');
      if (getFlag(args, '--execute') !== (output !== undefined)) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', 'DB evidence projection renders in memory; explicit publication requires both --execute and --output.');
      report = projectDocument(input.projectRoot, { command: 'evidence.project', taskId: taskId(), view: 'EVIDENCE', output });
    } else if (sub === 'add-command') {
      validateOptions(args, ['--json', '--private'], ['--project', '--task', '--summary', '--result', '--outcome', '--category', '--artifact-file', '--check-id', '--resolves', '--supersedes', '--idempotency-key', '--request-key', '--actor-id'], false, ['--resolves', '--supersedes']);
      const result = getStringOption(args, '--result');
      const outcome = getStringOption(args, '--outcome') ?? result ?? 'unknown';
      if (!['passed', 'failed', 'blocked', 'unknown', 'recorded', 'not-applicable'].includes(outcome)
        || (result && !['passed', 'failed', 'blocked', 'unknown'].includes(result))
        || (result && (['recorded', 'not-applicable'].includes(outcome) ? result !== 'unknown' : result !== outcome))) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', 'Evidence result and outcome must agree; record-only outcomes use result unknown.');
      const categoryInput = getStringOption(args, '--category') ?? 'validation';
      const category = EVIDENCE_CATEGORY_ALIASES[categoryInput as keyof typeof EVIDENCE_CATEGORY_ALIASES] ?? categoryInput;
      if (!(EVIDENCE_CATEGORY_TOKENS as readonly string[]).includes(category)) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', 'Use a supported evidence category.');
      const key = getStringOption(args, '--request-key');
      const legacyKey = getStringOption(args, '--idempotency-key');
      if (key && legacyKey) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', 'Use one request-key or idempotency-key, not both.');
      report = appendProjectEvidence(input.projectRoot, { taskId: taskId(), summary: getRequiredStringOption(args, '--summary'), category: category as EvidenceCategory,
        outcome: outcome as EvidenceOutcome, visibility: getFlag(args, '--private') ? 'private' : 'public', requestKey: key ?? legacyKey,
        actorId: getStringOption(args, '--actor-id'), artifactFile: getStringOption(args, '--artifact-file'), checkId: getStringOption(args, '--check-id'),
        resolves: repeated(args, '--resolves'), supersedes: repeated(args, '--supersedes') });
    } else throw new OperationalInputError('CAPABILITY_UNAVAILABLE', 'Legacy evidence migration is unavailable in DB authority. Historical records remain immutable and native evidence uses its typed ledger.');
  } else {
    if (sub !== 'run') throw new OperationalInputError('CAPABILITY_UNAVAILABLE', 'Use validation run for an explicitly declared native check.');
    validateOptions(args, ['--json'], ['--project', '--task', '--check', '--timeout-ms', ...requestFlags]);
    report = validateProjectTask(input.projectRoot, { ...requestOptions(), taskId: taskId(), check: getRequiredStringOption(args, '--check'),
      argv: args.length < input.args.length ? input.args.slice(args.length + 1) : [], timeoutMs: getIntegerOption(args, '--timeout-ms', { min: 1, max: 3_600_000 }) });
  }
  if (!input.jsonOutput && report.document?.document && ['task.render', 'evidence.project'].includes(report.command) && report.ok) process.stdout.write(report.document.document.content);
  else {
    if (!input.jsonOutput) console.log(`[HADARA] ${report.command}: ${report.ok ? 'ok' : 'blocked'}${report.reference ? ` | ${report.reference}` : ''}`);
    console.log(JSON.stringify(report, null, 2));
  }
  if (!report.ok) process.exitCode = 6;
  return true;
}

function validateOptions(args: string[], flags: string[], options: string[], allowTitle = false, repeatedOptions: string[] = []): void {
  const seen = new Set<string>();
  for (let index = 2; index < args.length; index += 1) {
    const token = args[index];
    if (!token.startsWith('-') && allowTitle) continue;
    if (!flags.includes(token) && !options.includes(token)) throw new CliArgsError('CLI_UNKNOWN_OPTION', `Unknown project workflow option: ${token}`);
    if (seen.has(token) && !repeatedOptions.includes(token)) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', `Option ${token} may only appear once.`);
    seen.add(token);
    if (options.includes(token)) { getRequiredStringOption(args.slice(index), token); index += 1; }
  }
}
function positionalTitle(args: string[]): string {
  const title: string[] = [];
  for (let index = 2; index < args.length; index += 1) {
    if (args[index] === '--json') continue;
    if (args[index].startsWith('--')) { index += 1; continue; }
    title.push(args[index]);
  }
  return title.join(' ');
}
function repeated(args: string[], option: string): string[] {
  return args.flatMap((token, index) => token === option ? [getRequiredStringOption(args.slice(index), option)] : []);
}

/** Preserve the pre-existing invalid-Init mutation report without selecting a fallback writer. */
function reportInvalidLegacyMutation(input: Input, args: string[], error: unknown): boolean {
  if (!(error instanceof OperationalInputError) || error.code !== 'STORE_PROJECT_CONFIG_INVALID') return false;
  const [group, sub] = args;
  const mutation = group === 'task' && ['create', 'close', 'close-source'].includes(sub)
    || group === 'evidence' && (sub === 'add-command' || sub === 'project' && getFlag(args, '--execute'))
    || group === 'validation' && sub === 'run';
  if (!mutation) return false;
  for (const relative of [PROJECT_STORE_BINDING_PATH, PROJECT_STORE_TRANSITION_PATH]) {
    try { fs.lstatSync(path.join(input.projectRoot, relative)); return false; }
    catch (failure) { if ((failure as NodeJS.ErrnoException).code !== 'ENOENT') throw failure; }
  }
  const raw = readProjectStoreJson(input.projectRoot, '.hadara/project.json', true, 1024 * 1024)?.value;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.hasOwn(raw, 'storage')) return false;
  const report = createLegacyMutationBlockedReport(input.projectRoot, `${group}.${sub}`);
  if (!report) return false;
  printLegacyMutationBlockedReport(report, input.jsonOutput); process.exitCode = 6;
  return true;
}
