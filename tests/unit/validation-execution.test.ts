import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateSchema } from '../../src/core/schema';
import { appendEvidenceWithResult } from '../../src/evidence/evidence';
import {
  isValidationAttemptMetadata,
  VALIDATION_OPERATIONAL_SOURCE_POLICY,
  VALIDATION_SOURCE_POLICY,
  type ValidationAttemptMetadata
} from '../../src/evidence/validation-attempt';
import { executeValidationObservation, ValidationExecutionInputError } from '../../src/services/validation-execution';
import { createValidationRunReport } from '../../src/services/validation-run';
import { bindValidationSubject, captureValidationSubject } from '../../src/services/validation-subject';
import { createTaskCapsule } from '../../src/task/task-capsule';

const roots: string[] = [];

function project(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-execution-'));
  roots.push(root);
  const git = spawnSync('git', ['-C', root, 'init', '-q'], { encoding: 'utf8' });
  if (git.status !== 0) throw new Error(`Could not create fixture: ${git.stderr}`);
  fs.writeFileSync(path.join(root, 'source.js'), 'export const answer = 42;\n');
  return root;
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('shared validation execution observation', () => {
  it('observes a real command with a caller-owned attempt ID and no task or store writes', () => {
    const root = project();
    const before = fs.readdirSync(root).sort();
    const attemptId = `va:${crypto.randomUUID()}`;
    const observation = executeValidationObservation(root, {
      check: 'Independent observation', argv: [process.execPath, '-e', 'process.stdout.write("observed");'],
      attemptId, sourcePolicy: VALIDATION_OPERATIONAL_SOURCE_POLICY
    });
    expect(observation).toMatchObject({
      status: 'Passed',
      execution: { commandStarted: true, exitCode: 0, failureKind: 'none', capture: { stdoutPreview: 'observed' } },
      validation: {
        id: attemptId,
        provenance: { kind: 'executed', executor: 'node-child-process' },
        subject: { state: 'stable', after: { policy: VALIDATION_OPERATIONAL_SOURCE_POLICY } }
      }
    });
    expect(isValidationAttemptMetadata(observation.validation)).toBe(true);
    expect(fs.readdirSync(root).sort()).toEqual(before);
    expect(fs.existsSync(path.join(root, 'tasks'))).toBe(false);
    expect(fs.existsSync(path.join(root, '.hadara'))).toBe(false);
  });

  it('rejects an invalid durable intent identity before any execution', () => {
    const root = project();
    const spawnSyncFn = vi.fn();
    expect(() => executeValidationObservation(root, {
      check: 'Invalid intent', argv: ['never-run'], attemptId: 'not-an-attempt', spawnSyncFn
    })).toThrow(ValidationExecutionInputError);
    expect(spawnSyncFn).not.toHaveBeenCalled();
    expect(() => executeValidationObservation(root, { check: 'No command', argv: [], spawnSyncFn }))
      .toThrow(ValidationExecutionInputError);
    expect(spawnSyncFn).not.toHaveBeenCalled();
  });

  it('keeps direct assertions distinct and returns bounded redacted output and arguments', () => {
    const root = project();
    const noSpawn = vi.fn(() => { throw new Error('Assertions must not spawn.'); });
    const assertion = executeValidationObservation(root, {
      check: 'External result', argv: ['external', 'check'], directResult: 'Passed', spawnSyncFn: noSpawn
    });
    expect(assertion.validation.provenance).toMatchObject({ kind: 'asserted', executor: 'direct-result' });
    expect(assertion.execution.commandStarted).toBe(false);
    expect(noSpawn).not.toHaveBeenCalled();

    const observation = executeValidationObservation(root, {
      check: 'Bounded output',
      argv: [process.execPath, '-e', 'process.stdout.write("api_key=sk-abcdefghijklmnopqrstuvwxyz\\n" + "x".repeat(40000))', '--', '--password', 'private-argv-value']
    });
    expect(observation.execution.capture.stdoutTruncated).toBe(true);
    expect(Buffer.byteLength(observation.execution.capture.stdoutPreview)).toBeLessThanOrEqual(observation.execution.capture.previewLimitBytes);
    expect(observation.execution.capture.stdoutPreview).not.toContain('sk-abcdefghijklmnopqrstuvwxyz');
    expect(observation.argvPreview.join(' ')).not.toContain('private-argv-value');
    expect(observation.rawArgv).toBeUndefined();
    expect(observation.validation.execution.stdoutHash).toBe(observation.execution.stdoutHash);
  });

  it('preserves legacy recording and v1 source semantics while S3 excludes operational writes', () => {
    const root = project();
    const task = createTaskCapsule(root, 'Legacy observation');
    const argv = [process.execPath, '-e', 'const fs = require("node:fs"); fs.mkdirSync(".hadara/store/development", { recursive: true }); fs.appendFileSync(".hadara/store/development/store.sqlite3-wal", "transaction");'];
    const legacy = createValidationRunReport(root, { taskId: task.id, check: 'Operational write', argv, updateTask: true });
    expect(legacy.attempt.subject).toMatchObject({ state: 'unstable', after: { policy: VALIDATION_SOURCE_POLICY } });
    expect(legacy.attempt.autoResolvedEvidenceIds).toEqual([]);
    expect(legacy.evidence?.jsonlAppended).toBe(true);
    expect(legacy.taskValidationRow.updated).toBe(true);
    expect(validateSchema('hadara.validation.run.v2', legacy).ok).toBe(true);
    const saved = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8');
    const operational = executeValidationObservation(root, { check: 'Operational write', argv, sourcePolicy: VALIDATION_OPERATIONAL_SOURCE_POLICY });
    expect(operational.validation.subject).toMatchObject({ state: 'stable', after: { policy: VALIDATION_OPERATIONAL_SOURCE_POLICY } });
    expect(fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8')).toBe(saved);
    expect(validateSchema('hadara.validation.run.v2', {
      ...legacy,
      attempt: { ...legacy.attempt, id: operational.validation.id, subject: operational.validation.subject }
    }).ok).toBe(true);
  });

  it('still observes a relevant source mutation with the operational policy', () => {
    const root = project();
    const observation = executeValidationObservation(root, {
      check: 'Mutating source', sourcePolicy: VALIDATION_OPERATIONAL_SOURCE_POLICY,
      argv: [process.execPath, '-e', 'require("node:fs").writeFileSync("source.js", "changed");']
    });
    expect(observation.status).toBe('Passed');
    expect(observation.validation.subject.state).toBe('unstable');
    expect(observation.issues).toContainEqual(expect.objectContaining({ code: 'VALIDATION_SOURCE_UNSTABLE' }));
  });

  it('redacts and bounds native launch diagnostics at the shared owner without changing output hashes', () => {
    const root = project();
    const task = createTaskCapsule(root, 'Diagnostic privacy');
    const secret = 'sk-abcdefghijklmnopqrstuvwxyz';
    const stderr = `api_key=${secret}`;
    const error = Object.assign(new Error(`Launch failed for api_key=${secret}\n${'detail '.repeat(2000)}`), {
      code: 'EPERM', syscall: `spawnSync api_key=${secret}`, path: `/tmp/api_key=${secret}/command`
    });
    const report = createValidationRunReport(root, {
      taskId: task.id, check: `Sensitive check api_key=${secret}`, argv: ['command'], updateTask: true,
      spawnSyncFn: () => ({ pid: 0, output: [null, '', stderr], stdout: '', stderr, status: null, signal: null, error })
    });
    expect(JSON.stringify(report)).not.toContain(secret);
    expect(fs.readFileSync(path.join(task.dir, 'TASK.md'), 'utf8')).not.toContain(secret);
    expect(fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8')).not.toContain(secret);
    expect(report.execution.stderrHash).toBe(`sha256:${crypto.createHash('sha256').update(stderr).digest('hex')}`);
    expect(report.execution).toMatchObject({ commandStarted: false, failureKind: 'permission-denied', failureClass: 'environment-setup' });
    expect(Buffer.byteLength(report.execution.error!.message)).toBeLessThanOrEqual(2048);
    expect(Buffer.byteLength(report.execution.error!.syscall!)).toBeLessThanOrEqual(256);
    expect(Buffer.byteLength(report.execution.error!.path!)).toBeLessThanOrEqual(512);
    expect(report.nextActions.find((action) => action.id === 'record-direct-validation-result')?.command).toBeUndefined();
  });

  it('bounds and redacts supplied summary text before truncation even with raw output opted in', () => {
    const root = project();
    const secret = 'sk-abcdefghijklmnopqrstuvwxyz';
    const directSummary = `api_key=${secret}\n${'한글 '.repeat(10000)}`;
    const observation = executeValidationObservation(root, {
      check: 'Assertion privacy', argv: [], directResult: 'Passed', directSummary, showRawOutput: true
    });
    expect(JSON.stringify(observation)).not.toContain(secret);
    expect(Buffer.byteLength(observation.summary)).toBeLessThanOrEqual(16 * 1024);
    expect(Buffer.byteLength(observation.detail)).toBeLessThanOrEqual(160);
    expect(Buffer.byteLength(observation.execution.directSummary!)).toBeLessThanOrEqual(16 * 1024);
    expect(observation.validation.execution.stdoutHash).toBe(`sha256:${crypto.createHash('sha256').update('').digest('hex')}`);
    expect(observation.validation.provenance.kind).toBe('asserted');
  });

  it('keeps a bound failure pending when an unbound manual pass forged a matching resolution tag', () => {
    const root = project();
    const task = createTaskCapsule(root, 'Recorder resolution policy');
    const options = { taskId: task.id, check: 'Same check', argv: [process.execPath, '-e', 'process.exit(Number(process.env.HADARA_EXECUTION_RESULT))'] };
    vi.stubEnv('HADARA_EXECUTION_RESULT', '1');
    const failure = createValidationRunReport(root, options);
    appendEvidenceWithResult(root, {
      taskId: task.id, kind: 'command-log', category: 'validation', result: 'passed', outcome: 'passed', summary: 'A manual observation without executed metadata.',
      tags: [`validation-check:${failure.attempt.checkKey}`, `resolves:${failure.evidence!.id}`]
    });
    vi.stubEnv('HADARA_EXECUTION_RESULT', '0');
    const repair = createValidationRunReport(root, options);
    expect(repair.status).toBe('Passed');
    expect(repair.attempt.previousFailedOrBlockedEvidenceIds).toContain(failure.evidence!.id);
    expect(repair.attempt.autoResolvedEvidenceIds).toContain(failure.evidence!.id);
    expect(repair.evidence!.tags).toContain(`resolves:${failure.evidence!.id}`);
  });
});

describe('versioned validation source boundary', () => {
  it('excludes only declared operational prefixes without depending on gitignore', () => {
    const root = project();
    const capture = () => captureValidationSubject(root, { policy: VALIDATION_OPERATIONAL_SOURCE_POLICY });
    const original = capture();
    const legacyOriginal = captureValidationSubject(root);
    for (const prefix of ['store', 'objects', 'backups', 'exports']) {
      fs.mkdirSync(path.join(root, '.hadara', prefix), { recursive: true });
      fs.writeFileSync(path.join(root, '.hadara', prefix, 'state.bin'), prefix);
    }
    expect(capture()).toEqual(original);
    expect(captureValidationSubject(root)).not.toEqual(legacyOriginal);
    const git = spawnSync('git', ['-C', root, 'add', '.hadara'], { encoding: 'utf8' });
    expect(git.status).toBe(0);
    expect(capture()).toEqual(original);
    fs.writeFileSync(path.join(root, '.hadara', 'project.json'), '{"projectId":"fixture"}');
    expect(capture()).not.toEqual(original);
    const configured = capture();
    fs.mkdirSync(path.join(root, '.hadara', 'objects-source'), { recursive: true });
    fs.writeFileSync(path.join(root, '.hadara', 'objects-source', 'source.js'), 'relevant');
    expect(capture()).not.toEqual(configured);
  });

  it('rejects forged policy scopes and cross-policy bindings', () => {
    const root = project();
    const observation = executeValidationObservation(root, {
      check: 'Policy identity', argv: [process.execPath, '-e', 'process.exit(0)'], sourcePolicy: VALIDATION_OPERATIONAL_SOURCE_POLICY
    });
    const mutate = (change: (metadata: ValidationAttemptMetadata) => void) => {
      const metadata = structuredClone(observation.validation);
      change(metadata);
      return isValidationAttemptMetadata(metadata);
    };
    expect(mutate((metadata) => {
      for (const snapshot of [metadata.subject.before, metadata.subject.after]) {
        if (snapshot.state === 'available') snapshot.scope.excludedPrefixes.push('src/');
      }
    })).toBe(false);
    expect(mutate((metadata) => { metadata.subject.before.policy = VALIDATION_SOURCE_POLICY; })).toBe(false);
    expect(mutate((metadata) => {
      metadata.subject.before.policy = VALIDATION_SOURCE_POLICY;
      metadata.subject.after.policy = VALIDATION_SOURCE_POLICY;
    })).toBe(false);
    expect(() => bindValidationSubject(captureValidationSubject(root), captureValidationSubject(root, { policy: VALIDATION_OPERATIONAL_SOURCE_POLICY })))
      .toThrow('different source policies');
    expect(isValidationAttemptMetadata(executeValidationObservation(root, {
      check: 'Unchanged legacy policy', argv: [process.execPath, '-e', 'process.exit(0)']
    }).validation)).toBe(true);
  });
});
