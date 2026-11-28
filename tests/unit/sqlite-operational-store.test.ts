import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VALIDATION_OPERATIONAL_SOURCE_POLICY, validationSourceScopeForPolicy, type ValidationAttemptMetadata, type ValidationSubjectSnapshot } from '../../src/evidence/validation-attempt';
import { operationalCheckDigest, operationalDigest, type OperationalCapsuleContent } from '../../src/storage/operational-domain';
import { createOperationalSqliteStore, openOperationalSqliteStore, OperationalCommitError, OperationalPublicationError } from '../../src/storage/sqlite-operational-store';
import type { OperationalCapsuleSnapshot, OperationalCapsuleStore, OperationalMutationContext, OperationalStoreIdentity, OperationalValidationIntent } from '../../src/storage/sqlite-operational-types';
import { sha256 } from '../../src/storage/sqlite-runtime';
import { SQLITE_STORE_APPLICATION_ID } from '../../src/storage/sqlite-schema';

const roots: string[] = [];
const stores: OperationalCapsuleStore[] = [];
let requestNumber = 0;
const argvHash = sha256('node\0check.js');

afterEach(() => {
  vi.restoreAllMocks();
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function subject(): ValidationSubjectSnapshot {
  return { state: 'available', kind: 'git-worktree-input-manifest', policy: VALIDATION_OPERATIONAL_SOURCE_POLICY, manifestHash: sha256('source version one'), fileCount: 1, headCommit: null, scope: validationSourceScopeForPolicy(VALIDATION_OPERATIONAL_SOURCE_POLICY) };
}

function content(provenance: 'executed' | 'asserted' = 'executed'): OperationalCapsuleContent {
  return { title: 'Native transactional capsule', goalMarkdown: 'Keep checked state in the selected database.', scopeMarkdown: 'The authored work and its validation.', planMarkdown: 'Run the check, assess evidence, and close.', notesMarkdown: '',
    acceptance: [{ id: 'AC-1', criterion: 'The declared check passes.', origin: 'original', required: true, deferrable: false, status: 'Pending', rawStatus: 'Pending', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] }],
    validationChecks: [{ id: 'check:unit', label: 'Unit validation', required: true, argvHash, requiredProvenance: provenance, evidenceRefs: [] }], risks: [],
    handoff: [{ id: 'handoff:complete', phase: 'pre-close', action: 'The implementation and review are complete.', disposition: 'terminal', createTaskAllowed: false, reason: 'No remaining pre-close work.', requiredReading: [], resolutionRefs: [] }] };
}

function context(identity: OperationalStoreIdentity, extra: Partial<OperationalMutationContext> = {}): OperationalMutationContext {
  const value = ++requestNumber;
  return { projectId: identity.projectId, storeId: identity.storeId, storeGeneration: identity.generation, actorId: 'test-actor', workspaceId: 'test-workspace', runId: 'test-run', operationId: `operation:${value}`, requestKey: `request:${value}`, ...extra };
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-operational-'));
  roots.push(root);
  const dbPath = path.join(root, 'development.sqlite3');
  const identity = createOperationalSqliteStore(dbPath, { projectId: 'project:fixture' });
  const store = connect(dbPath, identity);
  return { root, dbPath, identity, store, ctx: () => context(identity) };
}

function connect(dbPath: string, identity: OperationalStoreIdentity, readOnly = false): OperationalCapsuleStore {
  const store = openOperationalSqliteStore(dbPath, { expectedProjectId: identity.projectId, expectedStoreId: identity.storeId, expectedGeneration: identity.generation, readOnly });
  stores.push(store);
  return store;
}

function snapshot(store: OperationalCapsuleStore, taskId: string, includePrivate = true): OperationalCapsuleSnapshot {
  const result = store.readSnapshot({ kind: 'task', taskId, includePrivate, currentSubject: subject() });
  expect(result.ok).toBe(true);
  return result.snapshot!;
}

function execution(intent: OperationalValidationIntent, passed = true): ValidationAttemptMetadata {
  return { schemaVersion: 'hadara.validation.attempt.v1', id: intent.id, check: intent.checkLabel, checkKey: sha256(intent.checkLabel).slice(7, 23), observedAt: intent.startedAt, completedAt: new Date(Date.parse(intent.startedAt) + 1).toISOString(), argvHash: intent.argvHash,
    provenance: { kind: 'executed', executor: 'node-child-process', recorder: { nodeVersion: process.versions.node, platform: process.platform, arch: process.arch }, environment: 'inherited-not-captured' },
    execution: { exitCode: passed ? 0 : 1, signal: null, timedOut: false, durationMs: 1, stdoutHash: sha256(''), stderrHash: sha256(''), commandStarted: true, failureKind: passed ? 'none' : 'non-zero-exit', failureClass: passed ? 'none' : 'assertion' },
    subject: { state: 'stable', before: subject(), after: subject() } };
}

function begin(f: ReturnType<typeof fixture>, taskId: string, expectedRevision = 1, ctx = f.ctx()) {
  const command = { kind: 'validation.begin' as const, taskId, expectedRevision, checkId: 'check:unit' };
  const input = { argvHash, timeoutMs: 5000, sourcePolicy: VALIDATION_OPERATIONAL_SOURCE_POLICY };
  return { command, input, context: ctx, ...f.store.beginValidation(command, ctx, input) };
}

function complete(f: ReturnType<typeof fixture>, intent: OperationalValidationIntent, passed = true, ctx = f.ctx()) {
  const input = { attemptId: intent.id, status: passed ? 'Passed' as const : 'Failed' as const, summary: passed ? 'The executed check passed.' : 'The executed check failed.', visibility: 'public' as const, validation: execution(intent, passed), attachments: [{ text: passed ? 'check: passed\n' : 'check: failed\n', visibility: 'public' as const, artifactType: 'test-log' as const }] };
  return { input, context: ctx, ...f.store.recordValidation(input, ctx) };
}

function ready(f = fixture()) {
  const authored = content();
  const created = f.store.mutate({ kind: 'capsule.create', content: authored }, f.ctx());
  const attempt = begin(f, created.receipt.taskId);
  const result = complete(f, attempt.intent);
  authored.acceptance[0] = { ...authored.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [result.receipt.evidenceId!] };
  authored.validationChecks[0].evidenceRefs = [result.receipt.evidenceId!];
  const updated = f.store.mutate({ kind: 'capsule.update', taskId: created.receipt.taskId, expectedRevision: 1, content: authored }, f.ctx());
  return { ...f, taskId: created.receipt.taskId, authored, attempt, result, revision: updated.receipt.revision };
}

describe('operational SQLite identities and immutable revisions', () => {
  it('keeps alias and permanent-ID reads equivalent and detects corrupt revisions outside a bounded Board', () => {
    const f = fixture();
    const first = f.store.mutate({ kind: 'capsule.create', alias: 'T-0000', content: content() }, f.ctx()).receipt;
    const second = f.store.mutate({ kind: 'capsule.create', content: { ...content(), title: 'Beyond the first Board row' } }, f.ctx()).receipt;
    expect(snapshot(f.store, first.alias)).toEqual(snapshot(f.store, first.taskId));
    expect(snapshot(f.store, second.alias)).toEqual(snapshot(f.store, second.taskId));
    expect(f.store.inspect({ limit: 1 })).toMatchObject({ taskCount: 2, truncated: true, tasks: [{ identity: { alias: 'T-0000' } }] });
    const raw = new DatabaseSync(f.dbPath);
    try {
      raw.exec('DROP TRIGGER capsule_revisions_no_update');
      raw.prepare('UPDATE capsule_revisions SET title = ? WHERE task_id = ?').run('Tampered off-page title', second.taskId);
    } finally { raw.close(); }
    expect(() => f.store.inspect({ limit: 1 })).toThrow(expect.objectContaining({ code: 'STORE_CORRUPT' }));
    expect(() => f.store.readView({ taskId: first.alias, limit: 1, currentSubject: subject() })).toThrow(expect.objectContaining({ code: 'STORE_CORRUPT' }));
  });

  it('creates a fresh WAL store exclusively without a capsule directory or active binding', () => {
    const f = fixture();
    expect(f.identity).toMatchObject({ projectId: 'project:fixture', schemaVersion: 3, minReaderVersion: 3, minWriterVersion: 3 });
    expect(fs.statSync(f.dbPath).mode & 0o777).toBe(0o600);
    expect(f.store.inspect()).toMatchObject({ authority: 'development-only', commitSequence: 0, counts: { tasks: 0, operations: 0 }, runtime: { journalMode: 'wal', foreignKeys: true, synchronous: 'full', busyTimeoutMs: 5000, readEffects: 'sqlite-wal-coordination' } });
    expect(() => createOperationalSqliteStore(f.dbPath, { projectId: 'different' })).toThrow(expect.objectContaining({ code: 'STORE_ALREADY_EXISTS' }));
    const missing = path.join(f.root, 'missing.sqlite3');
    expect(() => openOperationalSqliteStore(missing, { expectedProjectId: f.identity.projectId })).toThrow(expect.objectContaining({ code: 'STORE_MISSING' }));
    expect(fs.existsSync(missing)).toBe(false);
    expect(fs.readdirSync(f.root).every((name) => name.startsWith('development.sqlite3'))).toBe(true);
  });

  it('uses durable IDs, two-writer CAS and exact receipts even after the expected revision is old', () => {
    const f = fixture();
    const created = f.store.mutate({ kind: 'capsule.create', content: content() }, f.ctx());
    const rival = connect(f.dbPath, f.identity);
    const command = { kind: 'capsule.update' as const, taskId: created.receipt.alias, expectedRevision: 1, content: { ...content(), notesMarkdown: 'First edit.' } };
    const ctx = f.ctx();
    const changed = f.store.mutate(command, ctx);
    expect(changed.receipt).toMatchObject({ taskId: created.receipt.taskId, alias: 'T-0001', revision: 2 });
    expect(rival.mutate(command, ctx)).toEqual({ receipt: changed.receipt, replayed: true });
    expect(() => rival.mutate(command, f.ctx())).toThrow(expect.objectContaining({ code: 'REVISION_CONFLICT' }));
    expect(() => rival.mutate({ ...command, content: { ...command.content, notesMarkdown: 'Different edit.' } }, ctx)).toThrow(expect.objectContaining({ code: 'REQUEST_PAYLOAD_CONFLICT' }));
    expect(() => rival.mutate(command, { ...ctx, storeGeneration: 'stale-generation' })).toThrow(expect.objectContaining({ code: 'STORE_GENERATION_MISMATCH' }));
    expect(f.store.inspect().counts).toMatchObject({ tasks: 1, revisions: 2, operations: 2, auditEvents: 2 });
    const other = fixture();
    const independent = other.store.mutate({ kind: 'capsule.create', content: content() }, other.ctx());
    expect(independent.receipt.alias).toBe(created.receipt.alias);
    expect(independent.receipt.taskId).not.toBe(created.receipt.taskId);
  });

  it('recognizes only validated exact committed context for optional prewrite recovery guards', () => {
    const f = fixture(); const ctx = f.ctx(); const command = { kind: 'capsule.create' as const, content: content() };
    expect(f.store.hasCommittedRequest(ctx)).toBe(false);
    f.store.mutate(command, ctx); const before = f.store.inspect();
    expect(f.store.hasCommittedRequest(ctx)).toBe(true);
    const reader = connect(f.dbPath, f.identity, true); expect(reader.hasCommittedRequest(ctx)).toBe(true);
    for (const extra of [{ actorId: 'other' }, { workspaceId: 'other' }, { runId: undefined }, { requestKey: 'other' }, { operationId: 'other' }]) {
      expect(f.store.hasCommittedRequest({ ...ctx, ...extra })).toBe(false);
    }
    expect(() => f.store.hasCommittedRequest({ ...ctx, storeGeneration: 'stale-generation' })).toThrow(expect.objectContaining({ code: 'STORE_GENERATION_MISMATCH' }));
    expect(f.store.inspect()).toEqual(before);
    // The preflight cannot authorize a changed payload: the writer still owns its canonical digest.
    expect(() => f.store.mutate({ ...command, content: { ...content(), title: 'Changed payload' } }, ctx)).toThrow(expect.objectContaining({ code: 'REQUEST_PAYLOAD_CONFLICT' }));
    const raw = new DatabaseSync(f.dbPath);
    try { raw.exec('DROP TRIGGER operations_no_update'); raw.prepare('UPDATE operations SET receipt_digest = ? WHERE operation_id = ?').run(sha256('wrong receipt'), ctx.operationId); }
    finally { raw.close(); }
    expect(() => f.store.hasCommittedRequest(ctx)).toThrow(expect.objectContaining({ code: 'STORE_CORRUPT' }));
  });

  it('enforces immutable historical rows and query-only reads', () => {
    const f = ready();
    const raw = new DatabaseSync(f.dbPath);
    try {
      for (const table of ['capsule_revisions', 'evidence_records', 'evidence_objects', 'validation_intents', 'validation_results', 'operations', 'audit_events']) {
        expect(() => raw.exec(`DELETE FROM ${table}`)).toThrow(/immutable/);
      }
      expect(() => raw.exec("UPDATE store_meta SET generation = 'other'")).toThrow(/immutable/);
    } finally { raw.close(); }
    const reader = connect(f.dbPath, f.identity, true);
    const before = reader.inspect();
    expect(snapshot(reader, f.taskId).content).toEqual(f.authored);
    expect(() => reader.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: f.revision, content: f.authored }, f.ctx())).toThrow(expect.objectContaining({ code: 'CAPABILITY_UNAVAILABLE' }));
    expect(reader.inspect().counts).toEqual(before.counts);
    expect(reader.capabilities).toMatchObject({ atomicSnapshots: true, compareAndSwap: false, guardedOperationalClose: false });
  });

  it('rejects S2 headers before opening as a reader or writer and does not create sidecars', () => {
    const f = fixture();
    const legacy = path.join(f.root, 'sealed.sqlite3');
    const raw = new DatabaseSync(legacy);
    raw.exec(`PRAGMA application_id=${SQLITE_STORE_APPLICATION_ID}; PRAGMA user_version=1; CREATE TABLE original (value TEXT); INSERT INTO original VALUES ('retained');`);
    raw.close();
    const before = fs.readFileSync(legacy);
    for (const readOnly of [true, false]) expect(() => openOperationalSqliteStore(legacy, { expectedProjectId: f.identity.projectId, readOnly })).toThrow(expect.objectContaining({ code: 'STORE_VERSION_UNSUPPORTED' }));
    expect(fs.readFileSync(legacy)).toEqual(before);
    expect(fs.readdirSync(f.root).filter((name) => name.startsWith('sealed'))).toEqual(['sealed.sqlite3']);
  });
});

