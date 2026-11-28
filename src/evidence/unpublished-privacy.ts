import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { cleanupPreparedAtomicTextFileWrite, commitPreparedAtomicTextFileWrite, prepareAtomicTextFileWrite } from '../core/fs';
import { existingPathIdentity, resolveHadaraPaths } from '../core/paths';
import { assertLegacyProjectAuthority, readStableProjectStoreFile } from '../services/project-store-authority';
import { assertPrivateOperationalPathIgnored } from '../services/operational-private-path';
import { isValidV2Record } from '../services/evidence-lint';
import { parseMarkdownRows } from '../services/markdown-table';
import { assertNoSymlinkComponents, isSafeRelativePath } from '../storage/legacy-import-capture';
import { syncOperationalDirectory } from '../storage/sqlite-runtime';
import { findTaskCapsule } from '../task/task-capsule';
import { parseTaskBoard } from '../task/task-board';
import { createEvidenceV2Fingerprint, createEvidenceV2Record, renderEvidenceProjection, validateEvidenceResultOutcomeCompatibility,
  withEvidenceAppendLock, type EvidenceV2IndexRecord } from './evidence';
import { privateEvidenceArtifactRef, privateEvidenceBindingPaths, verifyBoundPrivateEvidenceArtifact, writePrivateEvidenceManifest } from './private-manifest';
import { readTaskEvidenceDocs } from './task-docs';
import { unpublishedPrivacyPendingPath } from './unpublished-privacy-state';

/** Maintainer-only correction of a never-published open file capsule, not history editing. */
export const UNPUBLISHED_PRIVACY_SUMMARY = 'Private subject evidence retained locally; the original outcome is unchanged.';
const REASON = 'private-subject-not-approved-for-publication';
const LIMIT = 32 * 1024 * 1024;
const HASH = /^sha256:[a-f0-9]{64}$/;

export class UnpublishedEvidencePrivacyError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'UnpublishedEvidencePrivacyError'; }
}

export interface UnpublishedPrivacyInput { taskId: string; evidenceId: string; planHash?: string }
export interface UnpublishedPrivacyPlan {
  schemaVersion: 'hadara.unpublishedEvidencePrivacy.plan.v1'; taskId: string; evidenceId: string;
  reason: typeof REASON; publicSummary: typeof UNPUBLISHED_PRIVACY_SUMMARY;
  originalOutcome: EvidenceV2IndexRecord['outcome']; originalTime: string;
  before: { ledger: string; record: string; artifact: string; artifactBytes: number; projection: string; task: string; handoff: string; board: string };
  planHash: string;
}
export interface UnpublishedPrivacyReceipt {
  schemaVersion: 'hadara.unpublishedEvidencePrivacy.receipt.v1'; taskId: string; evidenceId: string; planHash: string;
  correctionEvidenceId: string; originalLedgerDigest: string; originalRecordDigest: string; originalArtifactDigest: string;
  publishedLedgerDigest: string; publicProjectionDigest: string; originalOutcome: EvidenceV2IndexRecord['outcome'];
  reason: typeof REASON; completedAt: string; directorySync: 'synced' | 'not-supported';
}
export interface UnpublishedPrivacyReport {
  schemaVersion: 'hadara.unpublishedEvidencePrivacy.v1'; ok: true; mode: 'plan' | 'execute';
  phase: 'review-required' | 'recovery-required' | 'complete'; plan: UnpublishedPrivacyPlan;
  replayed?: boolean; receipt?: UnpublishedPrivacyReceipt;
}
interface Snapshot {
  taskPath: string; artifactPath: string; ledger: Buffer; artifact: Buffer; projection: Buffer;
  lines: string[]; records: EvidenceV2IndexRecord[]; targetIndex: number; target: EvidenceV2IndexRecord; plan: UnpublishedPrivacyPlan;
}
interface Journal {
  schemaVersion: 'hadara.unpublishedEvidencePrivacy.prepared.v1'; plan: UnpublishedPrivacyPlan;
  taskPath: string; artifactPath: string; replacement: EvidenceV2IndexRecord; correction: EvidenceV2IndexRecord;
  ledgerDigest: string; projectionDigest: string;
}
export interface UnpublishedPrivacyHooks {
  afterPreparation?: () => void; beforeLedgerPublish?: () => void; afterLedgerPublish?: () => void;
  afterProjectionPublish?: () => void; afterArtifactRemoval?: () => void; afterReceipt?: () => void;
}

