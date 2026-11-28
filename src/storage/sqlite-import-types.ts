import type { CapsuleEvidence, CapsuleSnapshot, CapsuleSummary, PersistedCapsuleContentRevision } from './capsule-domain';

export const SQLITE_STAGING_LIMITS = { files: 100_000, bytes: 256 * 1024 * 1024, fileBytes: 32 * 1024 * 1024, records: 100_000, references: 1_000_000, directories: 100_000 } as const;

/** Raw bytes are retained privately. Public inspection never returns these rows. */
export interface SqliteImportSource {
  sourceKey: string;
  owner: 'project' | 'private-store';
  path: string;
  kind: 'task-document' | 'evidence-index' | 'artifact' | 'board' | 'configuration' | 'private-manifest' | 'other';
  sha256: string;
  bytes: Uint8Array;
}

export interface SqliteImportCapsule {
  taskId: string;
  alias: string;
  legacyPath: string;
  snapshot: CapsuleSnapshot;
  boardRows?: Array<{ headers: string[]; cells: string[]; line: number }>;
}

export interface SqliteImportEvidence {
  recordId: string;
  taskId: string;
  legacyId: string;
  sourceKey: string;
  physicalLine: number;
  parserLine: number;
  rawJson: string;
  /** Null retains an unparseable row without manufacturing evidence. */
  projection: CapsuleEvidence | null;
}

export interface SqliteImportArtifactRef {
  recordId: string;
  ordinal: number;
  sourceKey?: string;
  visibility: 'public' | 'private';
  expectedSha256?: string;
  expectedByteLength?: number;
  observedSha256?: string;
  observedByteLength?: number;
  availability: CapsuleEvidence['artifacts'][number]['availability'];
  /** Private provenance only; never part of the path-free public snapshot. */
  legacyPath: string;
}

export interface SqliteUnresolvedImportRef {
  taskId?: string;
  sourcePath: string;
  physicalLine?: number;
  section?: string;
  field?: string;
  reference: string;
  reason: string;
}

export interface SqliteImportEvidenceRelation {
  sourceRecordId: string;
  targetRecordId: string;
  kind: 'resolves' | 'supersedes';
  rawReference: string;
}

export interface SqliteLegacyImportInput {
  projectId: string;
  importId: string;
  inventoryDigest: string;
  inventoryManifest: string;
  parserVersion: string;
  importedAt: string;
  sources: SqliteImportSource[];
  capsules: SqliteImportCapsule[];
  evidence: SqliteImportEvidence[];
  relations?: SqliteImportEvidenceRelation[];
  artifactRefs: SqliteImportArtifactRef[];
  unresolved: SqliteUnresolvedImportRef[];
}

export interface SqliteImportCounts {
  tasks: number;
  revisions: number;
  evidence: number;
  evidenceRelations: number;
  sources: number;
  sourceBytes: number;
  artifactReferences: number;
  unresolvedReferences: number;
}

export interface SqliteImportReceipt {
  schemaVersion: 'hadara.store.import-receipt.v1';
  projectId: string;
  storeId: string;
  generation: string;
  importId: string;
  inventoryDigest: string;
  payloadDigest: string;
  parserVersion: string;
  importedAt: string;
  counts: SqliteImportCounts;
}

export interface SqliteRuntimeObservation {
  driver: 'node:sqlite';
  nodeVersion: string;
  sqliteVersion: string;
  platform: string;
  foreignKeys: true;
  journalMode: 'delete';
  queryOnly: true;
  busyTimeoutMs: number;
}

export interface SqliteTaskInspection extends CapsuleSummary {
  contentRevision: PersistedCapsuleContentRevision;
  evidenceCount: number;
  unresolvedReferenceCount: number;
  migrationState: 'staged' | 'needs-resolution';
}

export interface SqliteStoreInspection {
  stage: 'sealed-import';
  authority: 'inactive';
  schemaVersion: number;
  minReaderVersion: number;
  minWriterVersion: number;
  commitSequence: number;
  receipt: SqliteImportReceipt;
  runtime: SqliteRuntimeObservation;
  counts: SqliteImportCounts;
  artifactAvailability: {
    public: number;
    private: number;
    verified: number;
    presentUnverified: number;
    missing: number;
    corrupt: number;
    unchecked: number;
    withheld: number;
  };
  historicalProof: 'not-reverified';
  tasks: SqliteTaskInspection[];
  taskCount: number;
  truncated: boolean;
}