describe('recording and durable execution intents', () => {
  it('keeps arbitrary evidence asserted, rejects forged ownership fields and scopes references', () => {
    const f = fixture();
    const task = f.store.mutate({ kind: 'capsule.create', content: content() }, f.ctx()).receipt.taskId;
    const other = f.store.mutate({ kind: 'capsule.create', content: content() }, f.ctx()).receipt.taskId;
    const evidence = { category: 'note' as const, outcome: 'recorded' as const, visibility: 'public' as const, summary: 'An ordinary recorded observation.' };
    for (const forbidden of [{ provenance: 'executed' }, { validation: {} }, { id: 'forged' }, { recordedAt: new Date().toISOString() }, { artifacts: [{ availability: 'verified' }] }]) {
      expect(() => f.store.mutate({ kind: 'evidence.append', taskId: task, evidence: { ...evidence, ...forbidden } } as any, f.ctx())).toThrow(expect.objectContaining({ code: 'STORE_EVIDENCE_INVALID' }));
    }
    const appended = f.store.mutate({ kind: 'evidence.append', taskId: task, evidence }, f.ctx());
    expect(snapshot(f.store, task).evidence[0]).toMatchObject({ provenance: 'asserted', outcome: 'recorded' });
    expect(() => f.store.mutate({ kind: 'evidence.append', taskId: other, evidence: { ...evidence, resolves: [appended.receipt.evidenceId!] } }, f.ctx())).toThrow(expect.objectContaining({ code: 'EVIDENCE_TASK_MISMATCH' }));
    const invalid = content(); invalid.acceptance[0].evidenceRefs = ['ev:missing'];
    expect(() => f.store.mutate({ kind: 'capsule.update', taskId: task, expectedRevision: 1, content: invalid }, f.ctx())).toThrow(expect.objectContaining({ code: 'EVIDENCE_REFERENCE_NOT_FOUND' }));
    expect(() => f.store.mutate({ kind: 'capsule.transition', taskId: task, expectedRevision: 1, status: 'Done', reason: 'bypass' } as any, f.ctx())).toThrow(expect.objectContaining({ code: 'LIFECYCLE_TRANSITION_INVALID' }));
    expect(f.store.inspect().counts.evidence).toBe(1);
  });

  it('binds immutable intent options, never restarts a replay, and returns the original completed result', () => {
    const f = fixture();
    const task = f.store.mutate({ kind: 'capsule.create', content: content() }, f.ctx()).receipt.taskId;
    const initial = begin(f, task);
    expect(initial.shouldExecute).toBe(true);
    expect(f.store.beginValidation(initial.command, initial.context, initial.input)).toMatchObject({ replayed: true, shouldExecute: false, intent: { state: 'pending', id: initial.intent.id } });
    expect(() => f.store.beginValidation(initial.command, initial.context, { ...initial.input, timeoutMs: 6000 })).toThrow(expect.objectContaining({ code: 'REQUEST_PAYLOAD_CONFLICT' }));
    const completed = complete(f, initial.intent);
    const replay = f.store.beginValidation(initial.command, initial.context, initial.input);
    expect(replay).toMatchObject({ replayed: true, shouldExecute: false, receipt: initial.receipt, completedReceipt: completed.receipt, completedOutcome: 'passed', intent: { state: 'completed' } });
    expect(f.store.recordValidation(completed.input, completed.context)).toEqual({ receipt: completed.receipt, replayed: true });
    expect(f.store.inspect().counts).toMatchObject({ attempts: 1, pendingAttempts: 0, evidence: 1, operations: 3 });
  });

  it('preserves an interruption and the actual late result, resolving the unknown fact only with bound execution', () => {
    const f = fixture();
    const task = f.store.mutate({ kind: 'capsule.create', content: content() }, f.ctx()).receipt.taskId;
    const initial = begin(f, task);
    const interrupted = f.store.mutate({ kind: 'validation.interrupt', taskId: task, attemptId: initial.intent.id, reason: 'The recorder process lost contact.' }, f.ctx());
    expect(f.store.beginValidation(initial.command, initial.context, initial.input)).toMatchObject({ shouldExecute: false, intent: { state: 'interrupted' } });
    expect(() => f.store.mutate({ kind: 'evidence.append', taskId: task, evidence: { category: 'validation', outcome: 'passed', visibility: 'public', summary: 'Manual pass.', checkId: 'check:unit', resolves: [interrupted.receipt.evidenceId!] } }, f.ctx(), { currentSubject: subject() })).toThrow(expect.objectContaining({ code: 'EVIDENCE_RELATION_INVALID' }));
    const completed = complete(f, initial.intent);
    const view = snapshot(f.store, task);
    expect(view.attempts).toEqual([expect.objectContaining({ id: initial.intent.id, state: 'completed', evidenceId: completed.receipt.evidenceId, interruptionEvidenceId: interrupted.receipt.evidenceId })]);
    expect(view.evidence[1].resolves).toEqual([interrupted.receipt.evidenceId]);
    expect(view.evidence[0]).toMatchObject({ outcome: 'unknown', provenance: 'asserted' });
  });

  it('records a late result against its original definition after a concurrent authored replacement', () => {
    const f = fixture();
    const original = content();
    const task = f.store.mutate({ kind: 'capsule.create', content: original }, f.ctx()).receipt.taskId;
    const initial = begin(f, task);
    const changed = content(); changed.validationChecks[0].argvHash = sha256('node\0new-check.js');
    f.store.mutate({ kind: 'capsule.update', taskId: task, expectedRevision: 1, content: changed }, f.ctx());
    const result = complete(f, initial.intent);
    const view = snapshot(f.store, task);
    expect(view.evidence[0].definitionDigest).toBe(operationalCheckDigest(original.validationChecks[0]));
    expect(view.evidence[0].definitionDigest).not.toBe(operationalCheckDigest(changed.validationChecks[0]));
    changed.acceptance[0] = { ...changed.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [result.receipt.evidenceId!] };
    changed.validationChecks[0].evidenceRefs = [result.receipt.evidenceId!];
    f.store.mutate({ kind: 'capsule.update', taskId: task, expectedRevision: 2, content: changed }, f.ctx());
    expect(() => f.store.mutate({ kind: 'capsule.close', taskId: task, expectedRevision: 3 }, f.ctx(), { currentSubject: subject() })).toThrow(expect.objectContaining({ code: 'CAPSULE_CLOSE_BLOCKED' }));
  });

  it('resolves earlier same-check failures only after an eligible executed pass', () => {
    const f = fixture();
    const task = f.store.mutate({ kind: 'capsule.create', content: content() }, f.ctx()).receipt.taskId;
    const failed = complete(f, begin(f, task).intent, false);
    const passed = complete(f, begin(f, task).intent);
    expect(snapshot(f.store, task).evidence.find((item) => item.id === passed.receipt.evidenceId)?.resolves).toEqual([failed.receipt.evidenceId]);
    const raw = new DatabaseSync(f.dbPath, { readOnly: true });
    try { expect(raw.prepare('SELECT source_id, target_id, kind FROM evidence_relations').all()).toEqual([{ source_id: passed.receipt.evidenceId, target_id: failed.receipt.evidenceId, kind: 'resolves' }]); }
    finally { raw.close(); }
  });

  it('binds actual result recording to the original actor, workspace, run and argv', () => {
    const f = fixture();
    const task = f.store.mutate({ kind: 'capsule.create', content: content() }, f.ctx()).receipt.taskId;
    const initial = begin(f, task);
    const input = { attemptId: initial.intent.id, status: 'Passed' as const, summary: 'The executed check passed.', visibility: 'public' as const, validation: execution(initial.intent) };
    for (const extra of [{ actorId: 'another-actor' }, { workspaceId: 'another-workspace' }, { runId: 'another-run' }, { runId: undefined }]) {
      expect(() => f.store.recordValidation(input, context(f.identity, extra))).toThrow(expect.objectContaining({ code: 'VALIDATION_RECORDER_MISMATCH' }));
    }
    expect(() => f.store.recordValidation({ ...input, validation: { ...input.validation, argvHash: sha256('different argv') } }, f.ctx())).toThrow(expect.objectContaining({ code: 'VALIDATION_INTENT_MISMATCH' }));
    expect(f.store.inspect().counts).toMatchObject({ evidence: 0, attempts: 1, pendingAttempts: 1, operations: 2 });
    expect(f.store.recordValidation(input, f.ctx()).receipt.evidenceId).toBeDefined();
  });

  it.each(['extra-field', 'revision', 'missing-result-ref'] as const)('rejects corrupted %s receipts on both direct replay and completed intent replay', (change) => {
    const f = ready();
    const raw = new DatabaseSync(f.dbPath);
    const row = raw.prepare('SELECT receipt_json FROM operations WHERE operation_id = ?').get(f.result.context.operationId)!;
    const receipt = JSON.parse(String(row.receipt_json));
    if (change === 'extra-field') receipt.rawPrivatePayload = '/private/raw/location';
    else if (change === 'revision') receipt.revision = 999;
    else { delete receipt.evidenceId; delete receipt.evidenceSequence; }
    raw.exec('DROP TRIGGER operations_no_update');
    raw.prepare('UPDATE operations SET receipt_json = ?, receipt_digest = ? WHERE operation_id = ?').run(JSON.stringify(receipt), operationalDigest(receipt), f.result.context.operationId);
    raw.close();
    const before = f.store.inspect().counts;
    expect(() => f.store.recordValidation(f.result.input, f.result.context)).toThrow(expect.objectContaining({ code: 'STORE_CORRUPT' }));
    expect(() => f.store.beginValidation(f.attempt.command, f.attempt.context, f.attempt.input)).toThrow(expect.objectContaining({ code: 'STORE_CORRUPT' }));
    expect(f.store.inspect().counts).toEqual(before);
  });

  it('can close an explicitly asserted check only with service-captured source binding', () => {
    const f = fixture();
    const authored = content('asserted');
    const task = f.store.mutate({ kind: 'capsule.create', content: authored }, f.ctx()).receipt.taskId;
    const command = { kind: 'evidence.append' as const, taskId: task, evidence: { category: 'validation' as const, outcome: 'passed' as const, visibility: 'public' as const, summary: 'Manual review passed.', checkId: 'check:unit' } };
    expect(() => f.store.mutate(command, f.ctx())).toThrow(expect.objectContaining({ code: 'VALIDATION_SOURCE_REQUIRED' }));
    const record = f.store.mutate(command, f.ctx(), { currentSubject: subject() });
    authored.acceptance[0] = { ...authored.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [record.receipt.evidenceId!] };
    f.store.mutate({ kind: 'capsule.update', taskId: task, expectedRevision: 1, content: authored }, f.ctx());
    expect(f.store.mutate({ kind: 'capsule.close', taskId: task, expectedRevision: 2 }, f.ctx(), { currentSubject: subject() }).receipt.proofId).toBeDefined();
    expect(snapshot(f.store, task).evidence[0]).toMatchObject({ provenance: 'asserted', validation: { execution: { commandStarted: false } } });
  });
});

