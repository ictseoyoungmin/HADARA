import crypto from 'node:crypto';
import { redactSecrets } from '../core/redaction';
import type { HistoricalCapsuleSnapshot, OperationalCapsuleSnapshot } from '../storage/sqlite-operational-types';
import { OperationalInputError } from './operational-store-input';
import { operationalCapsuleReference, operationalReadDigest, publicOperationalSnapshot, publicHistoricalSnapshot, type OperationalReadModel } from './operational-read-model';

export const OPERATIONAL_DOCUMENT_MAX_BYTES = 16 * 1024 * 1024;
export const OPERATIONAL_MARKDOWN_TEMPLATE = 'hadara.markdown.v1' as const;
export const OPERATIONAL_DOCUMENT_VIEWS = ['TASK', 'HANDOFF', 'EVIDENCE', 'BOARD'] as const;
export type OperationalDocumentView = (typeof OPERATIONAL_DOCUMENT_VIEWS)[number];
export interface OperationalDocument {
  schemaVersion: 'hadara.store.document.v1';
  templateVersion: typeof OPERATIONAL_MARKDOWN_TEMPLATE;
  view: OperationalDocumentView;
  content: string;
  sha256: string;
  byteLength: number;
  snapshotDigest: string;
  taskId?: string;
  revision?: number;
}

export type OperationalRenderedDocument = OperationalDocument;

/** Pure document projection: no filesystem, writer, environment or wall-clock input. */
export function renderOperationalDocument(model: OperationalReadModel, view: OperationalDocumentView): OperationalDocument {
  if (!OPERATIONAL_DOCUMENT_VIEWS.includes(view)) throw new OperationalInputError('STORE_DOCUMENT_VIEW_INVALID', 'Select TASK, HANDOFF, EVIDENCE, or BOARD.');
  if (!model.ok || !model.store || !model.inspection) throw new OperationalInputError('STORE_DOCUMENT_READ_FAILED', 'A complete successful store snapshot is required to render a document.');
  if (view !== 'BOARD' && !model.snapshot && !model.historical) throw new OperationalInputError('STORE_DOCUMENT_TASK_REQUIRED', 'Select a capsule to render TASK, HANDOFF, or EVIDENCE.');
  if (view !== 'BOARD' && !model.snapshot && model.historical) return renderHistoricalDocument(model, view, publicHistoricalSnapshot(model.historical));
  const snapshot = model.snapshot && publicOperationalSnapshot(model.snapshot);
  const publicModel = { ...model, ...(snapshot ? { snapshot } : {}) };
  const snapshotDigest = operationalReadDigest(publicModel, view === 'BOARD');
  const title = view === 'BOARD' ? '# Task Board' : `# ${view} — ${inline(snapshot!.identity.alias)} · ${inline(snapshot!.title)}`;
  const provenance = [
    ['Project', model.store.projectId], ['Store', model.store.storeId], ['Generation', model.store.generation],
    ['Store schema', String(model.store.schemaVersion)], ['Template', OPERATIONAL_MARKDOWN_TEMPLATE], ['Visibility', 'public'], ['Snapshot', snapshotDigest],
    ...(view === 'BOARD' ? [] : [['Capsule', operationalCapsuleReference(snapshot!.identity.id, snapshot!.contentRevision.revision)],
      ['Alias', snapshot!.identity.alias], ['Revision', String(snapshot!.contentRevision.revision)],
      ['Revision digest', snapshot!.contentRevision.digest], ['Recorded lifecycle', snapshot!.lifecycle.recordedStatus ?? 'Unknown']])
  ];
  const body = view === 'BOARD' ? renderBoard(model) : view === 'TASK' ? renderTask(snapshot!)
    : view === 'HANDOFF' ? renderHandoff(snapshot!) : renderEvidence(snapshot!);
  const rendered = redactSecrets(`${title}\n\n> Generated read-only document view. Editing or deleting this file does not change stored capsule state.\n> Public evidence and references only; private material is omitted. This document is not a recovery bundle.\n\n## Snapshot provenance\n\n${table(['Field', 'Value'], provenance)}\n\n${body}`).replace(/\r\n?/g, '\n').replace(/\n*$/, '\n');
  // JSON can preserve lone surrogates; a public UTF-8 view must describe its actual bytes.
  const content = Buffer.from(rendered, 'utf8').toString('utf8');
  const byteLength = Buffer.byteLength(content, 'utf8');
  if (byteLength > OPERATIONAL_DOCUMENT_MAX_BYTES) throw new OperationalInputError('DOCUMENT_TOO_LARGE', 'The document exceeds the 16 MiB UTF-8 output limit.');
  return {
    schemaVersion: 'hadara.store.document.v1', templateVersion: OPERATIONAL_MARKDOWN_TEMPLATE, view, content,
    sha256: `sha256:${crypto.createHash('sha256').update(content, 'utf8').digest('hex')}`,
    byteLength, snapshotDigest,
    ...(view === 'BOARD' ? {} : { taskId: snapshot!.identity.id, revision: snapshot!.contentRevision.revision })
  };
}