export function planUnpublishedEvidencePrivacy(projectRoot: string, input: UnpublishedPrivacyInput): UnpublishedPrivacyReport {
  const root = path.resolve(projectRoot);
  validateInput(input);
  if (input.planHash && fs.existsSync(journalFile(root, input.taskId, input.planHash))) {
    const recovered = loadJournal(root, input);
    const receipt = readReceipt(root, recovered.journal);
    if (receipt) verifyPublished(root, recovered.journal, recovered.ledger, recovered.projection, true);
    return { schemaVersion: 'hadara.unpublishedEvidencePrivacy.v1', ok: true, mode: 'plan',
      phase: receipt && !fs.existsSync(path.join(root, unpublishedPrivacyPendingPath(input.taskId))) ? 'complete' : 'recovery-required',
      plan: recovered.journal.plan, ...(receipt ? { receipt } : {}) };
  }
  const captured = capture(root, input);
  if (input.planHash && input.planHash !== captured.plan.planHash) fail('PRIVACY_PLAN_STALE', 'Reviewed evidence inputs changed; no correction was applied.');
  return { schemaVersion: 'hadara.unpublishedEvidencePrivacy.v1', ok: true, mode: 'plan', phase: 'review-required', plan: captured.plan };
}

export function privatizeUnpublishedEvidence(projectRoot: string, input: UnpublishedPrivacyInput, hooks: UnpublishedPrivacyHooks = {}): UnpublishedPrivacyReport {
  const root = path.resolve(projectRoot);
  validateInput(input);
  if (!input.planHash) fail('PRIVACY_PLAN_REQUIRED', 'Execution requires the exact reviewed privacy plan hash.');
  assertLegacyProjectAuthority(root);
  return withEvidenceAppendLock<UnpublishedPrivacyReport>(root, input.taskId, () => {
    let journal: Journal;
    let ledger: string;
    let projection: string;
    if (fs.existsSync(journalFile(root, input.taskId, input.planHash!))) {
      ({ journal, ledger, projection } = loadJournal(root, input));
    } else {
      const captured = capture(root, input);
      if (captured.plan.planHash !== input.planHash) fail('PRIVACY_PLAN_STALE', 'Reviewed evidence inputs changed; no correction was applied.');
      const directory = recoveryDirectory(root, input.taskId, input.planHash!);
      ensurePrivateDirectory(root, directory);
      privateWriteOnce(root, path.join(directory, 'original-ledger.bin'), captured.ledger);
      privateWriteOnce(root, path.join(directory, 'original-artifact.bin'), captured.artifact);
      privateWriteOnce(root, path.join(directory, 'original-projection.bin'), captured.projection);
      const manifest = writePrivateEvidenceManifest({ projectRoot: root, taskId: input.taskId, evidenceId: input.evidenceId,
        kind: captured.target.legacy.kind, summary: UNPUBLISHED_PRIVACY_SUMMARY, result: captured.target.legacy.result,
        sourcePath: `${captured.taskPath}/${captured.artifactPath}`, time: captured.target.time });
      if (!manifest || manifest.storage.hash !== captured.plan.before.artifact || manifest.storage.byteLength !== captured.plan.before.artifactBytes) {
        fail('PRIVACY_ARTIFACT_CHANGED', 'Private preparation did not preserve the reviewed artifact bytes.');
      }
      const replacement = replacementRecord(captured.target, privateEvidenceArtifactRef(manifest));
      const correction = createEvidenceV2Record({ time: new Date().toISOString(), taskId: input.taskId, kind: 'note',
        category: 'audit', outcome: 'recorded', result: 'unknown', visibility: 'public', summary: correctionSummary(captured.plan),
        tags: ['unpublished-privacy-correction', `privacy-target:${input.evidenceId}`, `privacy-plan:${input.planHash}`],
        idempotencyKey: `unpublished-privacy:${input.planHash}` });
      ledger = replaceAndAppend(captured.lines, captured.targetIndex, replacement, correction);
      projection = renderEvidenceProjection(validateLedger(Buffer.from(ledger), input.taskId).records, readTaskEvidenceDocs(path.join(root, captured.taskPath)));
      journal = { schemaVersion: 'hadara.unpublishedEvidencePrivacy.prepared.v1', plan: captured.plan, taskPath: captured.taskPath,
        artifactPath: captured.artifactPath, replacement, correction, ledgerDigest: hash(ledger), projectionDigest: hash(projection) };
      privateWriteOnce(root, journalFile(root, input.taskId, input.planHash!), JSON.stringify(journal) + '\n');
    }
    const pending = pendingBytes(journal);
    const pendingPath = path.join(root, unpublishedPrivacyPendingPath(input.taskId));
    const receipt = readReceipt(root, journal);
    if (receipt) {
      verifyPublished(root, journal, ledger, projection, true);
      if (fs.existsSync(pendingPath)) removePending(pendingPath, pending);
      return { schemaVersion: 'hadara.unpublishedEvidencePrivacy.v1', ok: true, mode: 'execute', phase: 'complete', plan: journal.plan, replayed: true, receipt };
    }
    ensurePrivateDirectory(root, path.dirname(pendingPath));
    privateWriteOnce(root, pendingPath, pending);
    hooks.afterPreparation?.();
    const ledgerPath = `${journal.taskPath}/evidence.jsonl`;
    const currentLedger = read(root, ledgerPath);
    if (hash(currentLedger) === journal.plan.before.ledger) {
      hooks.beforeLedgerPublish?.();
      const fresh = capture(root, input);
      if (fresh.plan.planHash !== journal.plan.planHash) fail('PRIVACY_PLAN_STALE', 'Reviewed evidence inputs changed; pending correction requires inspection.');
      verifyPreparedPrivate(root, journal);
      publish(root, ledgerPath, ledger, journal.plan.before.ledger);
    } else if (hash(currentLedger) !== journal.ledgerDigest) fail('PRIVACY_RECOVERY_CONFLICT', 'The evidence ledger differs from both reviewed and prepared states; it was preserved.');
    hooks.afterLedgerPublish?.();
    assertOpenAndUnpublished(root, input.taskId, journal.taskPath, journal.plan);
    verifyPreparedPrivate(root, journal);
    publish(root, `${journal.taskPath}/EVIDENCE.md`, projection, journal.plan.before.projection);
    hooks.afterProjectionPublish?.();
    const artifactPath = `${journal.taskPath}/${journal.artifactPath}`;
    assertUnpublished(root, input.taskId);
    if (fs.existsSync(path.join(root, artifactPath))) {
      if (hash(read(root, artifactPath)) !== journal.plan.before.artifact) fail('PRIVACY_ARTIFACT_CHANGED', 'The original public payload changed and was preserved.');
      // Removal is authorized only by the published private binding and verified exact private preimage.
      verifyPublished(root, journal, ledger, projection, false);
      fs.unlinkSync(path.join(root, artifactPath));
      syncOperationalDirectory(path.dirname(path.join(root, artifactPath)));
    }
    hooks.afterArtifactRemoval?.();
    const completed: UnpublishedPrivacyReceipt = { schemaVersion: 'hadara.unpublishedEvidencePrivacy.receipt.v1', taskId: input.taskId, evidenceId: input.evidenceId,
      planHash: input.planHash!, correctionEvidenceId: journal.correction.id, originalLedgerDigest: journal.plan.before.ledger,
      originalRecordDigest: journal.plan.before.record, originalArtifactDigest: journal.plan.before.artifact, publishedLedgerDigest: journal.ledgerDigest,
      publicProjectionDigest: journal.projectionDigest, originalOutcome: journal.plan.originalOutcome, reason: REASON,
      completedAt: new Date().toISOString(), directorySync: syncOperationalDirectory(path.join(root, journal.taskPath)) };
    privateWriteOnce(root, receiptFile(root, journal), JSON.stringify(completed) + '\n');
    hooks.afterReceipt?.();
    removePending(pendingPath, pending);
    return { schemaVersion: 'hadara.unpublishedEvidencePrivacy.v1', ok: true, mode: 'execute', phase: 'complete', plan: journal.plan, replayed: false, receipt: completed };
  }).value;
}