describe('atomic guarded close and immutable objects', () => {
  it('commits final revision, proof, audit and receipt together and preserves terminal proof across new requests and notes', () => {
    const f = ready();
    const command = { kind: 'capsule.close' as const, taskId: f.taskId, expectedRevision: f.revision };
    const ctx = f.ctx();
    const result = f.store.mutate(command, ctx, { currentSubject: subject() });
    const closed = snapshot(f.store, f.taskId);
    expect(closed).toMatchObject({ lifecycle: { recordedStatus: 'Done' }, proofApplicability: 'current', proof: { id: result.receipt.proofId, finalRevision: f.revision + 1 } });
    expect(closed.proof!.evaluation.finalRevisionDigest).toBe(closed.contentRevision.digest);
    expect(f.store.mutate(command, ctx)).toEqual({ receipt: result.receipt, replayed: true });
    const counts = f.store.inspect().counts;
    f.store.mutate({ kind: 'evidence.append', taskId: f.taskId, evidence: { category: 'note', outcome: 'recorded', visibility: 'public', summary: 'Delivery was observed.' } }, f.ctx());
    expect(snapshot(f.store, f.taskId).proofApplicability).toBe('current');
    const terminal = f.store.mutate({ ...command, expectedRevision: closed.contentRevision.revision }, f.ctx(), { currentSubject: subject() });
    expect(terminal.receipt).toMatchObject({ revision: closed.contentRevision.revision, proofId: result.receipt.proofId });
    expect(f.store.inspect().counts).toMatchObject({ revisions: counts.revisions, proofs: counts.proofs, operations: counts.operations + 2 });
    expect(() => f.store.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: closed.contentRevision.revision, content: f.authored }, f.ctx())).toThrow(expect.objectContaining({ code: 'CAPSULE_NOT_EDITABLE' }));
    const stale = { ...subject(), manifestHash: sha256('source changed') } as ValidationSubjectSnapshot;
    expect(() => f.store.mutate({ ...command, expectedRevision: closed.contentRevision.revision }, f.ctx(), { currentSubject: stale })).toThrow(expect.objectContaining({ code: 'CAPSULE_CLOSE_PROOF_STALE' }));
    f.store.mutate({ kind: 'capsule.reopen', taskId: f.taskId, expectedRevision: closed.contentRevision.revision, reason: 'New authored work was requested.' }, f.ctx());
    expect(snapshot(f.store, f.taskId)).toMatchObject({ lifecycle: { recordedStatus: 'In Progress' }, proof: { id: result.receipt.proofId }, proofApplicability: 'stale' });
  });

  it('rolls back a final revision when proof publication aborts and safely retries the same request', () => {
    const f = ready();
    const command = { kind: 'capsule.close' as const, taskId: f.taskId, expectedRevision: f.revision };
    const ctx = f.ctx();
    const raw = new DatabaseSync(f.dbPath);
    raw.exec("CREATE TRIGGER fail_proof BEFORE INSERT ON close_proofs BEGIN SELECT RAISE(ABORT, 'injected proof storage failure'); END;");
    const before = f.store.inspect();
    expect(() => f.store.mutate(command, ctx, { currentSubject: subject() })).toThrow();
    expect(f.store.inspect()).toMatchObject({ commitSequence: before.commitSequence, counts: before.counts });
    expect(snapshot(f.store, f.taskId)).toMatchObject({ contentRevision: { revision: f.revision }, lifecycle: { recordedStatus: 'Draft' } });
    raw.exec('DROP TRIGGER fail_proof'); raw.close();
    expect(f.store.mutate(command, ctx, { currentSubject: subject() }).replayed).toBe(false);
    expect(f.store.inspect().counts.proofs).toBe(1);
  });

  it.each(['evidence', 'intent'] as const)('rejects a close basis when a competing %s append arrives after assessment', (kind) => {
    const f = ready();
    const rival = connect(f.dbPath, f.identity);
    const original = (f.store as any).writeOperation.bind(f.store);
    const intercept = vi.spyOn(f.store as any, 'writeOperation').mockImplementationOnce((...args: unknown[]) => {
      if (kind === 'evidence') rival.mutate({ kind: 'evidence.append', taskId: f.taskId, evidence: { category: 'validation', outcome: 'failed', visibility: 'public', summary: 'A new failure arrived.' } }, f.ctx());
      else rival.beginValidation({ kind: 'validation.begin', taskId: f.taskId, expectedRevision: f.revision, checkId: 'check:unit' }, f.ctx(), { argvHash, timeoutMs: 5000, sourcePolicy: VALIDATION_OPERATIONAL_SOURCE_POLICY });
      return original(...args);
    });
    expect(() => f.store.mutate({ kind: 'capsule.close', taskId: f.taskId, expectedRevision: f.revision }, f.ctx(), { currentSubject: subject() })).toThrow(expect.objectContaining({ code: 'CLOSE_BASIS_CHANGED' }));
    intercept.mockRestore();
    expect(f.store.inspect().counts.proofs).toBe(0);
    expect(snapshot(f.store, f.taskId).contentRevision.revision).toBe(f.revision);
  });

  it('rolls back objects and records if receipt audit storage fails', () => {
    const f = ready();
    const raw = new DatabaseSync(f.dbPath);
    raw.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'injected audit failure'); END;");
    const before = f.store.inspect();
    const command = { kind: 'evidence.append' as const, taskId: f.taskId, evidence: { category: 'note' as const, outcome: 'recorded' as const, visibility: 'public' as const, summary: 'A note with unique bytes.', attachments: [{ text: 'unique not-yet-committed object', visibility: 'private' as const, artifactType: 'note' as const }] } };
    const ctx = f.ctx();
    expect(() => f.store.mutate(command, ctx)).toThrow();
    expect(f.store.inspect()).toMatchObject({ counts: before.counts, commitSequence: before.commitSequence });
    raw.exec('DROP TRIGGER fail_audit'); raw.close();
    expect(f.store.mutate(command, ctx).replayed).toBe(false);
  });

  it('deduplicates byte objects while preserving reference privacy and derives corrupted availability honestly', () => {
    const f = ready();
    const evidence = { category: 'note' as const, outcome: 'recorded' as const, visibility: 'public' as const, summary: 'Public metadata with separately private material.', attachments: [
      { text: 'same bytes', visibility: 'public' as const, artifactType: 'note' as const }, { text: 'same bytes', visibility: 'private' as const, artifactType: 'note' as const }
    ] };
    f.store.mutate({ kind: 'evidence.append', taskId: f.taskId, evidence }, f.ctx());
    expect(f.store.inspect().counts.objects).toBe(2); // One validation log and one deduplicated note.
    expect(snapshot(f.store, f.taskId, false).evidence.at(-1)!.artifacts).toHaveLength(1);
    expect(snapshot(f.store, f.taskId, true).evidence.at(-1)!.artifacts).toHaveLength(2);
    f.store.mutate({ kind: 'capsule.close', taskId: f.taskId, expectedRevision: f.revision }, f.ctx(), { currentSubject: subject() });
    const raw = new DatabaseSync(f.dbPath);
    raw.exec('DROP TRIGGER evidence_objects_no_update');
    const proofObject = sha256('check: passed\n');
    raw.prepare('UPDATE evidence_objects SET bytes = ? WHERE sha256 = ?').run(Buffer.from('check: forged\n'), proofObject);
    raw.close();
    const view = snapshot(f.store, f.taskId);
    expect(view.evidence[0].artifacts[0].availability).toBe('corrupt');
    expect(view.proof?.verdict).toBe('closed-valid');
    expect(view.proofApplicability).toBe('unverifiable');
  });

  it('rejects invalid proof shape even when duplicated metadata and JSON syntax remain valid', () => {
    const f = ready();
    f.store.mutate({ kind: 'capsule.close', taskId: f.taskId, expectedRevision: f.revision }, f.ctx(), { currentSubject: subject() });
    const raw = new DatabaseSync(f.dbPath);
    const proof = JSON.parse(String(raw.prepare('SELECT evaluation_json FROM close_proofs').get()!.evaluation_json));
    proof.unexpectedPrivatePayload = '/private/raw/location';
    raw.exec('DROP TRIGGER close_proofs_no_update');
    raw.prepare('UPDATE close_proofs SET evaluation_json = ?, evaluation_digest = ?').run(JSON.stringify(proof), operationalDigest(proof));
    raw.close();
    expect(() => snapshot(f.store, f.taskId)).toThrow(expect.objectContaining({ code: 'STORE_PROOF_INVALID' }));
  });
});

