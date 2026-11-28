import { TextDecoder } from 'node:util';
import { isBoundPrivateEvidenceManifest, isPrivateEvidenceArtifactRef, privateEvidenceBindingPaths, type PrivateEvidenceArtifactRef } from '../evidence/private-manifest';
import { assertInitProjectConfig } from '../init/model';
import { isEvidenceIndexRecord, normalizeEvidenceIndexRecord, type EvidenceListRecord } from '../services/evidence-list';
import { splitTaskBoardRowCells } from '../task/task-board';
import { projectLegacyCapsule, toDomainEvidence } from './legacy-file-reader';
import { digest, isSafeRelativePath, LEGACY_IMPORT_LIMITS, LEGACY_IMPORT_PARSER_VERSION, LegacyImportError, type LegacySourceCapture } from './legacy-import-capture';
import type { SqliteImportArtifactRef, SqliteImportCapsule, SqliteImportEvidence, SqliteImportEvidenceRelation, SqliteImportSource, SqliteLegacyImportInput, SqliteUnresolvedImportRef } from './sqlite-import-types';

type UnknownRecord = Record<string, unknown>;
interface ReferenceCandidate extends SqliteUnresolvedImportRef { sourceRecordId?: string; relationKind?: 'resolves' | 'supersedes' }

/** Build typed, compatibility-preserving observations only from captured bytes. */
export function projectLegacyImport(capture: LegacySourceCapture, projectId: string): SqliteLegacyImportInput {
  validateProjectIdentity(capture, projectId);
  const byKey = new Map(capture.sources.map((source) => [source.sourceKey, source]));
  const capsules: SqliteImportCapsule[] = [];
  const evidence: SqliteImportEvidence[] = [];
  const artifactRefs: SqliteImportArtifactRef[] = [];
  const relations: SqliteImportEvidenceRelation[] = [];
  const relationKeys = new Set<string>();
  const unresolved: SqliteUnresolvedImportRef[] = [];
  const references: ReferenceCandidate[] = [];
  const identities = new Map<string, SqliteImportEvidence[]>();
  const directories = capture.directories.filter((directory) => /^project:tasks\/T-\d{4}-[^/]+$/.test(directory));
  const directorySet = new Set(directories);
  const sourcesByCapsule = new Map<string, SqliteImportSource[]>();
  for (const source of capture.sources) {
    const capsulePath = source.owner === 'project' ? /^(tasks\/[^/]+)\/[^/]+$/.exec(source.path)?.[1] : undefined;
    if (capsulePath) {
      const existing = sourcesByCapsule.get(capsulePath) ?? [];
      existing.push(source);
      sourcesByCapsule.set(capsulePath, existing);
    }
  }
  const aliases = new Set<string>();
  const board = byKey.get('project:docs/TASK_BOARD.md');
  const boardText = board ? decode(board, unresolved) : '';
  const boardRows = parseBoardRows(boardText ?? '');
  const boardByAlias = new Map<string, typeof boardRows>();
  for (const row of boardRows) {
    const existing = boardByAlias.get(row.cells[0]) ?? [];
    existing.push(row);
    boardByAlias.set(row.cells[0], existing);
  }
  for (const directory of capture.directories.filter((value) => /^project:tasks\/T-[^/]+$/.test(value) && !directorySet.has(value))) {
    unresolved.push({ sourcePath: sourcePath(directory), reference: 'capsule directory', reason: 'CAPSULE_ALIAS_UNSUPPORTED' });
  }

  for (const directory of directories) {
    const legacyPath = directory.slice('project:'.length);
    const name = legacyPath.slice('tasks/'.length);
    const alias = name.slice(0, 6);
    if (aliases.has(alias)) throw new LegacyImportError('IMPORT_ALIAS_COLLISION', `Multiple capsule directories claim ${alias}. Resolve the alias mapping explicitly.`);
    aliases.add(alias);
    const taskId = `task:${digest(`${projectId}\0${alias}`).slice(7)}`;
    const localSources = sourcesByCapsule.get(legacyPath) ?? [];
    const files: Record<string, string> = {};
    for (const source of localSources) {
      const name = source.path.slice(legacyPath.length + 1);
      if (name.endsWith('.md') || name === 'evidence.jsonl') files[name] = decode(source, unresolved, taskId) ?? '';
    }
    for (const required of ['TASK.md', 'HANDOFF.md', 'EVIDENCE.md', 'evidence.jsonl']) {
      if (!byKey.has(`project:${legacyPath}/${required}`)) unresolved.push({ taskId, sourcePath: `${legacyPath}/${required}`, reference: required, reason: `MISSING_${required === 'evidence.jsonl' ? 'EVIDENCE_INDEX' : 'CAPSULE_DOCUMENT'}` });
    }
    const authored = Object.fromEntries(Object.keys(files).filter((name) => name.endsWith('.md') && name !== 'EVIDENCE.md').sort().map((name) => [name, files[name]]));
    const index = byKey.get(`project:${legacyPath}/evidence.jsonl`);
    const projectedEvidence: EvidenceListRecord[] = [];
    const evidenceStart = evidence.length;
    if (index) parseEvidenceSource(index, taskId, alias, legacyPath, files['evidence.jsonl'], projectedEvidence);
    const taskText = files['TASK.md'] ?? '';
    const declaredAlias = /^\|\s*ID\s*\|\s*(T-\d{4})\s*\|$/m.exec(taskText)?.[1];
    if (declaredAlias && declaredAlias !== alias) unresolved.push({ taskId, sourcePath: `${legacyPath}/TASK.md`, section: 'Identity', field: 'ID', reference: declaredAlias, reason: 'CAPSULE_ID_MISMATCH' });
    const title = taskText ? taskText.split('\n')[0].replace(/^#\s*T-\d{4}\s*/, '').trim() : name.slice(7);
    const snapshot = projectLegacyCapsule({ id: alias, title, slug: name.slice(7), dir: '' }, files, authored, projectedEvidence, { includePrivate: true });
    snapshot.identity = { id: taskId, alias, kind: 'permanent' };
    if (snapshot.lifecycle.recordedStatus === null) unresolved.push({ taskId, sourcePath: `${legacyPath}/TASK.md`, section: 'Identity', field: 'Status', reference: snapshot.lifecycle.rawStatus, reason: 'CAPSULE_LIFECYCLE_UNRESOLVED' });
    snapshot.evidence = evidence.slice(evidenceStart).flatMap((record) => record.projection ? [record.projection] : []);
    capsules.push({ taskId, alias, legacyPath, snapshot, boardRows: boardByAlias.get(alias) ?? [] });
    for (const source of localSources.filter((source) => source.kind === 'task-document')) {
      collectDocumentReferences(files[source.path.slice(legacyPath.length + 1)] ?? '', source.path, taskId, references);
    }
    assertReferenceBudget();
  }

  for (const row of boardRows) {
    if (/^T-\d{4}$/.test(row.cells[0] ?? '') && !aliases.has(row.cells[0])) {
      unresolved.push({ sourcePath: 'docs/TASK_BOARD.md', physicalLine: row.line, field: 'ID', reference: row.cells[0], reason: 'BOARD_CAPSULE_MISSING' });
    }
  }
  for (const [legacyId, records] of identities) {
    if (records.length > 1 && !legacyId.startsWith('sha256:')) {
      for (const record of records) unresolved.push({ taskId: record.taskId, sourcePath: sourcePath(record.sourceKey), physicalLine: record.physicalLine, reference: legacyId, reason: 'DUPLICATE_EVIDENCE_ID' });
    }
  }
  for (const candidate of references) {
    const matches = identities.get(candidate.reference) ?? [];
    const { sourceRecordId, relationKind, ...source } = candidate;
    if (matches.length !== 1) unresolved.push({ ...source, reason: matches.length > 1 ? 'AMBIGUOUS_EVIDENCE_REFERENCE' : 'MISSING_OR_INVALID_EVIDENCE_REFERENCE' });
    else if (sourceRecordId && relationKind) {
      const key = `${sourceRecordId}\0${matches[0].recordId}\0${relationKind}`;
      if (!relationKeys.has(key)) {
        relationKeys.add(key);
        relations.push({ sourceRecordId, targetRecordId: matches[0].recordId, kind: relationKind, rawReference: candidate.reference });
      }
    }
    assertReferenceBudget();
  }
  return { projectId, importId: `import:${digest(`${projectId}\0${capture.inventoryDigest}\0${LEGACY_IMPORT_PARSER_VERSION}`).slice(7)}`, inventoryDigest: capture.inventoryDigest, inventoryManifest: capture.inventoryManifest, parserVersion: LEGACY_IMPORT_PARSER_VERSION, importedAt: new Date().toISOString(), sources: capture.sources, capsules, evidence, artifactRefs, relations, unresolved };

  function parseEvidenceSource(source: SqliteImportSource, taskId: string, alias: string, legacyPath: string, text: string | undefined, projections: EvidenceListRecord[]): void {
    if (!text?.trim()) return;
    const start = text.length - text.trimStart().length;
    const leadingLines = (text.slice(0, start).match(/\n/g) ?? []).length;
    const physicalLines = text.split(/\r?\n/);
    text.trim().split(/\r?\n/).forEach((line, ordinal) => {
      if (evidence.length >= LEGACY_IMPORT_LIMITS.records) throw new LegacyImportError('IMPORT_LIMIT_EXCEEDED', 'Legacy import exceeds the bounded evidence row limit.');
      const parserLine = ordinal + 1;
      const physicalLine = leadingLines + parserLine;
      const rawLine = physicalLines[physicalLine - 1] ?? line;
      const recordId = `record:${digest(`${projectId}\0${source.sourceKey}\0${physicalLine}`).slice(7)}`;
      let raw: UnknownRecord | undefined;
      try { const value: unknown = JSON.parse(line); if (value !== null && typeof value === 'object' && !Array.isArray(value)) raw = value as UnknownRecord; } catch { /* Retain malformed rows below. */ }
      const parsed = raw && isEvidenceIndexRecord(raw) && raw.taskId === alias ? normalizeEvidenceIndexRecord(raw, parserLine) : null;
      const projection = parsed ? toDomainEvidence(parsed) : null;
      const legacyId = parsed?.id ?? (typeof raw?.id === 'string' ? raw.id : `raw-row:${alias}:${physicalLine}`);
      const record: SqliteImportEvidence = { recordId, taskId, legacyId, sourceKey: source.sourceKey, physicalLine, parserLine, rawJson: rawLine, projection };
      evidence.push(record);
      if (parsed) {
        projections.push(parsed);
        if (parsed.schemaVersion === 'hadara.evidence.v2' && !new RegExp(`^ev:${alias}:[a-f0-9]{24}$`).test(legacyId)) {
          unresolved.push({ taskId, sourcePath: source.path, physicalLine, reference: legacyId, reason: 'EVIDENCE_DURABLE_ID_INVALID' });
        } else {
          addIdentity(legacyId, record);
          if (projection) addIdentity(projection.fingerprint, record);
        }
      } else {
        unresolved.push({ taskId, sourcePath: source.path, physicalLine, reference: legacyId, reason: raw?.taskId && raw.taskId !== alias ? 'EVIDENCE_TASK_MISMATCH' : 'EVIDENCE_ROW_INVALID' });
      }
      if (!raw) return;
      const rawArtifacts = raw.schemaVersion === 'hadara.evidence.v1'
        ? typeof raw.evidencePath === 'string' ? [{ path: raw.evidencePath, visibility: raw.visibility }] : []
        : Array.isArray(raw.artifacts) ? raw.artifacts : [];
      for (const [index, value] of rawArtifacts.entries()) {
        const artifact = value !== null && typeof value === 'object' ? value as UnknownRecord : {};
        const imported = importArtifact(record, legacyPath, artifact, index + 1, raw.visibility === 'private');
        artifactRefs.push(imported);
        const material = projection?.artifacts[index];
        if (material) material.availability = imported.availability;
        assertReferenceBudget();
      }
      if (raw.visibility === 'private' && isPrivateEvidenceArtifactRef(raw.privateArtifact) && typeof raw.id === 'string' && raw.taskId === alias) {
        const imported = importPrivateArtifact(record, alias, raw.id, raw.privateArtifact, rawArtifacts.length + 1);
        artifactRefs.push(imported);
        projection?.artifacts.push({ reference: `${legacyId}:artifact:${imported.ordinal}`, visibility: 'private', artifactType: projection.artifactType, sha256: raw.privateArtifact.sha256, byteLength: raw.privateArtifact.byteLength, availability: imported.availability });
      } else if (raw.visibility === 'private') {
        unresolved.push({ taskId, sourcePath: source.path, physicalLine, reference: legacyId, reason: 'PRIVATE_SOURCE_LINK_UNRESOLVED' });
      }
      for (const tag of projection?.tags ?? []) {
        const match = /^(resolves|supersedes):(.+)$/.exec(tag);
        if (match) pushReference(references, { taskId, sourcePath: source.path, physicalLine, field: match[1], reference: match[2], sourceRecordId: recordId, relationKind: match[1] as 'resolves' | 'supersedes', reason: '' });
      }
      const proof = raw.closeEvidenceSnapshot;
      if (proof && typeof proof === 'object') for (const field of ['evidenceRefsUsedForReadiness', 'latestFailedOrBlockedEvidenceRefs']) {
        const values = (proof as UnknownRecord)[field];
        if (Array.isArray(values)) for (const reference of values) if (typeof reference === 'string') pushReference(references, { taskId, sourcePath: source.path, physicalLine, section: 'closeEvidenceSnapshot', field, reference, reason: '' });
      }
      assertReferenceBudget();
    });
  }

  function importArtifact(record: SqliteImportEvidence, legacyPath: string, artifact: UnknownRecord, ordinal: number, privateRecord: boolean): SqliteImportArtifactRef {
    const legacyArtifactPath = typeof artifact.path === 'string' ? artifact.path : '';
    const visibility = !privateRecord && artifact.visibility === 'public' ? 'public' : 'private';
    const expectedSha256 = typeof artifact.sha256 === 'string' && /^sha256:[a-f0-9]{64}$/.test(artifact.sha256) ? artifact.sha256 : undefined;
    const expectedByteLength = typeof artifact.byteLength === 'number' && Number.isSafeInteger(artifact.byteLength) && artifact.byteLength >= 0 ? artifact.byteLength : undefined;
    const result: SqliteImportArtifactRef = { recordId: record.recordId, ordinal, legacyPath: legacyArtifactPath, visibility, ...(expectedSha256 ? { expectedSha256 } : {}), ...(expectedByteLength !== undefined ? { expectedByteLength } : {}), availability: visibility === 'private' ? 'withheld' : 'missing' };
    const unresolvedRef = (reason: string) => unresolved.push({ taskId: record.taskId, sourcePath: sourcePath(record.sourceKey), physicalLine: record.physicalLine, field: `artifacts[${ordinal}]`, reference: legacyArtifactPath, reason });
    if ((artifact.sha256 !== undefined && expectedSha256 === undefined) || (artifact.byteLength !== undefined && expectedByteLength === undefined)) {
      result.availability = 'corrupt';
      unresolvedRef('ARTIFACT_METADATA_INVALID');
      return result;
    }
    if (!isSafeRelativePath(legacyArtifactPath)) { unresolvedRef('ARTIFACT_PATH_UNSAFE'); return result; }
    const source = byKey.get(`project:${legacyPath}/${legacyArtifactPath}`);
    if (!source) { unresolvedRef(visibility === 'private' ? 'PRIVATE_ARTIFACT_UNRESOLVED' : 'ARTIFACT_MISSING'); return result; }
    result.sourceKey = source.sourceKey;
    result.observedSha256 = source.sha256;
    result.observedByteLength = source.bytes.byteLength;
    const binding = expectedSha256 !== undefined || expectedByteLength !== undefined;
    if (binding && (source.sha256 !== expectedSha256 || source.bytes.byteLength !== expectedByteLength)) {
      result.availability = 'corrupt';
      unresolvedRef('ARTIFACT_BINDING_MISMATCH');
    } else result.availability = binding ? 'verified' : 'present-unverified';
    return result;
  }

  function importPrivateArtifact(record: SqliteImportEvidence, alias: string, evidenceId: string, reference: PrivateEvidenceArtifactRef, ordinal: number): SqliteImportArtifactRef {
    const paths = privateEvidenceBindingPaths(alias, reference.manifestId);
    const result: SqliteImportArtifactRef = { recordId: record.recordId, ordinal, legacyPath: paths.artifactPath, visibility: 'private', expectedSha256: reference.sha256, expectedByteLength: reference.byteLength, availability: 'missing' };
    const issue = (reason: string) => unresolved.push({ taskId: record.taskId, sourcePath: sourcePath(record.sourceKey), physicalLine: record.physicalLine, field: 'privateArtifact', reference: record.legacyId, reason });
    const manifest = byKey.get(`private-store:${paths.manifestPath}`);
    if (!manifest) { issue('PRIVATE_MANIFEST_MISSING'); return result; }
    let raw: unknown;
    try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(manifest.bytes)); } catch { /* Preserved as a corrupt manifest below. */ }
    if (!isBoundPrivateEvidenceManifest(raw, { taskId: alias, evidenceId, reference })) {
      result.availability = 'corrupt';
      issue('PRIVATE_MANIFEST_BINDING_INVALID');
      return result;
    }
    const artifact = byKey.get(`private-store:${paths.artifactPath}`);
    if (!artifact) { issue('PRIVATE_ARTIFACT_MISSING'); return result; }
    result.sourceKey = artifact.sourceKey;
    result.observedSha256 = artifact.sha256;
    result.observedByteLength = artifact.bytes.byteLength;
    if (artifact.sha256 !== reference.sha256 || artifact.bytes.byteLength !== reference.byteLength) {
      result.availability = 'corrupt';
      issue('PRIVATE_ARTIFACT_BINDING_MISMATCH');
    } else result.availability = 'verified';
    return result;
  }

  function addIdentity(id: string, record: SqliteImportEvidence): void {
    const existing = identities.get(id) ?? [];
    if (!existing.includes(record)) existing.push(record);
    identities.set(id, existing);
  }

  function assertReferenceBudget(): void {
    if (artifactRefs.length + unresolved.length + relations.length > LEGACY_IMPORT_LIMITS.references) throw new LegacyImportError('IMPORT_LIMIT_EXCEEDED', 'Legacy import exceeds the bounded reference limit.');
  }
}

