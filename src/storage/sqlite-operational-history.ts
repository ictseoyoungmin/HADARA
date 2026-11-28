import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { analyzeAcceptanceRows } from '../task/acceptance';
import type { CapsuleEvidence } from './capsule-domain';
import { canonicalOperationalJson } from './operational-domain';
import type { OperationalCloseInput } from './operational-domain';
import { qualifiesCheck } from './operational-policy';
import type { SqliteLegacyImportInput, SqliteUnresolvedImportRef } from './sqlite-import-types';
import { importPayloadDigest, validateImport } from './sqlite-store';
import { canonicalJson, sha256 } from './sqlite-runtime';
import { OperationalStoreError } from './sqlite-operational-runtime';
import type { HistoricalCapsuleSnapshot, ImportedHistoryMetadata } from './sqlite-operational-types';

/** Historical bytes and projections never enter native evidence/execution tables. */
export const OPERATIONAL_HISTORY_COLUMNS = {
  legacy_runs: ['singleton', 'import_id', 'payload_digest', 'metadata_json'],
  legacy_sources: ['source_key', 'import_id', 'record_json', 'bytes_base64'],
  legacy_capsules: ['task_id', 'alias', 'import_id', 'record_json', 'digest'],
  legacy_evidence: ['record_id', 'task_id', 'record_json'],
  legacy_artifact_refs: ['record_id', 'ordinal', 'record_json'],
  legacy_relations: ['source_record_id', 'target_record_id', 'kind', 'record_json'],
  legacy_unresolved: ['reference_id', 'task_id', 'record_json'],
  legacy_resolutions: ['reference_id', 'task_id', 'revision', 'evidence_json', 'reason', 'operation_id']
} as const;
export type OperationalHistoryTable = keyof typeof OPERATIONAL_HISTORY_COLUMNS;
type Row = Record<string, string | number | null>;
export type OperationalHistoryRows = Record<OperationalHistoryTable, Row[]>;
export const OPERATIONAL_HISTORY_TABLES = Object.keys(OPERATIONAL_HISTORY_COLUMNS) as OperationalHistoryTable[];

export const OPERATIONAL_HISTORY_SCHEMA = `
CREATE TABLE legacy_runs (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1), import_id TEXT NOT NULL UNIQUE,
  payload_digest TEXT NOT NULL, metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json))
) STRICT;
CREATE TABLE legacy_sources (
  source_key TEXT PRIMARY KEY, import_id TEXT NOT NULL REFERENCES legacy_runs(import_id),
  record_json TEXT NOT NULL CHECK (json_valid(record_json)), bytes_base64 TEXT NOT NULL
) STRICT;
CREATE TABLE legacy_capsules (
  task_id TEXT PRIMARY KEY, alias TEXT NOT NULL UNIQUE, import_id TEXT NOT NULL REFERENCES legacy_runs(import_id),
  record_json TEXT NOT NULL CHECK (json_valid(record_json)), digest TEXT NOT NULL
) STRICT;
CREATE TABLE legacy_evidence (
  record_id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES legacy_capsules(task_id),
  record_json TEXT NOT NULL CHECK (json_valid(record_json))
) STRICT;
CREATE TABLE legacy_artifact_refs (
  record_id TEXT NOT NULL REFERENCES legacy_evidence(record_id), ordinal INTEGER NOT NULL CHECK (ordinal > 0),
  record_json TEXT NOT NULL CHECK (json_valid(record_json)), PRIMARY KEY (record_id, ordinal)
) STRICT;
CREATE TABLE legacy_relations (
  source_record_id TEXT NOT NULL REFERENCES legacy_evidence(record_id), target_record_id TEXT NOT NULL REFERENCES legacy_evidence(record_id),
  kind TEXT NOT NULL CHECK (kind IN ('resolves','supersedes')), record_json TEXT NOT NULL CHECK (json_valid(record_json)),
  PRIMARY KEY (source_record_id, target_record_id, kind)
) STRICT;
CREATE TABLE legacy_unresolved (
  reference_id TEXT PRIMARY KEY, task_id TEXT REFERENCES legacy_capsules(task_id),
  record_json TEXT NOT NULL CHECK (json_valid(record_json))
) STRICT;
CREATE TABLE legacy_resolutions (
  reference_id TEXT NOT NULL REFERENCES legacy_unresolved(reference_id), task_id TEXT NOT NULL REFERENCES tasks(task_id),
  revision INTEGER NOT NULL CHECK (revision > 1), evidence_json TEXT NOT NULL CHECK (json_valid(evidence_json)), reason TEXT NOT NULL,
  operation_id TEXT NOT NULL REFERENCES operations(operation_id) DEFERRABLE INITIALLY DEFERRED,
  PRIMARY KEY (reference_id, task_id, revision),
  FOREIGN KEY (task_id, revision) REFERENCES capsule_revisions(task_id, revision) DEFERRABLE INITIALLY DEFERRED
) STRICT;
`;

