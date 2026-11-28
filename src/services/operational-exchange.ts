import fs from 'node:fs';
import path from 'node:path';
import { TextDecoder } from 'node:util';
import { redactSecrets } from '../core/redaction';
import { VALIDATION_OPERATIONAL_SOURCE_POLICY, type ValidationSubjectSnapshot } from '../evidence/validation-attempt';
import { assertNoSymlinkComponents } from '../storage/legacy-import-capture';
import { canonicalOperationalJson, OperationalDomainError, operationalDigest } from '../storage/operational-domain';
import { operationalImportRequestKey, validateOperationalImportRow, type OperationalImportReceipt } from '../storage/operational-transfer-receipt';
import { importOperationalTransfer, OperationalImportCommitError, readOperationalTransfer, selectOperationalTransfer } from '../storage/sqlite-operational-exchange';
import { OperationalStoreError } from '../storage/sqlite-operational-runtime';
import { OPERATIONAL_TRANSFER_COLUMNS, OPERATIONAL_TRANSFER_LIMITS, transferCapsuleSnapshot, transferHistoricalCapsuleSnapshot, transferTaskReferences, validateOperationalTransferData,
  type OperationalTransferSnapshot, type OperationalTransferTable, type OperationalTransferTables, type OperationalTransferObject } from '../storage/sqlite-operational-transfer';
import type { HistoricalCapsuleSnapshot, OperationalCapsuleSnapshot, OperationalMutationContext, OperationalStoreIdentity } from '../storage/sqlite-operational-types';
import { identityText } from '../storage/sqlite-operational-validation';
import { sha256, SqliteStoreError, syncOperationalDirectory } from '../storage/sqlite-runtime';
import { assertPrivateOperationalPathIgnored } from './operational-private-path';
import { publicHistoricalSnapshot, publicOperationalSnapshot } from './operational-read-model';
import { observeOperationalRecovery, type OperationalRecoveryObservation } from './operational-recovery-policy';
import { assertOperationalMutationContext, assertOperationalProjectIdentity, OperationalInputError, readOperationalRequest } from './operational-store-input';
import { operationalStoreAuthority, resolveSelectedOperationalStore } from './operational-store-selection';
import { captureValidationSubject } from './validation-subject';

export interface OperationalBundleManifest {
  schemaVersion: 'hadara.store.exchange.v1';
  format: 'directory';
  bundleDigest: string;
  origin: OperationalStoreIdentity;
  scope: 'explicit-tasks';
  tasks: Array<{ taskId: string; alias: string; revision: number; revisionDigest: string; evidenceFrontier: number }>;
  visibility: 'public' | 'including-private';
  completeness: 'report-only' | 'restorable';
  records: { path: 'records.jsonl'; sha256: string; byteLength: number; count: number; kind: 'public-projection' | 'operational-rows' };
  objects: Array<{ path: string; sha256: string; byteLength: number }>;
  omissions: Array<{ kind: 'private-records' | 'private-objects' | 'redacted-objects' | 'authored-history' | 'execution-ledger' | 'destination-import-observations' | 'legacy-raw-history'; count: number }>;
  frontier: { commitSequence: number; nextAlias: number };
  sourceLogicalDigest: string;
}
export interface OperationalImportRequest {
  schemaVersion: 'hadara.store.import.request.v1';
  context: OperationalMutationContext;
  bundlePath: string;
  expectedBundleDigest: string;
  expectedCommitSequence: number;
}
export interface OperationalExchangeReport {
  schemaVersion: 'hadara.store.exchange.report.v1';
  command: 'store.bundle' | 'store.bundle-inspect' | 'store.import' | 'store.verify-bundle';
  ok: boolean;
  authority: 'development-only' | 'project';
  activationChanged: false;
  domainWrites: boolean;
  readEffects: 'none' | 'sqlite-wal-coordination';
  bundlePath: string;
  dbPath?: string;
  manifest?: OperationalBundleManifest;
  complete?: boolean;
  created?: boolean;
  directorySync?: 'synced' | 'not-supported' | 'failed';
  receipt?: OperationalImportReceipt;
  replayed?: boolean;
  recovery?: OperationalRecoveryObservation[];
  verification?: { bundleDigest: string; taskId: string; revision: number; revisionDigest: string; proofId: string; evidenceFrontier: number;
    basisDigest: string; evidenceDigest: string; qualifyingEvidenceIds: string[]; source: ValidationSubjectSnapshot;
    verifier: { id: 'hadara.operational-close'; version: 1 }; storeSchemaVersion: 2 | 3 | 4; applicability: 'current' | 'stale' | 'unverifiable' | 'not-evaluated' };
  issues: Array<{ severity: 'error' | 'warning'; code: string; message: string }>;
}

