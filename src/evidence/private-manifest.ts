import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { writeAuditEvent } from '../core/audit';
import { writeJsonl } from '../core/fs';
import { redactSecrets } from '../core/redaction';
import { resolveHadaraPaths } from '../core/paths';
import { resolveProjectFile, WorkspaceFileError } from '../core/workspace';
import type { EvidenceRecord } from './evidence';

const PRIVATE_MANIFEST_BYTE_LIMIT = 1024 * 1024;

export interface PrivateEvidenceManifestRecord {
  schemaVersion: 'hadara.privateEvidence.v1';
  taskId: string;
  evidenceId: string;
  kind: EvidenceRecord['kind'];
  summary: string;
  result: EvidenceRecord['result'];
  storage: {
    kind: 'portable-store';
    relativePath: string;
    encrypted: false;
    hash: string;
    byteLength: number;
  };
  createdAt: string;
  retention: {
    policy: 'local-only';
    includeInContextExport: false;
  };
  encryption: {
    status: 'deferred';
    reason: string;
  };
}

/** Opaque committed reference; machine-local locators stay in the private store. */
export interface PrivateEvidenceArtifactRef {
  owner: 'portable-store';
  manifestId: string;
  sha256: string;
  byteLength: number;
}

export interface BoundPrivateEvidenceManifestRecord extends Omit<PrivateEvidenceManifestRecord, 'schemaVersion'> {
  schemaVersion: 'hadara.privateEvidence.v2';
  manifestId: string;
}

export class PrivateEvidenceStorageError extends Error {
  constructor(readonly code: 'PRIVATE_EVIDENCE_BINDING_INVALID' | 'PRIVATE_EVIDENCE_STORAGE_UNSAFE' | 'PRIVATE_EVIDENCE_STORAGE_INVALID' | 'PRIVATE_EVIDENCE_STORAGE_FAILED' | 'PRIVATE_EVIDENCE_STORAGE_UNAVAILABLE' | 'PRIVATE_EVIDENCE_STORAGE_CORRUPT', message: string) {
    super(message);
    this.name = 'PrivateEvidenceStorageError';
  }
}

export interface PrivateEvidenceManifestInput {
  projectRoot: string;
  taskId: string;
  evidenceId: string;
  kind: EvidenceRecord['kind'];
  summary: string;
  result: EvidenceRecord['result'];
  sourcePath?: string;
  time: string;
}

export function writePrivateEvidenceManifest(input: PrivateEvidenceManifestInput): BoundPrivateEvidenceManifestRecord | null {
  const source = readPrivateEvidenceSource(input.projectRoot, input.sourcePath);
  if (!source) return null;
  try {
    return prepareBoundPrivateEvidenceManifest(input, source);
  } catch (error) {
    if (error instanceof PrivateEvidenceStorageError) throw error;
    throw new PrivateEvidenceStorageError('PRIVATE_EVIDENCE_STORAGE_FAILED', 'Private evidence preparation failed before canonical recording; unreferenced prepared objects may remain.');
  }
}

