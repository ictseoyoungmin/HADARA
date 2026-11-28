/** S2 is a new staged store format. Populated-store upgrades require a later backup contract. */
export const SQLITE_STORE_SCHEMA_VERSION = 1;
export const SQLITE_STORE_READER_VERSION = 1;
export const SQLITE_STORE_WRITER_VERSION = 1;
export const SQLITE_STORE_APPLICATION_ID = 0x48445241;
export const SQLITE_STORE_BUSY_TIMEOUT_MS = 5000;

export const SQLITE_STAGING_SCHEMA = `
CREATE TABLE store_meta (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  project_id TEXT NOT NULL,
  store_id TEXT NOT NULL UNIQUE,
  generation TEXT NOT NULL,
  schema_version INTEGER NOT NULL CHECK (schema_version > 0),
  min_reader_version INTEGER NOT NULL CHECK (min_reader_version > 0),
  min_writer_version INTEGER NOT NULL CHECK (min_writer_version > 0),
  commit_sequence INTEGER NOT NULL CHECK (commit_sequence = 1),
  stage TEXT NOT NULL CHECK (stage = 'sealed-import'),
  receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json))
) STRICT;

CREATE TABLE import_runs (
  import_id TEXT PRIMARY KEY,
  inventory_digest TEXT NOT NULL,
  private_inventory_manifest TEXT NOT NULL CHECK (json_valid(private_inventory_manifest)),
  payload_digest TEXT NOT NULL,
  parser_version TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  provenance TEXT NOT NULL CHECK (provenance = 'imported')
) STRICT;

CREATE TABLE import_sources (
  source_key TEXT PRIMARY KEY,
  import_id TEXT NOT NULL REFERENCES import_runs(import_id),
  owner TEXT NOT NULL CHECK (owner IN ('project', 'private-store')),
  relative_path TEXT NOT NULL,
  kind TEXT NOT NULL,
  visibility TEXT NOT NULL CHECK (visibility = 'private-raw'),
  sha256 TEXT NOT NULL,
  byte_length INTEGER NOT NULL CHECK (byte_length >= 0),
  bytes BLOB NOT NULL,
  CHECK (byte_length = length(bytes)),
  UNIQUE (import_id, owner, relative_path)
) STRICT;

CREATE TABLE tasks (
  task_id TEXT PRIMARY KEY,
  current_revision INTEGER NOT NULL CHECK (current_revision > 0),
  FOREIGN KEY (task_id, current_revision) REFERENCES capsule_revisions(task_id, revision) DEFERRABLE INITIALLY DEFERRED
) STRICT;

CREATE TABLE task_aliases (
  alias TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(task_id),
  import_id TEXT NOT NULL REFERENCES import_runs(import_id),
  legacy_path TEXT NOT NULL
) STRICT;

CREATE TABLE capsule_revisions (
  task_id TEXT NOT NULL REFERENCES tasks(task_id),
  revision INTEGER NOT NULL CHECK (revision > 0),
  digest TEXT NOT NULL,
  title TEXT NOT NULL,
  lifecycle_status TEXT CHECK (lifecycle_status IN ('Draft', 'In Progress', 'Blocked', 'Done', 'Partial', 'Superseded', 'Archived')),
  raw_status TEXT NOT NULL,
  authored_json TEXT NOT NULL CHECK (json_valid(authored_json)),
  legacy_content_digest TEXT NOT NULL,
  board_rows_json TEXT NOT NULL CHECK (json_valid(board_rows_json)),
  import_id TEXT NOT NULL REFERENCES import_runs(import_id),
  PRIMARY KEY (task_id, revision)
) STRICT;

CREATE TABLE evidence_records (
  record_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(task_id),
  legacy_id TEXT NOT NULL,
  source_key TEXT NOT NULL REFERENCES import_sources(source_key),
  physical_line INTEGER NOT NULL CHECK (physical_line > 0),
  parser_line INTEGER NOT NULL CHECK (parser_line > 0),
  raw_json TEXT NOT NULL,
  projection_json TEXT CHECK (projection_json IS NULL OR json_valid(projection_json)),
  recorded_at TEXT,
  observed_at TEXT,
  recording_provenance TEXT CHECK (recording_provenance IN ('executed', 'asserted') OR recording_provenance IS NULL),
  import_id TEXT NOT NULL REFERENCES import_runs(import_id),
  UNIQUE (source_key, physical_line)
) STRICT;
CREATE INDEX evidence_task_order ON evidence_records(task_id, physical_line);
CREATE INDEX evidence_legacy_identity ON evidence_records(legacy_id);

CREATE TABLE evidence_relations (
  source_record_id TEXT NOT NULL REFERENCES evidence_records(record_id),
  target_record_id TEXT NOT NULL REFERENCES evidence_records(record_id),
  kind TEXT NOT NULL CHECK (kind IN ('resolves', 'supersedes')),
  raw_reference TEXT NOT NULL,
  PRIMARY KEY (source_record_id, target_record_id, kind, raw_reference)
) STRICT;

CREATE TABLE artifact_references (
  record_id TEXT NOT NULL REFERENCES evidence_records(record_id),
  ordinal INTEGER NOT NULL CHECK (ordinal > 0),
  source_key TEXT REFERENCES import_sources(source_key),
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'private')),
  expected_sha256 TEXT,
  expected_byte_length INTEGER CHECK (expected_byte_length >= 0),
  observed_sha256 TEXT,
  observed_byte_length INTEGER CHECK (observed_byte_length >= 0),
  availability TEXT NOT NULL CHECK (availability IN ('unchecked', 'present-unverified', 'missing', 'withheld', 'verified', 'corrupt')),
  legacy_path TEXT NOT NULL,
  CHECK (availability != 'verified' OR (source_key IS NOT NULL AND expected_sha256 IS NOT NULL AND expected_byte_length IS NOT NULL AND observed_sha256 IS NOT NULL AND observed_byte_length IS NOT NULL AND observed_sha256 = expected_sha256 AND observed_byte_length = expected_byte_length)),
  PRIMARY KEY (record_id, ordinal)
) STRICT;

CREATE TABLE unresolved_import_refs (
  reference_id INTEGER PRIMARY KEY,
  import_id TEXT NOT NULL REFERENCES import_runs(import_id),
  task_id TEXT REFERENCES tasks(task_id),
  source_path TEXT NOT NULL,
  physical_line INTEGER CHECK (physical_line > 0),
  section TEXT,
  field TEXT,
  reference TEXT NOT NULL,
  reason TEXT NOT NULL,
  resolution_state TEXT NOT NULL CHECK (resolution_state = 'needs-resolution')
) STRICT;
CREATE INDEX unresolved_task ON unresolved_import_refs(task_id);
`;

/** These are facts, not replaceable caches. No S2 operation edits or deletes them. */
export const SQLITE_STAGING_IMMUTABLE_TABLES = [
  'store_meta', 'import_runs', 'import_sources', 'tasks', 'task_aliases',
  'capsule_revisions', 'evidence_records', 'evidence_relations', 'artifact_references', 'unresolved_import_refs'
] as const;

export function immutableStagingTriggers(): string {
  return SQLITE_STAGING_IMMUTABLE_TABLES.map((table) => `
CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table}
BEGIN SELECT RAISE(ABORT, 'Staged import facts are immutable'); END;
CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table}
BEGIN SELECT RAISE(ABORT, 'Staged import facts are immutable'); END;
CREATE TRIGGER ${table}_no_insert BEFORE INSERT ON ${table}
BEGIN SELECT RAISE(ABORT, 'Staged imports are sealed'); END;`).join('\n');
}