function capture(root: string, input: UnpublishedPrivacyInput): Snapshot {
  assertLegacyProjectAuthority(root);
  const task = findTaskCapsule(root, input.taskId);
  if (!task) fail('PRIVACY_TASK_MISSING', 'The selected open file capsule is unavailable.');
  const taskPath = portable(path.relative(root, task!.dir));
  assertOpenAndUnpublished(root, input.taskId, taskPath);
  assertPrivateDestinations(root, input.taskId);
  const ledger = read(root, `${taskPath}/evidence.jsonl`);
  const parsed = validateLedger(ledger, input.taskId);
  const targetIndex = parsed.lines.findIndex((line) => line.trim() && JSON.parse(line).id === input.evidenceId);
  if (targetIndex < 0) fail('PRIVACY_EVIDENCE_MISSING', 'The selected evidence identity is absent.');
  const target = JSON.parse(parsed.lines[targetIndex]) as EvidenceV2IndexRecord;
  const allowed = ['schemaVersion', 'time', 'taskId', 'category', 'outcome', 'visibility', 'summary', 'artifacts', 'tags', 'idempotencyKey', 'legacy', 'id', 'fingerprint', 'idSource', 'idStability'];
  if (Object.keys(target).some((key) => !allowed.includes(key)) || target.visibility !== 'public' || target.artifacts.length !== 1 || target.tags.length !== 0
    || target.idempotencyKey !== undefined && (typeof target.idempotencyKey !== 'string' || !/^[a-zA-Z0-9:._-]{1,512}$/.test(target.idempotencyKey))) {
    fail('PRIVACY_RECORD_UNSUPPORTED', 'Only a simple public attachment record without execution, close, actor or semantic-tag metadata can be corrected here.');
  }
  const artifact = target.artifacts[0];
  if (!isSafeRelativePath(artifact.path) || !artifact.path.startsWith('artifacts/') || artifact.visibility !== 'public'
    || artifact.path !== target.legacy.evidencePath || artifact.artifactType !== target.legacy.kind || !HASH.test(artifact.sha256 ?? '')
    || !Number.isSafeInteger(artifact.byteLength) || artifact.byteLength! < 0) fail('PRIVACY_ARTIFACT_UNBOUND', 'The public artifact must have an exact writer-owned byte binding.');
  if (parsed.records.some((record) => record.id !== target.id && (record.artifacts.some((ref) => ref.path === artifact.path) || record.legacy.evidencePath === artifact.path))) fail('PRIVACY_ARTIFACT_SHARED', 'Another evidence record references the selected public payload.');
  const bytes = read(root, `${taskPath}/${artifact.path}`);
  if (hash(bytes) !== artifact.sha256 || bytes.length !== artifact.byteLength) fail('PRIVACY_ARTIFACT_CHANGED', 'The public payload does not match its recorded byte binding.');
  const projection = read(root, `${taskPath}/EVIDENCE.md`);
  const before = { ledger: hash(ledger), record: hash(parsed.lines[targetIndex].replace(/\r?\n$/, '')), artifact: hash(bytes), artifactBytes: bytes.length,
    projection: hash(projection), task: hash(read(root, `${taskPath}/TASK.md`)), handoff: hash(read(root, `${taskPath}/HANDOFF.md`)), board: hash(read(root, 'docs/TASK_BOARD.md')) };
  const base: Omit<UnpublishedPrivacyPlan, 'planHash'> = { schemaVersion: 'hadara.unpublishedEvidencePrivacy.plan.v1', taskId: input.taskId, evidenceId: input.evidenceId,
    reason: REASON, publicSummary: UNPUBLISHED_PRIVACY_SUMMARY, originalOutcome: target.outcome, originalTime: target.time, before };
  const plan: UnpublishedPrivacyPlan = { ...base, planHash: hash(JSON.stringify(base)) };
  return { taskPath, artifactPath: artifact.path, ledger, artifact: bytes, projection, ...parsed, targetIndex, target, plan };
}