function prepareBoundPrivateEvidenceManifest(input: PrivateEvidenceManifestInput, source: Buffer): BoundPrivateEvidenceManifestRecord {
  const paths = resolveHadaraPaths({ projectRoot: input.projectRoot });
  if (!/^T-\d{4}$/.test(input.taskId) || !new RegExp(`^ev:${input.taskId}:[a-f0-9]{24}$`).test(input.evidenceId)) {
    throw new PrivateEvidenceStorageError('PRIVATE_EVIDENCE_BINDING_INVALID', 'Private evidence must bind the canonical evidence identity.');
  }
  const manifestId = `pev_${crypto.randomBytes(16).toString('hex')}`;
  const bindingPaths = privateEvidenceBindingPaths(input.taskId, manifestId);
  const privateDir = path.join(paths.dataRoot, 'private-evidence', input.taskId);
  assertPrivateStoragePath(privateDir);
  fs.mkdirSync(privateDir, { recursive: true, mode: 0o700 });
  assertPrivateStoragePath(privateDir);

  const artifactPath = path.join(paths.portableRoot, bindingPaths.artifactPath);
  writeCompletePrivateFile(artifactPath, source);

  const manifest: BoundPrivateEvidenceManifestRecord = {
    schemaVersion: 'hadara.privateEvidence.v2',
    taskId: input.taskId,
    evidenceId: input.evidenceId,
    manifestId,
    kind: input.kind,
    summary: redactSecrets(input.summary),
    result: input.result,
    storage: {
      kind: 'portable-store',
      relativePath: bindingPaths.artifactPath,
      encrypted: false,
      hash: `sha256:${crypto.createHash('sha256').update(source).digest('hex')}`,
      byteLength: source.byteLength
    },
    createdAt: input.time,
    retention: {
      policy: 'local-only',
      includeInContextExport: false
    },
    encryption: {
      status: 'deferred',
      reason: 'Private evidence encryption is deferred; content remains in the private portable store and is excluded from committed project context.'
    }
  };

  const manifestPath = path.join(paths.portableRoot, bindingPaths.manifestPath);
  const manifestText = `${JSON.stringify(manifest)}\n`;
  if (Buffer.byteLength(manifestText) > PRIVATE_MANIFEST_BYTE_LIMIT) {
    throw new PrivateEvidenceStorageError('PRIVATE_EVIDENCE_STORAGE_INVALID', 'Private evidence manifest exceeds the supported metadata size.');
  }
  writeCompletePrivateFile(manifestPath, manifestText);
  const reference = privateEvidenceArtifactRef(manifest);
  const writtenSource = fs.readFileSync(artifactPath);
  const writtenManifest: unknown = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (!isBoundPrivateEvidenceManifest(writtenManifest, { taskId: input.taskId, evidenceId: input.evidenceId, reference })
    || writtenSource.byteLength !== reference.byteLength || hash(writtenSource) !== reference.sha256) {
    throw new PrivateEvidenceStorageError('PRIVATE_EVIDENCE_STORAGE_INVALID', 'Private evidence preparation failed its identity or byte verification.');
  }

  // The v1 append-only listing remains compatible. Only the immutable v2
  // manifest named by a canonical record grants authority to import bytes.
  const { manifestId: _manifestId, ...legacyListing } = manifest;
  const indexPath = path.join(privateDir, 'manifest.jsonl');
  assertPrivateStoragePath(indexPath);
  writeJsonl(indexPath, { ...legacyListing, schemaVersion: 'hadara.privateEvidence.v1', evidenceId: manifestId });
  assertPrivateStoragePath(paths.auditDir);
  writeAuditEvent(paths.auditDir, {
    actor: 'system',
    task_id: input.taskId,
    event_type: 'evidence.private_manifest.created',
    risk: 'medium',
    summary: `Private evidence manifest created for ${input.taskId}`,
    payload: {
      evidenceId: input.evidenceId,
      manifestId,
      kind: input.kind,
      result: input.result,
      hash: manifest.storage.hash,
      byteLength: manifest.storage.byteLength,
      includeInContextExport: false,
      encrypted: false
    }
  });

  return manifest;
}

export function privateEvidenceArtifactRef(manifest: BoundPrivateEvidenceManifestRecord): PrivateEvidenceArtifactRef {
  return { owner: 'portable-store', manifestId: manifest.manifestId, sha256: manifest.storage.hash, byteLength: manifest.storage.byteLength };
}

export function isPrivateEvidenceArtifactRef(value: unknown): value is PrivateEvidenceArtifactRef {
  if (!isObject(value)) return false;
  return Object.keys(value).every((key) => ['owner', 'manifestId', 'sha256', 'byteLength'].includes(key))
    && value.owner === 'portable-store' && typeof value.manifestId === 'string' && /^pev_[a-f0-9]{32}$/.test(value.manifestId)
    && typeof value.sha256 === 'string' && /^sha256:[a-f0-9]{64}$/.test(value.sha256)
    && typeof value.byteLength === 'number' && Number.isSafeInteger(value.byteLength) && value.byteLength >= 0;
}

