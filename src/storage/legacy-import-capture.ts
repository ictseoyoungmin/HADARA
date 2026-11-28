import crypto from 'node:crypto';
import { isUtf8 } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { resolveHadaraPaths } from '../core/paths';
import { isBoundPrivateEvidenceManifest, isPrivateEvidenceArtifactRef, privateEvidenceBindingPaths } from '../evidence/private-manifest';
import { SQLITE_STAGING_LIMITS, type SqliteImportSource } from './sqlite-import-types';

export const LEGACY_IMPORT_PARSER_VERSION = 'hadara.legacy-import.v1';
export const LEGACY_IMPORT_LIMITS = SQLITE_STAGING_LIMITS;

export class LegacyImportError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'LegacyImportError';
  }
}

export interface LegacySourceCapture {
  sources: SqliteImportSource[];
  directories: string[];
  inventoryDigest: string;
  inventoryManifest: string;
  privateRoot: string;
}

/** Captures only capsule state and its explicit provenance, never general secrets/session stores. */
export function captureLegacySources(projectRoot: string): LegacySourceCapture {
  const root = path.resolve(projectRoot);
  assertNoSymlinkComponents(root);
  if (!fs.statSync(root).isDirectory()) throw new LegacyImportError('IMPORT_ROOT_INVALID', 'The project root must be a directory.');
  const privateRoot = resolveHadaraPaths({ projectRoot: root }).portableRoot;
  const sources: SqliteImportSource[] = [];
  const sourcesByKey = new Map<string, SqliteImportSource>();
  const directories: string[] = [];
  let totalBytes = 0;
  const caseKeys = new Map<string, string>();

  function capture(owner: SqliteImportSource['owner'], base: string, relative: string, optional = false): void {
    const absolute = path.join(base, relative);
    assertNoSymlinkComponents(absolute);
    let stat: fs.Stats;
    try { stat = fs.lstatSync(absolute); }
    catch (error) {
      if (optional && isMissing(error)) return;
      throw new LegacyImportError('IMPORT_SOURCE_UNREADABLE', 'A required legacy source could not be read.');
    }
    const sourceKey = `${owner}:${portable(relative)}`;
    const folded = sourceKey.toLocaleLowerCase('en-US');
    if (caseKeys.get(folded) === sourceKey) return;
    if (caseKeys.has(folded)) throw new LegacyImportError('IMPORT_PATH_COLLISION', 'Source paths collide under case-insensitive comparison.');
    caseKeys.set(folded, sourceKey);
    if (stat.isDirectory()) {
      if (directories.length >= LEGACY_IMPORT_LIMITS.directories) throw new LegacyImportError('IMPORT_LIMIT_EXCEEDED', 'Legacy source capture exceeds the bounded directory limit.');
      directories.push(sourceKey);
      for (const entry of fs.readdirSync(absolute).sort()) capture(owner, base, path.join(relative, entry));
      return;
    }
    if (!stat.isFile()) throw new LegacyImportError('IMPORT_SOURCE_TYPE_UNSUPPORTED', 'Legacy sources must be regular files or directories.');
    if (sources.length >= LEGACY_IMPORT_LIMITS.files || stat.size > LEGACY_IMPORT_LIMITS.fileBytes || totalBytes + stat.size > LEGACY_IMPORT_LIMITS.bytes) {
      throw new LegacyImportError('IMPORT_LIMIT_EXCEEDED', 'Legacy source capture exceeds the bounded file or byte limit.');
    }
    const descriptor = fs.openSync(absolute, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    let bytes: Buffer;
    try {
      const opened = fs.fstatSync(descriptor);
      if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino || opened.size !== stat.size) {
        throw new LegacyImportError('IMPORT_SOURCE_CHANGED', 'A legacy source changed while being captured.');
      }
      // Read at most the inspected size plus one byte. A concurrently growing
      // source must not turn the capture bound into an unbounded allocation.
      const bounded = Buffer.alloc(stat.size + 1);
      let length = 0;
      while (length < bounded.length) {
        const read = fs.readSync(descriptor, bounded, length, bounded.length - length, length);
        if (read === 0) break;
        length += read;
      }
      bytes = bounded.subarray(0, length);
      const after = fs.fstatSync(descriptor);
      assertNoSymlinkComponents(absolute);
      const current = fs.lstatSync(absolute);
      if (bytes.byteLength !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs || current.ino !== stat.ino || current.dev !== stat.dev) {
        throw new LegacyImportError('IMPORT_SOURCE_CHANGED', 'A legacy source changed while being captured.');
      }
    } finally { fs.closeSync(descriptor); }
    totalBytes += bytes.byteLength;
    const source = { sourceKey, owner, path: portable(relative), kind: sourceKind(owner, portable(relative)), sha256: digest(bytes), bytes };
    sources.push(source);
    sourcesByKey.set(sourceKey, source);
  }

  capture('project', root, 'tasks');
  for (const file of ['docs/TASK_BOARD.md', '.hadara/project.json', '.hadara/documents.json', '.hadara/docs-registry.json', '.hadara/slot-registry.json']) {
    capture('project', root, file, true);
  }
  // Legacy private manifests have independent ev_* identities with no durable
  // link from evidence.jsonl. A shared portable root is not permission to sweep
  // every project that reused a T-xxxx alias. Preserve unresolved private links
  // in the projection until an explicit identity-bound source is available.
  let evidenceRows = 0;
  for (const index of sources.filter((source) => source.kind === 'evidence-index')) {
    const alias = /^tasks\/(T-\d{4})-[^/]+\/evidence\.jsonl$/.exec(index.path)?.[1];
    if (!alias || !isUtf8(index.bytes)) continue;
    for (const line of Buffer.from(index.bytes).toString('utf8').split(/\r?\n/)) {
      if (line.trim() && ++evidenceRows > LEGACY_IMPORT_LIMITS.records) throw new LegacyImportError('IMPORT_LIMIT_EXCEEDED', 'Legacy source capture exceeds the bounded evidence row limit.');
      let record: unknown;
      try { record = JSON.parse(line); } catch { continue; }
      if (!record || typeof record !== 'object') continue;
      const raw = record as Record<string, unknown>;
      if (raw.schemaVersion !== 'hadara.evidence.v2' || raw.taskId !== alias || raw.visibility !== 'private'
        || typeof raw.id !== 'string' || !new RegExp(`^ev:${alias}:[a-f0-9]{24}$`).test(raw.id)
        || !isPrivateEvidenceArtifactRef(raw.privateArtifact)) continue;
      const binding = privateEvidenceBindingPaths(alias, raw.privateArtifact.manifestId);
      capture('private-store', privateRoot, binding.manifestPath, true);
      const manifest = sourcesByKey.get(`private-store:${binding.manifestPath}`);
      if (!manifest || !isUtf8(manifest.bytes)) continue;
      let parsed: unknown;
      try { parsed = JSON.parse(Buffer.from(manifest.bytes).toString('utf8')); } catch { continue; }
      if (!isBoundPrivateEvidenceManifest(parsed, { taskId: alias, evidenceId: raw.id, reference: raw.privateArtifact })) continue;
      capture('private-store', privateRoot, binding.artifactPath, true);
    }
  }
  sources.sort((a, b) => a.sourceKey < b.sourceKey ? -1 : a.sourceKey > b.sourceKey ? 1 : 0);
  directories.sort();
  const inventoryManifest = JSON.stringify({
    schemaVersion: 'hadara.legacy-source-inventory.v1',
    parser: LEGACY_IMPORT_PARSER_VERSION,
    privateOwner: digest(path.resolve(privateRoot)),
    privateScope: 'explicit-identity-bound-references-only',
    directories,
    files: sources.map(({ sourceKey, kind, sha256, bytes }) => ({ sourceKey, kind, sha256, byteLength: bytes.byteLength }))
  });
  const inventoryDigest = digest(inventoryManifest);
  return { sources, directories, inventoryDigest, inventoryManifest, privateRoot };
}

