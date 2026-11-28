import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateSchema } from '../../src/core/schema';
import { argvReportFields } from '../../src/services/validation-execution';
import { createOperationalStoreReport, readOperationalStoreReport, validateOperationalStoreReport, type OperationalRequest } from '../../src/services/operational-store';
import type { OperationalCapsuleContent } from '../../src/storage/operational-domain';
import * as operationalStore from '../../src/storage/sqlite-operational-store';
import { OperationalCommitError } from '../../src/storage/sqlite-operational-runtime';
import type { OperationalMutationContext, OperationalMutationReceipt, OperationalStoreIdentity } from '../../src/storage/sqlite-operational-types';

const roots: string[] = [];
const dbPath = '.hadara/store/development/reporting.sqlite3';
const projectId = 'S3-reporting-fixture';

afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function project(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-s3-reporting-'));
  roots.push(root);
  expect(spawnSync('git', ['init', '--quiet', root]).status).toBe(0);
  fs.writeFileSync(path.join(root, 'source.txt'), 'A stable input for the real validation child.\n');
  fs.mkdirSync(path.join(root, '.hadara/local'), { recursive: true });
  return root;
}

function context(identity: OperationalStoreIdentity, key: string): OperationalMutationContext {
  return { projectId: identity.projectId, storeId: identity.storeId, storeGeneration: identity.generation,
    actorId: 'reporting-operator', workspaceId: 'reporting-workspace', operationId: key, requestKey: key };
}

describe('development-store reports after committed work', () => {
  it('preserves both validation receipts after a committed result warning and replays without another child', () => {
    const root = project();
    const created = createOperationalStoreReport(root, { dbPath, projectId });
    expect(created.ok, JSON.stringify(created.issues)).toBe(true);
    const identity = created.store!;
    const argv = [process.execPath, '-e', 'require("node:fs").appendFileSync(".hadara/local/child-executions.log", "executed\\n"); console.log("verified");'];
    const content: OperationalCapsuleContent = {
      title: 'Report a committed validation result', goalMarkdown: 'Keep acknowledgement separate from committed state.',
      scopeMarkdown: 'The selected development store.', planMarkdown: 'Execute once and recover the receipt.', notesMarkdown: '',
      acceptance: [], risks: [], handoff: [],
      validationChecks: [{ id: 'CHECK-1', label: 'Actual command', required: true,
        argvHash: argvReportFields(argv, false).argvHash, requiredProvenance: 'executed', evidenceRefs: [] }]
    };
    const store = operationalStore.openOperationalSqliteStore(path.join(root, dbPath), { expectedProjectId: projectId, readOnly: false });
    let taskId: string;
    try { taskId = store.mutate({ kind: 'capsule.create', content }, context(identity, 'create-task')).receipt.taskId; }
    finally { store.close(); }
    const request: OperationalRequest = { schemaVersion: 'hadara.store.request.v1', context: context(identity, 'validate-once'),
      command: { kind: 'validation.begin', taskId, expectedRevision: 1, checkId: 'CHECK-1' } };
    const requestFile = '.hadara/local/validate-once.json';
    fs.writeFileSync(path.join(root, requestFile), JSON.stringify(request));

    const actualOpen = operationalStore.openOperationalSqliteStore;
    let committedResult: OperationalMutationReceipt | undefined;
    let resultCalls = 0;
    vi.spyOn(operationalStore, 'openOperationalSqliteStore').mockImplementation((target, options) => {
      const opened = actualOpen(target, options);
      const actualRecord = opened.recordValidation.bind(opened);
      opened.recordValidation = (input, recorder) => {
        resultCalls += 1;
        committedResult = actualRecord(input, recorder).receipt;
        throw new OperationalCommitError(committedResult);
      };
      return opened;
    });

    const first = validateOperationalStoreReport(root, { dbPath, requestFile, argv, timeoutMs: 5000 });
    expect(validateSchema('hadara.store.development.v1', first).issues).toEqual([]);
    expect(first).toMatchObject({ ok: false, domainWrites: true,
      receipt: { commandKind: 'validation.begin', operationId: 'validate-once', taskId },
      validation: { state: 'completed', commandExecuted: true, status: 'Passed', evidenceId: committedResult!.evidenceId } });
    expect(first.resultReceipt).toEqual(committedResult);
    expect(first.issues).toContainEqual(expect.objectContaining({ code: 'STORE_COMMITTED_WITH_WARNING' }));
    expect(first.validation!.observation!.validation.subject.state).toBe('stable');

    const replay = validateOperationalStoreReport(root, { dbPath, requestFile, argv, timeoutMs: 5000 });
    expect(validateSchema('hadara.store.development.v1', replay).issues).toEqual([]);
    expect(replay).toMatchObject({ ok: true, replayed: true, domainWrites: false,
      receipt: first.receipt, resultReceipt: committedResult,
      validation: { state: 'completed', commandExecuted: false, status: 'Passed', evidenceId: committedResult!.evidenceId } });
    expect(resultCalls).toBe(1);
    expect(fs.readFileSync(path.join(root, '.hadara/local/child-executions.log'), 'utf8')).toBe('executed\n');
    const persisted = readOperationalStoreReport(root, { dbPath, projectId, taskId });
    expect(persisted).toMatchObject({ ok: true, inspection: { counts: { tasks: 1, evidence: 1, attempts: 1, operations: 3, auditEvents: 3 } } });
    expect(persisted.snapshot!.evidence[0].id).toBe(committedResult!.evidenceId);
  });

  it('reports the real store identity and committed publication when temporary cleanup fails', () => {
    const root = project();
    const targetDirectory = path.dirname(path.join(root, dbPath));
    const actualUnlink = fs.unlinkSync;
    const cleanup = vi.spyOn(fs, 'unlinkSync').mockImplementation((filename) => {
      const file = String(filename);
      if (path.dirname(file) === targetDirectory && path.basename(file).includes('.create-') && file.endsWith('.sqlite3')) {
        throw Object.assign(new Error('Injected postpublication cleanup failure.'), { code: 'EACCES' });
      }
      return actualUnlink(filename);
    });
    const report = createOperationalStoreReport(root, { dbPath, projectId });
    cleanup.mockRestore();
    expect(validateSchema('hadara.store.development.v1', report).issues).toEqual([]);
    expect(report).toMatchObject({ ok: false, domainWrites: true, authority: 'development-only', activationChanged: false,
      restoreQualified: false, store: { projectId, schemaVersion: 3 } });
    expect(report.issues).toContainEqual(expect.objectContaining({ code: 'STORE_PUBLISHED_WITH_WARNING' }));
    expect(fs.existsSync(path.join(root, dbPath))).toBe(true);
    const persisted = readOperationalStoreReport(root, { dbPath, projectId });
    expect(persisted).toMatchObject({ ok: true, store: report.store, inspection: { counts: { tasks: 0, operations: 0 } } });
  });
});
