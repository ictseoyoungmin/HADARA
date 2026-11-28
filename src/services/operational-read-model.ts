import { redactSecrets } from '../core/redaction';
import { VALIDATION_OPERATIONAL_SOURCE_POLICY } from '../evidence/validation-attempt';
import { OperationalDomainError, operationalDigest } from '../storage/operational-domain';
import { openSelectedOperationalStore, operationalStoreAuthority } from './operational-store-selection';
import { OperationalStoreError } from '../storage/sqlite-operational-runtime';
import { SqliteStoreError } from '../storage/sqlite-runtime';
import type { HistoricalCapsuleSnapshot, ImportedHistoryMetadata, OperationalCapsuleSnapshot, OperationalCapsuleStore, OperationalStoreIdentity, OperationalStoreInspection } from '../storage/sqlite-operational-types';
import { OperationalInputError } from './operational-store-input';
import { captureValidationSubject } from './validation-subject';

export interface OperationalStoreSelection { dbPath: string; projectId: string }
export interface OperationalReadOptions extends OperationalStoreSelection { taskId?: string; limit?: number }
export interface OperationalReadReference { taskId: string; alias: string; revision: number; reference: string }
export interface OperationalReadModel {
  schemaVersion: 'hadara.store.read.v1';
  command: 'store.read';
  ok: boolean;
  authority: 'development-only' | 'project';
  activationChanged: false;
  domainWrites: false;
  restoreQualified: false;
  readEffects: 'none' | 'sqlite-wal-coordination';
  visibility: 'public';
  dbPath: string;
  store?: OperationalStoreIdentity;
  inspection?: OperationalStoreInspection;
  snapshot?: OperationalCapsuleSnapshot;
  historical?: HistoricalCapsuleSnapshot;
  /** Selected capsule commitment, or Board commitment when no capsule is selected. */
  snapshotDigest?: string;
  references: OperationalReadReference[];
  issues: Array<{ severity: 'error' | 'warning'; code: string; message: string }>;
}

/** CLI, MCP, TUI and explicit document publication consume this same read owner. */
export function readOperationalReadModel(projectRoot: string, options: OperationalReadOptions): OperationalReadModel {
  const report: OperationalReadModel = {
    schemaVersion: 'hadara.store.read.v1', command: 'store.read', ok: false, authority: operationalStoreAuthority(options.dbPath),
    activationChanged: false, domainWrites: false, restoreQualified: false, readEffects: 'none', visibility: 'public',
    dbPath: typeof options.dbPath === 'string' ? redactSecrets(options.dbPath) : '', references: [], issues: []
  };
  let store: OperationalCapsuleStore | undefined;
  try {
    if (options.limit !== undefined && (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 100)) {
      throw new OperationalInputError('STORE_INSPECTION_LIMIT_INVALID', 'The read limit must be an integer from 1 to 100.');
    }
    if (options.taskId !== undefined && (typeof options.taskId !== 'string' || !options.taskId || options.taskId !== options.taskId.trim()
      || options.taskId.length > 512 || Array.from(options.taskId).length > 256 || Buffer.from(options.taskId, 'utf8').toString('utf8') !== options.taskId || /[\x00-\x1f\x7f]/.test(options.taskId))) {
      throw new OperationalInputError('STORE_TASK_ID_INVALID', 'Select a nonempty bounded task identity without control characters.');
    }
    const currentSubject = options.taskId === undefined ? undefined : captureValidationSubject(projectRoot, { policy: VALIDATION_OPERATIONAL_SOURCE_POLICY });
    report.readEffects = 'sqlite-wal-coordination';
    store = openSelectedOperationalStore(projectRoot, options.dbPath, { expectedProjectId: options.projectId, readOnly: true });
    const view = store.readView({ taskId: options.taskId, limit: options.limit ?? 20, currentSubject });
    report.store = { ...store.identity };
    report.inspection = { ...publicOperationalInspection(view.inspection), authority: report.authority };
    if (view.snapshot) report.snapshot = publicOperationalSnapshot(view.snapshot);
    if (view.historical) report.historical = publicHistoricalSnapshot(view.historical);
    const unresolved = (view.snapshot?.importedHistory ?? view.historical?.importedHistory)?.unresolvedReferences.filter(ref => !ref.resolved).length ?? 0;
    if (unresolved) report.issues.push({ severity: 'warning', code: 'IMPORT_NEEDS_RESOLUTION', message: `${unresolved} preserved legacy references require explicit evidence-bound resolution before native close.` });
    report.references = report.inspection.tasks.map((task) => ({ taskId: task.identity.id, alias: task.identity.alias,
      revision: task.contentRevision.revision, reference: operationalCapsuleReference(task.identity.id, task.contentRevision.revision) }));
    report.snapshotDigest = operationalReadDigest(report);
    report.ok = true;
  } catch (error) {
    const known = error instanceof OperationalInputError || error instanceof OperationalStoreError || error instanceof OperationalDomainError || error instanceof SqliteStoreError;
    report.issues.push({ severity: 'error', code: known ? error.code : 'STORE_READ_FAILED',
      message: known ? redactSecrets(error.message).slice(0, 2048) : 'The selected store could not be read. No fallback, initialization, or repair was attempted.' });
  } finally {
    try { store?.close(); }
    catch { report.ok = false; report.issues.push({ severity: 'warning', code: 'STORE_CONNECTION_CLOSE_FAILED', message: 'The read connection could not finish closing. No domain mutation was requested.' }); }
  }
  return report;
}