const tables = Object.keys(OPERATIONAL_TRANSFER_COLUMNS) as OperationalTransferTable[];
const manifestLimit = 4 * 1024 * 1024;
const jsonLine = (value: unknown) => canonicalOperationalJson(value) + '\n';
const isHash = (value: unknown): value is string => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);
const natural = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value: Record<string, unknown>, fields: string[]) => Object.keys(value).sort().join(',') === fields.sort().join(',');

export function exportOperationalBundleReport(projectRoot: string, options: { dbPath: string; projectId: string; taskIds: string[]; output: string; includePrivate?: boolean }): OperationalExchangeReport {
  const report = base('store.bundle', options.output); report.dbPath = options.dbPath;
  report.authority = operationalStoreAuthority(options.dbPath);
  try {
    const privateScope = options.includePrivate === true;
    const target = resolveBundlePath(projectRoot, options.output, privateScope ? 'including-private' : 'public');
    const selected = resolveSelectedOperationalStore(projectRoot, options.dbPath, { expectedProjectId: options.projectId, readOnly: true });
    report.readEffects = 'sqlite-wal-coordination';
    const full = readOperationalTransfer(selected.dbPath, selected.options);
    const publicHistory = !privateScope && options.taskIds.some((selector) => full.tables.legacy_capsules.some((row) => row.task_id === selector || row.alias === selector));
    let selectedIds: Set<string> | undefined;
    if (publicHistory) {
      if (options.taskIds.length < 1 || options.taskIds.length > 1000) fail('STORE_BUNDLE_SCOPE_INVALID', 'Select between 1 and 1000 explicit capsule identities.');
      const references = transferTaskReferences(full);
      selectedIds = new Set(options.taskIds.map((selector) => references.find((item) => item.taskId === selector || item.alias === selector)?.taskId ?? fail('TASK_NOT_FOUND', 'A selected capsule does not exist in the source store.')));
      if (selectedIds.size !== options.taskIds.length) fail('STORE_BUNDLE_SCOPE_INVALID', 'The capsule selection repeats an identity or alias.');
    }
    const snapshot = publicHistory ? full : selectOperationalTransfer(full, options.taskIds);
    const built = buildBundle(snapshot, privateScope, full.tables.transfer_imports.length, selectedIds);
    report.manifest = built.manifest;
    if (privateScope) preparePrivateBundleDirectory(projectRoot, options.output, built.manifest);
    if (fs.existsSync(target)) {
      const existing = loadBundle(projectRoot, options.output, options.projectId, built.manifest.bundleDigest);
      report.complete = true; report.created = false; report.manifest = existing.manifest;
      try { report.directorySync = synchronizeBundle(target); report.ok = true; }
      catch { report.directorySync = 'failed'; publicationIssue(report); }
      return report;
    }
    try {
      // The final directory is exclusively reserved. Manifest-last is the completion marker.
      // Crashes can leave an explicit incomplete directory; they cannot publish partial success.
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 }); safe(target);
      fs.mkdirSync(target, { mode: 0o700 });
      fs.mkdirSync(path.join(target, 'objects'), { mode: 0o700 });
      writeExclusive(path.join(target, 'records.jsonl'), built.records);
      for (const material of built.objects) writeExclusive(path.join(target, objectPath(material.sha256)), material.bytes);
      report.directorySync = syncOperationalDirectory(path.join(target, 'objects'));
      writeExclusive(path.join(target, 'manifest.json'), jsonLine(built.manifest));
      report.complete = true; report.created = true;
      report.directorySync = synchronizeBundle(target);
    } catch (error) {
      if (report.complete) { report.directorySync = 'failed'; publicationIssue(report); return report; }
      throw error;
    }
    report.ok = true;
  } catch (error) { addError(report, error); }
  return report;
}

export function inspectOperationalBundleReport(projectRoot: string, options: { bundlePath: string; projectId: string; expectedBundleDigest?: string }): OperationalExchangeReport {
  const report = base('store.bundle-inspect', options.bundlePath);
  try { report.manifest = loadBundle(projectRoot, options.bundlePath, options.projectId, options.expectedBundleDigest).manifest; report.complete = true; report.ok = true; }
  catch (error) { addError(report, error); }
  return report;
}

export function parseOperationalImportRequest(projectRoot: string, requestFile: string): OperationalImportRequest {
  const value = readOperationalRequest(projectRoot, requestFile);
  if (!object(value) || !exact(value, ['schemaVersion', 'context', 'bundlePath', 'expectedBundleDigest', 'expectedCommitSequence'])
    || value.schemaVersion !== 'hadara.store.import.request.v1' || typeof value.bundlePath !== 'string' || !isHash(value.expectedBundleDigest) || !natural(value.expectedCommitSequence)) fail('STORE_IMPORT_REQUEST_INVALID', 'Import requires the exact bundle digest, destination frontier and complete scoped mutation context.');
  assertOperationalMutationContext(value.context);
  resolveBundlePath(projectRoot, value.bundlePath, 'including-private');
  return value as unknown as OperationalImportRequest;
}

