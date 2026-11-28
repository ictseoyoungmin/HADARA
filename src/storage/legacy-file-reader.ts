import { assertLegacyProjectAuthority } from '../services/project-store-authority';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeEvidenceRecord } from '../evidence/normalizer';
import { parseEvidenceIndexFile, type EvidenceListRecord } from '../services/evidence-list';
import { parseMarkdownRows, readMarkdownSection } from '../services/markdown-table';
import { TASK_STATUS_TOKENS } from '../services/controlled-vocabulary';
import { analyzeAcceptanceRows, parseAcceptanceRows } from '../task/acceptance';
import { continuationFromTaskHandoffStep } from '../task/handoff-continuation';
import { readHandoffContinuationSection } from '../task/handoff-sections';
import { findTaskCapsule, listTaskCapsules, type TaskCapsule } from '../task/task-capsule';
import type { CapsuleEvidence, CapsuleHandoffItem, CapsuleSnapshot, CapsuleSummary, CapsuleValidationDefinition } from './capsule-domain';
import {
  LEGACY_CAPSULE_CAPABILITIES,
  type LegacyCapsuleListSnapshot,
  type CapsuleQuery,
  type LegacyCapsuleReader,
  type CapsuleReadSnapshot,
  type LegacyCapsuleSummaryEntry
} from './capsule-store';

const PUBLIC_READ_FILES = ['TASK.md', 'EVIDENCE.md', 'evidence.jsonl', 'HANDOFF.md'];

export function createLegacyFileReader(projectRoot: string): LegacyCapsuleReader {
  assertLegacyProjectAuthority(projectRoot);
  return new LegacyFileReader(projectRoot);
}

class LegacyFileReader implements LegacyCapsuleReader {
  readonly capabilities = LEGACY_CAPSULE_CAPABILITIES;

  constructor(private readonly projectRoot: string) {}

  readSnapshot(query: { kind: 'list' }): LegacyCapsuleListSnapshot;
  readSnapshot(query: { kind: 'task'; taskId: string; includePrivate?: boolean }): CapsuleReadSnapshot;
  readSnapshot(query: CapsuleQuery): LegacyCapsuleListSnapshot | CapsuleReadSnapshot {
    assertLegacyProjectAuthority(this.projectRoot);
    if (query.kind === 'list') {
      return { ok: true, capsules: listTaskCapsules(this.projectRoot).map((task) => readLegacyTaskSummary(this.projectRoot, task)) };
    }
    const task = findTaskCapsule(this.projectRoot, query.taskId);
    if (!task) {
      return { ok: false, taskId: query.taskId, issues: [{ severity: 'error', code: 'TASK_NOT_FOUND', message: `Task Capsule not found: ${query.taskId}` }] };
    }

    const files = Object.fromEntries(PUBLIC_READ_FILES.map((name) => [name, readOptional(path.join(task.dir, name))]));
    const authoredDocuments = Object.fromEntries(fs.readdirSync(task.dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'EVIDENCE.md')
      .map((entry) => entry.name).sort()
      .map((name) => [name, files[name] ?? readOptional(path.join(task.dir, name))]));
    const parsed = parseEvidenceIndexFile(path.join(task.dir, 'evidence.jsonl'), task.id);
    const evidenceIndex = parsed.records.filter((record) => query.includePrivate === true || record.visibility !== 'private');
    // Preserve the public v1 parser's filtering, redaction, source lines, and ordering.
    files['evidence.jsonl'] = evidenceIndex.length ? `${evidenceIndex.map((record) => JSON.stringify(record)).join('\n')}\n` : '';
    return {
      ok: !parsed.issues.some((issue) => issue.severity === 'error'),
      taskId: task.id,
      snapshot: projectLegacyCapsule(task, files, authoredDocuments, evidenceIndex, {
        includePrivate: query.includePrivate,
        artifactTaskDir: task.dir
      }),
      legacy: { ...legacyLocation(this.projectRoot, task), files, authoredDocuments, evidenceIndex },
      issues: parsed.issues
    };
  }
}

/** Pure semantic projection. Captured original bytes remain a separate authority. */
export function projectLegacyCapsule(
  task: TaskCapsule,
  files: Record<string, string>,
  authoredDocuments: Record<string, string>,
  evidenceIndex: EvidenceListRecord[],
  options: { includePrivate?: boolean; artifactTaskDir?: string } = {}
): CapsuleSnapshot {
    const taskContent = files['TASK.md'] ?? '';
    const acceptanceContent = authoredDocuments['ACCEPTANCE.md'] ?? readMarkdownSection(taskContent, '## Acceptance');
    const validationContent = authoredDocuments['TESTS.md'] ?? readMarkdownSection(taskContent, '## Validation');
    const acceptance = analyzeAcceptanceRows(parseAcceptanceRows(acceptanceContent));
    const { rows, ...acceptanceReadiness } = acceptance;
    const evidence = evidenceIndex.map((record) => toDomainEvidence(record, options.artifactTaskDir));
    const summary = summarizeLegacyTaskContent(task, taskContent);

    return {
        ...summary,
        contentRevision: {
          kind: 'content-digest',
          digest: hashContent(JSON.stringify(authoredDocuments)),
          scope: 'legacy-authored-documents',
          persisted: false
        },
        authored: {
          goalMarkdown: readMarkdownSection(taskContent, '## Goal'),
          scopeMarkdown: readMarkdownSection(taskContent, '## Scope'),
          planMarkdown: authoredDocuments['PLAN.md'] ?? readMarkdownSection(taskContent, '## Plan'),
          risksMarkdown: authoredDocuments['RISKS.md'] ?? readMarkdownSection(taskContent, '## Risks / Follow-ups'),
          acceptanceMarkdown: acceptanceContent,
          acceptance: rows,
          validationMarkdown: validationContent,
          validation: readValidationDefinitions(validationContent),
          handoffMarkdown: files['HANDOFF.md'] ?? '',
          handoff: readHandoffItems(files['HANDOFF.md'] ?? '', task.id)
        },
        evidence,
        evidenceVisibility: options.includePrivate === true ? 'including-private' : 'public',
        derived: {
          acceptanceReadiness: { ...acceptanceReadiness, scope: 'structured-table' },
          proof: { assessment: 'not-evaluated', scope: 'legacy-close-source', taggedEvidenceRefs: evidence.filter((record) => record.tags.includes('close-proof')).map((record) => record.id) },
          delivery: { support: 'unavailable-in-legacy', observations: [] }
        }
    };
}