export function operationalCapsuleReference(taskId: string, revision: number): string {
  return `capsule:${taskId}@${revision}`;
}

/** Excludes connection/runtime paths, wall-clock capture time and unrelated store writes. */
export function operationalReadDigest(model: OperationalReadModel, board = model.snapshot === undefined && model.historical === undefined): string {
  return operationalDigest({ schemaVersion: 'hadara.store.snapshot.v1', visibility: 'public',
    store: model.store && { projectId: model.store.projectId, storeId: model.store.storeId, generation: model.store.generation, schemaVersion: model.store.schemaVersion },
    ...(board ? { tasks: model.inspection?.tasks, taskCount: model.inspection?.taskCount, truncated: model.inspection?.truncated }
      : { snapshot: model.snapshot, historical: model.historical })
  });
}

function publicOperationalInspection(inspection: OperationalStoreInspection): OperationalStoreInspection {
  return redactValue({
    authority: inspection.authority, identity: inspection.identity, commitSequence: inspection.commitSequence,
    counts: inspection.counts, taskCount: inspection.taskCount, truncated: inspection.truncated,
    tasks: inspection.tasks.map((task) => ({ identity: task.identity, title: task.title, lifecycle: task.lifecycle,
      contentRevision: task.contentRevision, evidenceFrontier: task.evidenceFrontier, ...(task.proofId ? { proofId: task.proofId } : {}), ...(task.historical ? { historical: true as const } : {}) })),
    runtime: inspection.runtime
  });
}

export function publicOperationalSnapshot(snapshot: OperationalCapsuleSnapshot): OperationalCapsuleSnapshot {
  const content = snapshot.content;
  return redactValue({
    identity: snapshot.identity, title: snapshot.title, lifecycle: snapshot.lifecycle, contentRevision: snapshot.contentRevision,
    content: { title: content.title, goalMarkdown: content.goalMarkdown, scopeMarkdown: content.scopeMarkdown, planMarkdown: content.planMarkdown,
      notesMarkdown: content.notesMarkdown, acceptance: content.acceptance, validationChecks: content.validationChecks, risks: content.risks,
      handoff: content.handoff, ...(content.decisions ? { decisions: content.decisions } : {}) },
    evidenceFrontier: snapshot.evidenceFrontier, evidenceVisibility: 'public' as const,
    evidence: snapshot.evidence.filter((item) => item.visibility === 'public').map((item) => ({
      id: item.id, taskId: item.taskId, sequence: item.sequence, payloadDigest: item.payloadDigest, recordedAt: item.recordedAt,
      category: item.category, outcome: item.outcome, visibility: item.visibility, summary: item.summary, provenance: item.provenance,
      ...(item.attemptId ? { attemptId: item.attemptId } : {}),
      ...(item.checkId ? { checkId: item.checkId } : {}), ...(item.definitionDigest ? { definitionDigest: item.definitionDigest } : {}),
      ...(item.validation ? { validation: item.validation } : {}),
      artifacts: item.artifacts.filter((artifact) => artifact.visibility === 'public').map((artifact) => ({
        reference: artifact.reference, visibility: artifact.visibility, artifactType: artifact.artifactType,
        sha256: artifact.sha256, byteLength: artifact.byteLength, availability: artifact.availability
      })), resolves: item.resolves, supersedes: item.supersedes
    })),
    attempts: snapshot.attempts,
    ...(snapshot.proof ? { proof: { id: snapshot.proof.id, taskId: snapshot.proof.taskId, finalRevision: snapshot.proof.finalRevision,
      recordedAt: snapshot.proof.recordedAt, verdict: snapshot.proof.verdict, evaluation: {
        ok: snapshot.proof.evaluation.ok,
        issues: snapshot.proof.evaluation.issues.map((issue) => ({ severity: issue.severity, code: issue.code, message: issue.message,
          ...(issue.reference ? { reference: issue.reference } : {}) })),
        finalRevision: snapshot.proof.evaluation.finalRevision, finalRevisionDigest: snapshot.proof.evaluation.finalRevisionDigest,
        evidenceFrontier: snapshot.proof.evaluation.evidenceFrontier,
        qualifyingEvidenceIds: snapshot.proof.evaluation.qualifyingEvidenceIds, relevantEvidenceIds: snapshot.proof.evaluation.relevantEvidenceIds,
        evidenceDigest: snapshot.proof.evaluation.evidenceDigest, policyDigest: snapshot.proof.evaluation.policyDigest,
        verifier: { id: snapshot.proof.evaluation.verifier.id, version: snapshot.proof.evaluation.verifier.version },
        subject: snapshot.proof.evaluation.subject, basisDigest: snapshot.proof.evaluation.basisDigest
      } } } : {}),
    ...(snapshot.importedHistory ? { importedHistory: publicImportedHistory(snapshot.importedHistory) } : {}),
    proofApplicability: snapshot.proofApplicability
  });
}



