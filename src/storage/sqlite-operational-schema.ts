import { SQLITE_STORE_APPLICATION_ID } from './sqlite-schema';
import { OPERATIONAL_HISTORY_SCHEMA, OPERATIONAL_HISTORY_TABLES } from './sqlite-operational-history';

export { SQLITE_STORE_APPLICATION_ID };

/** A distinct new-store schema, never an in-place conversion of sealed S2 imports. */
export const OPERATIONAL_SQLITE_SCHEMA_V2 = `
CREATE TABLE store_meta (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  project_id TEXT NOT NULL, store_id TEXT NOT NULL UNIQUE, generation TEXT NOT NULL,
  schema_version INTEGER NOT NULL CHECK (schema_version = 2),
  min_reader_version INTEGER NOT NULL CHECK (min_reader_version >= 2),
  min_writer_version INTEGER NOT NULL CHECK (min_writer_version >= 2),
  mode TEXT NOT NULL CHECK (mode = 'development-only'),
  created_at TEXT NOT NULL,
  commit_sequence INTEGER NOT NULL CHECK (commit_sequence >= 0),
  next_alias INTEGER NOT NULL CHECK (next_alias > 0)
) STRICT;
CREATE TABLE tasks (
  task_id TEXT PRIMARY KEY,
  current_revision INTEGER NOT NULL CHECK (current_revision > 0),
  state_version INTEGER NOT NULL CHECK (state_version > 0),
  evidence_frontier INTEGER NOT NULL CHECK (evidence_frontier >= 0),
  FOREIGN KEY (task_id, current_revision) REFERENCES capsule_revisions(task_id, revision) DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE TABLE task_aliases (
  alias TEXT PRIMARY KEY,
  task_id TEXT NOT NULL UNIQUE REFERENCES tasks(task_id)
) STRICT;
CREATE TABLE capsule_revisions (
  task_id TEXT NOT NULL REFERENCES tasks(task_id),
  revision INTEGER NOT NULL CHECK (revision > 0),
  digest TEXT NOT NULL, title TEXT NOT NULL,
  lifecycle TEXT NOT NULL CHECK (lifecycle IN ('Draft', 'In Progress', 'Blocked', 'Done', 'Partial', 'Superseded', 'Archived')),
  content_json TEXT NOT NULL CHECK (json_valid(content_json)),
  recorded_at TEXT NOT NULL,
  operation_id TEXT NOT NULL REFERENCES operations(operation_id) DEFERRABLE INITIALLY DEFERRED,
  PRIMARY KEY (task_id, revision)
) STRICT;
CREATE TABLE evidence_objects (
  sha256 TEXT PRIMARY KEY, byte_length INTEGER NOT NULL CHECK (byte_length >= 0 AND byte_length <= 1048576),
  bytes BLOB NOT NULL, storage_kind TEXT NOT NULL CHECK (storage_kind = 'inline-utf8'),
  CHECK (byte_length = length(bytes))
) STRICT;
CREATE TABLE evidence_records (
  sequence INTEGER PRIMARY KEY CHECK (sequence > 0),
  evidence_id TEXT NOT NULL UNIQUE,
  task_id TEXT NOT NULL REFERENCES tasks(task_id),
  payload_digest TEXT NOT NULL,
  record_json TEXT NOT NULL CHECK (json_valid(record_json)),
  operation_id TEXT NOT NULL REFERENCES operations(operation_id) DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE INDEX evidence_task_sequence ON evidence_records(task_id, sequence);
CREATE TABLE evidence_objects_refs (
  evidence_id TEXT NOT NULL REFERENCES evidence_records(evidence_id),
  ordinal INTEGER NOT NULL CHECK (ordinal > 0),
  sha256 TEXT NOT NULL REFERENCES evidence_objects(sha256),
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'private')),
  artifact_type TEXT NOT NULL CHECK (artifact_type IN ('test-log', 'command-log', 'diff-summary', 'screenshot', 'note', 'unknown')),
  PRIMARY KEY (evidence_id, ordinal)
) STRICT;
CREATE TABLE evidence_relations (
  source_id TEXT NOT NULL REFERENCES evidence_records(evidence_id),
  target_id TEXT NOT NULL REFERENCES evidence_records(evidence_id),
  kind TEXT NOT NULL CHECK (kind IN ('resolves', 'supersedes')),
  CHECK (source_id != target_id),
  PRIMARY KEY (source_id, target_id, kind)
) STRICT;
CREATE TABLE validation_intents (
  attempt_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  check_id TEXT NOT NULL, check_label TEXT NOT NULL, definition_digest TEXT NOT NULL, argv_hash TEXT NOT NULL,
  timeout_ms INTEGER NOT NULL CHECK (timeout_ms > 0),
  source_policy TEXT NOT NULL CHECK (source_policy = 'hadara.validation.git-inputs.v2'),
  started_at TEXT NOT NULL, actor_id TEXT NOT NULL, workspace_id TEXT NOT NULL,
  operation_id TEXT NOT NULL UNIQUE REFERENCES operations(operation_id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (task_id, revision) REFERENCES capsule_revisions(task_id, revision)
) STRICT;
CREATE INDEX validation_task ON validation_intents(task_id);
CREATE TABLE validation_results (
  attempt_id TEXT PRIMARY KEY REFERENCES validation_intents(attempt_id),
  evidence_id TEXT NOT NULL UNIQUE REFERENCES evidence_records(evidence_id),
  operation_id TEXT NOT NULL UNIQUE REFERENCES operations(operation_id) DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE TABLE validation_interruptions (
  attempt_id TEXT PRIMARY KEY REFERENCES validation_intents(attempt_id),
  evidence_id TEXT NOT NULL UNIQUE REFERENCES evidence_records(evidence_id),
  operation_id TEXT NOT NULL UNIQUE REFERENCES operations(operation_id) DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE TABLE close_proofs (
  proof_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  final_revision INTEGER NOT NULL,
  basis_digest TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  evaluation_digest TEXT NOT NULL,
  evaluation_json TEXT NOT NULL CHECK (json_valid(evaluation_json)),
  operation_id TEXT NOT NULL UNIQUE REFERENCES operations(operation_id) DEFERRABLE INITIALLY DEFERRED,
  UNIQUE (task_id, final_revision),
  FOREIGN KEY (task_id, final_revision) REFERENCES capsule_revisions(task_id, revision)
) STRICT;
CREATE TABLE operations (
  request_key TEXT PRIMARY KEY,
  operation_id TEXT NOT NULL UNIQUE,
  request_digest TEXT NOT NULL,
  actor_id TEXT NOT NULL, workspace_id TEXT NOT NULL, run_id TEXT,
  generation TEXT NOT NULL,
  commit_sequence INTEGER NOT NULL UNIQUE CHECK (commit_sequence > 0),
  receipt_digest TEXT NOT NULL,
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json))
) STRICT;
CREATE TABLE audit_events (
  sequence INTEGER PRIMARY KEY,
  operation_id TEXT NOT NULL UNIQUE REFERENCES operations(operation_id),
  task_id TEXT NOT NULL REFERENCES tasks(task_id),
  kind TEXT NOT NULL, actor_id TEXT NOT NULL, workspace_id TEXT NOT NULL,
  request_digest TEXT NOT NULL, recorded_at TEXT NOT NULL
) STRICT;
`;