function renderHistoricalDocument(model: OperationalReadModel, view: OperationalDocumentView, snapshot: HistoricalCapsuleSnapshot): OperationalDocument {
  const snapshotDigest = operationalReadDigest({ ...model, historical: snapshot }, false);
  const authored = snapshot.authored;
  const body = view === 'HANDOFF' ? markdownSection('Historical handoff', authored.handoffMarkdown)
    : view === 'EVIDENCE' ? '## Historical public evidence\n\n' + table(['Evidence', 'Category', 'Outcome', 'Summary'],
      snapshot.evidence.map(record => [record.id, record.category, record.outcome, record.summary]))
    : [markdownSection('Goal', authored.goalMarkdown), markdownSection('Scope', authored.scopeMarkdown), markdownSection('Plan', authored.planMarkdown),
      markdownSection('Acceptance', authored.acceptanceMarkdown), markdownSection('Validation', authored.validationMarkdown), markdownSection('Risks', authored.risksMarkdown)].join('\n\n');
  const content = Buffer.from(redactSecrets(`# ${view} — ${inline(snapshot.identity.alias)} · ${inline(snapshot.title)}\n\n`
    + '> Generated historical view. Import preserves the original facts; it does not establish a new closed-valid proof.\n'
    + '> Public evidence only. Raw source locators and private evidence remain in the retained inventory.\n\n'
    + table(['Field', 'Value'], [['Project', model.store!.projectId], ['Store', model.store!.storeId], ['Generation', model.store!.generation],
      ['Capsule', operationalCapsuleReference(snapshot.identity.id, snapshot.contentRevision.revision)], ['Snapshot', snapshotDigest],
      ['Recorded lifecycle', snapshot.lifecycle.rawStatus], ['Historical proof', 'Not reverified'],
      ['Unresolved references', String(snapshot.importedHistory.unresolvedReferences.filter(ref => !ref.resolved).length)]])
    + '\n\n' + body + '\n').replace(/\r\n?/g, '\n'), 'utf8').toString('utf8');
  const byteLength = Buffer.byteLength(content, 'utf8');
  if (byteLength > OPERATIONAL_DOCUMENT_MAX_BYTES) throw new OperationalInputError('DOCUMENT_TOO_LARGE', 'The document exceeds the 16 MiB UTF-8 output limit.');
  return { schemaVersion: 'hadara.store.document.v1', templateVersion: OPERATIONAL_MARKDOWN_TEMPLATE, view, content,
    sha256: `sha256:${crypto.createHash('sha256').update(content, 'utf8').digest('hex')}`, byteLength, snapshotDigest,
    taskId: snapshot.identity.id, revision: snapshot.contentRevision.revision };
}

function renderBoard(model: OperationalReadModel): string {
  const inspection = model.inspection!;
  return `## Capsules\n\n${table(['Alias', 'Title', 'Recorded lifecycle', 'Revision', 'Reference', 'Evidence frontier', 'Recorded proof'],
    inspection.tasks.map((task) => [task.identity.alias, task.title, task.lifecycle.recordedStatus ?? 'Unknown', String(task.contentRevision.revision),
      operationalCapsuleReference(task.identity.id, task.contentRevision.revision), String(task.evidenceFrontier), task.proofId ?? (task.historical ? 'Historical; not reverified' : 'None')]))}\n\n`
    + `Showing ${inspection.tasks.length} of ${inspection.taskCount} capsules. ${inspection.truncated ? 'This Board is truncated; request a larger limit or select a capsule explicitly.' : 'This Board includes all capsules in the selected store.'}\n\n`
    + 'A recorded proof ID is historical metadata. Select a capsule to assess current source applicability.\n';
}

function renderTask(snapshot: OperationalCapsuleSnapshot): string {
  const content = snapshot.content;
  return [
    markdownSection('Goal', content.goalMarkdown), markdownSection('Scope', content.scopeMarkdown), markdownSection('Plan', content.planMarkdown),
    '## Acceptance\n\n' + table(['ID', 'Criterion', 'Origin', 'Required', 'Deferrable', 'State', 'Evidence', 'Decisions', 'Risks', 'Follow-ups'],
      content.acceptance.map((item) => [item.id ?? '', item.criterion, item.origin, yesNo(item.required), yesNo(item.deferrable), item.status,
        refs(item.evidenceRefs), refs(item.decisionRefs), refs(item.riskRefs), refs(item.followUpRefs)])),
    '## Validation checks\n\n' + table(['ID', 'Check', 'Required', 'Provenance', 'Command digest', 'Evidence'],
      content.validationChecks.map((check) => [check.id, check.label, yesNo(check.required), check.requiredProvenance, check.argvHash, refs(check.evidenceRefs)])),
    renderRisks(snapshot),
    '## Decisions\n\n' + table(['ID', 'Summary'], (content.decisions ?? []).map((decision) => [decision.id, decision.summary])),
    markdownSection('Notes', content.notesMarkdown), proofSection(snapshot)
  ].join('\n\n') + '\n';
}