export function importOperationalBundleReport(projectRoot: string, options: { dbPath: string; requestFile: string }): OperationalExchangeReport {
  const report = base('store.import', ''); report.dbPath = options.dbPath;
  report.authority = operationalStoreAuthority(options.dbPath);
  try {
    const request = parseOperationalImportRequest(projectRoot, options.requestFile);
    report.bundlePath = request.bundlePath;
    const selected = resolveSelectedOperationalStore(projectRoot, options.dbPath, { expectedProjectId: request.context.projectId,
      expectedStoreId: request.context.storeId, expectedGeneration: request.context.storeGeneration, workspaceId: request.context.workspaceId, readOnly: false });
    report.readEffects = 'sqlite-wal-coordination';
    const current = readOperationalTransfer(selected.dbPath, selected.options);
    const alreadyRecorded = current.tables.transfer_imports.find((row) => row.request_key === operationalImportRequestKey(current.identity.generation, request.context.requestKey));
    if (alreadyRecorded) {
      const receipt = validateOperationalImportRow(alreadyRecorded, current.identity);
      if (receipt.requestDigest !== operationalDigest(request) || receipt.importId !== request.context.operationId || alreadyRecorded.actor_id !== request.context.actorId || alreadyRecorded.workspace_id !== request.context.workspaceId) fail('REQUEST_PAYLOAD_CONFLICT', 'This generation-scoped import request key already belongs to a different request.');
      const release = selected.options.acquireWriteAuthority?.();
      try {
        selected.options.assertWriteAuthority?.();
        report.receipt = receipt; report.replayed = true;
      } finally { release?.(); }
      report.ok = true; return report;
    }
    const loaded = loadBundle(projectRoot, request.bundlePath, request.context.projectId, request.expectedBundleDigest);
    report.manifest = loaded.manifest; report.complete = true;
    if (!loaded.snapshot || loaded.manifest.completeness !== 'restorable') fail('STORE_BUNDLE_REPORT_ONLY', 'A public report-only bundle cannot restore immutable facts or import into a store.');
    const recovery = observeOperationalRecovery(projectRoot, options.dbPath, current.identity, 'before-write');
    if (recovery.length) { report.recovery = recovery; if (recovery.some((item) => !item.ok)) { report.issues.push(...recovery.flatMap((item) => item.issues)); return report; } }
    const result = importOperationalTransfer(selected.dbPath, selected.options, { context: request.context, bundleDigest: request.expectedBundleDigest,
      expectedCommitSequence: request.expectedCommitSequence, requestDigest: operationalDigest(request), snapshot: loaded.snapshot });
    report.receipt = result.receipt; report.replayed = result.replayed; report.domainWrites = !result.replayed; report.ok = true;
  } catch (error) {
    if (error instanceof OperationalImportCommitError) { report.receipt = error.receipt; report.domainWrites = true; }
    addError(report, error);
  }
  return report;
}

