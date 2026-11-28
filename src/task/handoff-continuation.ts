export type TaskHandoffContinuationDisposition = 'actionable' | 'waiting-for-operator' | 'blocked' | 'terminal' | 'unresolved';

export interface TaskHandoffContinuationReference {
  path: string;
  required: boolean;
}

export interface TaskHandoffContinuationSource {
  type: 'work-handoff';
  workId: string;
  path: string;
}

export interface TaskHandoffContinuation {
  disposition: TaskHandoffContinuationDisposition;
  kind: 'task-handoff';
  title: string;
  reason?: string;
  references?: TaskHandoffContinuationReference[];
  createCommandAllowed?: boolean;
  source: TaskHandoffContinuationSource;
}

/**
 * A completed capsule's HANDOFF is continuation input, not a second close
 * queue. Once it asks to close/review a task that is already Done, selection
 * must consume it instead of presenting it as fresh work.
 */
export function isConsumedDoneContinuation(input: {
  step: string;
  sourceTaskId: string;
  doneTaskIds: ReadonlySet<string>;
}): boolean {
  const step = input.step.trim();
  if (!step || !hasHandoffCloseAction(step)) return false;
  const commandTargets = [...step.matchAll(/\b(?:hadara\s+)?task\s+(?:close|finalize|audit-close)\b[^.\n;]{0,120}?--task\s+(T-\d{4})\b/gi)].map((match) => match[1].toUpperCase());
  const referencedTaskIds = new Set(commandTargets.length ? commandTargets : [...step.matchAll(/\bT-\d{4}\b/gi)].map((match) => match[0].toUpperCase()));
  if (referencedTaskIds.has(input.sourceTaskId.toUpperCase())) return true;
  return [...referencedTaskIds].some((taskId) => input.doneTaskIds.has(taskId));
}

/** A recorded close verdict is context, not an instruction to close again. */
export function hasHandoffCloseAction(step: string): boolean {
  const clause = String.raw`(?:^|[.;,\n]|\b(?:then|and)\b)\s*(?:please\s+)?`;
  const command = String.raw`(?:hadara\s+)?task\s+(?:close|finalize|audit-close)\b`;
  return new RegExp(`${clause}(?:\x60)?${command}`, 'i').test(step)
    || new RegExp(`${clause}(?:run|execute|invoke|perform)\\s+(?:the\\s+command\\s+)?(?:\x60)?${command}`, 'i').test(step)
    || new RegExp(`${clause}(?:close|finalize)\\s+(?:(?:the|this|same|already|target|completed)\\s+)*(?:T-\\d{4}|task|capsule)\\b`, 'i').test(step)
    || /\b(?:execute|run|perform|finish|complete)\b[^.\n;]{0,80}\bclose\s+(?:plan|transaction|operation|process|command|dry-run)\b/i.test(step)
    || new RegExp(`${clause}(?:append|record)\\s+(?:(?:the|a|new|final|reviewed)\\s+)*close[- ]proof\\b`, 'i').test(step)
    || /\breview\b[^.\n]{0,100}\bclose\s+(?:dry-run\s+)?plan\b[^.\n]{0,100}\b(?:then|and|before)\s+(?:execute|executing|run|running|perform|performing)\b/i.test(step);
}

/** Disposition describes work readiness; task creation is a separate permission. */
export function validateHandoffContinuationSemantics(input: {
  disposition?: string;
  createTask?: string;
}): { code: string; message: string } | null {
  const disposition = (input.disposition ?? '').trim().toLowerCase().replace(/[_\s]+/g, '-');
  if (disposition && disposition !== 'tbd' && !['actionable', 'waiting-for-operator', 'blocked', 'terminal', 'unresolved'].includes(disposition)) {
    return {
      code: 'HANDOFF_CONTINUATION_DISPOSITION_INVALID',
      message: `HANDOFF.md continuation uses invalid Disposition "${input.disposition}". Allowed: actionable, waiting-for-operator, blocked, terminal, unresolved.`
    };
  }
  const createTask = (input.createTask ?? '').trim().toLowerCase();
  const createTaskAllowed = normalizeCreateTaskAllowed(createTask);
  if (createTask && createTask !== 'tbd' && createTaskAllowed === null) {
    return {
      code: 'HANDOFF_CONTINUATION_CREATE_TASK_INVALID',
      message: `HANDOFF.md continuation uses invalid Create Task "${input.createTask}". Allowed: yes/no or true/false.`
    };
  }
  if (!disposition || disposition === 'tbd' || createTaskAllowed === null) return null;
  if (disposition !== 'actionable' && createTaskAllowed) {
    return {
      code: 'HANDOFF_CONTINUATION_SEMANTIC_CONFLICT',
      message: `HANDOFF.md continuation uses Disposition "${input.disposition}" with Create Task enabled. Only Disposition=actionable may create a follow-up task.`
    };
  }
  return null;
}