function loadJournal(root: string, input: UnpublishedPrivacyInput): { journal: Journal; ledger: string; projection: string } {
  const raw = readAbsolute(journalFile(root, input.taskId, input.planHash!));
  let journal: Journal;
  try { journal = JSON.parse(raw.toString('utf8')) as Journal; } catch { return fail('PRIVACY_RECOVERY_CORRUPT', 'The private recovery journal is invalid.'); }
  if (journal.schemaVersion !== 'hadara.unpublishedEvidencePrivacy.prepared.v1' || journal.plan?.taskId !== input.taskId
    || journal.plan.evidenceId !== input.evidenceId || journal.plan.planHash !== input.planHash || !isSafeRelativePath(journal.taskPath)
    || !journal.taskPath.startsWith(`tasks/${input.taskId}-`) || !isSafeRelativePath(journal.artifactPath) || !journal.artifactPath.startsWith('artifacts/')) fail('PRIVACY_RECOVERY_CORRUPT', 'The private recovery identity is invalid.');
  const { planHash, ...base } = journal.plan;
  if (hash(JSON.stringify(base)) !== planHash || base.reason !== REASON || base.publicSummary !== UNPUBLISHED_PRIVACY_SUMMARY) fail('PRIVACY_RECOVERY_CORRUPT', 'The reviewed plan identity failed verification.');
  assertOpenAndUnpublished(root, input.taskId, journal.taskPath, journal.plan);
  assertPrivateDestinations(root, input.taskId);
  const originals = verifyPreparedPrivate(root, journal);
  const parsed = validateLedger(originals.ledger, input.taskId);
  const index = parsed.lines.findIndex((line) => line.trim() && JSON.parse(line).id === input.evidenceId);
  if (index < 0 || hash(parsed.lines[index].replace(/\r?\n$/, '')) !== journal.plan.before.record) fail('PRIVACY_RECOVERY_CORRUPT', 'The original evidence identity failed verification.');
  const original = JSON.parse(parsed.lines[index]) as EvidenceV2IndexRecord;
  if (original.artifacts.length !== 1 || original.artifacts[0].path !== journal.artifactPath || original.artifacts[0].sha256 !== journal.plan.before.artifact
    || original.id !== journal.replacement.id || original.time !== journal.plan.originalTime || original.outcome !== journal.plan.originalOutcome
    || JSON.stringify(replacementRecord(original, journal.replacement.privateArtifact!)) !== JSON.stringify(journal.replacement)) fail('PRIVACY_RECOVERY_CORRUPT', 'The private replacement differs from the reviewed original event.');
  const audit = journal.correction;
  if (!isValidV2Record(audit, input.taskId) || audit.fingerprint !== createEvidenceV2Fingerprint(audit) || audit.category !== 'audit' || audit.outcome !== 'recorded'
    || audit.visibility !== 'public' || audit.legacy.kind !== 'note' || audit.legacy.result !== 'unknown' || audit.artifacts.length || audit.privateArtifact
    || audit.summary !== correctionSummary(journal.plan) || audit.idempotencyKey !== `unpublished-privacy:${planHash}`
    || JSON.stringify(audit.tags) !== JSON.stringify(['unpublished-privacy-correction', `privacy-target:${input.evidenceId}`, `privacy-plan:${planHash}`])) fail('PRIVACY_RECOVERY_CORRUPT', 'The correction audit failed verification.');
  const ledger = replaceAndAppend(parsed.lines, index, journal.replacement, audit);
  const projection = renderEvidenceProjection(validateLedger(Buffer.from(ledger), input.taskId).records, readTaskEvidenceDocs(path.join(root, journal.taskPath)));
  if (hash(ledger) !== journal.ledgerDigest || hash(projection) !== journal.projectionDigest) fail('PRIVACY_RECOVERY_CORRUPT', 'Prepared publication hashes failed verification.');
  return { journal, ledger, projection };
}