/** CI pins both transport bytes and the actual selected checkout's source subject. */
export function verifyOperationalBundleReport(projectRoot: string, options: { bundlePath: string; projectId: string; taskId: string; expectedRevision: number;
  expectedBundleDigest: string; expectedSourceManifestHash: string; expectedHeadCommit?: string }): OperationalExchangeReport {
  const report = base('store.verify-bundle', options.bundlePath);
  try {
    if (!isHash(options.expectedBundleDigest) || !isHash(options.expectedSourceManifestHash) || !natural(options.expectedRevision) || options.expectedRevision < 1
      || (options.expectedHeadCommit !== undefined && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(options.expectedHeadCommit))) fail('STORE_BUNDLE_VERIFICATION_INPUT_INVALID', 'CI verification requires exact bundle/source digests and a positive task revision; an optional commit must be a full Git object ID.');
    const loaded = loadBundle(projectRoot, options.bundlePath, options.projectId, options.expectedBundleDigest);
    report.manifest = loaded.manifest; report.complete = true;
    if (!loaded.snapshot) fail('STORE_BUNDLE_REPORT_ONLY', 'A report-only projection cannot establish complete proof or execution provenance.');
    const source = captureValidationSubject(projectRoot, { policy: VALIDATION_OPERATIONAL_SOURCE_POLICY });
    if (source.state !== 'available') fail('STORE_BUNDLE_SOURCE_UNAVAILABLE', 'The verifier could not independently capture the selected checkout source.');
    if (source.manifestHash !== options.expectedSourceManifestHash || (options.expectedHeadCommit !== undefined && source.headCommit !== options.expectedHeadCommit)) fail('STORE_BUNDLE_SOURCE_MISMATCH', 'The selected checkout does not match the independently expected source input or commit subject.');
    const snapshot = transferCapsuleSnapshot(loaded.snapshot, options.taskId, source);
    if (snapshot.contentRevision.revision !== options.expectedRevision) fail('STORE_BUNDLE_REVISION_MISMATCH', 'The bundle capsule is not at the exact expected revision.');
    if (!snapshot.proof) fail('STORE_BUNDLE_PROOF_MISSING', 'The selected capsule has no recorded close proof.');
    report.verification = { bundleDigest: loaded.manifest.bundleDigest, taskId: snapshot.identity.id, revision: snapshot.contentRevision.revision,
      revisionDigest: snapshot.contentRevision.digest, proofId: snapshot.proof.id, evidenceFrontier: snapshot.evidenceFrontier,
      basisDigest: snapshot.proof.evaluation.basisDigest, evidenceDigest: snapshot.proof.evaluation.evidenceDigest,
      qualifyingEvidenceIds: [...snapshot.proof.evaluation.qualifyingEvidenceIds], source,
      verifier: { id: 'hadara.operational-close', version: 1 }, storeSchemaVersion: loaded.snapshot.identity.schemaVersion, applicability: snapshot.proofApplicability };
    if (snapshot.proofApplicability !== 'current') fail('STORE_BUNDLE_PROOF_NOT_CURRENT', 'The complete recorded proof is not current for the exact task revision, evidence basis and independently captured checkout source.');
    report.ok = true;
  } catch (error) { addError(report, error); }
  return report;
}

function buildBundle(snapshot: OperationalTransferSnapshot, includePrivate: boolean, importObservations: number, selectedIds?: Set<string>) {
  const references = transferTaskReferences(snapshot).filter((task) => !selectedIds || selectedIds.has(task.taskId));
  const taskSnapshots = snapshot.tables.tasks.filter((task) => !selectedIds || selectedIds.has(String(task.task_id))).map((task) => transferCapsuleSnapshot(snapshot, String(task.task_id))).sort((a, b) => a.identity.id < b.identity.id ? -1 : 1);
  const historical = references.filter((task) => !taskSnapshots.some((item) => item.identity.id === task.taskId)).map((task) => transferHistoricalCapsuleSnapshot(snapshot, task.taskId, true)!);
  const omissions: OperationalBundleManifest['omissions'] = [];
  if (importObservations) omissions.push({ kind: 'destination-import-observations', count: importObservations });
  let objects: OperationalTransferObject[];
  let records: string;
  let count: number;
  if (includePrivate) {
    const rows = tables.flatMap((kind) => snapshot.tables[kind].map((value) => ({ schemaVersion: 'hadara.store.exchange.record.v1', kind, value })));
    records = rows.map(jsonLine).join(''); count = rows.length; objects = snapshot.objects;
  } else {
    const reports = taskSnapshots.map(publicOperationalSnapshot);
    const historicalReports = historical.map(publicHistoricalSnapshot);
    records = [...reports.map((value) => jsonLine({ schemaVersion: 'hadara.store.exchange.record.v1', kind: 'capsule-report', value })),
      ...historicalReports.map((value) => jsonLine({ schemaVersion: 'hadara.store.exchange.record.v1', kind: 'historical-report', value }))].join(''); count = reports.length + historicalReports.length;
    const references = new Set(reports.flatMap((report) => report.evidence.flatMap((record) => record.artifacts.map((artifact) => artifact.sha256))));
    let redacted = 0;
    objects = snapshot.objects.filter((material) => {
      if (!references.has(material.sha256)) return false;
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(material.bytes);
      if (redactSecrets(text) !== text) { redacted++; return false; }
      return true;
    });
    const privateRecords = taskSnapshots.reduce((sum, task) => sum + task.evidence.filter((record) => record.visibility === 'private').length, 0);
    const privateObjects = snapshot.objects.filter((material) => !references.has(material.sha256)).length;
    if (privateRecords) omissions.push({ kind: 'private-records', count: privateRecords });
    if (privateObjects) omissions.push({ kind: 'private-objects', count: privateObjects });
    if (redacted) omissions.push({ kind: 'redacted-objects', count: redacted });
    omissions.push({ kind: 'authored-history', count: snapshot.tables.capsule_revisions.length }, { kind: 'execution-ledger', count: snapshot.tables.operations.length });
    if (snapshot.tables.legacy_runs.length) omissions.push({ kind: 'legacy-raw-history', count: snapshot.tables.legacy_sources.length });
  }
  const manifestWithoutDigest: Omit<OperationalBundleManifest, 'bundleDigest'> = {
    schemaVersion: 'hadara.store.exchange.v1', format: 'directory', origin: snapshot.identity, scope: 'explicit-tasks',
    tasks: references,
    visibility: includePrivate ? 'including-private' : 'public', completeness: includePrivate ? 'restorable' : 'report-only',
    records: { path: 'records.jsonl', sha256: sha256(records), byteLength: Buffer.byteLength(records), count, kind: includePrivate ? 'operational-rows' : 'public-projection' },
    objects: objects.map((material) => ({ path: objectPath(material.sha256), sha256: material.sha256, byteLength: material.byteLength })),
    omissions, frontier: { commitSequence: snapshot.commitSequence, nextAlias: snapshot.nextAlias }, sourceLogicalDigest: snapshot.logicalDigest
  };
  const manifest = { ...manifestWithoutDigest, bundleDigest: operationalDigest(manifestWithoutDigest) };
  if (Buffer.byteLength(records) + objects.reduce((sum, material) => sum + material.byteLength, 0) > OPERATIONAL_TRANSFER_LIMITS.bytes || Buffer.byteLength(jsonLine(manifest)) > manifestLimit) fail('STORE_BUNDLE_LIMIT', 'The exchange exceeds its bounded 64 MiB payload or 4 MiB manifest limit.');
  return { manifest, records, objects };
}