export function legacyHistoryRows(input: SqliteLegacyImportInput): OperationalHistoryRows {
  validateImport(input);
  return projectLegacyHistoryRows(input);
}

/** The caller has validated this input in the current operation. */
function projectLegacyHistoryRows(input: SqliteLegacyImportInput, encodings?: WeakMap<object, string>): OperationalHistoryRows {
  const encode = (value: unknown) => canonicalJson(value, encodings);
  const { sources, capsules, evidence, artifactRefs, relations = [], unresolved, ...metadata } = input;
  const unresolvedRows = unresolved.map((record, index) => ({ reference_id: `legacy-ref:${sha256(encode({ importId: input.importId, index, record })).slice(7)}`, task_id: record.taskId ?? null, record_json: encode(record) }));
  const order = { sources: sources.map((item) => item.sourceKey), capsules: capsules.map((item) => item.taskId), evidence: evidence.map((item) => item.recordId),
    artifactRefs: artifactRefs.map((item) => canonicalOperationalJson([item.recordId, item.ordinal])), relations: relations.map((item) => canonicalOperationalJson([item.sourceRecordId, item.targetRecordId, item.kind])), unresolved: unresolvedRows.map((item) => item.reference_id) };
  return {
    legacy_runs: [{ singleton: 1, import_id: input.importId, payload_digest: importPayloadDigest(input, encodings), metadata_json: encode({ input: metadata, order }) }],
    legacy_sources: sources.map(({ bytes, ...record }) => ({ source_key: record.sourceKey, import_id: input.importId, record_json: encode(record), bytes_base64: Buffer.from(bytes).toString('base64') })),
    legacy_capsules: capsules.map((record) => ({ task_id: record.taskId, alias: record.alias, import_id: input.importId, record_json: encode(record), digest: historicalRevisionDigest(record) })),
    legacy_evidence: evidence.map((record) => ({ record_id: record.recordId, task_id: record.taskId, record_json: encode(record) })),
    legacy_artifact_refs: artifactRefs.map((record) => ({ record_id: record.recordId, ordinal: record.ordinal, record_json: encode(record) })),
    legacy_relations: relations.map((record) => ({ source_record_id: record.sourceRecordId, target_record_id: record.targetRecordId, kind: record.kind, record_json: encode(record) })),
    legacy_unresolved: unresolvedRows,
    legacy_resolutions: []
  };
}

