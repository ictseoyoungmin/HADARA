/** Additive metadata. Its absence on historical evidence means unbound, not executed. */
export interface ValidationAttemptMetadata {
  schemaVersion: 'hadara.validation.attempt.v1';
  id: string;
  check: string;
  checkKey: string;
  observedAt: string;
  completedAt: string;
  argvHash: string;
  provenance: {
    kind: 'executed' | 'asserted';
    executor: 'node-child-process' | 'injected' | 'direct-result';
    /** The HADARA recorder runtime, not a claim about the command's runtime. */
    recorder: { nodeVersion: string; platform: string; arch: string };
    environment: 'inherited-not-captured';
  };
  execution: {
    exitCode: number | null;
    signal: string | null;
    timedOut: boolean;
    durationMs: number;
    stdoutHash: string;
    stderrHash: string;
    commandStarted: boolean;
    failureKind: 'none' | 'non-zero-exit' | 'timeout' | 'permission-denied' | 'command-not-found' | 'launch-error';
    failureClass: 'none' | 'assertion' | 'timeout' | 'environment-setup';
  };
  /** For asserted provenance this is the workspace at recording time, never an external execution's source. */
  subject: ValidationSourceBinding;
}

export const VALIDATION_SOURCE_POLICY = 'hadara.validation.git-inputs.v1' as const;
export const VALIDATION_OPERATIONAL_SOURCE_POLICY = 'hadara.validation.git-inputs.v2' as const;
export type ValidationSourcePolicy = typeof VALIDATION_SOURCE_POLICY | typeof VALIDATION_OPERATIONAL_SOURCE_POLICY;

/** Scope is deliberately narrower than every input a non-hermetic command can read. */
export interface ValidationSourceScope {
  trackedFiles: true;
  nonIgnoredUntrackedFiles: true;
  ignoredFiles: 'excluded';
  gitMetadata: 'excluded';
  symlinksAndSubmodules: 'unsupported';
  fileMode: 'executable-bit';
  excludedPrefixes: string[];
  excludedPaths: string[];
}

/** A policy version fixes its complete input boundary; callers cannot supply exclusions. */
export function validationSourceScopeForPolicy(policy: ValidationSourcePolicy): ValidationSourceScope {
  if (policy !== VALIDATION_SOURCE_POLICY && policy !== VALIDATION_OPERATIONAL_SOURCE_POLICY) {
    throw new Error('Unsupported validation source policy.');
  }
  return {
    trackedFiles: true,
    nonIgnoredUntrackedFiles: true,
    ignoredFiles: 'excluded',
    gitMetadata: 'excluded',
    symlinksAndSubmodules: 'unsupported',
    fileMode: 'executable-bit',
    excludedPrefixes: [
      'tasks/', '.hadara/local/',
      ...(policy === VALIDATION_OPERATIONAL_SOURCE_POLICY
        ? ['.hadara/store/', '.hadara/objects/', '.hadara/backups/', '.hadara/exports/'] : [])
    ],
    excludedPaths: ['docs/TASK_BOARD.md', 'docs/DEVELOPMENT_SLICES.md', 'docs/VALIDATION_HISTORY.md', 'docs/RELEASE_READINESS.md']
  };
}

export type ValidationSubjectSnapshot = {
  state: 'available';
  kind: 'git-worktree-input-manifest';
  policy: ValidationSourcePolicy;
  /** Hash of sorted existing path, content hash and executable-bit entries, independent of staging. */
  manifestHash: string;
  fileCount: number;
  /** Informational only: a commit containing bookkeeping alone does not stale the subject. */
  headCommit: string | null;
  scope: ValidationSourceScope;
} | {
  state: 'unavailable';
  policy: ValidationSourcePolicy;
  reason: 'git-unavailable' | 'project-root-is-not-git-root' | 'manifest-limit' | 'unsupported-file-type' | 'source-unreadable' | 'source-changed-during-capture';
};

export interface ValidationSourceBinding {
  state: 'stable' | 'unstable' | 'unavailable';
  before: ValidationSubjectSnapshot;
  after: ValidationSubjectSnapshot;
}

export interface EvidenceRecordingReceipt {
  requestId: string;
  /** Canonical recording payload, excluding the server-assigned record time and identity. */
  payloadDigest: string;
}

export function isEvidenceRecordingReceipt(value: unknown): value is EvidenceRecordingReceipt {
  return isObject(value) && onlyKeys(value, ['requestId', 'payloadDigest']) && typeof value.requestId === 'string' && value.requestId.length > 0 && isHash(value.payloadDigest);
}