function verifyPreparedPrivate(root: string, journal: Journal): { ledger: Buffer } {
  const directory = recoveryDirectory(root, journal.plan.taskId, journal.plan.planHash);
  assertPrivateOperationalPathIgnored(root, ['original-ledger.bin', 'original-artifact.bin', 'original-projection.bin', 'prepared.json', 'receipt.json']
    .map((file) => portable(path.relative(root, path.join(directory, file)))));
  const ledger = readAbsolute(path.join(directory, 'original-ledger.bin'));
  const artifact = readAbsolute(path.join(directory, 'original-artifact.bin'));
  if (hash(ledger) !== journal.plan.before.ledger || hash(artifact) !== journal.plan.before.artifact || artifact.length !== journal.plan.before.artifactBytes
    || hash(readAbsolute(path.join(directory, 'original-projection.bin'))) !== journal.plan.before.projection) fail('PRIVACY_RECOVERY_CORRUPT', 'An exact private preimage failed verification.');
  if (!journal.replacement.privateArtifact || journal.replacement.privateArtifact.sha256 !== journal.plan.before.artifact
    || journal.replacement.privateArtifact.byteLength !== journal.plan.before.artifactBytes) fail('PRIVACY_RECOVERY_CORRUPT', 'The private binding differs from the original payload.');
  verifyBoundPrivateEvidenceArtifact(root, journal.plan.taskId, journal.plan.evidenceId, journal.replacement.privateArtifact);
  const paths = privateEvidenceBindingPaths(journal.plan.taskId, journal.replacement.privateArtifact.manifestId);
  const portableRoot = resolveHadaraPaths({ projectRoot: root }).portableRoot;
  assertPrivateOperationalPathIgnored(root, [portable(path.relative(root, path.join(portableRoot, paths.artifactPath))), portable(path.relative(root, path.join(portableRoot, paths.manifestPath)))]);
  return { ledger };
}