export function resolveLegacyImportTarget(projectRoot: string, dbPath: string): string {
  if (!/^\.hadara\/store\/staging\/[A-Za-z0-9][A-Za-z0-9._-]{0,79}\.sqlite3$/.test(dbPath) || !isSafeRelativePath(dbPath)) {
    throw new LegacyImportError('IMPORT_TARGET_INVALID', 'Use .hadara/store/staging/<safe-name>.sqlite3 as the staging database path.');
  }
  const absolute = path.join(path.resolve(projectRoot), dbPath);
  assertNoSymlinkComponents(absolute);
  if (/^(?:\.hadara\/(?:project\.json|documents\.json|docs-registry\.json|slot-registry\.json))$/.test(dbPath)
    || dbPath.startsWith('.hadara/local/portable/data/private-evidence/')) {
    throw new LegacyImportError('IMPORT_TARGET_OVERLAPS_SOURCE', 'The staging database cannot overwrite a legacy source.');
  }
  return absolute;
}

export function assertNoSymlinkComponents(absolute: string): void {
  const resolved = path.resolve(absolute);
  const root = path.parse(resolved).root;
  let current = root;
  for (const part of resolved.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) throw new LegacyImportError('IMPORT_SYMLINK_REJECTED', 'Symbolic links are not followed by legacy import.');
    } catch (error) {
      if (isMissing(error)) return;
      throw error;
    }
  }
}

export function isSafeRelativePath(value: string): boolean {
  return Boolean(value) && !value.includes('\\') && !value.includes('\0') && !path.posix.isAbsolute(value)
    && !/^[A-Za-z]:/.test(value) && value.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

export function digest(value: string | Uint8Array): string {
  return `sha256:${crypto.createHash('sha256').update(value).digest('hex')}`;
}

export function portable(value: string): string { return value.split(path.sep).join('/'); }

function sourceKind(owner: SqliteImportSource['owner'], relative: string): SqliteImportSource['kind'] {
  if (owner === 'private-store') return relative.endsWith('.json') ? 'private-manifest' : 'artifact';
  if (relative === 'docs/TASK_BOARD.md') return 'board';
  if (relative.startsWith('.hadara/')) return 'configuration';
  if (/^tasks\/[^/]+\/evidence\.jsonl$/.test(relative)) return 'evidence-index';
  if (/^tasks\/[^/]+\/[^/]+\.md$/.test(relative)) return 'task-document';
  if (relative.includes('/artifacts/')) return 'artifact';
  return 'other';
}

function isMissing(error: unknown): boolean { return (error as NodeJS.ErrnoException)?.code === 'ENOENT'; }