/** Reject malformed new metadata instead of silently treating it as historical unbound evidence. */
export function isValidationAttemptMetadata(value: unknown): value is ValidationAttemptMetadata {
  if (!isObject(value) || !onlyKeys(value, ['schemaVersion', 'id', 'check', 'checkKey', 'observedAt', 'completedAt', 'argvHash', 'provenance', 'execution', 'subject'])
    || value.schemaVersion !== 'hadara.validation.attempt.v1' || typeof value.id !== 'string' || !/^va:[a-f0-9-]{36}$/.test(value.id)
    || typeof value.check !== 'string'
    || typeof value.checkKey !== 'string' || !/^[a-f0-9]{16}$/.test(value.checkKey)
    || !isTimestamp(value.observedAt) || !isTimestamp(value.completedAt) || !isHash(value.argvHash)) return false;
  const provenance = value.provenance;
  if (!isObject(provenance) || !onlyKeys(provenance, ['kind', 'executor', 'recorder', 'environment']) || !['executed', 'asserted'].includes(String(provenance.kind))
    || !['node-child-process', 'injected', 'direct-result'].includes(String(provenance.executor))
    || (provenance.kind === 'asserted') !== (provenance.executor === 'direct-result')
    || provenance.environment !== 'inherited-not-captured' || !isObject(provenance.recorder)
    || !onlyKeys(provenance.recorder, ['nodeVersion', 'platform', 'arch'])
    || !['nodeVersion', 'platform', 'arch'].every((key) => typeof provenance.recorder[key] === 'string')) return false;
  const execution = value.execution;
  if (!isObject(execution) || !onlyKeys(execution, ['exitCode', 'signal', 'timedOut', 'durationMs', 'stdoutHash', 'stderrHash', 'commandStarted', 'failureKind', 'failureClass'])
    || !(execution.exitCode === null || Number.isInteger(execution.exitCode))
    || !(execution.signal === null || typeof execution.signal === 'string') || typeof execution.timedOut !== 'boolean'
    || typeof execution.durationMs !== 'number' || !Number.isFinite(execution.durationMs) || execution.durationMs < 0
    || !isHash(execution.stdoutHash) || !isHash(execution.stderrHash) || typeof execution.commandStarted !== 'boolean'
    || (provenance.kind === 'asserted' && execution.commandStarted)
    || !['none', 'non-zero-exit', 'timeout', 'permission-denied', 'command-not-found', 'launch-error'].includes(String(execution.failureKind))
    || !['none', 'assertion', 'timeout', 'environment-setup'].includes(String(execution.failureClass))) return false;
  const subject = value.subject;
  if (!isObject(subject) || !onlyKeys(subject, ['state', 'before', 'after']) || !['stable', 'unstable', 'unavailable'].includes(String(subject.state))
    || !isValidationSubjectSnapshot(subject.before) || !isValidationSubjectSnapshot(subject.after)
    || subject.before.policy !== subject.after.policy) return false;
  if (subject.state === 'stable') {
    return subject.before.state === 'available' && subject.after.state === 'available' && subject.before.manifestHash === subject.after.manifestHash;
  }
  return true;
}

export function isValidationSubjectSnapshot(value: unknown): value is ValidationSubjectSnapshot {
  if (!isObject(value) || (value.policy !== VALIDATION_SOURCE_POLICY && value.policy !== VALIDATION_OPERATIONAL_SOURCE_POLICY)) return false;
  if (value.state === 'unavailable') return onlyKeys(value, ['state', 'policy', 'reason']) && ['git-unavailable', 'project-root-is-not-git-root', 'manifest-limit', 'unsupported-file-type', 'source-unreadable', 'source-changed-during-capture'].includes(String(value.reason));
  if (!onlyKeys(value, ['state', 'kind', 'policy', 'manifestHash', 'fileCount', 'headCommit', 'scope'])
    || value.state !== 'available' || value.kind !== 'git-worktree-input-manifest' || !isHash(value.manifestHash)
    || !Number.isInteger(value.fileCount) || Number(value.fileCount) < 0
    || !(value.headCommit === null || (typeof value.headCommit === 'string' && /^[a-f0-9]{40,64}$/.test(value.headCommit)))) return false;
  const scope = value.scope;
  const expectedScope = validationSourceScopeForPolicy(value.policy);
  return isObject(scope) && onlyKeys(scope, ['trackedFiles', 'nonIgnoredUntrackedFiles', 'ignoredFiles', 'gitMetadata', 'symlinksAndSubmodules', 'fileMode', 'excludedPrefixes', 'excludedPaths'])
    && scope.trackedFiles === true && scope.nonIgnoredUntrackedFiles === true && scope.ignoredFiles === 'excluded'
    && scope.gitMetadata === 'excluded' && scope.symlinksAndSubmodules === 'unsupported' && scope.fileMode === 'executable-bit'
    && Array.isArray(scope.excludedPrefixes) && JSON.stringify(scope.excludedPrefixes) === JSON.stringify(expectedScope.excludedPrefixes)
    && Array.isArray(scope.excludedPaths) && JSON.stringify(scope.excludedPaths) === JSON.stringify(expectedScope.excludedPaths);
}

function onlyKeys(value: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

function isObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isHash(value: unknown): value is string {
  return typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
}
