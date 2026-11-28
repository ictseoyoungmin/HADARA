import type { PersistedEvidenceRecord } from '../evidence/evidence';
import type { TaskCapsule } from '../task/task-capsule';
import type { EvidenceListIssue } from './evidence-list';
import type { LegacyCapsuleSummaryEntry } from '../storage/capsule-store';
import { createLegacyFileReader, readLegacyTaskSummary } from '../storage/legacy-file-reader';

export interface TaskJsonSummary {
  id: string;
  title: string;
  status: string;
  slug: string;
  capsule: string;
}

export interface TaskListReport {
  schemaVersion: 'hadara.task.list.v1';
  command: 'task.list';
  ok: true;
  count: number;
  tasks: TaskJsonSummary[];
}

export interface TaskReadReport {
  schemaVersion: 'hadara.task.read.v1';
  command: 'task.read';
  ok: boolean;
  taskId: string;
  task?: TaskJsonSummary;
  files?: Record<string, string>;
  evidenceIndex?: PersistedEvidenceRecord[];
  issues: EvidenceListIssue[];
}

export interface TaskReadOptions {
  includePrivate?: boolean;
}

export function createTaskListReport(projectRoot: string): TaskListReport {
  const tasks = createLegacyFileReader(projectRoot).readSnapshot({ kind: 'list' }).capsules.map(projectSummary);
  return {
    schemaVersion: 'hadara.task.list.v1',
    command: 'task.list',
    ok: true,
    count: tasks.length,
    tasks
  };
}

export function createTaskReadReport(projectRoot: string, taskId: string, options: TaskReadOptions = {}): TaskReadReport {
  const result = createLegacyFileReader(projectRoot).readSnapshot({ kind: 'task', taskId, includePrivate: options.includePrivate });
  if (!result.snapshot || !result.legacy) {
    return {
      schemaVersion: 'hadara.task.read.v1',
      command: 'task.read',
      ok: false,
      taskId,
      issues: result.issues
    };
  }

  return {
    schemaVersion: 'hadara.task.read.v1',
    command: 'task.read',
    ok: result.ok,
    taskId: result.taskId,
    task: projectSummary({ snapshot: result.snapshot, legacy: result.legacy }),
    files: result.legacy.files,
    evidenceIndex: result.legacy.evidenceIndex,
    issues: result.issues
  };
}

export function formatTaskListReport(report: TaskListReport): string {
  return report.tasks.map((task) => `${task.id}\t${task.title}\t${task.capsule}`).join('\n');
}

export function summarizeTask(projectRoot: string, task: TaskCapsule): TaskJsonSummary {
  return projectSummary(readLegacyTaskSummary(projectRoot, task));
}

function projectSummary(entry: LegacyCapsuleSummaryEntry): TaskJsonSummary {
  return {
    id: entry.snapshot.identity.alias,
    title: entry.snapshot.title,
    status: entry.snapshot.lifecycle.rawStatus,
    slug: entry.legacy.slug,
    capsule: entry.legacy.capsule
  };
}