function validateProjectIdentity(capture: LegacySourceCapture, projectId: string): void {
  if (!projectId || projectId !== projectId.trim() || projectId.length > 256 || /[\x00-\x1f\x7f]/.test(projectId)) {
    throw new LegacyImportError('IMPORT_PROJECT_ID_REQUIRED', 'Provide an explicit, nonempty project identity.');
  }
  const source = capture.sources.find((source) => source.sourceKey === 'project:.hadara/project.json');
  if (!source) return;
  try {
    const config: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(source.bytes));
    assertInitProjectConfig(config);
    if (config.projectId !== projectId) throw new LegacyImportError('IMPORT_PROJECT_ID_MISMATCH', 'The selected project identity differs from the existing Init v1 configuration.');
  } catch (error) {
    if (error instanceof LegacyImportError) throw error;
    throw new LegacyImportError('IMPORT_PROJECT_CONFIG_INVALID', 'Existing project configuration is invalid; it cannot be ignored during import.');
  }
}

function decode(source: SqliteImportSource, unresolved: SqliteUnresolvedImportRef[], taskId?: string): string | undefined {
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(source.bytes); }
  catch { unresolved.push({ ...(taskId ? { taskId } : {}), sourcePath: source.path, reference: source.sourceKey, reason: 'SOURCE_UTF8_INVALID' }); return undefined; }
}