function renderHandoff(snapshot: OperationalCapsuleSnapshot): string {
  return ['pre-close', 'post-close'].map((phase) => `## ${phase === 'pre-close' ? 'Pre-close actions' : 'Post-close continuation'}\n\n`
    + table(['ID', 'Action', 'Disposition', 'Create task', 'Reason', 'Required reading', 'Resolution references'],
      snapshot.content.handoff.filter((item) => item.phase === phase).map((item) => [item.id, item.action, item.disposition,
        yesNo(item.createTaskAllowed), item.reason, refs(item.requiredReading), refs(item.resolutionRefs)])))
    .concat([renderRisks(snapshot), proofSection(snapshot)]).join('\n\n') + '\n';
}

function renderEvidence(snapshot: OperationalCapsuleSnapshot): string {
  const sections = [
    `## Evidence ledger\n\nStored frontier: ${snapshot.evidenceFrontier}. Public records shown: ${snapshot.evidence.length}. Private rows may leave sequence gaps.\n\n`
      + table(['Sequence', 'Evidence', 'Recorded at', 'Category', 'Outcome', 'Provenance', 'Check', 'Summary', 'Resolves', 'Supersedes'],
        snapshot.evidence.map((item) => [String(item.sequence), item.id, item.recordedAt, item.category, item.outcome, item.provenance,
          item.checkId ?? '', item.summary, refs(item.resolves), refs(item.supersedes)])),
    '## Execution intents\n\n' + table(['Attempt', 'Check', 'State', 'Definition digest', 'Command digest', 'Result', 'Interruption'],
      snapshot.attempts.map((attempt) => [attempt.id, attempt.checkId, attempt.state, attempt.definitionDigest, attempt.argvHash,
        attempt.evidenceId ?? '', attempt.interruptionEvidenceId ?? ''])),
    '## Public artifact references\n\n' + table(['Evidence', 'Type', 'Reference', 'SHA-256', 'Bytes', 'Availability'],
      snapshot.evidence.flatMap((item) => item.artifacts.map((artifact) => [item.id, artifact.artifactType, artifact.reference,
        artifact.sha256 ?? '', artifact.byteLength === undefined ? '' : String(artifact.byteLength), artifact.availability]))),
    proofSection(snapshot)
  ];
  return sections.join('\n\n') + '\n';
}

function renderRisks(snapshot: OperationalCapsuleSnapshot): string {
  return '## Risks\n\n' + table(['ID', 'Summary', 'Disposition', 'Evidence', 'Decisions'],
    snapshot.content.risks.map((risk) => [risk.id, risk.summary, risk.status, refs(risk.evidenceRefs), refs(risk.decisionRefs)]));
}

function proofSection(snapshot: OperationalCapsuleSnapshot): string {
  const proof = snapshot.proof;
  return '## Close proof\n\n' + table(['Field', 'Value'], [
    ['Recorded verdict', proof?.verdict ?? 'No close proof'], ['Current applicability', snapshot.proofApplicability],
    ...(proof ? [['Proof', proof.id], ['Final revision', String(proof.finalRevision)], ['Recorded at', proof.recordedAt],
      ['Basis digest', proof.evaluation.basisDigest], ['Evidence frontier', String(proof.evaluation.evidenceFrontier)],
      ['Qualifying evidence', refs(proof.evaluation.qualifyingEvidenceIds)]] : [])
  ]) + '\n\nRecorded completion and current source applicability are separate observations.';
}

function markdownSection(title: string, value: string): string {
  return `## ${title}\n\n${value.length ? value : '_No authored content._'}`;
}

function refs(values: readonly string[] | undefined): string { return values?.join('\n') ?? ''; }
function yesNo(value: boolean | undefined): string { return value === undefined ? '' : value ? 'Yes' : 'No'; }

/** Table cells are authored text, not structural Markdown or active HTML. */
function inline(value: string): string {
  return value.replace(/\r\n?/g, '\n').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/\\/g, '\\\\').replace(/([`*_\[\]])/g, '\\$1').replace(/\|/g, '&#124;').replace(/\n/g, '<br>');
}

function table(headers: string[], rows: string[][]): string {
  return [`| ${headers.map(inline).join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.map(inline).join(' | ')} |`)].join('\n');
}