function replacementRecord(original: EvidenceV2IndexRecord, privateArtifact: NonNullable<EvidenceV2IndexRecord['privateArtifact']>): EvidenceV2IndexRecord {
  const replacement: EvidenceV2IndexRecord = { ...original, visibility: 'private', summary: UNPUBLISHED_PRIVACY_SUMMARY, artifacts: [], privateArtifact,
    legacy: { kind: original.legacy.kind, result: original.legacy.result } };
  replacement.fingerprint = createEvidenceV2Fingerprint(replacement);
  return replacement;
}
function correctionSummary(plan: UnpublishedPrivacyPlan): string {
  return `Unpublished evidence privacy correction; original event ${plan.evidenceId}; original record ${plan.before.record}; original artifact ${plan.before.artifact}; reason ${REASON}; outcome unchanged.`;
}
function replaceAndAppend(lines: string[], index: number, replacement: EvidenceV2IndexRecord, correction: EvidenceV2IndexRecord): string {
  const next = [...lines];
  next[index] = JSON.stringify(replacement) + (lines[index].endsWith('\r\n') ? '\r\n' : '\n');
  return next.join('') + JSON.stringify(correction) + '\n';
}
function validateLedger(bytes: Buffer, taskId: string): { lines: string[]; records: EvidenceV2IndexRecord[] } {
  const text = bytes.toString('utf8');
  if (!Buffer.from(text).equals(bytes) || !text.endsWith('\n')) fail('PRIVACY_LEDGER_INVALID', 'The ledger must be complete UTF-8 JSONL.');
  const lines = text.match(/[^\n]*\n/g)!;
  const records: EvidenceV2IndexRecord[] = [];
  const ids = new Set<string>();
  for (const line of lines) {
    if (!line.trim()) continue;
    let record: EvidenceV2IndexRecord;
    try { record = JSON.parse(line) as EvidenceV2IndexRecord; } catch { return fail('PRIVACY_LEDGER_INVALID', 'A ledger row is malformed.'); }
    if (!isValidV2Record(record, taskId) || !new RegExp(`^ev:${taskId}:[a-f0-9]{24}$`).test(record.id) || ids.has(record.id)
      || createEvidenceV2Fingerprint(record) !== record.fingerprint || validateEvidenceResultOutcomeCompatibility({ result: record.legacy.result, outcome: record.outcome })) fail('PRIVACY_LEDGER_INVALID', 'A ledger identity, fingerprint or outcome failed validation.');
    if (record.tags.includes('close-proof') || record.closeEvidenceSnapshot) fail('PRIVACY_CAPSULE_CLOSED', 'Capsules with close evidence cannot be corrected by this unpublished-only owner.');
    ids.add(record.id); records.push(record);
  }
  return { lines, records };
}