export const OPERATIONAL_IMMUTABLE_TABLES = [
  'task_aliases', 'capsule_revisions', 'evidence_objects', 'evidence_records', 'evidence_objects_refs',
  'evidence_relations', 'validation_intents', 'validation_results', 'validation_interruptions',
  'close_proofs', 'operations', 'audit_events'
] as const;

/** Destination observations have their own namespace; they never consume origin domain sequences. */
export const OPERATIONAL_TRANSFER_IMPORTS_SCHEMA = `
CREATE TABLE transfer_imports (
  request_key TEXT PRIMARY KEY,
  import_id TEXT NOT NULL UNIQUE,
  destination_generation TEXT NOT NULL,
  bundle_digest TEXT NOT NULL,
  request_digest TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  receipt_digest TEXT NOT NULL,
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json))
) STRICT;
`;

export const OPERATIONAL_STORE_META_SCHEMA_V3 = OPERATIONAL_SQLITE_SCHEMA_V2.slice(0, OPERATIONAL_SQLITE_SCHEMA_V2.indexOf('CREATE TABLE tasks'))
  .replace('schema_version = 2', 'schema_version = 3').replace('min_reader_version >= 2', 'min_reader_version >= 3').replace('min_writer_version >= 2', 'min_writer_version >= 3');

export const OPERATIONAL_SQLITE_SCHEMA = OPERATIONAL_STORE_META_SCHEMA_V3
  + OPERATIONAL_SQLITE_SCHEMA_V2.slice(OPERATIONAL_SQLITE_SCHEMA_V2.indexOf('CREATE TABLE tasks')) + OPERATIONAL_TRANSFER_IMPORTS_SCHEMA;

export const OPERATIONAL_SQLITE_SCHEMA_V4 = OPERATIONAL_SQLITE_SCHEMA.replace('schema_version = 3', 'schema_version = 4')
  .replace('min_reader_version >= 3', 'min_reader_version >= 4').replace('min_writer_version >= 3', 'min_writer_version >= 4') + OPERATIONAL_HISTORY_SCHEMA;

export function operationalSchema(version: 2 | 3 | 4): string {
  return version === 2 ? OPERATIONAL_SQLITE_SCHEMA_V2 : version === 3 ? OPERATIONAL_SQLITE_SCHEMA : OPERATIONAL_SQLITE_SCHEMA_V4;
}

export function operationalImmutableTriggers(version: 2 | 3 | 4 = 3): string {
  const tables: readonly string[] = [...OPERATIONAL_IMMUTABLE_TABLES, ...(version >= 3 ? ['transfer_imports'] : []), ...(version >= 4 ? OPERATIONAL_HISTORY_TABLES : [])];
  return tables.map((table) => `
CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table}
BEGIN SELECT RAISE(ABORT, 'Operational facts are immutable'); END;
CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table}
BEGIN SELECT RAISE(ABORT, 'Operational facts are immutable'); END;`).join('\n') + `
CREATE TRIGGER tasks_no_delete BEFORE DELETE ON tasks BEGIN SELECT RAISE(ABORT, 'Task identity is permanent'); END;
CREATE TRIGGER tasks_identity_no_update BEFORE UPDATE OF task_id ON tasks BEGIN SELECT RAISE(ABORT, 'Task identity is permanent'); END;
CREATE TRIGGER store_identity_no_update BEFORE UPDATE OF project_id, store_id, generation, schema_version, min_reader_version, min_writer_version, mode, created_at ON store_meta
BEGIN SELECT RAISE(ABORT, 'Store identity and compatibility are immutable'); END;
CREATE TRIGGER store_meta_no_delete BEFORE DELETE ON store_meta BEGIN SELECT RAISE(ABORT, 'Store identity is permanent'); END;`;
}