export function insertLegacyHistory(db: DatabaseSync, input: SqliteLegacyImportInput): void {
  const rows = legacyHistoryRows(input);
  for (const table of OPERATIONAL_HISTORY_TABLES) {
    const columns = OPERATIONAL_HISTORY_COLUMNS[table];
    const statement = db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`);
    for (const row of rows[table]) statement.run(...columns.map((key) => row[key] as SQLInputValue));
  }
  const next = Math.max(1, ...input.capsules.map((capsule) => Number(capsule.alias.slice(2)) + 1));
  db.prepare('UPDATE store_meta SET next_alias=? WHERE singleton=1').run(next);
}

/** Full round-trip validation binds typed projections, original raw bytes and row identities. */
export function validateStoredLegacyHistory(db: DatabaseSync, projectId: string): SqliteLegacyImportInput | undefined {
  let bytes = 0;
  let count = 0;
  for (const table of OPERATIONAL_HISTORY_TABLES) {
    const stats = db.prepare(`SELECT COUNT(*) AS n,COALESCE(SUM(${OPERATIONAL_HISTORY_COLUMNS[table].map((column) => `COALESCE(length(CAST(${column} AS BLOB)),0)`).join('+')}),0) AS bytes FROM ${table}`).get()!;
    count += Number(stats.n); bytes += Number(stats.bytes);
    if (!Number.isSafeInteger(count) || !Number.isSafeInteger(bytes) || count > 100000 || bytes > 64 * 1024 * 1024) corrupt();
  }
  const rows = Object.fromEntries(OPERATIONAL_HISTORY_TABLES.map((table) => [table, db.prepare(`SELECT ${OPERATIONAL_HISTORY_COLUMNS[table].join(',')} FROM ${table}`).all()])) as OperationalHistoryRows;
  if (rows.legacy_runs.length === 0) {
    if (OPERATIONAL_HISTORY_TABLES.some((table) => rows[table].length)) corrupt();
    return undefined;
  }
  if (rows.legacy_runs.length !== 1) corrupt();
  // Only canonical-checked objects from this one immutable read snapshot enter
  // the map. Reuse their exact encoding for projection and payload hashing; the
  // map is discarded before any later transaction or caller can mutate them.
  const encodings = new WeakMap<object, string>();
  const parse = (value: unknown): any => {
    if (typeof value !== 'string') return corrupt();
    let result: unknown;
    try { result = JSON.parse(value); } catch { return corrupt(); }
    if (canonicalJson(result) !== value) corrupt();
    if (result !== null && typeof result === 'object') encodings.set(result, value);
    return result;
  };
  const run = rows.legacy_runs[0];
  const metadata = parse(run.metadata_json);
  const ordered = (table: OperationalHistoryTable, ids: unknown, key: (row: Row) => string): Row[] => {
    if (!Array.isArray(ids) || ids.length !== rows[table].length || new Set(ids).size !== ids.length) return corrupt();
    const records = new Map(rows[table].map((row) => [key(row), row]));
    return ids.map((id) => records.get(id) ?? corrupt());
  };
  const input: SqliteLegacyImportInput = {
    ...metadata.input,
    sources: ordered('legacy_sources', metadata.order?.sources, (row) => String(row.source_key)).map((row) => {
      const bytes = Buffer.from(String(row.bytes_base64), 'base64');
      if (bytes.toString('base64') !== row.bytes_base64) corrupt();
      return { ...parse(row.record_json), bytes };
    }),
    capsules: ordered('legacy_capsules', metadata.order?.capsules, (row) => String(row.task_id)).map((row) => parse(row.record_json)),
    evidence: ordered('legacy_evidence', metadata.order?.evidence, (row) => String(row.record_id)).map((row) => parse(row.record_json)),
    artifactRefs: ordered('legacy_artifact_refs', metadata.order?.artifactRefs, (row) => canonicalOperationalJson([row.record_id, row.ordinal])).map((row) => parse(row.record_json)),
    relations: ordered('legacy_relations', metadata.order?.relations, (row) => canonicalOperationalJson([row.source_record_id, row.target_record_id, row.kind])).map((row) => parse(row.record_json)),
    unresolved: ordered('legacy_unresolved', metadata.order?.unresolved, (row) => String(row.reference_id)).map((row) => parse(row.record_json))
  };
  // Input order is part of the preserved payload. Store its ordinals separately
  // inside metadata rather than relying on a database query's unspecified order.
  if (input.projectId !== projectId || input.importId !== run.import_id) corrupt();
  try { validateImport(input); } catch { corrupt(); }
  const expected = projectLegacyHistoryRows(input, encodings);
  for (const table of OPERATIONAL_HISTORY_TABLES.filter((name) => name !== 'legacy_resolutions')) {
    const columns = OPERATIONAL_HISTORY_COLUMNS[table];
    const keyWidth = table === 'legacy_artifact_refs' ? 2 : table === 'legacy_relations' ? 3 : 1;
    const key = (row: Row) => canonicalOperationalJson(columns.slice(0, keyWidth).map((column) => row[column]));
    const actual = new Map(rows[table].map((row) => [key(row), row]));
    if (actual.size !== rows[table].length || actual.size !== expected[table].length) corrupt();
    // Every stored column must equal the reconstructed canonical value. Comparing
    // cells avoids serializing and escaping entire JSON-bearing tables again.
    for (const row of expected[table]) {
      const stored = actual.get(key(row));
      if (!stored || columns.some((column) => stored[column] !== row[column])) corrupt();
    }
  }
  return input;
}

export function historicalRevisionDigest(capsule: SqliteLegacyImportInput['capsules'][number]): string {
  return sha256(canonicalJson({ title: capsule.snapshot.title, lifecycle: capsule.snapshot.lifecycle, authored: capsule.snapshot.authored }));
}

export function legacyMetadata(db: DatabaseSync, taskId: string, current?: OperationalCloseInput): ImportedHistoryMetadata | undefined {
  const row = db.prepare('SELECT import_id FROM legacy_capsules WHERE task_id=?').get(taskId);
  if (!row) return undefined;
  const run = db.prepare('SELECT metadata_json FROM legacy_runs WHERE import_id=?').get(row.import_id!)!;
  const metadata = JSON.parse(String(run.metadata_json)).input as SqliteLegacyImportInput;
  const refs = db.prepare('SELECT reference_id, record_json FROM legacy_unresolved WHERE task_id=? OR task_id IS NULL ORDER BY reference_id').all(taskId);
  return {
    importId: metadata.importId, parserVersion: metadata.parserVersion, importedAt: metadata.importedAt, historicalProof: 'not-reverified',
    unresolvedReferences: refs.map((ref) => {
      const resolution = db.prepare('SELECT evidence_json FROM legacy_resolutions WHERE reference_id=? AND task_id=? ORDER BY revision DESC LIMIT 1').get(ref.reference_id!, taskId);
      const evidenceIds = resolution ? JSON.parse(String(resolution.evidence_json)) as string[] : [];
      const resolved = Boolean(resolution) && (!current || evidenceIds.length > 0 && evidenceIds.every((id) => {
        const evidence = current.evidence.find((item) => item.id === id);
        const check = current.content.validationChecks.find((item) => item.id === evidence?.checkId);
        return evidence?.provenance === 'executed' && !!check && qualifiesCheck(evidence, check, current, () => undefined);
      }));
      return { ...(JSON.parse(String(ref.record_json)) as SqliteUnresolvedImportRef), id: String(ref.reference_id), resolved };
    })
  };
}

export function readHistoricalCapsule(db: DatabaseSync, selector: string, includePrivate = false): HistoricalCapsuleSnapshot | undefined {
  const row = db.prepare('SELECT task_id, alias, record_json, digest FROM legacy_capsules WHERE task_id=? OR alias=?').get(selector, selector);
  if (!row) return undefined;
  const capsule = JSON.parse(String(row.record_json)) as SqliteLegacyImportInput['capsules'][number];
  const records = db.prepare('SELECT record_json FROM legacy_evidence WHERE task_id=? ORDER BY rowid').all(row.task_id!).map((record) => JSON.parse(String(record.record_json)) as SqliteLegacyImportInput['evidence'][number]);
  const refs = db.prepare('SELECT r.record_json FROM legacy_artifact_refs r JOIN legacy_evidence e ON e.record_id=r.record_id WHERE e.task_id=? ORDER BY r.record_id,r.ordinal').all(row.task_id!).map((record) => JSON.parse(String(record.record_json)) as SqliteLegacyImportInput['artifactRefs'][number]);
  return projectHistoricalCapsule(capsule, String(row.digest), records, refs, legacyMetadata(db, String(row.task_id))!, includePrivate);
}

/** Board projection after full history validation in the caller's transaction. */
export function readHistoricalSummary(db: DatabaseSync, selector: string): Pick<HistoricalCapsuleSnapshot, 'identity' | 'title' | 'lifecycle' | 'contentRevision'> | undefined {
  const row = db.prepare('SELECT task_id, alias, record_json, digest FROM legacy_capsules WHERE task_id=? OR alias=?').get(selector, selector);
  if (!row) return undefined;
  const capsule = JSON.parse(String(row.record_json)) as SqliteLegacyImportInput['capsules'][number];
  return { identity: { id: String(row.task_id), alias: String(row.alias), kind: 'permanent' },
    title: capsule.snapshot.title, lifecycle: capsule.snapshot.lifecycle,
    contentRevision: { kind: 'stored-revision', revision: 1, digest: String(row.digest), scope: 'capsule-revision', persisted: true } };
}

export function projectHistoricalCapsule(capsule: SqliteLegacyImportInput['capsules'][number], digest: string, records: SqliteLegacyImportInput['evidence'], refs: SqliteLegacyImportInput['artifactRefs'], importedHistory: ImportedHistoryMetadata, includePrivate = false): HistoricalCapsuleSnapshot {
  const authored = structuredClone(capsule.snapshot.authored);
  const { rows: _rows, ...readiness } = analyzeAcceptanceRows(authored.acceptance);
  const evidence: CapsuleEvidence[] = [];
  for (const item of [...records].sort((a, b) => a.physicalLine - b.physicalLine || a.recordId.localeCompare(b.recordId))) {
    if (!item.projection || !includePrivate && item.projection.visibility === 'private') continue;
    evidence.push({ ...item.projection, taskId: capsule.taskId, artifacts: refs.filter((ref) => ref.recordId === item.recordId).sort((a, b) => a.ordinal - b.ordinal).flatMap((ref) => {
      if (!includePrivate && ref.visibility === 'private') return [];
      return [{ reference: `${item.projection!.id}:artifact:${ref.ordinal}`, visibility: ref.visibility,
        artifactType: item.projection!.artifacts[ref.ordinal - 1]?.artifactType ?? item.projection!.artifactType,
        ...(ref.expectedSha256 ? { sha256: ref.expectedSha256 } : {}), ...(ref.expectedByteLength !== undefined ? { byteLength: ref.expectedByteLength } : {}), availability: ref.availability }];
    }) });
  }
  return { ...structuredClone(capsule.snapshot), identity: { id: capsule.taskId, alias: capsule.alias, kind: 'permanent' },
    contentRevision: { kind: 'stored-revision', revision: 1, digest, scope: 'capsule-revision', persisted: true },
    authored, evidence, evidenceVisibility: includePrivate ? 'including-private' : 'public',
    derived: { acceptanceReadiness: { ...readiness, scope: 'structured-table' }, proof: { assessment: 'not-evaluated', scope: 'legacy-close-source', taggedEvidenceRefs: evidence.filter((item) => item.tags.includes('close-proof')).map((item) => item.id) }, delivery: { support: 'unavailable-in-staging', observations: [] } },
    importedHistory };
}

function corrupt(): never { throw new OperationalStoreError('STORE_LEGACY_HISTORY_INVALID', 'Imported history does not agree with its immutable raw sources, inventory or typed projection.'); }