function assertOpenAndUnpublished(root: string, taskId: string, taskPath: string, plan?: UnpublishedPrivacyPlan): void {
  assertLegacyProjectAuthority(root);
  if (!isSafeRelativePath(taskPath) || !taskPath.startsWith(`tasks/${taskId}-`) || taskPath.split('/').length !== 2) fail('PRIVACY_PATH_INVALID', 'The capsule path is invalid.');
  assertUnpublished(root, taskId);
  const task = read(root, `${taskPath}/TASK.md`);
  const handoff = read(root, `${taskPath}/HANDOFF.md`);
  const board = read(root, 'docs/TASK_BOARD.md');
  const status = (bytes: Buffer) => parseMarkdownRows(bytes.toString('utf8')).find((cells) => cells[0]?.toLowerCase() === 'status')?.[1];
  if (![status(task), status(handoff)].every((value) => ['Draft', 'In Progress', 'Blocked'].includes(value ?? ''))
    || parseTaskBoard(board.toString('utf8')).rows.some((row) => row.id === taskId && !['Draft', 'In Progress', 'Blocked'].includes(row.status))) fail('PRIVACY_CAPSULE_CLOSED', 'Only an open Draft, In Progress or Blocked file capsule may use this owner.');
  if (plan && (hash(task) !== plan.before.task || hash(handoff) !== plan.before.handoff || hash(board) !== plan.before.board)) fail('PRIVACY_PLAN_STALE', 'The reviewed lifecycle documents changed and were preserved.');
}
function assertUnpublished(root: string, taskId: string): void {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.toUpperCase().startsWith('GIT_')) delete env[key];
  env.GIT_OPTIONAL_LOCKS = '0'; env.GIT_NO_REPLACE_OBJECTS = '1'; env.LC_ALL = 'C'; env.LANG = 'C';
  const git = (args: string[]) => {
    const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, windowsHide: true, env });
    if (result.error || result.signal || result.status !== 0) fail('PRIVACY_GIT_UNAVAILABLE', 'Git publication state could not be verified.');
    return result.stdout;
  };
  const top = git(['rev-parse', '--show-toplevel']);
  if (!top.endsWith('\n') || existingPathIdentity(top.replace(/\r?\n$/, '')) !== existingPathIdentity(root)) fail('PRIVACY_GIT_UNAVAILABLE', 'The selected project must be its actual Git worktree root.');
  if (git(['rev-parse', '--is-shallow-repository']).trim() !== 'false') fail('PRIVACY_GIT_HISTORY_INCOMPLETE', 'An unpublished-history check requires a complete local Git history.');
  // Titles can change while the canonical task identity remains the same. Include
  // reflog-only commits so a local reset cannot turn prior publication into absence.
  const namespace = `:(top,glob)tasks/${taskId}-*/**`;
  if (git(['ls-files', '--cached', '-z', '--', namespace]) || git(['log', '--all', '--reflog', '--full-history', '--format=%H', '--max-count=1', '--', namespace]).trim()) fail('PRIVACY_ALREADY_PUBLISHED', 'Any indexed or previously committed content in this task namespace makes this correction unavailable.');
  if (git(['ls-files', '--cached', '-z', '--', ':(top,literal).hadara/local'])) fail('PRIVACY_PRIVATE_LOCATION_UNSUPPORTED', 'The private recovery tree must contain no indexed content.');
}
function assertPrivateDestinations(root: string, taskId: string): void {
  const portableRoot = resolveHadaraPaths({ projectRoot: root }).portableRoot;
  const relative = portable(path.relative(root, portableRoot));
  if (!isSafeRelativePath(relative) || !relative.startsWith('.hadara/local/')) fail('PRIVACY_PRIVATE_LOCATION_UNSUPPORTED', 'This narrow correction requires an ignored project-local portable store.');
  // Requiring the whole local tree to be excluded prevents a narrower filename
  // exception from exposing the random manifest name before its binding is known.
  const targets = ['.hadara/local', `.hadara/local/evidence-privacy/${taskId}/probe.bin`, unpublishedPrivacyPendingPath(taskId), `${relative}/data/private-evidence/${taskId}/probe.bin`];
  for (const target of targets) assertNoSymlinkComponents(path.join(root, target));
  assertPrivateOperationalPathIgnored(root, targets);
}
function verifyPublished(root: string, journal: Journal, ledger: string, projection: string, completed: boolean): void {
  assertOpenAndUnpublished(root, journal.plan.taskId, journal.taskPath, journal.plan);
  const current = read(root, `${journal.taskPath}/evidence.jsonl`).toString('utf8');
  if (completed ? !current.startsWith(ledger) : current !== ledger) fail('PRIVACY_RECOVERY_CONFLICT', 'The published evidence bytes differ from the correction journal.');
  validateLedger(Buffer.from(current), journal.plan.taskId);
  if (completed && current !== ledger) {
    if (hash(read(root, `${journal.taskPath}/EVIDENCE.md`)) !== hash(renderEvidenceProjection(validateLedger(Buffer.from(current), journal.plan.taskId).records, readTaskEvidenceDocs(path.join(root, journal.taskPath))))) fail('PRIVACY_RECOVERY_CONFLICT', 'The current public projection is inconsistent with the ledger.');
  } else if (hash(read(root, `${journal.taskPath}/EVIDENCE.md`)) !== hash(projection)) fail('PRIVACY_RECOVERY_CONFLICT', 'The public projection does not match its prepared state.');
  verifyPreparedPrivate(root, journal);
  if (completed && fs.existsSync(path.join(root, journal.taskPath, journal.artifactPath))) fail('PRIVACY_RECOVERY_CONFLICT', 'An original public payload reappeared after correction and was preserved.');
}
function readReceipt(root: string, journal: Journal): UnpublishedPrivacyReceipt | undefined {
  const file = receiptFile(root, journal);
  if (!fs.existsSync(file)) return undefined;
  let receipt: UnpublishedPrivacyReceipt;
  try { receipt = JSON.parse(readAbsolute(file).toString('utf8')) as UnpublishedPrivacyReceipt; } catch { return fail('PRIVACY_RECOVERY_CORRUPT', 'The completion receipt is invalid.'); }
  const expected = { schemaVersion: 'hadara.unpublishedEvidencePrivacy.receipt.v1', taskId: journal.plan.taskId, evidenceId: journal.plan.evidenceId,
    planHash: journal.plan.planHash, correctionEvidenceId: journal.correction.id, originalLedgerDigest: journal.plan.before.ledger,
    originalRecordDigest: journal.plan.before.record, originalArtifactDigest: journal.plan.before.artifact, publishedLedgerDigest: journal.ledgerDigest,
    publicProjectionDigest: journal.projectionDigest, originalOutcome: journal.plan.originalOutcome, reason: REASON };
  if (Object.keys(receipt).length !== Object.keys(expected).length + 2 || Object.entries(expected).some(([key, value]) => receipt[key as keyof UnpublishedPrivacyReceipt] !== value)
    || !/^\d{4}-\d{2}-\d{2}T/.test(receipt.completedAt) || !['synced', 'not-supported'].includes(receipt.directorySync)) fail('PRIVACY_RECOVERY_CORRUPT', 'The completion receipt does not match the prepared correction.');
  return receipt;
}
function publish(root: string, relative: string, text: string, beforeHash: string): void {
  const current = hash(read(root, relative));
  if (current === hash(text)) return;
  if (current !== beforeHash) fail('PRIVACY_RECOVERY_CONFLICT', 'A publication target changed and was preserved.');
  const write = prepareAtomicTextFileWrite(root, relative, text);
  try {
    const fd = fs.openSync(write.tempPath, 'r+'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    if (hash(read(root, relative)) !== beforeHash) fail('PRIVACY_PLAN_STALE', 'The publication target changed before atomic replacement.');
    commitPreparedAtomicTextFileWrite(write);
    syncOperationalDirectory(path.dirname(write.targetPath));
  } finally { cleanupPreparedAtomicTextFileWrite(write); }
}
function ensurePrivateDirectory(root: string, directory: string): void {
  assertNoSymlinkComponents(directory);
  assertPrivateOperationalPathIgnored(root, [portable(path.relative(root, path.join(directory, 'probe.bin')))]);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  assertNoSymlinkComponents(directory);
}
function privateWriteOnce(root: string, file: string, content: string | Buffer): void {
  assertNoSymlinkComponents(file);
  assertPrivateOperationalPathIgnored(root, [portable(path.relative(root, file))]);
  const bytes = typeof content === 'string' ? Buffer.from(content) : content;
  if (fs.existsSync(file)) { if (!readAbsolute(file).equals(bytes)) fail('PRIVACY_RECOVERY_CORRUPT', 'A private recovery file differs from its expected bytes.'); return; }
  const fd = fs.openSync(file, 'wx', 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  syncOperationalDirectory(path.dirname(file));
}
function removePending(file: string, expected: string): void {
  if (readAbsolute(file).toString('utf8') !== expected) fail('PRIVACY_RECOVERY_CONFLICT', 'A different pending correction was preserved.');
  fs.unlinkSync(file); syncOperationalDirectory(path.dirname(file));
}
function pendingBytes(journal: Journal): string { return JSON.stringify({ schemaVersion: 'hadara.unpublishedEvidencePrivacy.pending.v1', taskId: journal.plan.taskId, evidenceId: journal.plan.evidenceId, planHash: journal.plan.planHash }) + '\n'; }
function validateInput(input: UnpublishedPrivacyInput): void {
  if (!/^T-\d{4}$/.test(input.taskId) || !new RegExp(`^ev:${input.taskId}:[a-f0-9]{24}$`).test(input.evidenceId) || input.planHash !== undefined && !HASH.test(input.planHash)) fail('PRIVACY_INPUT_INVALID', 'Canonical task/evidence identities and a valid optional reviewed hash are required.');
}
function recoveryDirectory(root: string, taskId: string, planHash: string): string { return path.join(root, '.hadara/local/evidence-privacy', taskId, planHash.slice(7)); }
function journalFile(root: string, taskId: string, planHash: string): string { return path.join(recoveryDirectory(root, taskId, planHash), 'prepared.json'); }
function receiptFile(root: string, journal: Journal): string { return path.join(recoveryDirectory(root, journal.plan.taskId, journal.plan.planHash), 'receipt.json'); }
function read(root: string, relative: string): Buffer { if (!isSafeRelativePath(relative)) return fail('PRIVACY_PATH_INVALID', 'The selected path is invalid.'); return readAbsolute(path.join(root, relative)); }
function readAbsolute(file: string): Buffer {
  assertNoSymlinkComponents(file);
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > LIMIT) fail('PRIVACY_PATH_INVALID', 'Evidence correction requires bounded ordinary files without shared hard links.');
  return readStableProjectStoreFile(file, LIMIT);
}
function hash(bytes: string | Buffer): string { return `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`; }
function portable(value: string): string { return value.split(path.sep).join('/'); }
function fail(code: string, message: string): never { throw new UnpublishedEvidencePrivacyError(code, message); }
