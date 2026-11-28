import { spawnSync, type SpawnSyncOptionsWithStringEncoding, type SpawnSyncReturns } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRedactionReport, redactSecrets } from '../core/redaction';
import { startMonotonicTimer } from '../core/timing';
import { type ValidationAttemptMetadata, type ValidationSourcePolicy } from '../evidence/validation-attempt';
import { bindValidationSubject, captureValidationSubject } from './validation-subject';

const OUTPUT_PREVIEW_LIMIT_BYTES = 16 * 1024;
const ARGV_PREVIEW_LIMIT_BYTES = 16 * 1024;

export type ValidationExecutionStatus = 'Passed' | 'Failed' | 'Blocked';

export interface ValidationArgvReport {
  argvHash: string;
  argvPreview: string[];
  argvRedacted: boolean;
  argvPreviewLimitBytes: number;
  argvPreviewTruncated: boolean;
  argvOmittedBytes: number;
  rawArgv?: string[];
}

export interface ValidationExecutionResult {
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  durationMs: number;
  stdoutHash: string;
  stderrHash: string;
  commandStarted: boolean;
  failureKind: 'none' | 'non-zero-exit' | 'timeout' | 'permission-denied' | 'command-not-found' | 'launch-error';
  failureClass: 'none' | 'assertion' | 'timeout' | 'environment-setup';
  capture: {
    mode: 'file' | 'injected' | 'direct';
    stdoutBytes: number;
    stderrBytes: number;
    stdoutPreview: string;
    stderrPreview: string;
    stdoutTruncated: boolean;
    stderrTruncated: boolean;
    previewLimitBytes: number;
    previewMode: 'redacted' | 'raw';
    redacted: boolean;
    redactionFindingCount: number;
    omittedBytes: number;
    controlSequenceFindingCount: number;
    controlCharactersStripped: boolean;
    fallbackUsed: boolean;
    fallbackReason?: string;
  };
  error?: {
    code: string | null;
    message: string;
    syscall?: string;
    path?: string;
  };
  directResult?: true;
  directSummary?: string | null;
}

export interface ValidationExecutionIssue {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  path?: string;
}

export type ValidationSpawnSync = (command: string, args: string[], options: SpawnSyncOptionsWithStringEncoding) => SpawnSyncReturns<string>;
type ValidationSpawnResult = SpawnSyncReturns<string> & { hadaraCapture?: ValidationExecutionResult['capture'] };

export interface ValidationExecutionOptions {
  check: string;
  argv: string[];
  timeoutMs?: number;
  /** A durable intent owner may allocate this identity before execution. */
  attemptId?: string;
  sourcePolicy?: ValidationSourcePolicy;
  directResult?: ValidationExecutionStatus;
  directSummary?: string;
  showRawOutput?: boolean;
  showRawArgv?: boolean;
  spawnSyncFn?: ValidationSpawnSync;
}

export interface ValidationObservation extends ValidationArgvReport {
  status: ValidationExecutionStatus;
  detail: string;
  summary: string;
  execution: ValidationExecutionResult;
  validation: ValidationAttemptMetadata;
  issues: ValidationExecutionIssue[];
}

export class ValidationExecutionInputError extends Error {
  constructor(readonly code: 'VALIDATION_COMMAND_REQUIRED' | 'VALIDATION_ATTEMPT_ID_INVALID', message: string) {
    super(message);
    this.name = 'ValidationExecutionInputError';
  }
}

