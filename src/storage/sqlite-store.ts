import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { SQLITE_STAGING_LIMITS, type SqliteImportCounts, type SqliteImportReceipt, type SqliteLegacyImportInput } from './sqlite-import-types';
import { openSqliteCapsuleReader } from './sqlite-reader';
import { assertSqlitePath, canonicalJson, configureSqlite, sha256, sqliteDriver, SqliteStoreError } from './sqlite-runtime';
import { immutableStagingTriggers, SQLITE_STAGING_SCHEMA, SQLITE_STORE_APPLICATION_ID, SQLITE_STORE_READER_VERSION, SQLITE_STORE_SCHEMA_VERSION, SQLITE_STORE_WRITER_VERSION } from './sqlite-schema';
import { isCapsuleAuthored, isCapsuleEvidenceProjection, isCapsuleLifecycle, validArtifactObservation, validInventoryManifest } from './sqlite-validation';

export class SqliteStorePublishedError extends SqliteStoreError {
  readonly published = true;
  readonly receipt: SqliteImportReceipt;
  constructor(receipt: SqliteImportReceipt, readonly completionFailure: 'publication-notification' | 'cleanup' | 'directory-sync') {
    super('STORE_PUBLISHED_WITH_WARNING', 'A complete staging store was published, but a completion step failed. The target is preserved; inspect it or retry the same import.');
    this.receipt = structuredClone(receipt);
    this.name = 'SqliteStorePublishedError';
  }
}

export interface StagedLegacyImportOptions {
  /** Revalidate frozen sources after the DB is complete but before atomic publication. */
  beforePublish?: () => void;
  /** Notification for the caller's write report; retries do not invoke it. */
  onPublished?: () => void;
}