/** Close-time prose checks are shared by typed handoff and legacy table adapters. */
export function hasExplicitSameTaskCloseInstruction(step: string, taskId: string): boolean {
  const escapedTaskId = taskId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b(?:hadara\\s+)?task\\s+(?:close|finalize)\\b[^.\\n]{0,120}\\b${escapedTaskId}\\b`, 'i').test(step)
    || /\b(?:run|review|execute|finish|complete)\b[^.\n]{0,80}\b(?:task\s+close|close\s+(?:dry-run|execute|plan|proof))\b/i.test(step);
}

export function explicitSeparateCapsuleIntent(step: string): boolean {
  return /\b(?:separate|separately|future|new|next)\b[^.\n]{0,80}\b(?:capsule|task)\b/i.test(step)
    || /\bcreate\b[^.\n]{0,80}\b(?:capsule|task|T-\d{4})\b/i.test(step);
}

const PLACEHOLDER_STEP_PATTERN = /^(tbd|step|)$/i;

// Narrow terminal detection: a no-work sentence must contain both negation and work
// vocabulary, or explicitly say everything is complete.
const TERMINAL_STEP_NEGATION_PATTERN = /\b(no further|no more|no additional|no remaining|nothing further|nothing else|nothing more|no next|no follow-?up)\b/i;
const TERMINAL_STEP_WORK_NOUN_PATTERN = /\b(work|task|step|item)s?\b|\b(queued|pending|remaining|required)\b/i;
const TERMINAL_STEP_ALL_COMPLETE_PATTERN = /\ball\b[^.]{0,80}\b(complete|completed|done|finished|implemented)\b/i;

export function continuationFromTaskHandoffStep(input: {
  step: string;
  reason: string;
  requiredReading: string;
  disposition?: string;
  createTask?: string;
  sourceTaskId: string;
  sourceCapsulePath: string;
}): TaskHandoffContinuation | null {
  const step = input.step.trim();
  if (PLACEHOLDER_STEP_PATTERN.test(step)) return null;
  if (isSameTaskCloseStep(step, input.sourceTaskId)) return null;
  const reason = input.reason.trim();
  const references = input.requiredReading
    .split(/[;,]/)
    .map((entry) => entry.trim())
    .map(stripInlineCodeFence)
    .filter((entry) => entry && !PLACEHOLDER_STEP_PATTERN.test(entry))
    .map((entry) => ({ path: entry, required: true }));
  const structuredDisposition = normalizeContinuationDisposition(input.disposition);
  const terminal = structuredDisposition ? structuredDisposition === 'terminal' : isTerminalStep(step);
  const createTaskAllowed = normalizeCreateTaskAllowed(input.createTask);
  const defaultCreateTaskAllowed = structuredDisposition ? structuredDisposition === 'actionable' : !terminal;
  return {
    disposition: structuredDisposition ?? (terminal ? 'terminal' : 'actionable'),
    kind: 'task-handoff',
    title: step,
    ...(reason && !PLACEHOLDER_STEP_PATTERN.test(reason) ? { reason } : {}),
    ...(references.length > 0 ? { references } : {}),
    createCommandAllowed: createTaskAllowed ?? defaultCreateTaskAllowed,
    source: { type: 'work-handoff', workId: input.sourceTaskId, path: `${input.sourceCapsulePath}/HANDOFF.md` }
  };
}

function isTerminalStep(step: string): boolean {
  if (TERMINAL_STEP_NEGATION_PATTERN.test(step) && TERMINAL_STEP_WORK_NOUN_PATTERN.test(step)) return true;
  return TERMINAL_STEP_ALL_COMPLETE_PATTERN.test(step);
}

function isSameTaskCloseStep(step: string, taskId: string): boolean {
  if (!hasHandoffCloseAction(step)) return false;
  const escapedTaskId = taskId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(String.raw`\bhadara\s+task\s+(?:close|finalize)\s+--task\s+${escapedTaskId}\b`, 'i').test(step);
}

function stripInlineCodeFence(value: string): string {
  return value.replace(/^`+/, '').replace(/`+$/, '').trim();
}

function normalizeContinuationDisposition(value: string | undefined): TaskHandoffContinuationDisposition | null {
  const normalized = (value ?? '').trim().toLowerCase().replace(/[_\s]+/g, '-');
  if (!normalized || PLACEHOLDER_STEP_PATTERN.test(normalized)) return null;
  if (normalized === 'actionable') return 'actionable';
  if (normalized === 'waiting-for-operator' || normalized === 'waiting' || normalized === 'review' || normalized === 'review-only') return 'waiting-for-operator';
  if (normalized === 'blocked') return 'blocked';
  if (normalized === 'terminal' || normalized === 'none' || normalized === 'no-work' || normalized === 'not-applicable') return 'terminal';
  if (normalized === 'unresolved') return 'unresolved';
  return null;
}

function normalizeCreateTaskAllowed(value: string | undefined): boolean | null {
  const normalized = (value ?? '').trim().toLowerCase();
  if (!normalized || PLACEHOLDER_STEP_PATTERN.test(normalized)) return null;
  if (/^(yes|y|true|allowed|create)$/i.test(normalized)) return true;
  if (/^(no|n|false|not allowed|review only|review-only)$/i.test(normalized)) return false;
  return null;
}
