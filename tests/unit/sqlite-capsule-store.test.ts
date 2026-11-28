import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CapsuleEvidence, CapsuleSnapshot } from '../../src/storage/capsule-domain';
import type { SqliteLegacyImportInput } from '../../src/storage/sqlite-import-types';
import { openSqliteCapsuleReader } from '../../src/storage/sqlite-reader';
import { sha256, sqliteDriver } from '../../src/storage/sqlite-runtime';
import { SqliteStorePublishedError, writeStagedLegacyImport } from '../../src/storage/sqlite-store';

const roots: string[] = [];

function project(): { root: string; dbPath: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-sqlite-store-'));
  roots.push(root);
  return { root, dbPath: path.join(root, 'staged.sqlite3') };
}

function fixture(): SqliteLegacyImportInput {
  const publicRecord: CapsuleEvidence = {
    schemaVersion: 'hadara.evidence.normalized.v1', persistedSchemaVersion: 'hadara.evidence.v1',
    id: 'legacy:T-0001:1:0123456789ab', idSource: 'line-fallback', idStability: 'unstable-on-reorder',
    fingerprint: sha256('first'), time: '2025-01-01T00:00:00.000Z', taskId: 'T-0001',
    category: 'validation', artifactType: 'test-log', outcome: 'failed', visibility: 'public',
    summary: 'Historical failed test.', tags: [], issues: [],
    artifacts: [{ reference: 'old-artifact', visibility: 'public', artifactType: 'test-log', availability: 'unchecked' }]
  };
  const privateRecord: CapsuleEvidence = { ...publicRecord, id: 'ev:T-0001:0123456789abcdef01234567', visibility: 'private', summary: 'Private evidence summary.', artifacts: [{ ...publicRecord.artifacts[0], visibility: 'private' }] };
  const authored: CapsuleSnapshot['authored'] = {
    goalMarkdown: 'Capsules have no required physical files.', scopeMarkdown: 'Keep raw unknown sections.', planMarkdown: '', risksMarkdown: '',
    acceptanceMarkdown: 'Retained Markdown syntax.', acceptance: [{ id: 'AC-1', criterion: 'Retain deferred gating.', origin: 'migration', required: true, deferrable: false, status: 'Deferred', rawStatus: 'Deferred', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] }],
    validationMarkdown: '', validation: [], handoffMarkdown: '',
    handoff: [{ phase: 'post-close', step: 'Inspect existing history.', reason: 'Existing authorization.', requiredReading: '', rawDisposition: 'actionable', rawCreateTask: 'no', normalized: { disposition: 'actionable', createTaskAllowed: false }, legacyFallback: false, cells: {} }]
  };
  const snapshot: CapsuleSnapshot = {
    identity: { id: 'T-0001', alias: 'T-0001', kind: 'legacy-alias' }, title: 'Imported history',
    lifecycle: { owner: 'lifecycle-writer', recordedStatus: 'Done', rawStatus: 'Done' },
    contentRevision: { kind: 'content-digest', digest: sha256('legacy documents'), scope: 'legacy-authored-documents', persisted: false },
    authored, evidence: [publicRecord, privateRecord], evidenceVisibility: 'including-private',
    derived: { acceptanceReadiness: { scope: 'structured-table', blockers: [], summary: { total: 0, required: 0, met: 0, unresolvedRequired: 0, deferred: 0, followUps: 0, acceptedRisks: 0 } }, proof: { assessment: 'not-evaluated', scope: 'legacy-close-source', taggedEvidenceRefs: [] }, delivery: { support: 'unavailable-in-legacy', observations: [] } }
  };
  const lines = [JSON.stringify({ original: 1, unknown: 'raw-secret-stays-private' }), JSON.stringify({ original: 2, originalPath: '/private/operator/data' })];
  const index = Buffer.from(`${lines.join('\r\n')}\r\n`);
  const artifact = Buffer.from('retained attachment bytes');
  const input: SqliteLegacyImportInput = {
    projectId: 'project:fixture', importId: 'import:fixture', inventoryDigest: '', inventoryManifest: '', parserVersion: 'legacy-fixture-v1', importedAt: '2026-01-01T00:00:00.000Z',
    sources: [
      { sourceKey: 'project:index', owner: 'project', path: 'tasks/original/evidence.jsonl', kind: 'evidence-index', sha256: sha256(index), bytes: index },
      { sourceKey: 'project:artifact', owner: 'project', path: 'tasks/original/artifact.txt', kind: 'artifact', sha256: sha256(artifact), bytes: artifact },
      { sourceKey: 'project:unknown', owner: 'project', path: 'tasks/original/CUSTOM.md', kind: 'task-document', sha256: sha256(Buffer.from([0, 255, 1])), bytes: Buffer.from([0, 255, 1]) }
    ],
    capsules: [{ taskId: 'task:permanent-fixture', alias: 'T-0001', legacyPath: 'tasks/original', snapshot, boardRows: [{ headers: ['ID', 'Notes', 'Extra'], cells: ['T-0001', 'Original Notes', 'Unknown cell'], line: 7 }] }],
    evidence: [publicRecord, privateRecord].map((projection, i) => ({ recordId: `record:${i + 1}`, taskId: 'task:permanent-fixture', legacyId: projection.id, sourceKey: 'project:index', physicalLine: i + 1, parserLine: i + 1, rawJson: lines[i], projection })),
    artifactRefs: [publicRecord, privateRecord].map((record, i) => ({ recordId: `record:${i + 1}`, ordinal: 1, sourceKey: 'project:artifact', visibility: record.visibility, expectedSha256: sha256(artifact), expectedByteLength: artifact.byteLength, observedSha256: sha256(artifact), observedByteLength: artifact.byteLength, availability: 'verified', legacyPath: record.visibility === 'public' ? 'artifact.txt' : '/private/operator/data' })),
    unresolved: []
  };
  input.inventoryManifest = JSON.stringify({ schemaVersion: 'hadara.legacy-source-inventory.v1', parser: input.parserVersion, privateOwner: sha256('private-fixture-owner'), privateScope: 'explicit-identity-bound-references-only', directories: ['project:tasks', 'project:tasks/original'], files: input.sources.map((source) => ({ sourceKey: source.sourceKey, kind: source.kind, sha256: source.sha256, byteLength: source.bytes.byteLength })) });
  input.inventoryDigest = sha256(input.inventoryManifest);
  return input;
}

