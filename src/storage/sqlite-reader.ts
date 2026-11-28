import type { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { redactSecrets } from '../core/redaction';
import { analyzeAcceptanceRows } from '../task/acceptance';
import type { CapsuleEvidence, CapsuleSnapshot, CapsuleSummary, PersistedCapsuleContentRevision } from './capsule-domain';
import type { CapsuleListSnapshot, CapsuleQuery, CapsuleReader, CapsuleReadSnapshot, SqliteCapsuleReadCapabilities } from './capsule-store';
import { SQLITE_STAGING_LIMITS, type SqliteImportArtifactRef, type SqliteImportCounts, type SqliteImportReceipt, type SqliteRuntimeObservation, type SqliteStoreInspection, type SqliteTaskInspection } from './sqlite-import-types';
import { assertSealedSqliteHeader, canonicalJson, configureSqlite, pragmaNumber, sha256, sqliteDriver, SqliteStoreError } from './sqlite-runtime';
import { SQLITE_STORE_APPLICATION_ID, SQLITE_STORE_BUSY_TIMEOUT_MS, SQLITE_STORE_READER_VERSION, SQLITE_STORE_SCHEMA_VERSION, SQLITE_STORE_WRITER_VERSION } from './sqlite-schema';
import { isCapsuleAuthored, isCapsuleEvidenceProjection, isCapsuleLifecycle, validArtifactObservation, validInventoryManifest, type InventorySourceBinding } from './sqlite-validation';

const SQLITE_CAPABILITIES: SqliteCapsuleReadCapabilities = Object.freeze({
  backend: 'sqlite-staging', physicalCapsules: false, atomicSnapshots: true,
  contentRevision: 'immutable-revision', compareAndSwap: false, databaseTransactions: true,
  guardedLegacyClose: false, deliveryObservations: false,
  reportVersions: ['hadara.store.inspect.v1'] as const
});

export interface SqliteReaderOptions {
  expectedProjectId?: string;
  expectedStoreId?: string;
  expectedGeneration?: string;
}

export interface SqliteCapsuleReader extends CapsuleReader {
  readonly capabilities: SqliteCapsuleReadCapabilities;
  inspect(options?: { taskId?: string; limit?: number }): SqliteStoreInspection;
  receipt(): SqliteImportReceipt;
  close(): void;
}

interface StoreMeta {
  project_id: string;
  store_id: string;
  generation: string;
  schema_version: number;
  min_reader_version: number;
  min_writer_version: number;
  commit_sequence: number;
  stage: string;
  receipt_json: string;
}

interface RevisionRow {
  task_id: string;
  alias: string;
  revision: number;
  digest: string;
  title: string;
  lifecycle_status: CapsuleSummary['lifecycle']['recordedStatus'];
  raw_status: string;
  authored_json: string;
  evidence_count: number;
  unresolved_count: number;
}

function revisionQuery(includeContent = false): string {
  return `SELECT t.task_id, a.alias, r.revision, r.digest, r.title, r.lifecycle_status, r.raw_status${includeContent ? ', r.authored_json' : ''},
  (SELECT COUNT(*) FROM evidence_records e WHERE e.task_id = t.task_id) AS evidence_count,
  (SELECT COUNT(*) FROM unresolved_import_refs u WHERE u.task_id = t.task_id) AS unresolved_count
FROM tasks t JOIN task_aliases a ON a.task_id = t.task_id
JOIN capsule_revisions r ON r.task_id = t.task_id AND r.revision = t.current_revision`;
}

export function openSqliteCapsuleReader(dbPath: string, options: SqliteReaderOptions = {}): SqliteCapsuleReader {
  const resolved = path.resolve(dbPath);
  assertSealedSqliteHeader(resolved);
  let db: DatabaseSync | undefined;
  try {
    const { DatabaseSync } = sqliteDriver();
    db = new DatabaseSync(resolved, { readOnly: true, enableForeignKeyConstraints: true });
    const version = configureSqlite(db, 'read');
    const userVersion = pragmaNumber(db, 'user_version');
    if (pragmaNumber(db, 'application_id') !== SQLITE_STORE_APPLICATION_ID) throw new SqliteStoreError('STORE_CORRUPT', 'The database is not an identified HADARA staging store.');
    if (userVersion !== SQLITE_STORE_SCHEMA_VERSION) throw new SqliteStoreError('STORE_VERSION_UNSUPPORTED', 'This store schema is unsupported. Reads never migrate or downgrade it.');
    const meta = db.prepare('SELECT * FROM store_meta WHERE singleton = 1').get() as unknown as StoreMeta | undefined;
    if (!meta || meta.stage !== 'sealed-import') throw new SqliteStoreError('STORE_INCOMPLETE', 'The database is not a completed staged import.');
    if (meta.schema_version !== userVersion || !Number.isInteger(meta.min_reader_version) || !Number.isInteger(meta.min_writer_version) || meta.min_reader_version > SQLITE_STORE_READER_VERSION || meta.min_writer_version > SQLITE_STORE_WRITER_VERSION) {
      throw new SqliteStoreError('STORE_VERSION_UNSUPPORTED', 'This store requires an unsupported reader or writer version.');
    }
    if (options.expectedProjectId !== undefined && options.expectedProjectId !== meta.project_id) throw new SqliteStoreError('STORE_PROJECT_MISMATCH', 'The store belongs to a different project identity.');
    if (options.expectedStoreId !== undefined && options.expectedStoreId !== meta.store_id) throw new SqliteStoreError('STORE_IDENTITY_MISMATCH', 'The store identity does not match the requested binding.');
    if (options.expectedGeneration !== undefined && options.expectedGeneration !== meta.generation) throw new SqliteStoreError('STORE_GENERATION_MISMATCH', 'The store generation does not match the requested binding.');
    const receipt = JSON.parse(meta.receipt_json) as SqliteImportReceipt;
    if (receipt.schemaVersion !== 'hadara.store.import-receipt.v1' || receipt.projectId !== meta.project_id || receipt.storeId !== meta.store_id || receipt.generation !== meta.generation || meta.commit_sequence !== 1) {
      throw new SqliteStoreError('STORE_CORRUPT', 'The import receipt does not agree with store identity.');
    }
    const integrity = db.prepare('PRAGMA quick_check').all();
    if (integrity.length !== 1 || Object.values(integrity[0])[0] !== 'ok' || db.prepare('PRAGMA foreign_key_check').all().length) throw new SqliteStoreError('STORE_CORRUPT', 'The staging database failed structural integrity checks.');
    const sourceLimits = db.prepare('SELECT COUNT(*) AS count, COALESCE(SUM(length(bytes)), 0) AS total, COALESCE(MAX(length(bytes)), 0) AS largest FROM import_sources').get()!;
    if (Number(sourceLimits.count) > SQLITE_STAGING_LIMITS.files || Number(sourceLimits.total) > SQLITE_STAGING_LIMITS.bytes || Number(sourceLimits.largest) > SQLITE_STAGING_LIMITS.fileBytes) throw new SqliteStoreError('STORE_CORRUPT', 'Retained sources exceed the supported inspection limits.');
    const rowLimits = db.prepare('SELECT (SELECT COUNT(*) FROM tasks) AS tasks, (SELECT COUNT(*) FROM evidence_records) AS records, (SELECT COUNT(*) FROM artifact_references) + (SELECT COUNT(*) FROM evidence_relations) + (SELECT COUNT(*) FROM unresolved_import_refs) AS refs').get()!;
    if (Number(rowLimits.tasks) > SQLITE_STAGING_LIMITS.records || Number(rowLimits.records) > SQLITE_STAGING_LIMITS.records || Number(rowLimits.refs) > SQLITE_STAGING_LIMITS.references) throw new SqliteStoreError('STORE_CORRUPT', 'Retained records exceed the supported inspection limits.');
    const sources = new Map<string, InventorySourceBinding>();
    for (const source of db.prepare('SELECT source_key, kind, sha256, byte_length, bytes FROM import_sources').iterate()) {
      if (!(source.bytes instanceof Uint8Array) || source.bytes.byteLength !== source.byte_length || sha256(source.bytes) !== source.sha256) throw new SqliteStoreError('STORE_CORRUPT', 'A retained source failed its stored digest or size check.');
      sources.set(String(source.source_key), { sourceKey: String(source.source_key), kind: String(source.kind), sha256: String(source.sha256), byteLength: Number(source.byte_length) });
    }
    const importLimit = db.prepare('SELECT COUNT(*) AS count, COALESCE(MAX(length(private_inventory_manifest)), 0) AS bytes FROM import_runs').get()!;
    if (Number(importLimit.count) !== 1 || Number(importLimit.bytes) > SQLITE_STAGING_LIMITS.fileBytes) throw new SqliteStoreError('STORE_CORRUPT', 'The store must contain one bounded, complete import manifest.');
    const imported = db.prepare('SELECT * FROM import_runs').get()!;
    if (imported.import_id !== receipt.importId || imported.inventory_digest !== receipt.inventoryDigest || imported.payload_digest !== receipt.payloadDigest || imported.parser_version !== receipt.parserVersion || imported.imported_at !== receipt.importedAt || imported.provenance !== 'imported'
      || !validInventoryManifest(imported.private_inventory_manifest, receipt.inventoryDigest, receipt.parserVersion, [...sources.values()])) throw new SqliteStoreError('STORE_CORRUPT', 'The protected inventory or import provenance does not agree with retained sources.');
    const projectionLimits = db.prepare('SELECT (SELECT COALESCE(MAX(length(authored_json)), 0) FROM capsule_revisions) AS authored, (SELECT COALESCE(MAX(length(projection_json)), 0) FROM evidence_records) AS evidence').get()!;
    if (Number(projectionLimits.authored) > SQLITE_STAGING_LIMITS.fileBytes || Number(projectionLimits.evidence) > SQLITE_STAGING_LIMITS.fileBytes) throw new SqliteStoreError('STORE_CORRUPT', 'Stored projections exceed the supported inspection limits.');
    for (const revision of db.prepare('SELECT digest, title, lifecycle_status, raw_status, authored_json FROM capsule_revisions').iterate()) {
      const content = { title: revision.title, lifecycle: { owner: 'lifecycle-writer', recordedStatus: revision.lifecycle_status, rawStatus: revision.raw_status }, authored: JSON.parse(String(revision.authored_json)) };
      if (!isCapsuleLifecycle(content.lifecycle) || !isCapsuleAuthored(content.authored) || sha256(canonicalJson(content)) !== revision.digest) throw new SqliteStoreError('STORE_CORRUPT', 'An immutable capsule revision failed its typed content or stored digest check.');
    }
    let sourceKey: string | undefined;
    let sourceLines: string[] = [];
    for (const row of db.prepare('SELECT source_key, physical_line, raw_json, legacy_id, projection_json FROM evidence_records ORDER BY source_key, physical_line').iterate()) {
      if (row.source_key !== sourceKey) {
        sourceKey = String(row.source_key);
        const raw = db.prepare('SELECT bytes FROM import_sources WHERE source_key = ?').get(sourceKey)?.bytes;
        if (!(raw instanceof Uint8Array) || sources.get(sourceKey)?.kind !== 'evidence-index') throw new SqliteStoreError('STORE_CORRUPT', 'An evidence source is not a retained index.');
        sourceLines = Buffer.from(raw).toString('utf8').split(/\r?\n/);
      }
      if (sourceLines[Number(row.physical_line) - 1] !== row.raw_json) throw new SqliteStoreError('STORE_CORRUPT', 'A retained evidence row no longer matches its original source line.');
      if (row.projection_json !== null) {
        const projection = JSON.parse(String(row.projection_json));
        if (!isCapsuleEvidenceProjection(projection) || projection.id !== row.legacy_id) throw new SqliteStoreError('STORE_CORRUPT', 'A retained evidence projection is malformed.');
      }
    }
    for (const row of db.prepare('SELECT * FROM artifact_references').iterate()) {
      const artifact: SqliteImportArtifactRef = {
        recordId: String(row.record_id), ordinal: Number(row.ordinal), visibility: row.visibility as 'public' | 'private', legacyPath: String(row.legacy_path), availability: row.availability as SqliteImportArtifactRef['availability'],
        ...(row.source_key === null ? {} : { sourceKey: String(row.source_key) }),
        ...(row.expected_sha256 === null ? {} : { expectedSha256: String(row.expected_sha256) }),
        ...(row.expected_byte_length === null ? {} : { expectedByteLength: Number(row.expected_byte_length) }),
        ...(row.observed_sha256 === null ? {} : { observedSha256: String(row.observed_sha256) }),
        ...(row.observed_byte_length === null ? {} : { observedByteLength: Number(row.observed_byte_length) })
      };
      if (!validArtifactObservation(artifact, artifact.sourceKey ? sources.get(artifact.sourceKey) : undefined)) throw new SqliteStoreError('STORE_CORRUPT', 'Artifact availability does not agree with retained bytes and its binding.');
    }
    const runtime: SqliteRuntimeObservation = { driver: 'node:sqlite', nodeVersion: process.versions.node, sqliteVersion: version, platform: process.platform, foreignKeys: true, journalMode: 'delete', queryOnly: true, busyTimeoutMs: SQLITE_STORE_BUSY_TIMEOUT_MS };
    const reader = new StagedSqliteReader(db, meta, receipt, runtime);
    if (canonicalJson(reader.counts()) !== canonicalJson(receipt.counts)) throw new SqliteStoreError('STORE_CORRUPT', 'The import receipt counts do not agree with retained rows.');
    return reader;
  } catch (error) {
    db?.close();
    if (error instanceof SqliteStoreError) throw error;
    throw new SqliteStoreError('STORE_CORRUPT', 'The requested store could not be read as a complete HADARA staging database.');
  }
}

class StagedSqliteReader implements SqliteCapsuleReader {
  readonly capabilities = SQLITE_CAPABILITIES;

  constructor(private readonly db: DatabaseSync, private readonly meta: StoreMeta, private readonly importReceipt: SqliteImportReceipt, private readonly runtime: SqliteRuntimeObservation) {}

  receipt(): SqliteImportReceipt { return structuredClone(this.importReceipt); }
  close(): void { this.db.close(); }

  readSnapshot(query: { kind: 'list' }): CapsuleListSnapshot;
  readSnapshot(query: { kind: 'task'; taskId: string; includePrivate?: boolean }): CapsuleReadSnapshot;
  readSnapshot(query: CapsuleQuery): CapsuleListSnapshot | CapsuleReadSnapshot {
    return this.transaction(() => {
      if (query.kind === 'list') return { ok: true as const, capsules: this.revisions().map((row) => ({ snapshot: summarize(row) })) };
      const row = this.revision(query.taskId, true);
      if (!row) return { ok: false, taskId: query.taskId, issues: [{ severity: 'error' as const, code: 'TASK_NOT_FOUND', message: 'The requested task is not present in this store.' }] };
      const authored = JSON.parse(row.authored_json) as CapsuleSnapshot['authored'];
      const { rows: _rows, ...acceptanceReadiness } = analyzeAcceptanceRows(authored.acceptance);
      const evidenceRows = this.db.prepare('SELECT record_id, projection_json FROM evidence_records WHERE task_id = ? ORDER BY physical_line, record_id').all(row.task_id);
      const evidence: CapsuleEvidence[] = [];
      for (const item of evidenceRows) {
        if (typeof item.projection_json !== 'string') continue;
        const projection = JSON.parse(item.projection_json) as CapsuleEvidence;
        if (projection.visibility === 'private' && query.includePrivate !== true) continue;
        const artifacts = this.db.prepare('SELECT ordinal, visibility, expected_sha256, expected_byte_length, availability FROM artifact_references WHERE record_id = ? ORDER BY ordinal').all(item.record_id);
        evidence.push({
          ...projection, taskId: row.task_id,
          artifacts: artifacts.filter((artifact) => query.includePrivate === true || artifact.visibility !== 'private').map((artifact) => ({
            reference: `${projection.id}:artifact:${artifact.ordinal}`,
            visibility: artifact.visibility as 'public' | 'private',
            artifactType: projection.artifacts[Number(artifact.ordinal) - 1]?.artifactType ?? projection.artifactType,
            ...(typeof artifact.expected_sha256 === 'string' ? { sha256: artifact.expected_sha256 } : {}),
            ...(typeof artifact.expected_byte_length === 'number' ? { byteLength: artifact.expected_byte_length } : {}),
            availability: artifact.availability as CapsuleEvidence['artifacts'][number]['availability']
          }))
        });
      }
      const unresolved = row.unresolved_count + this.globalUnresolvedCount();
      return {
        ok: unresolved === 0,
        taskId: row.task_id,
        snapshot: {
          ...summarize(row), contentRevision: contentRevision(row), authored, evidence,
          evidenceVisibility: query.includePrivate === true ? 'including-private' : 'public',
          derived: {
            acceptanceReadiness: { ...acceptanceReadiness, scope: 'structured-table' },
            proof: { assessment: 'not-evaluated', scope: 'legacy-close-source', taggedEvidenceRefs: evidence.filter((record) => record.tags.includes('close-proof')).map((record) => record.id) },
            delivery: { support: 'unavailable-in-staging', observations: [] }
          }
        },
        issues: unresolved ? [{ severity: 'error' as const, code: 'IMPORT_NEEDS_RESOLUTION', message: `${unresolved} retained import references require resolution. Import is not a new close verification.` }] : []
      };
    });
  }

  inspect(options: { taskId?: string; limit?: number } = {}): SqliteStoreInspection {
    return this.transaction(() => {
      const limit = Math.min(100, Math.max(0, Math.floor(options.limit ?? 100)));
      const counts = this.counts();
      const all = options.taskId === undefined ? this.revisions(limit) : [this.revision(options.taskId)].filter((row): row is RevisionRow => row !== undefined);
      const taskCount = options.taskId === undefined ? counts.tasks : all.length;
      const globalUnresolved = this.globalUnresolvedCount();
      const tasks: SqliteTaskInspection[] = all.slice(0, limit).map((row) => ({
        ...summarize(row), title: redactSecrets(row.title), lifecycle: { ...summarize(row).lifecycle, rawStatus: redactSecrets(row.raw_status) },
        contentRevision: contentRevision(row), evidenceCount: row.evidence_count,
        unresolvedReferenceCount: row.unresolved_count + globalUnresolved,
        migrationState: row.unresolved_count + globalUnresolved > 0 ? 'needs-resolution' : 'staged'
      }));
      const artifactAvailability = { public: 0, private: 0, verified: 0, presentUnverified: 0, missing: 0, corrupt: 0, unchecked: 0, withheld: 0 };
      for (const row of this.db.prepare('SELECT visibility, availability, COUNT(*) AS count FROM artifact_references GROUP BY visibility, availability').all()) {
        artifactAvailability[row.visibility as 'public' | 'private'] += Number(row.count);
        const key = row.availability === 'present-unverified' ? 'presentUnverified' : row.availability as Exclude<keyof typeof artifactAvailability, 'public' | 'private' | 'presentUnverified'>;
        artifactAvailability[key] += Number(row.count);
      }
      return {
        stage: 'sealed-import', authority: 'inactive', schemaVersion: this.meta.schema_version,
        minReaderVersion: this.meta.min_reader_version, minWriterVersion: this.meta.min_writer_version,
        commitSequence: this.meta.commit_sequence, receipt: this.receipt(), runtime: { ...this.runtime }, counts,
        artifactAvailability, historicalProof: 'not-reverified', tasks, taskCount, truncated: taskCount > tasks.length
      };
    });
  }

  counts(): SqliteImportCounts {
    const count = (table: string): number => Number(this.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()?.count);
    return { tasks: count('tasks'), revisions: count('capsule_revisions'), evidence: count('evidence_records'), evidenceRelations: count('evidence_relations'), sources: count('import_sources'), sourceBytes: Number(this.db.prepare('SELECT COALESCE(SUM(byte_length), 0) AS count FROM import_sources').get()?.count), artifactReferences: count('artifact_references'), unresolvedReferences: count('unresolved_import_refs') };
  }

  private revisions(limit?: number): RevisionRow[] {
    if (limit !== undefined) return this.db.prepare(`${revisionQuery()} ORDER BY a.alias, t.task_id LIMIT ?`).all(limit) as unknown as RevisionRow[];
    return this.db.prepare(`${revisionQuery()} ORDER BY a.alias, t.task_id`).all() as unknown as RevisionRow[];
  }

  private revision(taskId: string, includeContent = false): RevisionRow | undefined {
    return this.db.prepare(`${revisionQuery(includeContent)} WHERE t.task_id = ? OR a.alias = ?`).get(taskId, taskId) as unknown as RevisionRow | undefined;
  }

  private globalUnresolvedCount(): number {
    return Number(this.db.prepare('SELECT COUNT(*) AS count FROM unresolved_import_refs WHERE task_id IS NULL').get()?.count);
  }

  private transaction<T>(read: () => T): T {
    this.db.exec('BEGIN');
    try {
      const result = read();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      if (error instanceof SqliteStoreError) throw error;
      throw new SqliteStoreError('STORE_CORRUPT', 'The stored capsule data could not be projected safely.');
    }
  }
}

function summarize(row: RevisionRow): CapsuleSummary {
  return { identity: { id: row.task_id, alias: row.alias, kind: 'permanent' }, title: row.title, lifecycle: { owner: 'lifecycle-writer', recordedStatus: row.lifecycle_status, rawStatus: row.raw_status } };
}

function contentRevision(row: RevisionRow): PersistedCapsuleContentRevision {
  return { kind: 'stored-revision', revision: row.revision, digest: row.digest, scope: 'capsule-revision', persisted: true };
}
