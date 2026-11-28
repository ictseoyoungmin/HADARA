import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateSchema } from '../../src/core/schema';
import {
  appendEvidenceWithResult,
  appendEvidenceTextArtifact,
  EvidenceRecordingAttachmentUnsupportedError,
  EvidenceRecordingPayloadConflictError,
  EvidenceValidationMetadataError,
  type EvidenceRecord,
  type EvidenceV2IndexRecord
} from '../../src/evidence/evidence';
import { normalizeEvidenceRecord, normalizeEvidenceRecordsInMemoryOrder } from '../../src/evidence/normalizer';
import { findUnresolvedFailedEvidence } from '../../src/evidence/semantics';
import { createEvidenceListReport } from '../../src/services/evidence-list';
import { validateTaskCapsule } from '../../src/services/task-validation';
import { createValidationRunReport } from '../../src/services/validation-run';
import { captureValidationSubject } from '../../src/services/validation-subject';
import { createTaskCapsule } from '../../src/task/task-capsule';

const roots: string[] = [];
function project(git = false): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-attempt-'));
  roots.push(root);
  if (git) gitRun(root, 'init', '-q');
  return root;
}

function gitRun(root: string, ...args: string[]): void {
  const result = spawnSync('git', ['-C', root, '-c', 'user.name=Validation Test', '-c', 'user.email=validation@example.invalid', '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`Git fixture command failed: ${result.stderr}`);
}

function records(taskDir: string): EvidenceV2IndexRecord[] {
  return fs.readFileSync(path.join(taskDir, 'evidence.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

function replayInput(record: EvidenceV2IndexRecord): Omit<EvidenceRecord, 'time'> {
  return {
    taskId: record.taskId, kind: record.legacy.kind, summary: record.summary, result: record.legacy.result,
    category: record.category, outcome: record.outcome, visibility: record.visibility, tags: record.tags,
    validation: structuredClone(record.validation), recordingRequestId: record.recording!.requestId
  };
}

function declareGate(taskDir: string, check: string, required = true, evidence = 'TBD'): void {
  const file = path.join(taskDir, 'TASK.md');
  const content = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, content.replace(/## Validation\r?\n[\s\S]*?(?=\n## |$)/, `## Validation\n\n| Check | Gate | Status | Detail | Evidence |\n|---|---|---|---|---|\n| ${check} | ${required ? 'Yes' : 'No'} | Passed | Observed check. | ${evidence} |\n`));
}

function sourceIssues(root: string, taskId: string) {
  return validateTaskCapsule(root, taskId, { level: 'done' }).issues.filter((issue) => issue.code.startsWith('VALIDATION_SOURCE_'));
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('validation observation and recording identity', () => {
  const command = [process.execPath, '-e', 'process.stdout.write(process.env.HADARA_ATTEMPT_OUTPUT || ""); process.exit(Number(process.env.HADARA_ATTEMPT_EXIT || 0))'];

  it.each([[0, 1, 0], [1, 0, 1]])('preserves every real execution in the outcome cycle %j', (...exits) => {
    const root = project();
    const task = createTaskCapsule(root, 'Attempt cycle');
    const reports = exits.map((exit, index) => {
      vi.stubEnv('HADARA_ATTEMPT_EXIT', String(exit));
      vi.stubEnv('HADARA_ATTEMPT_OUTPUT', `observation-${index}`);
      return createValidationRunReport(root, { taskId: task.id, check: 'Cycle', argv: command });
    });
    const saved = records(task.dir);
    expect(saved).toHaveLength(3);
    expect(new Set(reports.map((report) => report.attempt.id)).size).toBe(3);
    expect(new Set(reports.map((report) => report.attempt.recordingRequestId)).size).toBe(3);
    expect(new Set(saved.map((record) => record.id)).size).toBe(3);
    expect(saved.map((record) => record.validation!.execution.stdoutHash)).toEqual(reports.map((report) => report.execution.stdoutHash));
    expect(saved.map((record) => record.outcome)).toEqual(exits.map((exit) => exit === 0 ? 'passed' : 'failed'));
    const unresolved = findUnresolvedFailedEvidence(normalizeEvidenceRecordsInMemoryOrder(saved));
    expect(unresolved.map((record) => record.id)).toEqual(exits[2] === 0 ? [] : [saved[2].id]);
    if (exits[2] === 0) expect(saved[2].tags).toContain(`resolves:${saved[1].id}`);
  });

  it('keeps independent same-exit failures, including their different output hashes', () => {
    const root = project();
    const task = createTaskCapsule(root, 'Independent failures');
    vi.stubEnv('HADARA_ATTEMPT_EXIT', '1');
    const reports = ['first failure', 'second failure'].map((output) => {
      vi.stubEnv('HADARA_ATTEMPT_OUTPUT', output);
      return createValidationRunReport(root, { taskId: task.id, check: 'Failure', argv: command });
    });
    expect(reports.every((report) => report.evidence?.jsonlAppended)).toBe(true);
    const saved = records(task.dir);
    expect(saved).toHaveLength(2);
    expect(saved[0].validation!.execution.stdoutHash).not.toBe(saved[1].validation!.execution.stdoutHash);
    expect(findUnresolvedFailedEvidence(normalizeEvidenceRecordsInMemoryOrder(saved))).toHaveLength(2);
  });

  it('separates fresh assertions from executions and prevents assertions from resolving executed failures', () => {
    const root = project(true);
    const task = createTaskCapsule(root, 'Asserted provenance');
    vi.stubEnv('HADARA_ATTEMPT_EXIT', '1');
    const failure = createValidationRunReport(root, { taskId: task.id, check: 'Review', argv: command });
    const assertions = [1, 2].map(() => createValidationRunReport(root, {
      taskId: task.id, check: 'Review', argv: command, directResult: 'Passed', directSummary: 'Operator assertion'
    }));
    expect(assertions.map((report) => report.attempt.autoResolvedEvidenceIds)).toEqual([[], []]);
    expect(new Set([failure, ...assertions].map((report) => report.evidence!.id)).size).toBe(3);
    const saved = records(task.dir);
    expect(saved[0].validation!.provenance.kind).toBe('executed');
    expect(saved[1].validation).toMatchObject({
      provenance: { kind: 'asserted', executor: 'direct-result', environment: 'inherited-not-captured' },
      execution: { commandStarted: false },
      subject: { state: 'stable' }
    });
    // This is the workspace at assertion time, never a claim about an external execution's inputs.
    expect(saved[1].validation!.subject).toEqual(assertions[0].attempt.subject);
    expect(findUnresolvedFailedEvidence(normalizeEvidenceRecordsInMemoryOrder(saved)).map((record) => record.id)).toEqual([failure.evidence!.id]);
    vi.stubEnv('HADARA_ATTEMPT_EXIT', '0');
    const pass = createValidationRunReport(root, { taskId: task.id, check: 'Review', argv: command });
    expect(pass.attempt.autoResolvedEvidenceIds).toEqual([failure.evidence!.id]);
  });

  it('replays one finished observation without execution or append and rejects changed payloads atomically', () => {
    const root = project();
    const task = createTaskCapsule(root, 'Recording receipt');
    createValidationRunReport(root, { taskId: task.id, check: 'Receipt', argv: [process.execPath, '-e', 'process.stdout.write("observed")'] });
    const saved = records(task.dir)[0];
    const before = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8');
    const input = replayInput(saved);
    const replay = appendEvidenceWithResult(root, { ...input, tags: [...input.tags!].reverse() });
    expect(replay).toMatchObject({ existing: true, jsonlAppended: false, markdownAppended: false, evidence: { id: saved.id, time: saved.time } });
    const changed = [
      { ...input, summary: 'A different observation' },
      { ...input, result: 'failed' as const, outcome: 'failed' as const },
      { ...input, tags: [...input.tags!, 'another-tag'] },
      { ...input, validation: { ...input.validation!, execution: { ...input.validation!.execution, stdoutHash: `sha256:${'1'.repeat(64)}` } } },
      { ...input, validation: { ...input.validation!, provenance: { ...input.validation!.provenance, recorder: { ...input.validation!.provenance.recorder, nodeVersion: 'v99.0.0' } } } }
    ];
    for (const record of changed) expect(() => appendEvidenceWithResult(root, record)).toThrow(EvidenceRecordingPayloadConflictError);
    expect(fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8')).toBe(before);
  });

  it.each(['public', 'private'] as const)('rejects unsupported strict %s attachments without mutation', (visibility) => {
    const root = project();
    const task = createTaskCapsule(root, 'Attachment recording boundary');
    fs.writeFileSync(path.join(root, 'artifact.txt'), 'first artifact');
    const before = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8');
    expect(() => appendEvidenceWithResult(root, {
      taskId: task.id, kind: 'command-log', summary: 'Observation', result: 'passed', visibility,
      recordingRequestId: 'result-request', path: 'artifact.txt'
    })).toThrow(EvidenceRecordingAttachmentUnsupportedError);
    expect(() => appendEvidenceTextArtifact(root, {
      taskId: task.id, kind: 'command-log', summary: 'Observation', result: 'passed', visibility,
      recordingRequestId: 'result-request'
    }, { fileName: 'result.txt', content: 'inline attachment' })).toThrow(EvidenceRecordingAttachmentUnsupportedError);
    expect(fs.existsSync(path.join(task.dir, 'artifacts'))).toBe(false);
    expect(fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8')).toBe(before);
  });

  it('round-trips declared metadata without environment secrets and rejects unknown nested fields', () => {
    const root = project();
    const task = createTaskCapsule(root, 'Metadata projection');
    vi.stubEnv('HADARA_PRIVATE_TEST_VALUE', 'do-not-persist-this-environment-value');
    const report = createValidationRunReport(root, { taskId: task.id, check: 'Metadata', argv: [process.execPath, '-e', 'process.exit(0)'] });
    const saved = records(task.dir)[0];
    const normalized = normalizeEvidenceRecord(saved);
    const listed = createEvidenceListReport(root, { taskId: task.id });
    expect(normalized.validation).toEqual(saved.validation);
    expect(normalized.recording).toEqual(saved.recording);
    expect(listed.records[0]).toMatchObject({ validation: saved.validation, recording: saved.recording });
    expect(validateSchema('hadara.validation.run.v2', report).ok).toBe(true);
    expect(validateSchema('hadara.evidence.list.v1', listed).ok).toBe(true);
    expect(JSON.stringify([saved, normalized, listed])).not.toContain('do-not-persist-this-environment-value');
    const unsafe = replayInput(saved);
    (unsafe.validation!.provenance as unknown as Record<string, unknown>).environmentDump = { token: 'unexpected-private-value' };
    expect(() => appendEvidenceWithResult(root, unsafe)).toThrow(EvidenceValidationMetadataError);
    const malformed = { ...saved, validation: unsafe.validation };
    expect(normalizeEvidenceRecord(malformed).issues).toContainEqual(expect.objectContaining({ code: 'EVIDENCE_VALIDATION_METADATA_INVALID' }));
    expect(JSON.stringify(normalizeEvidenceRecord(malformed))).not.toContain('unexpected-private-value');
    fs.writeFileSync(path.join(task.dir, 'evidence.jsonl'), `${JSON.stringify(malformed)}\n`);
    expect(createEvidenceListReport(root, { taskId: task.id }).records).toHaveLength(0);
    expect(validateTaskCapsule(root, task.id).issues).toContainEqual(expect.objectContaining({ code: 'EVIDENCE_INDEX_V2_RECORD_INVALID' }));
  });

  it('redacts secret-like check labels in persisted metadata and uses the same safe label for gate matching', () => {
    const root = project(true);
    const task = createTaskCapsule(root, 'Check label privacy');
    const check = 'API check api_key=sk-abcdefghijklmnopqrstuvwxyz';
    createValidationRunReport(root, { taskId: task.id, check, argv: [process.execPath, '-e', 'process.exit(0)'] });
    expect(fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8')).not.toContain('sk-abcdefghijklmnopqrstuvwxyz');
    expect(records(task.dir)[0].validation!.check).toContain('[REDACTED]');
    declareGate(task.dir, check);
    fs.writeFileSync(path.join(root, 'changed.js'), 'changed source');
    expect(sourceIssues(root, task.id)).toContainEqual(expect.objectContaining({ code: 'VALIDATION_SOURCE_STALE' }));
  });
});

describe('validation source subjects', () => {
  it('tracks source bytes and modes while remaining stable across add, rename, delete staging and commits', () => {
    const root = project(true);
    fs.writeFileSync(path.join(root, 'source.js'), 'initial source');
    const initial = captureValidationSubject(root);
    expect(initial.state).toBe('available');
    gitRun(root, 'add', 'source.js');
    expect(captureValidationSubject(root)).toEqual(initial);
    gitRun(root, 'commit', '-qm', 'Initial inputs');
    const hash = () => {
      const subject = captureValidationSubject(root);
      if (subject.state !== 'available') throw new Error(`No source manifest: ${subject.reason}`);
      return subject.manifestHash;
    };
    expect(hash()).toBe(initial.state === 'available' ? initial.manifestHash : null);
    fs.renameSync(path.join(root, 'source.js'), path.join(root, 'renamed.js'));
    const renamed = hash();
    expect(renamed).not.toBe(initial.state === 'available' ? initial.manifestHash : null);
    gitRun(root, 'add', '-A');
    expect(hash()).toBe(renamed);
    gitRun(root, 'commit', '-qm', 'Rename inputs');
    expect(hash()).toBe(renamed);
    fs.chmodSync(path.join(root, 'renamed.js'), 0o755);
    expect(hash()).not.toBe(renamed);
    fs.rmSync(path.join(root, 'renamed.js'));
    const deleted = hash();
    gitRun(root, 'add', '-A');
    expect(hash()).toBe(deleted);
    gitRun(root, 'commit', '-qm', 'Remove inputs');
    expect(hash()).toBe(deleted);
  });

  it('includes relevant untracked files and excludes declared operational outputs, ignored dependencies and Git metadata', () => {
    const root = project(true);
    const task = createTaskCapsule(root, 'Source boundary');
    fs.writeFileSync(path.join(root, '.gitignore'), 'node_modules/\n');
    fs.writeFileSync(path.join(root, 'source.js'), 'source');
    const before = captureValidationSubject(root);
    fs.appendFileSync(path.join(task.dir, 'TASK.md'), '\nOperational capsule note.\n');
    fs.mkdirSync(path.join(root, '.hadara', 'local'), { recursive: true });
    fs.writeFileSync(path.join(root, '.hadara', 'local', 'attempt.log'), 'local result');
    fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(root, 'node_modules', 'ignored.js'), 'dependency');
    fs.appendFileSync(path.join(root, 'docs', 'TASK_BOARD.md'), '\nBookkeeping.\n');
    gitRun(root, 'config', 'fixture.metadata', 'changed');
    expect(captureValidationSubject(root)).toEqual(before);
    fs.writeFileSync(path.join(root, 'new-source.js'), 'new relevant source');
    const after = captureValidationSubject(root);
    expect(after.state).toBe('available');
    expect(after).not.toEqual(before);
  });

  it('reports unavailable subjects without inventing a commit or following symlinks', () => {
    expect(captureValidationSubject(project())).toMatchObject({ state: 'unavailable', reason: 'git-unavailable' });
    const root = project(true);
    const external = project();
    fs.writeFileSync(path.join(external, 'source.js'), 'outside bytes');
    fs.symlinkSync(path.join(external, 'source.js'), path.join(root, 'source.js'));
    expect(captureValidationSubject(root)).toMatchObject({ state: 'unavailable', reason: 'unsupported-file-type' });
  });

  it('blocks a required pass whose source changed during execution', () => {
    const root = project(true);
    const task = createTaskCapsule(root, 'Unstable source');
    fs.writeFileSync(path.join(root, 'source.js'), 'before');
    const report = createValidationRunReport(root, {
      taskId: task.id, check: 'Mutating check', argv: [process.execPath, '-e', 'require("node:fs").writeFileSync("source.js", "after")']
    });
    declareGate(task.dir, 'Mutating check');
    expect(report.status).toBe('Passed');
    expect(report.attempt.subject?.state).toBe('unstable');
    expect(report.attempt.autoResolvedEvidenceIds).toEqual([]);
    expect(sourceIssues(root, task.id)).toContainEqual(expect.objectContaining({ code: 'VALIDATION_SOURCE_UNSTABLE', severity: 'error' }));
  });

  it('gates required and explicitly referenced passes, while leaving unrelated diagnostics as history', () => {
    const root = project(true);
    const task = createTaskCapsule(root, 'Source currentness');
    fs.writeFileSync(path.join(root, 'source.js'), 'before');
    const options = { taskId: task.id, check: 'Focused check', argv: [process.execPath, '-e', 'process.exit(0)'] };
    const first = createValidationRunReport(root, options);
    fs.writeFileSync(path.join(root, 'source.js'), 'after');
    declareGate(task.dir, 'Focused check', false);
    expect(sourceIssues(root, task.id)).toEqual([]);
    declareGate(task.dir, 'Focused check', true);
    expect(sourceIssues(root, task.id)).toContainEqual(expect.objectContaining({ code: 'VALIDATION_SOURCE_STALE', severity: 'error' }));
    createValidationRunReport(root, options);
    expect(sourceIssues(root, task.id)).toEqual([]);
    declareGate(task.dir, 'Focused check', false, first.evidence!.id);
    expect(sourceIssues(root, task.id)).toContainEqual(expect.objectContaining({ code: 'VALIDATION_SOURCE_STALE', severity: 'error' }));
  });

  it('uses the declared evidence after a command changes under the same check label', () => {
    const root = project(true);
    const task = createTaskCapsule(root, 'Selected command');
    fs.writeFileSync(path.join(root, 'source.js'), 'first');
    const first = createValidationRunReport(root, { taskId: task.id, check: 'Selected check', argv: [process.execPath, '-e', 'process.stdout.write("first command")'] });
    fs.writeFileSync(path.join(root, 'source.js'), 'second');
    const second = createValidationRunReport(root, { taskId: task.id, check: 'Selected check', argv: [process.execPath, '-e', 'process.stdout.write("second command")'] });
    expect(first.attempt.checkKey).not.toBe(second.attempt.checkKey);
    declareGate(task.dir, 'Selected check', true, second.evidence!.id);
    expect(sourceIssues(root, task.id)).toEqual([]);
    declareGate(task.dir, 'Selected check');
    expect(sourceIssues(root, task.id)).toEqual([]);
    declareGate(task.dir, 'Selected check', true, first.evidence!.id);
    expect(sourceIssues(root, task.id)).toContainEqual(expect.objectContaining({ code: 'VALIDATION_SOURCE_STALE' }));
  });

  it('fails closed when a bound pass loses its source, and retains explicit unavailable and historical compatibility', () => {
    const root = project(true);
    const task = createTaskCapsule(root, 'Lost subject');
    createValidationRunReport(root, { taskId: task.id, check: 'Bound', argv: [process.execPath, '-e', 'process.exit(0)'] });
    declareGate(task.dir, 'Bound');
    fs.rmSync(path.join(root, '.git'), { recursive: true });
    expect(sourceIssues(root, task.id)).toContainEqual(expect.objectContaining({ code: 'VALIDATION_SOURCE_CURRENTNESS_UNAVAILABLE', severity: 'error' }));
    const unavailableRoot = project();
    const unavailableTask = createTaskCapsule(unavailableRoot, 'Unavailable subject');
    createValidationRunReport(unavailableRoot, { taskId: unavailableTask.id, check: 'Unavailable', argv: [process.execPath, '-e', 'process.exit(0)'] });
    declareGate(unavailableTask.dir, 'Unavailable');
    expect(sourceIssues(unavailableRoot, unavailableTask.id)).toEqual([expect.objectContaining({ code: 'VALIDATION_SOURCE_UNAVAILABLE', severity: 'warning' })]);
    const legacyRoot = project();
    const legacyTask = createTaskCapsule(legacyRoot, 'Historical unbound');
    const legacy = appendEvidenceWithResult(legacyRoot, { taskId: legacyTask.id, kind: 'test-log', summary: 'Historical check passed', result: 'passed' });
    const historicalBytes = fs.readFileSync(path.join(legacyTask.dir, 'evidence.jsonl'), 'utf8');
    declareGate(legacyTask.dir, 'Historical', true, legacy.evidence.schemaVersion === 'hadara.evidence.v2' ? legacy.evidence.id : 'TBD');
    expect(sourceIssues(legacyRoot, legacyTask.id)).toEqual([]);
    expect(normalizeEvidenceRecord(legacy.evidence).validation).toBeUndefined();
    expect(fs.readFileSync(path.join(legacyTask.dir, 'evidence.jsonl'), 'utf8')).toBe(historicalBytes);
  });
});