export function privateEvidenceBindingPaths(taskId: string, manifestId: string): { manifestPath: string; artifactPath: string } {
  if (!/^T-\d{4}$/.test(taskId) || !/^pev_[a-f0-9]{32}$/.test(manifestId)) {
    throw new PrivateEvidenceStorageError('PRIVATE_EVIDENCE_BINDING_INVALID', 'Private evidence binding identifiers are invalid.');
  }
  const base = `data/private-evidence/${taskId}/${manifestId}`;
  return { manifestPath: `${base}.json`, artifactPath: `${base}.bin` };
}

export function isBoundPrivateEvidenceManifest(value: unknown, expected: {
  taskId: string;
  evidenceId: string;
  reference: PrivateEvidenceArtifactRef;
}): value is BoundPrivateEvidenceManifestRecord {
  if (!isObject(value) || !isPrivateEvidenceArtifactRef(expected.reference) || !/^T-\d{4}$/.test(expected.taskId)) return false;
  const paths = privateEvidenceBindingPaths(expected.taskId, expected.reference.manifestId);
  const storage = value.storage;
  return value.schemaVersion === 'hadara.privateEvidence.v2' && value.manifestId === expected.reference.manifestId
    && value.taskId === expected.taskId && value.evidenceId === expected.evidenceId
    && new RegExp(`^ev:${expected.taskId}:[a-f0-9]{24}$`).test(expected.evidenceId)
    && typeof value.kind === 'string' && ['test-log', 'command-log', 'diff-summary', 'screenshot', 'note'].includes(value.kind)
    && typeof value.summary === 'string' && typeof value.result === 'string' && ['passed', 'failed', 'blocked', 'unknown'].includes(value.result)
    && typeof value.createdAt === 'string' && value.createdAt.length > 0
    && isObject(storage) && storage.kind === 'portable-store' && storage.relativePath === paths.artifactPath && storage.encrypted === false
    && storage.hash === expected.reference.sha256 && storage.byteLength === expected.reference.byteLength
    && isObject(value.retention) && value.retention.policy === 'local-only' && value.retention.includeInContextExport === false
    && isObject(value.encryption) && value.encryption.status === 'deferred' && typeof value.encryption.reason === 'string';
}

export function privateEvidenceSourceMatches(projectRoot: string, sourcePath: string, reference: PrivateEvidenceArtifactRef): boolean {
  const bytes = readPrivateEvidenceSource(projectRoot, sourcePath);
  return bytes !== null && bytes.byteLength === reference.byteLength && hash(bytes) === reference.sha256;
}