export function readLegacyTaskSummary(projectRoot: string, task: TaskCapsule): LegacyCapsuleSummaryEntry {
  return { snapshot: summarizeLegacyTaskContent(task, readOptional(path.join(task.dir, 'TASK.md'))), legacy: legacyLocation(projectRoot, task) };
}

function summarizeLegacyTaskContent(task: TaskCapsule, content: string): CapsuleSummary {
  const tableStatus = content.match(/^\|\s*Status\s*\|\s*([^|]+?)\s*\|$/m)?.[1]?.trim();
  const sectionStatus = content.match(/^## Status\s*\n+([\s\S]*?)(?:\n## |\s*$)/m)?.[1]?.trim().split(/\r?\n/)[0]?.trim();
  const rawStatus = tableStatus || sectionStatus || 'Unknown';
  return {
    identity: { id: task.id, alias: task.id, kind: 'legacy-alias' },
    title: task.title,
    lifecycle: { owner: 'lifecycle-writer', recordedStatus: TASK_STATUS_TOKENS.find((status) => status.toLowerCase() === rawStatus.toLowerCase()) ?? null, rawStatus }
  };
}

function readValidationDefinitions(markdown: string): CapsuleValidationDefinition[] {
  return readTable(markdown).map((cells) => {
    const rawGate = cell(cells, 'Gate', 'Required', 'Required For Done', 'Required?');
    const gate = /^(yes|true|required)$/i.test(rawGate) ? true : /^(no|false|optional)$/i.test(rawGate) ? false : null;
    const command = cell(cells, 'Command');
    return { label: cell(cells, 'Check', 'Command'), ...(command ? { command } : {}), gate, rawGate, rawStatus: cell(cells, 'Status', 'Result', 'Latest Result'), evidenceText: cell(cells, 'Evidence'), cells };
  });
}

function readHandoffItems(markdown: string, taskId: string): CapsuleHandoffItem[] {
  return (['pre-close', 'post-close'] as const).flatMap((phase) => {
    const section = readHandoffContinuationSection(markdown, phase);
    return readTable(section.content).map((cells) => {
      const step = cell(cells, 'Step');
      const reason = cell(cells, 'Reason');
      const requiredReading = cell(cells, 'Required Reading');
      const rawDisposition = cell(cells, 'Disposition');
      const rawCreateTask = cell(cells, 'Create Task');
      const continuation = continuationFromTaskHandoffStep({ step, reason, requiredReading, disposition: rawDisposition, createTask: rawCreateTask, sourceTaskId: taskId, sourceCapsulePath: '' });
      return { phase, step, reason, requiredReading, rawDisposition, rawCreateTask, normalized: continuation ? { disposition: continuation.disposition, createTaskAllowed: continuation.createCommandAllowed === true } : null, legacyFallback: section.legacy, cells };
    });
  });
}

function readTable(markdown: string): Record<string, string>[] {
  const tables = markdown.split(/\r?\n\s*\r?\n/);
  return tables.flatMap((table) => {
    const [headers, ...rows] = parseMarkdownRows(table);
    if (!headers) return [];
    return rows.map((row) => Object.fromEntries(row.map((value, index) => [headers[index] ?? `column-${index + 1}`, value])));
  });
}

function cell(cells: Record<string, string>, ...names: string[]): string {
  for (const name of names) {
    const key = Object.keys(cells).find((value) => value.toLowerCase() === name.toLowerCase());
    if (key !== undefined) return cells[key];
  }
  return '';
}

export function toDomainEvidence(record: EvidenceListRecord, taskDir?: string): CapsuleEvidence {
  const normalized = normalizeEvidenceRecord(record, { lineNumber: record.sourceLine, taskDir });
  const { artifacts, legacy: _legacy, sourceLine: _sourceLine, ...facts } = normalized;
  return {
    ...facts,
    artifacts: artifacts.map((artifact, index) => ({
      reference: `${normalized.id}:artifact:${index + 1}`,
      visibility: artifact.visibility,
      artifactType: artifact.artifactType,
      ...(artifact.sha256 ? { sha256: artifact.sha256 } : {}),
      ...(artifact.byteLength !== undefined ? { byteLength: artifact.byteLength } : {}),
      availability: artifact.exists === undefined ? 'unchecked' : artifact.exists ? 'present-unverified' : 'missing'
    }))
  };
}

function legacyLocation(projectRoot: string, task: TaskCapsule): LegacyCapsuleSummaryEntry['legacy'] {
  return { capsule: path.relative(projectRoot, task.dir).split(path.sep).join('/'), slug: task.slug };
}

function readOptional(filePath: string): string {
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
}

function hashContent(content: string): string {
  return `sha256:${crypto.createHash('sha256').update(content, 'utf8').digest('hex')}`;
}