function parseBoardRows(content: string): Array<{ headers: string[]; cells: string[]; line: number }> {
  let headers: string[] = [];
  return content.split(/\r?\n/).flatMap((line, index) => {
    const cells = splitTaskBoardRowCells(line);
    if (cells[0] === 'ID' && cells[1] === 'Title') headers = cells;
    return /^T-\d{4}$/.test(cells[0] ?? '') ? [{ headers: [...headers], cells, line: index + 1 }] : [];
  });
}

function collectDocumentReferences(content: string, sourcePath: string, taskId: string, target: ReferenceCandidate[]): void {
  let section = '';
  let header: string[] = [];
  const token = /\bev:[A-Za-z0-9_:-]*|\blegacy:T-\d{4}:\d+:[a-f0-9]+|\bsha256:[a-f0-9]{64}\b/g;
  content.split(/\r?\n/).forEach((line, index) => {
    if (/^#{1,6}\s/.test(line)) { section = line.replace(/^#+\s*/, ''); header = []; }
    const cells = splitTaskBoardRowCells(line);
    if (cells.some((cell) => /^(Evidence|Reference|Link)$/i.test(cell))) { header = cells; return; }
    cells.forEach((cell, column) => {
      if (!/^(Evidence|Reference|Link)$/i.test(header[column] ?? '')) return;
      for (const match of cell.matchAll(token)) pushReference(target, { taskId, sourcePath, physicalLine: index + 1, section, field: header[column], reference: match[0], reason: '' });
    });
  });
}

function pushReference(target: ReferenceCandidate[], value: ReferenceCandidate): void {
  if (target.length >= LEGACY_IMPORT_LIMITS.references) throw new LegacyImportError('IMPORT_LIMIT_EXCEEDED', 'Legacy import exceeds the bounded reference limit.');
  target.push(value);
}

function sourcePath(sourceKey: string): string { return sourceKey.replace(/^project:/, ''); }