export function loadOperationalBundle(projectRoot: string, bundlePath: string, projectId: string, expectedBundleDigest?: string) {
  return loadBundle(projectRoot, bundlePath, projectId, expectedBundleDigest);
}

function loadBundle(projectRoot: string, bundlePath: string, projectId: string, expectedBundleDigest?: string): { manifest: OperationalBundleManifest; snapshot?: OperationalTransferSnapshot } {
  assertOperationalProjectIdentity(projectRoot, projectId);
  const target = resolveBundlePath(projectRoot, bundlePath);
  if (!fs.lstatSync(target).isDirectory()) fail('STORE_BUNDLE_PATH_INVALID', 'The selected bundle must be a bounded directory.');
  const parsed = parseCanonical(readStable(path.join(target, 'manifest.json'), manifestLimit));
  assertManifest(parsed);
  const manifest = parsed;
  resolveBundlePath(projectRoot, bundlePath, manifest.visibility);
  const { bundleDigest, ...basis } = manifest;
  if (operationalDigest(basis) !== bundleDigest || (expectedBundleDigest !== undefined && (!isHash(expectedBundleDigest) || bundleDigest !== expectedBundleDigest))) fail('STORE_BUNDLE_DIGEST_MISMATCH', 'The exact bundle manifest digest does not match its declaration or expected transport identity.');
  if (manifest.origin.projectId !== projectId) fail('STORE_BUNDLE_PROJECT_MISMATCH', 'The bundle belongs to another permanent project identity.');
  safe(path.join(target, 'objects'));
  if (!fs.lstatSync(path.join(target, 'objects')).isDirectory()) fail('STORE_BUNDLE_PATH_INVALID', 'The declared object container must be a real directory.');
  const allowed = new Set(['manifest.json', 'records.jsonl', 'objects', ...manifest.objects.map((item) => item.path)]);
  const inventory = [ ...fs.readdirSync(target).map((name) => name), ...fs.readdirSync(path.join(target, 'objects')).map((name) => `objects/${name}`) ];
  if (inventory.length !== allowed.size || inventory.some((name) => !allowed.has(name))) fail('STORE_BUNDLE_INVENTORY_INVALID', 'The bundle contains undeclared files, directories or missing entries.');
  for (const name of inventory) {
    safe(path.join(target, name)); const stat = fs.lstatSync(path.join(target, name));
    if (name === 'objects' ? !stat.isDirectory() : !stat.isFile()) fail('STORE_BUNDLE_PATH_INVALID', 'Every bundle object must be a declared regular file without links or nested directories.');
  }
  const recordsBytes = readStable(path.join(target, 'records.jsonl'), OPERATIONAL_TRANSFER_LIMITS.bytes);
  if (sha256(recordsBytes) !== manifest.records.sha256 || recordsBytes.byteLength !== manifest.records.byteLength) fail('STORE_BUNDLE_RECORDS_MISMATCH', 'The typed records file differs from its declared checksum or size.');
  const text = decode(recordsBytes);
  const lines = text === '' ? [] : text.endsWith('\n') ? text.slice(0, -1).split('\n') : fail('STORE_BUNDLE_RECORDS_INVALID', 'The records file must contain complete canonical JSON lines.');
  if (lines.length !== manifest.records.count) fail('STORE_BUNDLE_RECORDS_INVALID', 'The typed record count differs from the manifest.');
  const records = lines.map((line) => parseCanonical(Buffer.from(line)));
  let total = recordsBytes.byteLength;
  const objects = manifest.objects.map((item) => {
    total += item.byteLength; if (total > OPERATIONAL_TRANSFER_LIMITS.bytes) fail('STORE_BUNDLE_LIMIT', 'The bundle exceeds its bounded payload limit.');
    const bytes = readStable(path.join(target, item.path), OPERATIONAL_TRANSFER_LIMITS.objectBytes);
    if (bytes.byteLength !== item.byteLength || sha256(bytes) !== item.sha256) fail('STORE_BUNDLE_OBJECT_MISMATCH', 'A declared object differs from its exact hash or byte length.');
    decode(bytes);
    return { sha256: item.sha256, byteLength: item.byteLength, bytes };
  });
  if (manifest.completeness === 'report-only') {
    if (records.length !== manifest.tasks.length) fail('STORE_BUNDLE_RECORDS_INVALID', 'A public report must contain exactly its explicit capsule projections.');
    const taskIds = new Set<string>(); const refs = new Set<string>();
    for (const record of records) {
      if (!object(record) || !exact(record, ['schemaVersion', 'kind', 'value']) || record.schemaVersion !== 'hadara.store.exchange.record.v1' || !['capsule-report', 'historical-report'].includes(String(record.kind)) || !object(record.value)) fail('STORE_BUNDLE_RECORDS_INVALID', 'A public bundle may contain only typed public projections.');
      const value = record.value as unknown as OperationalCapsuleSnapshot | HistoricalCapsuleSnapshot;
      let sanitized: OperationalCapsuleSnapshot | HistoricalCapsuleSnapshot;
      try { sanitized = record.kind === 'historical-report' ? publicHistoricalSnapshot(value as HistoricalCapsuleSnapshot) : publicOperationalSnapshot(value as OperationalCapsuleSnapshot); } catch { fail('STORE_BUNDLE_RECORDS_INVALID', 'The public capsule projection is malformed.'); }
      if (canonicalOperationalJson(sanitized) !== canonicalOperationalJson(value)) fail('STORE_BUNDLE_PUBLIC_SCOPE_INVALID', 'A public projection contains undeclared, private or unredacted fields.');
      const task = manifest.tasks.find((item) => item.taskId === value.identity.id);
      const evidenceFrontier = record.kind === 'historical-report' ? 0 : (value as OperationalCapsuleSnapshot).evidenceFrontier;
      if (!task || taskIds.has(task.taskId) || task.alias !== value.identity.alias || task.revision !== value.contentRevision.revision || task.revisionDigest !== value.contentRevision.digest || task.evidenceFrontier !== evidenceFrontier) fail('STORE_BUNDLE_RECORDS_INVALID', 'Public task identity and revision closure differ from the manifest.');
      taskIds.add(task.taskId); value.evidence.forEach((evidence) => evidence.artifacts.forEach((artifact) => { if (artifact.sha256) refs.add(artifact.sha256); }));
    }
    if (objects.some((material) => !refs.has(material.sha256) || redactSecrets(decode(material.bytes)) !== decode(material.bytes))) fail('STORE_BUNDLE_PUBLIC_SCOPE_INVALID', 'A public object lacks a public evidence reference or still contains recognized secrets.');
    return { manifest };
  }
  const raw = Object.fromEntries(tables.map((table) => [table, []])) as unknown as OperationalTransferTables;
  for (const record of records) {
    if (!object(record) || !exact(record, ['schemaVersion', 'kind', 'value']) || record.schemaVersion !== 'hadara.store.exchange.record.v1' || !tables.includes(record.kind as OperationalTransferTable) || !object(record.value)) fail('STORE_BUNDLE_RECORDS_INVALID', 'The restorable bundle contains an unknown typed record.');
    raw[record.kind as OperationalTransferTable].push(record.value as never);
  }
  const snapshot = validateOperationalTransferData({ schemaVersion: 'hadara.store.transfer.snapshot.v1', identity: manifest.origin,
    commitSequence: manifest.frontier.commitSequence, nextAlias: manifest.frontier.nextAlias, tables: raw, objects });
  if (snapshot.logicalDigest !== manifest.sourceLogicalDigest || canonicalOperationalJson(manifest.tasks) !== canonicalOperationalJson(transferTaskReferences(snapshot))) fail('STORE_BUNDLE_CLOSURE_INVALID', 'The bundle does not reconstruct its exact selected identities, revision closure or logical digest.');
  return { manifest, snapshot };
}