function diskState(root: string): Record<string, { size: number; mtime: number; sha256: string }> {
  return Object.fromEntries(fs.readdirSync(root).sort().map((name) => {
    const full = path.join(root, name);
    const stat = fs.statSync(full);
    return [name, { size: stat.size, mtime: stat.mtimeMs, sha256: sha256(fs.readFileSync(full)) }];
  }));
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('sealed SQLite capsule staging', () => {
  it('persists independent task identity, immutable content, raw bytes and private reference classification', () => {
    const { root, dbPath } = project();
    const input = fixture();
    const receipt = writeStagedLegacyImport(dbPath, input);
    expect(fs.readdirSync(root)).toEqual(['staged.sqlite3']);
    expect(fs.statSync(dbPath).mode & 0o777).toBe(0o600);
    const reader = openSqliteCapsuleReader(dbPath, { expectedProjectId: 'project:fixture' });
    try {
      const read = reader.readSnapshot({ kind: 'task', taskId: 'T-0001' });
      expect(read.ok).toBe(true);
      expect(read.snapshot?.identity).toEqual({ id: 'task:permanent-fixture', alias: 'T-0001', kind: 'permanent' });
      expect(read.snapshot?.contentRevision).toMatchObject({ kind: 'stored-revision', revision: 1, persisted: true });
      expect(read.snapshot?.authored).toEqual(input.capsules[0].snapshot.authored);
      expect(read.snapshot?.derived.acceptanceReadiness.blockers.map((issue) => issue.code)).toEqual(['ACCEPTANCE_NONDEFERRABLE_DEFERRED', 'ACCEPTANCE_DEFERRED_WITHOUT_DECISION']);
      expect(read.snapshot?.derived.proof.assessment).toBe('not-evaluated');
      expect(read.snapshot?.evidence).toHaveLength(1);
      expect(read.snapshot?.evidence[0]).toMatchObject({ outcome: 'failed', taskId: 'task:permanent-fixture', artifacts: [{ visibility: 'public', availability: 'verified' }] });
      expect(read).not.toHaveProperty('legacy');
      expect(reader.readSnapshot({ kind: 'task', taskId: 'task:permanent-fixture', includePrivate: true }).snapshot?.evidence).toHaveLength(2);
      const report = reader.inspect();
      expect(report.receipt).toEqual(receipt);
      expect(report.artifactAvailability).toMatchObject({ public: 1, private: 1, verified: 2 });
      expect(report).toMatchObject({ stage: 'sealed-import', authority: 'inactive', historicalProof: 'not-reverified', taskCount: 1, truncated: false });
      expect(JSON.stringify(report)).not.toMatch(/raw-secret|originalPath|operator|authored|Historical failed/);
    } finally { reader.close(); }
    const raw = new DatabaseSync(dbPath, { readOnly: true });
    try {
      expect(Buffer.from(raw.prepare('SELECT bytes FROM import_sources WHERE source_key = ?').get('project:unknown')?.bytes as Uint8Array)).toEqual(Buffer.from([0, 255, 1]));
      expect(raw.prepare('SELECT raw_json FROM evidence_records WHERE record_id = ?').get('record:1')?.raw_json).toContain('raw-secret-stays-private');
      expect(raw.prepare('SELECT board_rows_json FROM capsule_revisions').get()?.board_rows_json).toContain('Unknown cell');
      expect(raw.prepare('SELECT recorded_at, observed_at, recording_provenance FROM evidence_records WHERE record_id = ?').get('record:1')).toEqual({ recorded_at: '2025-01-01T00:00:00.000Z', observed_at: null, recording_provenance: null });
    } finally { raw.close(); }
  });

  it('never creates or changes files when reading, including failure paths and bounded inspection', () => {
    const { root, dbPath } = project();
    expect(() => openSqliteCapsuleReader(dbPath)).toThrow(expect.objectContaining({ code: 'STORE_MISSING' }));
    expect(fs.readdirSync(root)).toEqual([]);
    writeStagedLegacyImport(dbPath, fixture());
    const before = diskState(root);
    const reader = openSqliteCapsuleReader(dbPath);
    try {
      expect(reader.inspect({ limit: 0 })).toMatchObject({ tasks: [], taskCount: 1, truncated: true });
      expect(reader.readSnapshot({ kind: 'task', taskId: 'absent' })).toMatchObject({ ok: false, issues: [{ code: 'TASK_NOT_FOUND' }] });
      expect(reader.readSnapshot({ kind: 'list' }).capsules).toHaveLength(1);
    } finally { reader.close(); }
    expect(() => openSqliteCapsuleReader(dbPath, { expectedProjectId: 'other' })).toThrow(expect.objectContaining({ code: 'STORE_PROJECT_MISMATCH' }));
    expect(() => openSqliteCapsuleReader(dbPath, { expectedStoreId: 'other' })).toThrow(expect.objectContaining({ code: 'STORE_IDENTITY_MISMATCH' }));
    expect(() => openSqliteCapsuleReader(dbPath, { expectedGeneration: 'other' })).toThrow(expect.objectContaining({ code: 'STORE_GENERATION_MISMATCH' }));
    expect(diskState(root)).toEqual(before);
  });

  it('replays the same immutable receipt and revalidates sources without overwriting changed input', () => {
    const { root, dbPath } = project();
    const input = fixture();
    const onPublished = vi.fn();
    const beforePublish = vi.fn();
    const receipt = writeStagedLegacyImport(dbPath, input, { beforePublish, onPublished });
    const before = diskState(root);
    expect(writeStagedLegacyImport(dbPath, { ...input, importedAt: '2026-02-01T00:00:00.000Z' }, { beforePublish, onPublished })).toEqual(receipt);
    expect(beforePublish).toHaveBeenCalledTimes(2);
    expect(onPublished).toHaveBeenCalledTimes(1);
    const changed = fixture();
    changed.capsules[0].snapshot.title = 'Changed imported content';
    expect(() => writeStagedLegacyImport(dbPath, changed)).toThrow(expect.objectContaining({ code: 'STORE_IMPORT_CONFLICT' }));
    expect(diskState(root)).toEqual(before);
  });

  it('rolls back invalid references and preserves source-drift errors without publishing partial stores', () => {
    const { root, dbPath } = project();
    const invalid = fixture();
    invalid.evidence[0].taskId = 'task:missing';
    expect(() => writeStagedLegacyImport(dbPath, invalid)).toThrow();
    expect(fs.readdirSync(root)).toEqual([]);
    const drift = Object.assign(new Error('Sources changed.'), { code: 'IMPORT_SOURCE_CHANGED' });
    expect(() => writeStagedLegacyImport(dbPath, fixture(), { beforePublish: () => { throw drift; } })).toThrow(drift);
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it('preserves unresolved references as blocking state without inventing records', () => {
    const { dbPath } = project();
    const input = fixture();
    input.unresolved.push({ taskId: 'task:permanent-fixture', sourcePath: 'tasks/original/TASK.md', physicalLine: 7, section: 'Acceptance', field: 'Evidence', reference: 'ev:missing', reason: 'missing-evidence' });
    writeStagedLegacyImport(dbPath, input);
    const reader = openSqliteCapsuleReader(dbPath);
    try {
      expect(reader.readSnapshot({ kind: 'task', taskId: 'T-0001' })).toMatchObject({ ok: false, issues: [{ code: 'IMPORT_NEEDS_RESOLUTION' }] });
      expect(reader.inspect().tasks[0]).toMatchObject({ migrationState: 'needs-resolution', unresolvedReferenceCount: 1, evidenceCount: 2 });
    } finally { reader.close(); }
  });

  it('enforces sealed facts and foreign keys through SQLite itself', () => {
    const { dbPath } = project();
    writeStagedLegacyImport(dbPath, fixture());
    const db = new DatabaseSync(dbPath);
    try {
      expect(() => db.exec("UPDATE capsule_revisions SET title='rewritten'")).toThrow(/immutable/);
      expect(() => db.exec('DELETE FROM evidence_records')).toThrow(/immutable/);
      expect(() => db.exec("INSERT INTO tasks VALUES ('intruder', 1)")).toThrow(/sealed/);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally { db.close(); }
  });

  it('retains explicit evidence relations with foreign keys and rejects missing targets atomically', () => {
    const { dbPath } = project();
    const input = fixture();
    input.relations = [{ sourceRecordId: 'record:2', targetRecordId: 'record:1', kind: 'resolves', rawReference: input.evidence[0].legacyId }];
    writeStagedLegacyImport(dbPath, input);
    const reader = openSqliteCapsuleReader(dbPath);
    try { expect(reader.inspect().counts.evidenceRelations).toBe(1); } finally { reader.close(); }
    const invalidTarget = path.join(path.dirname(dbPath), 'invalid.sqlite3');
    input.relations[0].targetRecordId = 'record:missing';
    expect(() => writeStagedLegacyImport(invalidTarget, input)).toThrow();
    expect(fs.existsSync(invalidTarget)).toBe(false);
  });

  it('never replaces a concurrent winner during atomic publication', () => {
    const { root, dbPath } = project();
    const input = fixture();
    let winningReceipt: ReturnType<typeof writeStagedLegacyImport> | undefined;
    const onPublished = vi.fn();
    const receipt = writeStagedLegacyImport(dbPath, input, {
      beforePublish: () => { winningReceipt = writeStagedLegacyImport(dbPath, input); }, onPublished
    });
    expect(receipt).toEqual(winningReceipt);
    expect(onPublished).not.toHaveBeenCalled();
    expect(fs.readdirSync(root)).toEqual(['staged.sqlite3']);
  });

  it('reports publication separately when a completion callback fails, and permits exact retry', () => {
    const { root, dbPath } = project();
    const input = fixture();
    let warning: SqliteStorePublishedError | undefined;
    try { writeStagedLegacyImport(dbPath, input, { onPublished: () => { throw new Error('Notification failed'); } }); }
    catch (error) { warning = error as SqliteStorePublishedError; }
    expect(warning).toBeInstanceOf(SqliteStorePublishedError);
    expect(warning).toMatchObject({ code: 'STORE_PUBLISHED_WITH_WARNING', published: true, completionFailure: 'publication-notification' });
    expect(fs.readdirSync(root)).toEqual(['staged.sqlite3']);
    expect(writeStagedLegacyImport(dbPath, input)).toEqual(warning?.receipt);
  });

  it('retains the published receipt when parent-directory synchronization fails', () => {
    const { dbPath } = project();
    const fsync = fs.fsyncSync.bind(fs);
    vi.spyOn(fs, 'fsyncSync').mockImplementation((fd) => {
      if (fs.fstatSync(fd).isDirectory()) throw new Error('Directory synchronization failed');
      fsync(fd);
    });
    let warning: SqliteStorePublishedError | undefined;
    try { writeStagedLegacyImport(dbPath, fixture()); } catch (error) { warning = error as SqliteStorePublishedError; }
    expect(warning).toMatchObject({ published: true, completionFailure: 'directory-sync' });
    vi.restoreAllMocks();
    const reader = openSqliteCapsuleReader(dbPath);
    try { expect(reader.receipt()).toEqual(warning?.receipt); } finally { reader.close(); }
  });

  it.each(['schema', 'reader', 'writer'] as const)('rejects unsupported %s versions without migrating them', (kind) => {
    const { root, dbPath } = project();
    writeStagedLegacyImport(dbPath, fixture());
    const db = new DatabaseSync(dbPath);
    try {
      if (kind === 'schema') db.exec('PRAGMA user_version=99');
      else db.exec(`DROP TRIGGER store_meta_no_update; UPDATE store_meta SET min_${kind}_version=99`);
    } finally { db.close(); }
    const before = diskState(root);
    expect(() => openSqliteCapsuleReader(dbPath)).toThrow(expect.objectContaining({ code: 'STORE_VERSION_UNSUPPORTED' }));
    expect(diskState(root)).toEqual(before);
  });

  it('detects retained-byte corruption even when SQLite quick_check still passes', () => {
    const { root, dbPath } = project();
    writeStagedLegacyImport(dbPath, fixture());
    const db = new DatabaseSync(dbPath);
    try {
      db.exec('DROP TRIGGER import_sources_no_update');
      const original = Buffer.from('retained attachment bytes');
      original[0] ^= 1;
      db.prepare('UPDATE import_sources SET bytes = ? WHERE source_key = ?').run(original, 'project:artifact');
      expect(Object.values(db.prepare('PRAGMA quick_check').get() ?? {})).toEqual(['ok']);
    } finally { db.close(); }
    const before = diskState(root);
    expect(() => openSqliteCapsuleReader(dbPath)).toThrow(expect.objectContaining({ code: 'STORE_CORRUPT' }));
    expect(diskState(root)).toEqual(before);
  });

  it.each(['source-line', 'artifact-binding', 'projection'] as const)('rejects corrupted %s metadata without reporting false availability', (kind) => {
    const { dbPath } = project();
    writeStagedLegacyImport(dbPath, fixture());
    const db = new DatabaseSync(dbPath);
    try {
      if (kind === 'artifact-binding') db.exec(`DROP TRIGGER artifact_references_no_update; UPDATE artifact_references SET expected_sha256='${sha256('different')}', observed_sha256='${sha256('different')}'`);
      else {
        db.exec('DROP TRIGGER evidence_records_no_update');
        if (kind === 'source-line') db.exec("UPDATE evidence_records SET raw_json='not the source row'");
        else db.exec("UPDATE evidence_records SET projection_json='{}'");
      }
      expect(Object.values(db.prepare('PRAGMA quick_check').get() ?? {})).toEqual(['ok']);
    } finally { db.close(); }
    expect(() => openSqliteCapsuleReader(dbPath)).toThrow(expect.objectContaining({ code: 'STORE_CORRUPT' }));
  });

  it('preserves stable task identity and content across distinct staging destinations', () => {
    const { root, dbPath } = project();
    const other = path.join(root, 'another.sqlite3');
    const firstReceipt = writeStagedLegacyImport(dbPath, fixture());
    const secondReceipt = writeStagedLegacyImport(other, fixture());
    expect(firstReceipt.storeId).not.toBe(secondReceipt.storeId);
    const first = openSqliteCapsuleReader(dbPath);
    const second = openSqliteCapsuleReader(other);
    try { expect(first.readSnapshot({ kind: 'task', taskId: 'T-0001' })).toEqual(second.readSnapshot({ kind: 'task', taskId: 'T-0001' })); }
    finally { first.close(); second.close(); }
  });

  it.each(['authored', 'evidence', 'manifest'] as const)('rejects invalid typed %s before creating a staging file', (kind) => {
    const { root, dbPath } = project();
    const input = fixture();
    if (kind === 'authored') (input.capsules[0].snapshot.authored.acceptance as unknown[]).push('not a criterion');
    else if (kind === 'evidence') (input.evidence[0].projection as unknown as Record<string, unknown>).artifacts = null;
    else input.inventoryManifest = '{}';
    expect(() => writeStagedLegacyImport(dbPath, input)).toThrow(expect.objectContaining({ code: 'STORE_IMPORT_INVALID' }));
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it('redacts unknown lifecycle text in the metadata inspection surface', () => {
    const { dbPath } = project();
    const input = fixture();
    input.capsules[0].snapshot.lifecycle = { owner: 'lifecycle-writer', recordedStatus: null, rawStatus: 'api_key=sk-sqlite-sensitive-example-123456789' };
    writeStagedLegacyImport(dbPath, input);
    const reader = openSqliteCapsuleReader(dbPath);
    try { expect(JSON.stringify(reader.inspect())).not.toContain('sk-sqlite-sensitive-example-123456789'); } finally { reader.close(); }
  });

  it('refuses WAL headers and live sidecars before a read-only open can create more files', () => {
    const { root, dbPath } = project();
    writeStagedLegacyImport(dbPath, fixture());
    const db = new DatabaseSync(dbPath);
    db.exec('PRAGMA journal_mode=WAL');
    db.close();
    const before = diskState(root);
    expect(() => openSqliteCapsuleReader(dbPath)).toThrow(expect.objectContaining({ code: 'STORE_MODE_UNSUPPORTED' }));
    expect(diskState(root)).toEqual(before);
    const rollback = new DatabaseSync(dbPath);
    rollback.exec('PRAGMA journal_mode=DELETE');
    rollback.close();
    fs.writeFileSync(`${dbPath}-wal`, 'unrelated sidecar');
    const sidecars = diskState(root);
    expect(() => openSqliteCapsuleReader(dbPath)).toThrow(expect.objectContaining({ code: 'STORE_MODE_UNSUPPORTED' }));
    expect(diskState(root)).toEqual(sidecars);
  });

  it('refuses symlink targets, broken links and linked ancestors', () => {
    const { root, dbPath } = project();
    fs.symlinkSync(path.join(root, 'missing'), dbPath);
    expect(() => writeStagedLegacyImport(dbPath, fixture())).toThrow(expect.objectContaining({ code: 'STORE_PATH_UNSAFE' }));
    expect(() => openSqliteCapsuleReader(dbPath)).toThrow(expect.objectContaining({ code: 'STORE_PATH_UNSAFE' }));
    fs.unlinkSync(dbPath);
    fs.mkdirSync(path.join(root, 'real'));
    fs.symlinkSync(path.join(root, 'real'), path.join(root, 'linked'));
    expect(() => writeStagedLegacyImport(path.join(root, 'linked', 'new.sqlite3'), fixture())).toThrow(expect.objectContaining({ code: 'STORE_PATH_UNSAFE' }));
    expect(fs.readdirSync(path.join(root, 'real'))).toEqual([]);
  });

  it('rejects alias collisions and broken artifact or raw-line bindings before publication', () => {
    const { root, dbPath } = project();
    const duplicate = fixture();
    duplicate.capsules.push({ ...duplicate.capsules[0], taskId: 'task:other' });
    expect(() => writeStagedLegacyImport(dbPath, duplicate)).toThrow(expect.objectContaining({ code: 'STORE_IMPORT_CONFLICT' }));
    const artifact = fixture();
    artifact.artifactRefs[0].expectedSha256 = sha256('other');
    expect(() => writeStagedLegacyImport(dbPath, artifact)).toThrow(expect.objectContaining({ code: 'STORE_IMPORT_INVALID' }));
    const line = fixture();
    line.evidence[0].rawJson = 'different source';
    expect(() => writeStagedLegacyImport(dbPath, line)).toThrow(expect.objectContaining({ code: 'STORE_IMPORT_INVALID' }));
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it('limits S2 driver qualification to Linux without changing file-mode imports', () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    try {
      Object.defineProperty(process, 'platform', { value: 'darwin' });
      expect(() => sqliteDriver()).toThrow(expect.objectContaining({ code: 'STORE_RUNTIME_UNSUPPORTED' }));
    } finally { Object.defineProperty(process, 'platform', platform); }
    expect(typeof sqliteDriver().DatabaseSync).toBe('function');
  });
});