export function writeStagedLegacyImport(dbPath: string, input: SqliteLegacyImportInput, options: StagedLegacyImportOptions = {}): SqliteImportReceipt {
  const target = path.resolve(dbPath);
  assertSqlitePath(target, { missingAllowed: true });
  validateImport(input);
  const payloadDigest = importPayloadDigest(input);
  if (fs.existsSync(target)) {
    const receipt = existingReceipt(target, input, payloadDigest);
    options.beforePublish?.();
    return receipt;
  }
  if (process.platform !== 'linux') throw new SqliteStoreError('STORE_RUNTIME_UNSUPPORTED', 'S2 staging writes are currently qualified only on Linux.');
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  assertSqlitePath(target, { missingAllowed: true });
  const temporary = path.join(path.dirname(target), `.${path.basename(target)}.import-${crypto.randomUUID()}.sqlite3`);
  const fd = fs.openSync(temporary, 'wx', 0o600);
  fs.closeSync(fd);
  let db: DatabaseSync | undefined;
  let checkingSources = false;
  let publishedReceipt: SqliteImportReceipt | undefined;
  try {
    const { DatabaseSync } = sqliteDriver();
    db = new DatabaseSync(temporary);
    configureSqlite(db, 'import');
    const receipt: SqliteImportReceipt = {
      schemaVersion: 'hadara.store.import-receipt.v1',
      projectId: input.projectId,
      storeId: `store:${crypto.randomUUID()}`,
      generation: crypto.randomUUID(),
      importId: input.importId,
      inventoryDigest: input.inventoryDigest,
      payloadDigest,
      parserVersion: input.parserVersion,
      importedAt: input.importedAt,
      counts: countImport(input)
    };
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`PRAGMA application_id=${SQLITE_STORE_APPLICATION_ID}; PRAGMA user_version=${SQLITE_STORE_SCHEMA_VERSION};`);
      db.exec(SQLITE_STAGING_SCHEMA);
      insertImport(db, input, receipt);
      db.exec(immutableStagingTriggers());
      if (db.prepare('PRAGMA foreign_key_check').all().length) throw new SqliteStoreError('STORE_IMPORT_INVALID', 'The import has unresolved database relations.');
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    const checkpoint = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
    if (!checkpoint || Number(checkpoint.busy) !== 0) throw new SqliteStoreError('STORE_IMPORT_FAILED', 'The staging WAL could not be checkpointed.');
    const journal = Object.values(db.prepare('PRAGMA journal_mode=DELETE').get() ?? {})[0];
    if (journal !== 'delete') throw new SqliteStoreError('STORE_IMPORT_FAILED', 'The completed staging database could not be sealed.');
    db.close();
    db = undefined;
    const verify = openSqliteCapsuleReader(temporary, { expectedProjectId: input.projectId });
    try { verify.inspect({ limit: 0 }); } finally { verify.close(); }
    const completed = fs.openSync(temporary, 'r');
    try { fs.fsyncSync(completed); } finally { fs.closeSync(completed); }
    checkingSources = true;
    options.beforePublish?.();
    checkingSources = false;
    assertSqlitePath(target, { missingAllowed: true });
    try {
      // A hard link publishes complete bytes atomically and refuses an existing target.
      fs.linkSync(temporary, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return existingReceipt(target, input, payloadDigest);
      throw error;
    }
    publishedReceipt = receipt;
    options.onPublished?.();
    return receipt;
  } catch (error) {
    if (publishedReceipt) throw new SqliteStorePublishedError(publishedReceipt, 'publication-notification');
    if (checkingSources) throw error;
    if (error instanceof SqliteStoreError) throw error;
    // Native errors may contain SQL values or local paths; do not make them public diagnostics.
    throw new SqliteStoreError('STORE_IMPORT_FAILED', 'The staged import failed before a complete store could be published.');
  } finally {
    let cleanupFailed = false;
    try { db?.close(); } catch { cleanupFailed = true; }
    for (const filename of [temporary, `${temporary}-wal`, `${temporary}-shm`, `${temporary}-journal`]) {
      try { fs.unlinkSync(filename); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') cleanupFailed = true; }
    }
    let directorySyncFailed = false;
    try {
      const directory = fs.openSync(path.dirname(target), 'r');
      try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
    } catch { directorySyncFailed = true; }
    if (cleanupFailed || directorySyncFailed) {
      if (publishedReceipt) throw new SqliteStorePublishedError(publishedReceipt, cleanupFailed ? 'cleanup' : 'directory-sync');
      throw new SqliteStoreError('STORE_IMPORT_FAILED', 'The unpublished import could not finish temporary cleanup or directory synchronization.');
    }
  }
}

export function importPayloadDigest(input: SqliteLegacyImportInput, encodings?: WeakMap<object, string>): string {
  const { importedAt: _importedAt, sources, relations = [], ...facts } = input;
  return sha256(canonicalJson({ ...facts, relations, sources: sources.map(({ bytes, ...source }) => ({ ...source, byteLength: bytes.byteLength })) }, encodings));
}

function existingReceipt(target: string, input: SqliteLegacyImportInput, payloadDigest: string): SqliteImportReceipt {
  const reader = openSqliteCapsuleReader(target, { expectedProjectId: input.projectId });
  try {
    const receipt = reader.receipt();
    if (receipt.importId !== input.importId || receipt.inventoryDigest !== input.inventoryDigest || receipt.payloadDigest !== payloadDigest || receipt.parserVersion !== input.parserVersion) {
      throw new SqliteStoreError('STORE_IMPORT_CONFLICT', 'The staging target contains a different import. Select a new target; existing history is never overwritten.');
    }
    return receipt;
  } finally { reader.close(); }
}

export function validateImport(input: SqliteLegacyImportInput): void {
  if (!input || ![input.sources, input.capsules, input.evidence, input.artifactRefs, input.unresolved, input.relations ?? []].every(Array.isArray)) throw new SqliteStoreError('STORE_IMPORT_INVALID', 'A complete typed import input is required.');
  if (![input.projectId, input.importId, input.parserVersion, input.importedAt].every((value) => typeof value === 'string' && value.trim()) || !/^sha256:[a-f0-9]{64}$/.test(input.inventoryDigest) || !Number.isFinite(Date.parse(input.importedAt))) {
    throw new SqliteStoreError('STORE_IMPORT_INVALID', 'Explicit project, import, parser, timestamp and inventory identities are required.');
  }
  const sources = new Map(input.sources.map((source) => [source.sourceKey, source]));
  if (input.sources.length > SQLITE_STAGING_LIMITS.files || input.sources.some((source) => !(source.bytes instanceof Uint8Array) || source.bytes.byteLength > SQLITE_STAGING_LIMITS.fileBytes) || input.sources.reduce((sum, source) => sum + source.bytes.byteLength, 0) > SQLITE_STAGING_LIMITS.bytes
    || input.evidence.length > SQLITE_STAGING_LIMITS.records || input.capsules.length > SQLITE_STAGING_LIMITS.records || input.artifactRefs.length + input.unresolved.length + (input.relations?.length ?? 0) > SQLITE_STAGING_LIMITS.references) {
    throw new SqliteStoreError('STORE_IMPORT_INVALID', 'The import exceeds the bounded source count or byte limits.');
  }
  if (sources.size !== input.sources.length || new Set(input.capsules.map((capsule) => capsule.taskId)).size !== input.capsules.length || new Set(input.capsules.map((capsule) => capsule.alias)).size !== input.capsules.length) {
    throw new SqliteStoreError('STORE_IMPORT_CONFLICT', 'Source keys, permanent task identities and aliases must be unambiguous.');
  }
  for (const source of input.sources) {
    if (source.sha256 !== sha256(source.bytes)) throw new SqliteStoreError('STORE_IMPORT_INVALID', 'A retained source does not match its declared digest.');
  }
  if (!validInventoryManifest(input.inventoryManifest, input.inventoryDigest, input.parserVersion, input.sources.map((source) => ({ sourceKey: source.sourceKey, kind: source.kind, sha256: source.sha256, byteLength: source.bytes.byteLength })))) {
    throw new SqliteStoreError('STORE_IMPORT_INVALID', 'The protected inventory manifest does not bind the retained source set.');
  }
  for (const capsule of input.capsules) {
    if (!capsule.snapshot || typeof capsule.snapshot.title !== 'string' || !isCapsuleLifecycle(capsule.snapshot.lifecycle) || !isCapsuleAuthored(capsule.snapshot.authored) || typeof capsule.snapshot.contentRevision?.digest !== 'string') throw new SqliteStoreError('STORE_IMPORT_INVALID', 'A capsule has malformed typed content or lifecycle.');
    if (!capsule.taskId || capsule.taskId === capsule.alias || capsule.snapshot.identity?.alias !== capsule.alias) throw new SqliteStoreError('STORE_IMPORT_INVALID', 'Every capsule needs a permanent identity distinct from its preserved alias.');
  }
  // A retained ledger can contain many records. Decode its original physical
  // lines once for this validation, while still checking every evidence row.
  const evidenceLines = new Map<string, string[]>();
  for (const evidence of input.evidence) {
    const source = sources.get(evidence.sourceKey);
    if (!source || source.kind !== 'evidence-index' || !Number.isInteger(evidence.physicalLine) || evidence.physicalLine < 1) {
      throw new SqliteStoreError('STORE_IMPORT_INVALID', 'Every evidence row must match its retained raw source and physical line.');
    }
    let lines = evidenceLines.get(evidence.sourceKey);
    if (!lines) {
      lines = Buffer.from(source.bytes).toString('utf8').split(/\r?\n/);
      evidenceLines.set(evidence.sourceKey, lines);
    }
    if (lines[evidence.physicalLine - 1] !== evidence.rawJson) throw new SqliteStoreError('STORE_IMPORT_INVALID', 'Every evidence row must match its retained raw source and physical line.');
    if (evidence.projection !== null && (!isCapsuleEvidenceProjection(evidence.projection) || evidence.projection.id !== evidence.legacyId)) throw new SqliteStoreError('STORE_IMPORT_INVALID', 'An evidence projection is malformed or does not preserve its original identity.');
  }
  for (const artifact of input.artifactRefs) {
    const source = artifact.sourceKey ? sources.get(artifact.sourceKey) : undefined;
    if (!validArtifactObservation(artifact, source ? { sha256: source.sha256, byteLength: source.bytes.byteLength } : undefined)) throw new SqliteStoreError('STORE_IMPORT_INVALID', 'Artifact availability must agree with retained bytes and the expected binding.');
  }
}

function countImport(input: SqliteLegacyImportInput): SqliteImportCounts {
  return {
    tasks: input.capsules.length,
    revisions: input.capsules.length,
    evidence: input.evidence.length,
    evidenceRelations: input.relations?.length ?? 0,
    sources: input.sources.length,
    sourceBytes: input.sources.reduce((sum, source) => sum + source.bytes.byteLength, 0),
    artifactReferences: input.artifactRefs.length,
    unresolvedReferences: input.unresolved.length
  };
}

function insertImport(db: DatabaseSync, input: SqliteLegacyImportInput, receipt: SqliteImportReceipt): void {
  db.prepare('INSERT INTO import_runs VALUES (?, ?, ?, ?, ?, ?, ?)').run(input.importId, input.inventoryDigest, input.inventoryManifest, receipt.payloadDigest, input.parserVersion, input.importedAt, 'imported');
  const insertSource = db.prepare('INSERT INTO import_sources VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const source of input.sources) insertSource.run(source.sourceKey, input.importId, source.owner, source.path, source.kind, 'private-raw', source.sha256, source.bytes.byteLength, source.bytes);
  const insertTask = db.prepare('INSERT INTO tasks VALUES (?, 1)');
  const insertAlias = db.prepare('INSERT INTO task_aliases VALUES (?, ?, ?, ?)');
  const insertRevision = db.prepare('INSERT INTO capsule_revisions VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const capsule of input.capsules) {
    const snapshot = capsule.snapshot;
    const revision = { title: snapshot.title, lifecycle: snapshot.lifecycle, authored: snapshot.authored };
    insertTask.run(capsule.taskId);
    insertAlias.run(capsule.alias, capsule.taskId, input.importId, capsule.legacyPath);
    insertRevision.run(capsule.taskId, sha256(canonicalJson(revision)), snapshot.title, snapshot.lifecycle.recordedStatus, snapshot.lifecycle.rawStatus, canonicalJson(snapshot.authored), snapshot.contentRevision.digest, canonicalJson(capsule.boardRows ?? []), input.importId);
  }
  const insertEvidence = db.prepare('INSERT INTO evidence_records VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const evidence of input.evidence) {
    insertEvidence.run(evidence.recordId, evidence.taskId, evidence.legacyId, evidence.sourceKey, evidence.physicalLine, evidence.parserLine, evidence.rawJson, evidence.projection ? canonicalJson(evidence.projection) : null, evidence.projection?.time ?? null, evidence.projection?.validation?.observedAt ?? null, evidence.projection?.validation?.provenance.kind ?? null, input.importId);
  }
  const insertRelation = db.prepare('INSERT INTO evidence_relations VALUES (?, ?, ?, ?)');
  for (const relation of input.relations ?? []) insertRelation.run(relation.sourceRecordId, relation.targetRecordId, relation.kind, relation.rawReference);
  const insertArtifact = db.prepare('INSERT INTO artifact_references VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const artifact of input.artifactRefs) {
    insertArtifact.run(artifact.recordId, artifact.ordinal, artifact.sourceKey ?? null, artifact.visibility, artifact.expectedSha256 ?? null, artifact.expectedByteLength ?? null, artifact.observedSha256 ?? null, artifact.observedByteLength ?? null, artifact.availability, artifact.legacyPath);
  }
  const insertUnresolved = db.prepare('INSERT INTO unresolved_import_refs (import_id, task_id, source_path, physical_line, section, field, reference, reason, resolution_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const ref of input.unresolved) insertUnresolved.run(input.importId, ref.taskId ?? null, ref.sourcePath, ref.physicalLine ?? null, ref.section ?? null, ref.field ?? null, ref.reference, ref.reason, 'needs-resolution');
  db.prepare('INSERT INTO store_meta VALUES (1, ?, ?, ?, ?, ?, ?, 1, ?, ?)').run(input.projectId, receipt.storeId, receipt.generation, SQLITE_STORE_SCHEMA_VERSION, SQLITE_STORE_READER_VERSION, SQLITE_STORE_WRITER_VERSION, 'sealed-import', canonicalJson(receipt));
}
