import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { captureLegacySources } from '../../src/storage/legacy-import-capture';
import { projectLegacyImport } from '../../src/storage/legacy-import-project';
import type { OperationalCapsuleContent } from '../../src/storage/operational-domain';
import { OperationalSqliteReader, type OperationalTaskState } from '../../src/storage/sqlite-operational-reader';
import { createMigratedOperationalStore, openOperationalSqliteStore } from '../../src/storage/sqlite-operational-store';
import type { OperationalMutationContext, OperationalStoreIdentity } from '../../src/storage/sqlite-operational-types';
import type { SqliteImportCapsule, SqliteImportEvidence } from '../../src/storage/sqlite-import-types';

const roots: string[] = [];
const connections: Array<{ close(): void }> = [];
let sequence = 0;

afterEach(() => {
  for (const connection of connections.splice(0)) connection.close();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function write(root: string, filename: string, text: string): void {
  const target = path.join(root, filename);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
}

function fixture(count = 2) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-history-integrity-'));
  roots.push(root);
  const boardRows: string[] = [];
  for (let index = 1; index <= count; index += 1) {
    const alias = `T-${String(index).padStart(4, '0')}`;
    const base = `tasks/${alias}-historical`;
    write(root, `${base}/TASK.md`, `# ${alias} Historical ${alias}\n\n## Identity\n\n| Field | Value |\n|---|---|\n| ID | ${alias} |\n| Status | Done |\n\n## Goal\n\nRetain historical intent.\n\n## Acceptance\n\n| ID | Criterion | State | Evidence |\n|---|---|---|---|\n| AC-1 | Historical check. | Pending | missing-reference |\n`);
    write(root, `${base}/HANDOFF.md`, '# Handoff\n\nOriginal continuation.\n');
    write(root, `${base}/EVIDENCE.md`, '# Historical evidence\n');
    const evidence = { schemaVersion: 'hadara.evidence.v1', time: '2020-01-01T00:00:00Z',
      taskId: alias, kind: 'test-log', summary: `Historical failure for ${alias}.`, result: 'failed', visibility: 'public' };
    // Physical lines, leading whitespace and an unparseable row must survive validation.
    write(root, `${base}/evidence.jsonl`, `\r\n\r\n  ${JSON.stringify(evidence)}\r\nnot-json\r\n`);
    boardRows.push(`| ${alias} | Historical ${alias} | Done | ${base} | Retained |`);
  }
  write(root, 'docs/TASK_BOARD.md', `# Board\n\n| ID | Title | Status | Capsule | Notes |\n|---|---|---|---|---|\n${boardRows.join('\n')}\n`);
  const input = projectLegacyImport(captureLegacySources(root), 'project:history-integrity');
  const dbPath = path.join(root, '.hadara/store/development/history.sqlite3');
  const identity = createMigratedOperationalStore(dbPath, input);
  const options = { expectedProjectId: identity.projectId, expectedStoreId: identity.storeId, expectedGeneration: identity.generation };
  const store = openOperationalSqliteStore(dbPath, { ...options, readOnly: false });
  const reader = new OperationalSqliteReader(dbPath, { ...options, readOnly: true });
  connections.push(store, reader);
  return { root, input, dbPath, identity, options, store, reader };
}

function context(identity: OperationalStoreIdentity): OperationalMutationContext {
  const key = `history-integrity-${++sequence}`;
  return { projectId: identity.projectId, storeId: identity.storeId, storeGeneration: identity.generation,
    actorId: 'test-operator', workspaceId: 'test-workspace', operationId: key, requestKey: key };
}

function content(title = 'Current native work'): OperationalCapsuleContent {
  return { title, goalMarkdown: 'Preserve current transactional writes.', scopeMarkdown: '', planMarkdown: '',
    notesMarkdown: '', acceptance: [], validationChecks: [], risks: [], handoff: [] };
}

type Corruption = 'raw source' | 'capsule projection' | 'evidence projection';

function corruptHistory(f: ReturnType<typeof fixture>, corruption: Corruption, alias: string): void {
  const capsule = f.input.capsules.find((item) => item.alias === alias)!;
  const evidence = f.input.evidence.find((item) => item.taskId === capsule.taskId && item.projection)!;
  const db = new DatabaseSync(f.dbPath);
  try {
    if (corruption === 'raw source') {
      const original = f.input.sources.find((item) => item.sourceKey === evidence.sourceKey)!;
      db.exec('DROP TRIGGER legacy_sources_no_update');
      db.prepare('UPDATE legacy_sources SET bytes_base64=? WHERE source_key=?')
        .run(Buffer.concat([Buffer.from(original.bytes), Buffer.from('changed\n')]).toString('base64'), original.sourceKey);
    } else if (corruption === 'capsule projection') {
      const row = db.prepare('SELECT record_json FROM legacy_capsules WHERE task_id=?').get(capsule.taskId)!;
      const record = JSON.parse(String(row.record_json)) as SqliteImportCapsule;
      record.snapshot.title = 'Forged historical title';
      db.exec('DROP TRIGGER legacy_capsules_no_update');
      db.prepare('UPDATE legacy_capsules SET record_json=? WHERE task_id=?').run(JSON.stringify(record), capsule.taskId);
    } else {
      const row = db.prepare('SELECT record_json FROM legacy_evidence WHERE record_id=?').get(evidence.recordId)!;
      const record = JSON.parse(String(row.record_json)) as SqliteImportEvidence;
      record.projection!.outcome = 'passed';
      db.exec('DROP TRIGGER legacy_evidence_no_update');
      db.prepare('UPDATE legacy_evidence SET record_json=? WHERE record_id=?').run(JSON.stringify(record), evidence.recordId);
    }
    // This is semantic corruption, not a broken SQLite file or foreign key.
    expect(Object.values(db.prepare('PRAGMA quick_check').get()!)).toEqual(['ok']);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally { db.close(); }
}

describe('transaction-scoped imported-history integrity', () => {
  it.each([
    { corruption: 'raw source', limit: 100 },
    { corruption: 'capsule projection', limit: 100 },
    { corruption: 'evidence projection', limit: 100 },
    { corruption: 'raw source', limit: 0 },
    { corruption: 'capsule projection', limit: 0 },
    { corruption: 'evidence projection', limit: 0 }
  ] as const)('rejects off-page $corruption after a prior read at limit $limit', ({ corruption, limit }) => {
    const f = fixture(101);
    const before = f.reader.readView({ taskId: 'T-0001', limit });
    expect(before.inspection).toMatchObject({ taskCount: 101, truncated: true, counts: { tasks: 101, evidence: 202 } });
    expect(before.inspection.tasks).toHaveLength(limit);
    expect(before.inspection.tasks.some((task) => task.identity.alias === 'T-0101')).toBe(false);
    expect(before.historical!.identity.alias).toBe('T-0001');

    corruptHistory(f, corruption, 'T-0101');
    // A new connection already rejects this subject; a held reader must agree.
    expect(() => new OperationalSqliteReader(f.dbPath, { ...f.options, readOnly: true }))
      .toThrow(expect.objectContaining({ code: 'STORE_LEGACY_HISTORY_INVALID' }));
    expect(() => f.reader.readView({ taskId: 'T-0001', limit }))
      .toThrow(expect.objectContaining({ code: 'STORE_LEGACY_HISTORY_INVALID' }));
    expect(() => f.reader.inspect({ limit })).toThrow(expect.objectContaining({ code: 'STORE_LEGACY_HISTORY_INVALID' }));
    expect(() => f.reader.readSnapshot({ kind: 'list' })).toThrow(expect.objectContaining({ code: 'STORE_LEGACY_HISTORY_INVALID' }));
    expect(() => f.reader.readSnapshot({ kind: 'task', taskId: 'T-0001' }))
      .toThrow(expect.objectContaining({ code: 'STORE_LEGACY_HISTORY_INVALID' }));
  });

  it.each(['raw source', 'evidence projection'] as const)('blocks native writes after $corruption changes on an open store', (corruption) => {
    const f = fixture();
    const created = f.store.mutate({ kind: 'capsule.create', content: content() }, context(f.identity));
    expect(f.reader.readSnapshot({ kind: 'task', taskId: created.receipt.taskId }).snapshot!.contentRevision.revision).toBe(1);
    corruptHistory(f, corruption, 'T-0002');
    expect(() => f.store.mutate({ kind: 'capsule.update', taskId: created.receipt.taskId, expectedRevision: 1,
      content: content('Must not commit') }, context(f.identity)))
      .toThrow(expect.objectContaining({ code: 'STORE_LEGACY_HISTORY_INVALID' }));
    const db = new DatabaseSync(f.dbPath, { readOnly: true });
    try {
      expect(db.prepare('SELECT current_revision FROM tasks WHERE task_id=?').get(created.receipt.taskId)?.current_revision).toBe(1);
      expect(db.prepare('SELECT count(*) AS count FROM operations').get()?.count).toBe(1);
      expect(db.prepare('SELECT commit_sequence FROM store_meta WHERE singleton=1').get()?.commit_sequence).toBe(1);
    } finally { db.close(); }
  });

  it('rejects a changed generation on the next read and keeps native write rejection', () => {
    const f = fixture();
    expect(f.reader.inspect({ limit: 0 }).identity).toEqual(f.identity);
    const db = new DatabaseSync(f.dbPath);
    try {
      db.exec('DROP TRIGGER store_identity_no_update');
      db.prepare('UPDATE store_meta SET generation=? WHERE singleton=1').run('replacement-generation');
    } finally { db.close(); }
    expect(() => f.reader.readView({ taskId: 'T-0001', limit: 0 }))
      .toThrow(expect.objectContaining({ code: 'STORE_GENERATION_MISMATCH' }));
    expect(() => f.store.mutate({ kind: 'capsule.create', content: content() }, context(f.identity)))
      .toThrow(expect.objectContaining({ code: 'STORE_GENERATION_MISMATCH' }));
  });

  it('returns unchanged historical meaning on repeated reads without sharing mutable result objects', () => {
    const f = fixture();
    const original = f.reader.readView({ taskId: 'T-0001', limit: 100 });
    const expected = structuredClone(original);
    expect(original.inspection).toMatchObject({ identity: f.identity, commitSequence: 0,
      counts: { tasks: 2, revisions: 2, evidence: 4, proofs: 0, operations: 0 } });
    expect(original.historical).toMatchObject({ lifecycle: { recordedStatus: 'Done' },
      contentRevision: { revision: 1 }, importedHistory: { historicalProof: 'not-reverified' },
      evidence: [{ outcome: 'failed' }] });
    expect(original.historical!.authored).toEqual(f.input.capsules[0].snapshot.authored);
    expect(original.historical!.importedHistory.unresolvedReferences).toContainEqual(expect.objectContaining({ reason: 'EVIDENCE_ROW_INVALID', resolved: false }));
    expect(f.input.evidence[0]).toMatchObject({ physicalLine: 3, parserLine: 1 });
    expect(f.input.evidence[0].rawJson).toMatch(/^  /);
    expect(f.input.evidence[1]).toMatchObject({ physicalLine: 4, projection: null, rawJson: 'not-json' });
    const result = f.reader.readSnapshot({ kind: 'task', taskId: 'T-0001' });
    expect(result).toMatchObject({ ok: false, issues: [{ code: 'IMPORT_NEEDS_RESOLUTION' }] });
    original.historical!.authored.goalMarkdown = 'Caller-only mutation';
    original.historical!.evidence[0].outcome = 'passed';
    original.inspection.tasks[0].title = 'Caller-only title';
    expect(f.reader.readView({ taskId: 'T-0001', limit: 100 })).toEqual(expected);
    expect(f.store.readView({ taskId: 'T-0001', limit: 100 }).historical).toEqual(expected.historical);
  });

  it('keeps imported history and native Board/count/detail coherent across a competing WAL commit', () => {
    const f = fixture();
    const created = f.store.mutate({ kind: 'capsule.create', content: content() }, context(f.identity));
    let committed = false;
    class CompetingReader extends OperationalSqliteReader {
      protected summary(state: OperationalTaskState) {
        const result = super.summary(state);
        if (!committed) {
          committed = true;
          f.store.mutate({ kind: 'capsule.update', taskId: created.receipt.taskId, expectedRevision: 1,
            content: content('Committed concurrently') }, context(f.identity));
        }
        return result;
      }
    }
    const reader = new CompetingReader(f.dbPath, { ...f.options, readOnly: true });
    connections.push(reader);
    const before = reader.readView({ taskId: created.receipt.taskId, limit: 100 });
    expect(committed).toBe(true);
    expect(before.inspection).toMatchObject({ commitSequence: 1, counts: { tasks: 3, revisions: 3, evidence: 4, operations: 1 } });
    expect(before.inspection.tasks.find((task) => task.identity.id === created.receipt.taskId))
      .toMatchObject({ title: 'Current native work', contentRevision: { revision: 1 } });
    expect(before.snapshot).toMatchObject({ title: 'Current native work', contentRevision: { revision: 1 } });
    const next = reader.readView({ taskId: created.receipt.taskId, limit: 100 });
    expect(next.inspection).toMatchObject({ commitSequence: 2, counts: { tasks: 3, revisions: 4, evidence: 4, operations: 2 } });
    expect(next.snapshot).toMatchObject({ title: 'Committed concurrently', contentRevision: { revision: 2 } });
    expect(next.inspection.tasks.filter((task) => task.historical)).toEqual(before.inspection.tasks.filter((task) => task.historical));
    expect(reader.readView({ taskId: 'T-0001', limit: 0 }).historical)
      .toEqual(f.reader.readSnapshot({ kind: 'task', taskId: 'T-0001' }).historical);
  });
});