/** Public historical views never expose raw source locators or private evidence material. */
export function publicHistoricalSnapshot(snapshot: HistoricalCapsuleSnapshot): HistoricalCapsuleSnapshot {
  const evidence = snapshot.evidence.filter(record => record.visibility === 'public').map(record => ({
    schemaVersion: record.schemaVersion, persistedSchemaVersion: record.persistedSchemaVersion, id: record.id,
    idSource: record.idSource, idStability: record.idStability, fingerprint: record.fingerprint, time: record.time,
    taskId: record.taskId, category: record.category, artifactType: record.artifactType, outcome: record.outcome,
    visibility: record.visibility, summary: record.summary, tags: record.tags,
    ...(record.recording ? { recording: record.recording } : {}), ...(record.validation ? { validation: record.validation } : {}),
    issues: record.issues.map(issue => ({ severity: issue.severity, code: issue.code, message: 'A retained historical record has an import diagnostic; inspect the private inventory for source details.' })),
    artifacts: record.artifacts.filter(artifact => artifact.visibility === 'public').map((artifact, index) => ({
      reference: `${record.id}:artifact:${index + 1}`, visibility: artifact.visibility, artifactType: artifact.artifactType,
      ...(artifact.sha256 ? { sha256: artifact.sha256 } : {}), ...(artifact.byteLength === undefined ? {} : { byteLength: artifact.byteLength }), availability: artifact.availability
    }))
  }));
  return redactValue({ identity: snapshot.identity, title: snapshot.title, lifecycle: snapshot.lifecycle,
    contentRevision: snapshot.contentRevision, authored: snapshot.authored, evidence, evidenceVisibility: 'public',
    derived: { ...snapshot.derived, proof: { ...snapshot.derived.proof, assessment: 'unverifiable',
      taggedEvidenceRefs: evidence.filter(record => record.tags.includes('close-proof')).map(record => record.id) } },
    importedHistory: publicImportedHistory(snapshot.importedHistory) });
}

function publicImportedHistory(history: ImportedHistoryMetadata): ImportedHistoryMetadata {
  return { importId: history.importId, parserVersion: history.parserVersion, importedAt: history.importedAt,
    historicalProof: history.historicalProof,
    unresolvedReferences: history.unresolvedReferences.map(ref => ({ id: ref.id, resolved: ref.resolved,
      ...(ref.taskId ? { taskId: ref.taskId } : {}), sourcePath: `historical:${history.importId}`,
      reference: `legacy-reference:${ref.id}`, reason: 'Source text and location are retained in the private migration inventory.' })) };
}

function redactValue<T>(value: T): T {
  if (typeof value === 'string') return redactSecrets(value) as T;
  if (Array.isArray(value)) return value.map(redactValue) as T;
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactValue(item)])) as T;
  return value;
}