function assertManifest(value: unknown): asserts value is OperationalBundleManifest {
  const fields = ['schemaVersion', 'format', 'bundleDigest', 'origin', 'scope', 'tasks', 'visibility', 'completeness', 'records', 'objects', 'omissions', 'frontier', 'sourceLogicalDigest'];
  if (!object(value) || !exact(value, fields) || value.schemaVersion !== 'hadara.store.exchange.v1' || value.format !== 'directory' || value.scope !== 'explicit-tasks'
    || !isHash(value.bundleDigest) || !isHash(value.sourceLogicalDigest) || !object(value.origin)
    || !exact(value.origin, ['projectId', 'storeId', 'generation', 'schemaVersion', 'minReaderVersion', 'minWriterVersion', 'createdAt'])
    || !['projectId', 'storeId', 'generation'].every((key) => identityText((value.origin as Record<string, unknown>)[key])) || typeof value.origin.schemaVersion !== 'number' || ![2, 3, 4].includes(value.origin.schemaVersion)
    || value.origin.minReaderVersion !== value.origin.schemaVersion || value.origin.minWriterVersion !== value.origin.schemaVersion
    || typeof value.origin.createdAt !== 'string' || !Number.isFinite(Date.parse(value.origin.createdAt))
    || !['public', 'including-private'].includes(String(value.visibility)) || value.completeness !== (value.visibility === 'public' ? 'report-only' : 'restorable')
    || !Array.isArray(value.tasks) || value.tasks.length < 1 || value.tasks.length > OPERATIONAL_TRANSFER_LIMITS.tasks
    || value.tasks.some((item) => !object(item) || !exact(item, ['taskId', 'alias', 'revision', 'revisionDigest', 'evidenceFrontier']) || !identityText(item.taskId)
      || typeof item.alias !== 'string' || !/^T-\d{4}$/.test(item.alias) || !natural(item.revision) || item.revision < 1 || !isHash(item.revisionDigest) || !natural(item.evidenceFrontier))
    || !object(value.records) || !exact(value.records, ['path', 'sha256', 'byteLength', 'count', 'kind']) || value.records.path !== 'records.jsonl' || !isHash(value.records.sha256)
    || !natural(value.records.byteLength) || value.records.byteLength > OPERATIONAL_TRANSFER_LIMITS.bytes || !natural(value.records.count) || value.records.count > OPERATIONAL_TRANSFER_LIMITS.rows
    || value.records.kind !== (value.visibility === 'public' ? 'public-projection' : 'operational-rows')
    || !Array.isArray(value.objects) || value.objects.length > OPERATIONAL_TRANSFER_LIMITS.rows || value.objects.some((item) => !object(item) || !exact(item, ['path', 'sha256', 'byteLength']) || !isHash(item.sha256) || item.path !== objectPath(item.sha256) || !natural(item.byteLength) || item.byteLength > OPERATIONAL_TRANSFER_LIMITS.objectBytes)
    || !Array.isArray(value.omissions) || value.omissions.length > 7 || value.omissions.some((item) => !object(item) || !exact(item, ['kind', 'count']) || !['private-records', 'private-objects', 'redacted-objects', 'authored-history', 'execution-ledger', 'destination-import-observations', 'legacy-raw-history'].includes(String(item.kind)) || !natural(item.count))
    || !object(value.frontier) || !exact(value.frontier, ['commitSequence', 'nextAlias']) || !natural(value.frontier.commitSequence) || !natural(value.frontier.nextAlias) || value.frontier.nextAlias < 1 || value.frontier.nextAlias > 10000) fail('STORE_BUNDLE_MANIFEST_INVALID', 'The versioned bundle manifest has unsupported fields, identities, types, bounds or completeness.');
  if (new Set(value.tasks.map((task) => task.taskId)).size !== value.tasks.length || new Set(value.tasks.map((task) => task.alias)).size !== value.tasks.length
    || new Set(value.objects.map((item) => item.sha256)).size !== value.objects.length
    || (value.completeness === 'restorable' && value.omissions.some((item) => item.kind !== 'destination-import-observations'))) fail('STORE_BUNDLE_MANIFEST_INVALID', 'The bundle repeats identities or claims restorable completeness while required closure is omitted.');
}