describe('WAL coordination and failure acknowledgements', () => {
  it('keeps a reader snapshot stable while another connection commits, then reports bounded writer contention', () => {
    const f = ready();
    const raw = new DatabaseSync(f.dbPath);
    raw.exec('BEGIN');
    const before = raw.prepare('SELECT COUNT(*) AS n FROM evidence_records').get()!.n;
    const command = { kind: 'evidence.append' as const, taskId: f.taskId, evidence: { category: 'note' as const, outcome: 'recorded' as const, visibility: 'public' as const, summary: 'A concurrent observation.' } };
    f.store.mutate(command, f.ctx());
    expect(raw.prepare('SELECT COUNT(*) AS n FROM evidence_records').get()!.n).toBe(before);
    raw.exec('COMMIT');
    expect(raw.prepare('SELECT COUNT(*) AS n FROM evidence_records').get()!.n).toBe(Number(before) + 1);
    raw.exec('BEGIN IMMEDIATE');
    const ctx = f.ctx();
    expect(() => f.store.mutate(command, ctx)).toThrow(expect.objectContaining({ code: 'STORE_BUSY' }));
    raw.exec('ROLLBACK'); raw.close();
    expect(f.store.mutate(command, ctx).replayed).toBe(false);
  });

  it('recovers from process termination before commit and replays a committed request whose acknowledgement was lost', () => {
    const f = ready();
    const command = { kind: 'evidence.append', taskId: f.taskId, evidence: { category: 'note', outcome: 'recorded', visibility: 'public', summary: 'Crash boundary observation.', attachments: [{ text: 'crash boundary bytes', visibility: 'private', artifactType: 'note' }] } };
    const ctx = f.ctx();
    const script = `const {openOperationalSqliteStore}=require('./src/storage/sqlite-operational-store.ts'); const [dbPath,identityText,commandText,contextText,mode]=process.argv.slice(1); const identity=JSON.parse(identityText); const store=openOperationalSqliteStore(dbPath,{expectedProjectId:identity.projectId,expectedStoreId:identity.storeId,expectedGeneration:identity.generation,readOnly:false}); const original=store.db.exec.bind(store.db); store.db.exec=(sql)=>{if(sql==='COMMIT'&&mode==='before') process.kill(process.pid,'SIGKILL'); const result=original(sql); if(sql==='COMMIT'&&mode==='after') process.kill(process.pid,'SIGKILL'); return result;}; store.preflightReplay=()=>undefined; store.mutate(JSON.parse(commandText),JSON.parse(contextText));`;
    const before = f.store.inspect();
    for (const mode of ['before', 'after']) {
      const child = spawnSync(process.execPath, ['--import', 'tsx', '-e', script, f.dbPath, JSON.stringify(f.identity), JSON.stringify(command), JSON.stringify(ctx), mode], { cwd: process.cwd(), encoding: 'utf8' });
      expect(child.signal, child.stderr).toBe('SIGKILL');
      if (mode === 'before') expect(f.store.inspect()).toMatchObject({ commitSequence: before.commitSequence, counts: before.counts });
    }
    const replay = f.store.mutate(command as any, ctx);
    expect(replay.replayed).toBe(true);
    expect(f.store.inspect().counts).toMatchObject({ evidence: before.counts.evidence + 1, operations: before.counts.operations + 1, auditEvents: before.counts.auditEvents + 1, objects: before.counts.objects + 1 });
  });

  it('preserves the committed receipt when the post-intent read fails', () => {
    const f = fixture();
    const task = f.store.mutate({ kind: 'capsule.create', content: content() }, f.ctx()).receipt.taskId;
    const command = { kind: 'validation.begin' as const, taskId: task, expectedRevision: 1, checkId: 'check:unit' };
    const input = { argvHash, timeoutMs: 5000, sourcePolicy: VALIDATION_OPERATIONAL_SOURCE_POLICY };
    const ctx = f.ctx();
    const spy = vi.spyOn(f.store as any, 'intent').mockImplementationOnce(() => { throw new Error('postcommit read failure'); });
    let failure: unknown;
    try { f.store.beginValidation(command, ctx, input); } catch (error) { failure = error; }
    expect(failure).toBeInstanceOf(OperationalCommitError);
    spy.mockRestore();
    expect(f.store.beginValidation(command, ctx, input)).toMatchObject({ replayed: true, shouldExecute: false, receipt: (failure as OperationalCommitError).receipt, intent: { state: 'pending' } });
  });

  it('retains published identity when post-publication cleanup fails', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-operational-publish-'));
    roots.push(root);
    const dbPath = path.join(root, 'published.sqlite3');
    const unlink = fs.unlinkSync;
    const spy = vi.spyOn(fs, 'unlinkSync').mockImplementation((filename) => {
      if (String(filename).includes('.create-') && String(filename).endsWith('.sqlite3')) throw Object.assign(new Error('injected cleanup failure'), { code: 'EACCES' });
      return unlink(filename);
    });
    let failure: unknown;
    try { createOperationalSqliteStore(dbPath, { projectId: 'project:fixture' }); } catch (error) { failure = error; }
    expect(failure).toBeInstanceOf(OperationalPublicationError);
    spy.mockRestore();
    expect(fs.existsSync(dbPath)).toBe(true);
    expect(connect(dbPath, (failure as OperationalPublicationError).identity).inspect().counts.tasks).toBe(0);
  });
});