/** Retry verifies retained bytes; it never repairs or reattaches an immutable record. */
export function verifyBoundPrivateEvidenceArtifact(projectRoot: string, taskId: string, evidenceId: string, reference: PrivateEvidenceArtifactRef): void {
  if (!isPrivateEvidenceArtifactRef(reference)) throw new PrivateEvidenceStorageError('PRIVATE_EVIDENCE_BINDING_INVALID', 'Private evidence binding is invalid.');
  const paths = resolveHadaraPaths({ projectRoot });
  const relative = privateEvidenceBindingPaths(taskId, reference.manifestId);
  const manifestPath = path.join(paths.portableRoot, relative.manifestPath);
  const artifactPath = path.join(paths.portableRoot, relative.artifactPath);
  try {
    assertPrivateStoragePath(manifestPath);
    assertPrivateStoragePath(artifactPath);
    const manifestDescriptor = fs.openSync(manifestPath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    let manifest: unknown;
    try {
      const stat = fs.fstatSync(manifestDescriptor);
      if (!stat.isFile() || stat.size > PRIVATE_MANIFEST_BYTE_LIMIT) throw corruptPrivateArtifact();
      const bytes = Buffer.alloc(stat.size + 1);
      let read = 0;
      while (read < bytes.length) {
        const count = fs.readSync(manifestDescriptor, bytes, read, bytes.length - read, read);
        if (count === 0) break;
        read += count;
      }
      if (read !== stat.size) throw corruptPrivateArtifact();
      try { manifest = JSON.parse(bytes.subarray(0, read).toString('utf8')); }
      catch { throw corruptPrivateArtifact(); }
    } finally { fs.closeSync(manifestDescriptor); }
    if (!isBoundPrivateEvidenceManifest(manifest, { taskId, evidenceId, reference })) throw corruptPrivateArtifact();

    const artifactDescriptor = fs.openSync(artifactPath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    try {
      const before = fs.fstatSync(artifactDescriptor);
      if (!before.isFile() || before.size !== reference.byteLength) throw corruptPrivateArtifact();
      const digest = crypto.createHash('sha256');
      const chunk = Buffer.alloc(64 * 1024);
      let offset = 0;
      while (offset < reference.byteLength) {
        const count = fs.readSync(artifactDescriptor, chunk, 0, Math.min(chunk.length, reference.byteLength - offset), offset);
        if (count === 0) throw corruptPrivateArtifact();
        digest.update(chunk.subarray(0, count));
        offset += count;
      }
      const after = fs.fstatSync(artifactDescriptor);
      if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs
        || `sha256:${digest.digest('hex')}` !== reference.sha256) throw corruptPrivateArtifact();
    } finally { fs.closeSync(artifactDescriptor); }
  } catch (error) {
    if (error instanceof PrivateEvidenceStorageError) throw error;
    throw new PrivateEvidenceStorageError('PRIVATE_EVIDENCE_STORAGE_UNAVAILABLE', 'The bound private artifact is unavailable; retry cannot repair or replace recorded evidence.');
  }
}

function corruptPrivateArtifact(): PrivateEvidenceStorageError {
  return new PrivateEvidenceStorageError('PRIVATE_EVIDENCE_STORAGE_CORRUPT', 'The bound private artifact or manifest failed verification; retry cannot repair or replace recorded evidence.');
}

export function listPrivateEvidenceManifests(projectRoot: string, taskId: string): PrivateEvidenceManifestRecord[] {
  const paths = resolveHadaraPaths({ projectRoot });
  const manifestPath = path.join(paths.dataRoot, 'private-evidence', taskId, 'manifest.jsonl');
  if (!fs.existsSync(manifestPath)) return [];
  return fs
    .readFileSync(manifestPath, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as PrivateEvidenceManifestRecord);
}

function readPrivateEvidenceSource(projectRoot: string, sourcePath?: string): Buffer | null {
  if (!sourcePath) return null;
  try {
    const sourceFile = resolveProjectFile(projectRoot, sourcePath);
    return fs.readFileSync(sourceFile.absolutePath);
  } catch (error) {
    if (error instanceof WorkspaceFileError) return null;
    return null;
  }
}

function writeCompletePrivateFile(filePath: string, content: string | Uint8Array): void {
  assertPrivateStoragePath(filePath);
  const descriptor = fs.openSync(filePath, 'wx', 0o600);
  try {
    fs.writeFileSync(descriptor, content);
    fs.fsyncSync(descriptor);
  } finally { fs.closeSync(descriptor); }
}

function assertPrivateStoragePath(value: string): void {
  const absolute = path.resolve(value);
  let current = path.parse(absolute).root;
  for (const segment of absolute.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) throw new PrivateEvidenceStorageError('PRIVATE_EVIDENCE_STORAGE_UNSAFE', 'Private evidence storage must not traverse symbolic links.');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
  }
}

function hash(bytes: Uint8Array): string {
  return `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