/** Observe one command without requiring a task directory, recording evidence, or opening a store. */
export function executeValidationObservation(projectRoot: string, options: ValidationExecutionOptions): ValidationObservation {
  if (options.argv.length === 0 && !options.directResult) {
    throw new ValidationExecutionInputError('VALIDATION_COMMAND_REQUIRED', 'Validation requires a command.');
  }
  if (options.attemptId !== undefined && !/^va:[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(options.attemptId)) {
    throw new ValidationExecutionInputError('VALIDATION_ATTEMPT_ID_INVALID', 'The validation attempt identity must be a canonical UUID.');
  }
  const issues: ValidationExecutionIssue[] = [];
  const attemptId = options.attemptId ?? `va:${crypto.randomUUID()}`;
  const sourceBefore = captureValidationSubject(projectRoot, { policy: options.sourcePolicy });
  const observedAt = new Date().toISOString();
  const timer = startMonotonicTimer();
  const directExecution = options.directResult ? directResultExecution(options.directResult) : null;
  const injectedSpawn = Boolean(options.spawnSyncFn);
  const spawn: ValidationSpawnSync = options.spawnSyncFn ?? spawnSyncWithFileCapture;
  const executed = (
    directExecution ??
    spawn(options.argv[0], options.argv.slice(1), {
      cwd: projectRoot,
      encoding: 'utf8',
      timeout: Math.max(1, options.timeoutMs ?? 120_000),
      maxBuffer: 1024 * 1024 * 8
    })
  ) as ValidationSpawnResult;
  const durationMs = timer.elapsedMs();
  const completedAt = new Date().toISOString();
  const subject = bindValidationSubject(sourceBefore, captureValidationSubject(projectRoot, { policy: options.sourcePolicy }));
  const timedOut = !directExecution && Boolean(executed.error && (executed.error as NodeJS.ErrnoException).code === 'ETIMEDOUT');
  const executionSemantics = directExecution ? classifyDirectExecution(options.directResult ?? 'Blocked') : classifyExecution(executed, timedOut);
  const failureClass = classifyFailure(executionSemantics.failureKind);
  const result: ValidationExecutionStatus = options.directResult ?? (executionSemantics.failureKind !== 'none' && executionSemantics.failureKind !== 'non-zero-exit' ? 'Blocked' : executed.status === 0 ? 'Passed' : 'Failed');
  if (executionSemantics.issueCode) {
    issues.push({
      severity: 'error',
      code: executionSemantics.issueCode,
      message: redactValidationDiagnostic(executionSemantics.issueMessage, 2048)
    });
  }

  const blockedReason = result === 'Blocked' ? executionSemantics.blockedReason : null;
  const detail = validationDetail(options, result, executed.status, durationMs, blockedReason);
  const argvFields = argvReportFields(options.argv, Boolean(options.showRawArgv));
  const commandPreview = validationCommandText(argvFields.argvPreview);
  // Retain the ending hash/argv-truncation diagnostics when a summary exceeds its bound.
  const summary = boundedOutputPreview(prepareOutputPreviewText([
    `Validation "${options.check}" ${result.toLowerCase()}${options.directResult ? ' from direct result' : ''}`,
    ...(options.directSummary ? [options.directSummary] : []),
    ...(blockedReason ? [blockedReason] : []),
    `failureClass: ${failureClass}`,
    `command: ${commandPreview}`,
    `argvHash: ${argvFields.argvHash}`,
    `exitCode: ${executed.status ?? 'null'}`,
    `signal: ${executed.signal ?? 'null'}`,
    `durationMs: ${durationMs}`,
    `stdoutHash: ${hashText(executed.stdout ?? '')}`,
    `stderrHash: ${hashText(executed.stderr ?? '')}`
  ].join('; '), false).text).text;
  const checkKey = validationCheckKey(options.check, options.argv);
  const validation: ValidationAttemptMetadata = {
    schemaVersion: 'hadara.validation.attempt.v1',
    id: attemptId, check: redactSecrets(options.check), checkKey, observedAt, completedAt, argvHash: argvFields.argvHash,
    provenance: {
      kind: options.directResult ? 'asserted' : 'executed',
      executor: options.directResult ? 'direct-result' : injectedSpawn ? 'injected' : 'node-child-process',
      recorder: { nodeVersion: process.version, platform: process.platform, arch: process.arch },
      environment: 'inherited-not-captured'
    },
    execution: {
      exitCode: executed.status, signal: executed.signal, timedOut, durationMs,
      stdoutHash: hashText(executed.stdout ?? ''), stderrHash: hashText(executed.stderr ?? ''),
      commandStarted: executionSemantics.commandStarted, failureKind: executionSemantics.failureKind, failureClass
    },
    subject
  };
  if (subject.state !== 'stable') {
    issues.push({
      severity: 'warning',
      code: subject.state === 'unstable' ? 'VALIDATION_SOURCE_UNSTABLE' : 'VALIDATION_SOURCE_UNAVAILABLE',
      message: subject.state === 'unstable'
        ? 'Source inputs changed while this observation was captured; the result does not qualify as a current-source pass.'
        : 'A complete Git input manifest was unavailable; this observation does not establish source currentness.'
    });
  }
  return {
    ...argvFields,
    status: result,
    detail,
    summary,
    validation,
    issues,
    execution: {
      ...validation.execution,
      capture: executionCaptureForReport(executed, { direct: Boolean(directExecution), injected: injectedSpawn }, Boolean(options.showRawOutput)),
      ...(options.directResult ? { directResult: true, directSummary: options.directSummary === undefined ? null : redactValidationDiagnostic(options.directSummary, OUTPUT_PREVIEW_LIMIT_BYTES) } : {}),
      ...(executionSemantics.error ? { error: executionSemantics.error } : {})
    }
  };
}

/** An input rejection is not an execution attempt. */
export function unstartedValidationExecution(): ValidationExecutionResult {
  return {
    exitCode: null, signal: null, timedOut: false, durationMs: 0,
    stdoutHash: hashText(''), stderrHash: hashText(''), commandStarted: false,
    failureKind: 'launch-error', failureClass: 'environment-setup',
    capture: {
      mode: 'direct', stdoutBytes: 0, stderrBytes: 0,
      ...outputPreviewFields('', '', false), fallbackUsed: false
    }
  };
}

function spawnSyncWithFileCapture(command: string, args: string[], options: SpawnSyncOptionsWithStringEncoding): ValidationSpawnResult {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-validation-capture-'));
  const stdoutPath = path.join(tempDir, 'stdout.txt');
  const stderrPath = path.join(tempDir, 'stderr.txt');
  let stdoutFd: number | null = null;
  let stderrFd: number | null = null;
  try {
    stdoutFd = fs.openSync(stdoutPath, 'w');
    stderrFd = fs.openSync(stderrPath, 'w');
    const result = spawnSync(command, args, {
      ...options,
      stdio: ['ignore', stdoutFd, stderrFd]
    } as SpawnSyncOptionsWithStringEncoding) as ValidationSpawnResult;
    if (stdoutFd !== null) {
      fs.closeSync(stdoutFd);
      stdoutFd = null;
    }
    if (stderrFd !== null) {
      fs.closeSync(stderrFd);
      stderrFd = null;
    }
    const stdout = readCaptureFile(stdoutPath);
    const stderr = readCaptureFile(stderrPath);
    return {
      ...result,
      stdout,
      stderr,
      output: [null, stdout, stderr],
      hadaraCapture: {
        mode: 'file',
        stdoutBytes: Buffer.byteLength(stdout, 'utf8'),
        stderrBytes: Buffer.byteLength(stderr, 'utf8'),
        ...outputPreviewFields(stdout, stderr, false),
        fallbackUsed: false
      }
    };
  } finally {
    if (stdoutFd !== null) fs.closeSync(stdoutFd);
    if (stderrFd !== null) fs.closeSync(stderrFd);
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

function readCaptureFile(filePath: string): string {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

function executionCapture(executed: ValidationSpawnResult, modes: { direct: boolean; injected: boolean }): ValidationExecutionResult['capture'] {
  if (modes.direct) {
    return {
      mode: 'direct',
      stdoutBytes: 0,
      stderrBytes: 0,
      ...outputPreviewFields('', '', false),
      fallbackUsed: false
    };
  }
  if (executed.hadaraCapture && !modes.injected) return executed.hadaraCapture;
  const stdout = executed.stdout ?? '';
  const stderr = executed.stderr ?? '';
  return {
    mode: modes.injected ? 'injected' : 'file',
    stdoutBytes: Buffer.byteLength(stdout, 'utf8'),
    stderrBytes: Buffer.byteLength(stderr, 'utf8'),
    ...outputPreviewFields(stdout, stderr, false),
    fallbackUsed: false
  };
}

function executionCaptureForReport(executed: ValidationSpawnResult, modes: { direct: boolean; injected: boolean }, showRawOutput: boolean): ValidationExecutionResult['capture'] {
  const capture = executionCapture(executed, modes);
  if (modes.direct) return capture;
  const stdout = executed.stdout ?? '';
  const stderr = executed.stderr ?? '';
  return {
    ...capture,
    ...outputPreviewFields(stdout, stderr, showRawOutput)
  };
}

function outputPreviewFields(
  stdout: string,
  stderr: string,
  showRawOutput: boolean
): Pick<ValidationExecutionResult['capture'], 'stdoutPreview' | 'stderrPreview' | 'stdoutTruncated' | 'stderrTruncated' | 'previewLimitBytes' | 'previewMode' | 'redacted' | 'redactionFindingCount' | 'omittedBytes' | 'controlSequenceFindingCount' | 'controlCharactersStripped'> {
  const stdoutPrepared = prepareOutputPreviewText(stdout, showRawOutput);
  const stderrPrepared = prepareOutputPreviewText(stderr, showRawOutput);
  const stdoutPreview = boundedOutputPreview(stdoutPrepared.text);
  const stderrPreview = boundedOutputPreview(stderrPrepared.text);
  return {
    stdoutPreview: stdoutPreview.text,
    stderrPreview: stderrPreview.text,
    stdoutTruncated: stdoutPreview.truncated,
    stderrTruncated: stderrPreview.truncated,
    previewLimitBytes: OUTPUT_PREVIEW_LIMIT_BYTES,
    previewMode: showRawOutput ? 'raw' : 'redacted',
    redacted: stdoutPrepared.redactionFindingCount + stderrPrepared.redactionFindingCount > 0,
    redactionFindingCount: stdoutPrepared.redactionFindingCount + stderrPrepared.redactionFindingCount,
    omittedBytes: stdoutPreview.omittedBytes + stderrPreview.omittedBytes,
    controlSequenceFindingCount: stdoutPrepared.controlSequenceFindingCount + stderrPrepared.controlSequenceFindingCount,
    controlCharactersStripped: stdoutPrepared.controlSequenceFindingCount + stderrPrepared.controlSequenceFindingCount > 0
  };
}

function prepareOutputPreviewText(text: string, showRawOutput: boolean): { text: string; redactionFindingCount: number; controlSequenceFindingCount: number } {
  const sanitized = stripTerminalControls(text);
  if (showRawOutput) {
    return {
      text: sanitized.text,
      redactionFindingCount: 0,
      controlSequenceFindingCount: sanitized.removedCount
    };
  }
  const redaction = createRedactionReport(sanitized.text, { includeRedactedText: true });
  return {
    text: redaction.redactedText ?? sanitized.text,
    redactionFindingCount: redaction.findings.reduce((sum, finding) => sum + finding.count, 0),
    controlSequenceFindingCount: sanitized.removedCount
  };
}

/** Diagnostic text is always sanitized, even when raw command-output preview is explicitly requested. */
export function redactValidationDiagnostic(text: string, maxBytes = 2048): string {
  const sanitized = prepareOutputPreviewText(text, false).text;
  if (Buffer.byteLength(sanitized, 'utf8') <= maxBytes) return sanitized;
  const marker = '[...truncated]';
  return `${utf8Head(sanitized, Math.max(0, maxBytes - Buffer.byteLength(marker, 'utf8')))}${marker}`;
}

export function argvReportFields(argv: string[], showRawArgv: boolean): ValidationArgvReport {
  const prepared: Array<{ text: string; redactionFindingCount: number }> = [];
  let redactNext = false;
  for (const arg of argv) {
    const inlineSensitive = redactSensitiveInlineArg(arg);
    if (inlineSensitive) {
      prepared.push({ text: inlineSensitive, redactionFindingCount: 1 });
      redactNext = false;
      continue;
    }
    if (redactNext) {
      prepared.push({ text: '[REDACTED]', redactionFindingCount: 1 });
      redactNext = false;
      continue;
    }
    const entry = prepareOutputPreviewText(arg, false);
    prepared.push(entry);
    if (isSensitiveArgName(arg)) redactNext = true;
  }
  const bounded = boundArgvPreview(prepared.map((entry) => entry.text), ARGV_PREVIEW_LIMIT_BYTES);
  return {
    argvHash: hashText(argv.join('\0')),
    argvPreview: bounded.preview,
    argvRedacted: prepared.some((entry) => entry.redactionFindingCount > 0),
    argvPreviewLimitBytes: ARGV_PREVIEW_LIMIT_BYTES,
    argvPreviewTruncated: bounded.truncated,
    argvOmittedBytes: bounded.omittedBytes,
    ...(showRawArgv ? { rawArgv: argv } : {})
  };
}

function isSensitiveArgName(arg: string): boolean {
  const option = arg.trim();
  if (!option.startsWith('-') || option.includes('=')) return false;
  return isSensitiveOptionName(option);
}

function redactSensitiveInlineArg(arg: string): string | null {
  const separator = arg.indexOf('=');
  if (separator <= 0) return null;
  const name = arg.slice(0, separator);
  if (!isSensitiveOptionName(name)) return null;
  return `${name}=[REDACTED]`;
}

function isSensitiveOptionName(name: string): boolean {
  const normalized = name.replace(/^-+/, '').toLowerCase();
  if (!normalized) return false;
  const components = normalized.split(/[-_.:]/).filter(Boolean);
  return components.some((component) =>
    ['key', 'secret', 'token', 'password', 'credential', 'credentials', 'authorization', 'auth'].includes(component)
  );
}

function boundArgvPreview(argvPreview: string[], limitBytes: number): { preview: string[]; truncated: boolean; omittedBytes: number } {
  const preview: string[] = [];
  let usedBytes = 0;
  let omittedBytes = 0;
  let truncated = false;
  for (const arg of argvPreview) {
    const separatorBytes = preview.length > 0 ? 1 : 0;
    const argBytes = Buffer.byteLength(arg, 'utf8');
    const remaining = limitBytes - usedBytes - separatorBytes;
    if (remaining <= 0) {
      omittedBytes += separatorBytes + argBytes;
      truncated = true;
      continue;
    }
    if (argBytes <= remaining) {
      preview.push(arg);
      usedBytes += separatorBytes + argBytes;
      continue;
    }
    const marker = '[...argv truncated...]';
    const markerBytes = Buffer.byteLength(marker, 'utf8');
    if (remaining < markerBytes) {
      omittedBytes += separatorBytes + argBytes;
      truncated = true;
      continue;
    }
    const headLimit = Math.max(0, remaining - markerBytes);
    const head = utf8Head(arg, headLimit);
    const bounded = `${head}${marker}`;
    preview.push(bounded);
    omittedBytes += Math.max(0, argBytes - Buffer.byteLength(head, 'utf8'));
    usedBytes += separatorBytes + Buffer.byteLength(bounded, 'utf8');
    truncated = true;
  }
  return { preview, truncated, omittedBytes };
}

function stripTerminalControls(text: string): { text: string; removedCount: number } {
  let removedCount = 0;
  const replaceWithCount = (input: string, pattern: RegExp): string => input.replace(pattern, () => {
    removedCount += 1;
    return '';
  });
  let sanitized = replaceWithCount(text, /\x1B\][\s\S]*?(?:\x07|\x1B\\)/g);
  sanitized = replaceWithCount(sanitized, /\x1B\[[0-?]*[ -/]*[@-~]/g);
  sanitized = replaceWithCount(sanitized, /\x1B[@-Z\\-_]/g);
  sanitized = replaceWithCount(sanitized, /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g);
  return { text: sanitized, removedCount };
}

function boundedOutputPreview(text: string): { text: string; truncated: boolean; omittedBytes: number } {
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes <= OUTPUT_PREVIEW_LIMIT_BYTES) return { text, truncated: false, omittedBytes: 0 };
  const markerReserveBytes = 96;
  const headLimit = Math.floor((OUTPUT_PREVIEW_LIMIT_BYTES - markerReserveBytes) / 2);
  const tailLimit = OUTPUT_PREVIEW_LIMIT_BYTES - markerReserveBytes - headLimit;
  const head = utf8Head(text, headLimit);
  const tail = utf8Tail(text, tailLimit);
  const omittedBytes = Math.max(0, bytes - Buffer.byteLength(head, 'utf8') - Buffer.byteLength(tail, 'utf8'));
  return {
    text: `${head}\n[... ${omittedBytes} bytes omitted ...]\n${tail}`,
    truncated: true,
    omittedBytes
  };
}

function utf8Head(text: string, maxBytes: number): string {
  let bytes = 0;
  let output = '';
  for (const char of text) {
    const charBytes = Buffer.byteLength(char, 'utf8');
    if (bytes + charBytes > maxBytes) break;
    output += char;
    bytes += charBytes;
  }
  return output;
}

function utf8Tail(text: string, maxBytes: number): string {
  let bytes = 0;
  const chars: string[] = [];
  const source = Array.from(text);
  for (let index = source.length - 1; index >= 0; index -= 1) {
    const char = source[index] ?? '';
    const charBytes = Buffer.byteLength(char, 'utf8');
    if (bytes + charBytes > maxBytes) break;
    chars.push(char);
    bytes += charBytes;
  }
  return chars.reverse().join('');
}

interface ExecutionSemantics {
  commandStarted: boolean;
  failureKind: ValidationExecutionResult['failureKind'];
  error?: NonNullable<ValidationExecutionResult['error']>;
  issueCode?: string;
  issueMessage: string;
  blockedReason: string | null;
}

function classifyExecution(executed: SpawnSyncReturns<string>, timedOut: boolean): ExecutionSemantics {
  const error = executed.error as NodeJS.ErrnoException | undefined;
  if (timedOut) {
    return {
      commandStarted: true,
      failureKind: 'timeout',
      error: error ? executionError(error) : undefined,
      issueCode: 'VALIDATION_COMMAND_TIMED_OUT',
      issueMessage: 'Validation command timed out before returning a result.',
      blockedReason: 'blocked because validation command timed out'
    };
  }
  if (error) {
    const code = error.code ?? null;
    const failureKind = code === 'EPERM' || code === 'EACCES' ? 'permission-denied' : code === 'ENOENT' ? 'command-not-found' : 'launch-error';
    const issueCode =
      failureKind === 'permission-denied'
        ? 'VALIDATION_COMMAND_PERMISSION_DENIED'
        : failureKind === 'command-not-found'
          ? 'VALIDATION_COMMAND_NOT_FOUND'
          : 'VALIDATION_COMMAND_LAUNCH_ERROR';
    return {
      commandStarted: false,
      failureKind,
      error: executionError(error),
      issueCode,
      issueMessage: `Validation command could not be launched: ${error.message}`,
      blockedReason: `blocked because validation command could not be launched (${code ?? 'unknown'}): ${error.message}`
    };
  }
  if (executed.status !== 0) {
    return {
      commandStarted: true,
      failureKind: 'non-zero-exit',
      issueMessage: '',
      blockedReason: null
    };
  }
  return {
    commandStarted: true,
    failureKind: 'none',
    issueMessage: '',
    blockedReason: null
  };
}

function directResultExecution(result: ValidationExecutionStatus): SpawnSyncReturns<string> {
  return {
    pid: 0,
    output: [null, '', ''],
    stdout: '',
    stderr: '',
    status: result === 'Passed' ? 0 : result === 'Failed' ? 1 : null,
    signal: null
  };
}

function classifyDirectExecution(result: ValidationExecutionStatus): ExecutionSemantics {
  if (result === 'Failed') {
    return {
      commandStarted: false,
      failureKind: 'non-zero-exit',
      issueMessage: '',
      blockedReason: null
    };
  }
  if (result === 'Blocked') {
    return {
      commandStarted: false,
      failureKind: 'launch-error',
      issueCode: 'VALIDATION_DIRECT_RESULT_BLOCKED',
      issueMessage: 'Validation direct result was recorded as blocked.',
      blockedReason: 'blocked by operator-supplied direct result'
    };
  }
  return {
    commandStarted: false,
    failureKind: 'none',
    issueMessage: '',
    blockedReason: null
  };
}

function classifyFailure(
  failureKind: ValidationExecutionResult['failureKind']
): ValidationExecutionResult['failureClass'] {
  if (failureKind === 'none') return 'none';
  if (failureKind === 'non-zero-exit') return 'assertion';
  if (failureKind === 'timeout') return 'timeout';
  return 'environment-setup';
}

function executionError(error: NodeJS.ErrnoException): NonNullable<ValidationExecutionResult['error']> {
  return {
    code: error.code === undefined ? null : redactValidationDiagnostic(error.code, 128),
    message: redactValidationDiagnostic(error.message, 2048),
    ...(error.syscall ? { syscall: redactValidationDiagnostic(error.syscall, 256) } : {}),
    ...(error.path ? { path: redactValidationDiagnostic(String(error.path), 512) } : {})
  };
}

export function validationCheckKey(check: string, argv: string[]): string {
  const normalizedCheck = check.trim().replace(/\s+/g, ' ').toLowerCase();
  return crypto.createHash('sha256').update(`${normalizedCheck}\0${argv.join('\0')}`, 'utf8').digest('hex').slice(0, 16);
}

export function validationCommandText(argv: string[]): string {
  return argv.length > 0 ? argv.join(' ') : 'direct-result';
}

function validationDetail(
  options: ValidationExecutionOptions,
  status: ValidationExecutionStatus,
  exitCode: number | null,
  durationMs: number,
  blockedReason: string | null
): string {
  const value = options.directSummary
    ?? blockedReason
    ?? (status === 'Passed' ? `exit 0 in ${durationMs}ms` : `exit ${exitCode ?? 'null'} in ${durationMs}ms`);
  return redactValidationDiagnostic(value, 160).replace(/[|\r\n]/g, ' ').trim();
}

function hashText(value: string): string {
  return `sha256:${crypto.createHash('sha256').update(value).digest('hex')}`;
}