function resolveBundlePath(projectRoot: string, relative: string, visibility?: OperationalBundleManifest['visibility']): string {
  const publicPath = /^\.hadara\/exports\/[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(relative);
  const privatePath = /^\.hadara\/local\/exchange\/[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(relative);
  if ((!publicPath && !privatePath) || (visibility === 'public' && !publicPath) || (visibility === 'including-private' && !privatePath) || redactSecrets(relative) !== relative) fail('STORE_BUNDLE_PATH_INVALID', 'Use .hadara/exports/<name> for public reports or .hadara/local/exchange/<name> for explicitly scoped private bundles.');
  const target = path.resolve(projectRoot, relative); safe(target); return target;
}
function preparePrivateBundleDirectory(projectRoot: string, relative: string, manifest: OperationalBundleManifest) {
  const parent = path.dirname(resolveBundlePath(projectRoot, relative, 'including-private'));
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 }); safe(parent);
  const ignore = path.join(parent, '.gitignore'); const expected = '# Private HADARA exchange bundles; complete history may contain private evidence.\n*\n';
  if (!fs.existsSync(ignore)) { try { writeExclusive(ignore, expected); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; } }
  if (decode(readStable(ignore, 1024)) !== expected) fail('STORE_BUNDLE_IGNORE_CONFLICT', 'The private exchange directory has a different ignore policy. It was not overwritten.');
  const paths = [`${relative}/manifest.json`, `${relative}/records.jsonl`, ...manifest.objects.map((item) => `${relative}/${item.path}`)];
  for (let index = 0; index < paths.length; index += 100) assertPrivateOperationalPathIgnored(projectRoot, paths.slice(index, index + 100));
}
function objectPath(hash: string): string { return `objects/${hash.slice(7)}.txt`; }
function safe(target: string) { try { assertNoSymlinkComponents(target); } catch { fail('STORE_BUNDLE_PATH_INVALID', 'Bundle files and their ancestors must not traverse symbolic links.'); } }
function readStable(target: string, limit: number): Buffer {
  safe(target); const before = fs.lstatSync(target);
  if (!before.isFile() || before.size > limit) fail('STORE_BUNDLE_LIMIT', 'A bundle file is not a bounded regular file.');
  const fd = fs.openSync(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fs.fstatSync(fd); if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size) fail('STORE_BUNDLE_CHANGED', 'The bundle file changed while opening.');
    const bytes = Buffer.alloc(opened.size); let offset = 0;
    while (offset < bytes.length) { const read = fs.readSync(fd, bytes, offset, bytes.length - offset, offset); if (!read) fail('STORE_BUNDLE_CHANGED', 'The bundle file changed while reading.'); offset += read; }
    const after = fs.fstatSync(fd); const named = fs.lstatSync(target);
    if (after.size !== opened.size || after.mtimeMs !== opened.mtimeMs || after.ctimeMs !== opened.ctimeMs || named.dev !== opened.dev || named.ino !== opened.ino) fail('STORE_BUNDLE_CHANGED', 'The bundle file changed during the bounded read.');
    return bytes;
  } finally { fs.closeSync(fd); }
}
function decode(bytes: Uint8Array): string { try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return fail('STORE_BUNDLE_ENCODING_INVALID', 'Bundle text must be complete UTF-8.'); } }
function parseCanonical(bytes: Uint8Array): unknown {
  const text = decode(bytes); let value: unknown;
  try { value = JSON.parse(text); } catch { return fail('STORE_BUNDLE_JSON_INVALID', 'Bundle metadata and records must be canonical complete JSON.'); }
  if (canonicalOperationalJson(value) !== (text.endsWith('\n') ? text.slice(0, -1) : text)) fail('STORE_BUNDLE_JSON_INVALID', 'Bundle metadata and records must have canonical JSON without duplicate keys or ambiguous whitespace.');
  return value;
}
function writeExclusive(target: string, value: string | Uint8Array) { safe(target); const fd = fs.openSync(target, 'wx', 0o600); try { fs.writeFileSync(fd, value); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
function synchronizeBundle(target: string): 'synced' | 'not-supported' { const results = [syncOperationalDirectory(path.join(target, 'objects')), syncOperationalDirectory(target), syncOperationalDirectory(path.dirname(target))]; return results.includes('not-supported') ? 'not-supported' : 'synced'; }
function publicationIssue(report: OperationalExchangeReport) { report.issues.push({ severity: 'error', code: 'STORE_BUNDLE_PUBLISHED_WITH_WARNING', message: 'The complete bundle was published; directory synchronization failed. Its exact digest is retained for inspection.' }); }
function base(command: OperationalExchangeReport['command'], bundlePath: string): OperationalExchangeReport { return { schemaVersion: 'hadara.store.exchange.report.v1', command, ok: false, authority: 'development-only', activationChanged: false, domainWrites: false, readEffects: 'none', bundlePath, issues: [] }; }
function fail(code: string, message: string): never { throw new OperationalStoreError(code, message); }
function addError(report: OperationalExchangeReport, error: unknown) { const known = error instanceof OperationalStoreError || error instanceof OperationalDomainError || error instanceof OperationalInputError || error instanceof SqliteStoreError; report.issues.push({ severity: 'error', code: known ? error.code : 'STORE_BUNDLE_FAILED', message: known ? redactSecrets(error.message) : 'The bounded exchange operation failed. No partial import is acknowledged.' }); }
