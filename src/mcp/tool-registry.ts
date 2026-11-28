import { resolveProjectStoreAuthority } from '../services/project-store-authority';
import { OperationalInputError } from '../services/operational-store-input';
import { OperationalDomainError } from '../storage/operational-domain';
import { OperationalStoreError } from '../storage/sqlite-operational-runtime';
import { SqliteStoreError } from '../storage/sqlite-runtime';
import { redactSecrets } from '../core/redaction';
import { createEvidenceCollectReport } from '../cli/evidence-json';
import { writeAuditEvent } from '../core/audit';
import { resolveHadaraPaths } from '../core/paths';
import { createContextExportReport } from '../hermes/context-export';
import { createActiveRunResumeReport, safeCreateActiveRunProjection } from '../services/active-run-state';
import { createEvidenceListReport } from '../services/evidence-list';
import { createPolicyEvaluateReport } from '../services/policy-service';
import { createTaskListReport, createTaskReadReport } from '../services/task-read-model';
import { createToolsListReport } from '../services/tools-list';
import { HADARA_MCP_READ_CAPABILITIES, HADARA_MCP_STORE_READ_CAPABILITIES } from '../services/capability-registry';
import { readOperationalReadModel, type OperationalStoreSelection } from '../services/operational-read-model';
import { renderOperationalStoreReport } from '../services/operational-documents';
import { resolveSelectedOperationalStore } from '../services/operational-store-selection';
import { McpToolDefinition, McpToolDispatchError } from './tool-dispatch';
import { HADARA_MCP_EVIDENCE_ATTACH_SCHEMA, HADARA_MCP_STORE_TOOL_SCHEMAS, HADARA_MCP_TOOL_SCHEMAS } from './tool-schemas';

export interface McpToolRegistryOptions {
  enableEvidenceAttach?: boolean;
  developmentStore?: OperationalStoreSelection;
}

export function resolveMcpStoreSelection(projectRoot: string, options: McpToolRegistryOptions): OperationalStoreSelection | undefined {
  if (options.developmentStore !== undefined) return options.developmentStore;
  try {
    const authority = resolveProjectStoreAuthority(projectRoot);
    return authority.backend === 'sqlite' ? { dbPath: '@project', projectId: authority.projectId } : undefined;
  } catch (error) {
    throw new McpToolDispatchError({ severity: 'error', code: 'TOOL_INPUT_INVALID',
      message: selectionErrorMessage(error, 'Project authority could not be verified. No legacy fallback was attempted.') });
  }
}

export function createMcpToolRegistry(projectRoot: string, options: McpToolRegistryOptions = {}): McpToolDefinition[] {
  options = { ...options, developmentStore: resolveMcpStoreSelection(projectRoot, options) };
  if (options.developmentStore !== undefined) {
    assertDevelopmentStoreOptions(projectRoot, options);
    return HADARA_MCP_STORE_TOOL_SCHEMAS.map((metadata) => ({
      metadata, phaseAllowed: true,
      handler: (args) => handleDevelopmentStoreTool(projectRoot, metadata.name, args, options.developmentStore!)
    }));
  }
  const readTools: McpToolDefinition[] = HADARA_MCP_TOOL_SCHEMAS.map((metadata) => ({
    metadata,
    phaseAllowed: true,
    handler: (args) => handleReadOnlyTool(projectRoot, metadata.name, args, options)
  }));
  if (!options.enableEvidenceAttach) return readTools;
  return [
    ...readTools,
    {
      metadata: HADARA_MCP_EVIDENCE_ATTACH_SCHEMA,
      phaseAllowed: true,
      handler: (args: Record<string, unknown>) => handleEvidenceAttachTool(projectRoot, args)
    }
  ];
}

function assertDevelopmentStoreOptions(projectRoot: string, options: McpToolRegistryOptions): void {
  const selected = options.developmentStore as unknown;
  if (selected === null || typeof selected !== 'object' || Array.isArray(selected)
    || Object.keys(selected).some((key) => key !== 'dbPath' && key !== 'projectId')
    || typeof (selected as OperationalStoreSelection).dbPath !== 'string'
    || typeof (selected as OperationalStoreSelection).projectId !== 'string') {
    throw new McpToolDispatchError({ severity: 'error', code: 'TOOL_INPUT_INVALID', message: 'A SQLite selection requires both dbPath and projectId.' });
  }
  if (options.enableEvidenceAttach) {
    throw new McpToolDispatchError({ severity: 'error', code: 'TOOL_WRITE_FORBIDDEN', message: 'The SQLite MCP profile is read-only. Evidence attach is available only in the separately selected legacy profile.' });
  }
  try {
    resolveSelectedOperationalStore(projectRoot, options.developmentStore!.dbPath,
      { expectedProjectId: options.developmentStore!.projectId, readOnly: true });
  } catch (error) {
    throw new McpToolDispatchError({ severity: 'error', code: 'TOOL_INPUT_INVALID', message: selectionErrorMessage(error, 'The store path and project identity must be valid selections. No legacy fallback was attempted.') });
  }
}

function selectionErrorMessage(error: unknown, fallback: string): string {
  return error instanceof OperationalInputError || error instanceof OperationalDomainError || error instanceof OperationalStoreError || error instanceof SqliteStoreError
    ? redactSecrets(`${error.code}: ${error.message}`).slice(0, 2048) : fallback;
}

function handleDevelopmentStoreTool(projectRoot: string, name: string, args: Record<string, unknown>, selection: OperationalStoreSelection): unknown {
  const options = { ...selection, taskId: typeof args.taskId === 'string' ? args.taskId : undefined,
    limit: typeof args.limit === 'number' ? args.limit : undefined };
  switch (name) {
    case 'hadara.store.read':
      return readOperationalReadModel(projectRoot, options);
    case 'hadara.store.render':
      return renderOperationalStoreReport(projectRoot, { ...options, view: args.view as 'TASK' | 'HANDOFF' | 'EVIDENCE' | 'BOARD' });
    case 'hadara.policy.evaluate':
      return createPolicyEvaluateReport(String(args.command), typeof args.mode === 'string' ? args.mode : 'assisted');
    case 'hadara.tools.list': {
      const report = createToolsListReport();
      return { ...report, surfaces: { ...report.surfaces, mcp: [
        ...HADARA_MCP_STORE_READ_CAPABILITIES,
        ...HADARA_MCP_READ_CAPABILITIES.filter(({ name: toolName }) => toolName === 'hadara.policy.evaluate' || toolName === 'hadara.tools.list')
      ].map(({ surface }) => ({ ...surface, enabledByDefault: true, availability: 'default' })) } };
    }
    default:
      throw new McpToolDispatchError({ severity: 'error', code: 'TOOL_NOT_FOUND', message: 'This tool is unavailable in the selected SQLite profile.' });
  }
}

function handleReadOnlyTool(projectRoot: string, name: string, args: Record<string, unknown>, options: McpToolRegistryOptions): unknown {
  switch (name) {
    case 'hadara.task.list':
      return {
        ...createTaskListReport(projectRoot),
        issues: []
      };
    case 'hadara.task.read':
      return createTaskReadReport(projectRoot, String(args.taskId), {
        includePrivate: args.includePrivate === true
      });
    case 'hadara.policy.evaluate':
      return createPolicyEvaluateReport(String(args.command), typeof args.mode === 'string' ? args.mode : 'assisted');
    case 'hadara.evidence.list':
      return createEvidenceListReport(projectRoot, {
        taskId: String(args.taskId),
        limit: typeof args.limit === 'number' ? args.limit : undefined,
        includePrivate: args.includePrivate === true
      });
    case 'hadara.context.export':
      return createContextExportReport(projectRoot, {
        format: args.format === 'json' ? 'json' : 'markdown',
        summaryOnly: args.summaryOnly === true
      });
    case 'hadara.tools.list':
      return createToolsListReport({ enableEvidenceAttach: options.enableEvidenceAttach });
    case 'hadara.active.run.read':
      return safeCreateActiveRunProjection(projectRoot);
    case 'hadara.active.run.resume':
      return createActiveRunResumeReport(projectRoot);
    default:
      throw new Error(`unregistered MCP tool handler: ${name}`);
  }
}

function handleEvidenceAttachTool(projectRoot: string, args: Record<string, unknown>): unknown {
  const approval = parseApproval(args.approval);
  const report = createEvidenceCollectReport(projectRoot, {
    taskId: String(args.taskId),
    kind: parseEvidenceKind(String(args.kind)),
    summary: String(args.summary),
    result: parseEvidenceResult(String(args.result)),
    visibility: parseEvidenceVisibility(typeof args.visibility === 'string' ? args.visibility : 'public'),
    path: typeof args.artifactPath === 'string' ? args.artifactPath : undefined
  });
  auditEvidenceAttach(projectRoot, args, approval, report);
  return report;
}

interface EvidenceAttachApproval {
  actor: string;
  reason: string;
}

function parseApproval(value: unknown): EvidenceAttachApproval {
  const approval = value as { actor?: unknown; reason?: unknown };
  return {
    actor: String(approval.actor),
    reason: String(approval.reason)
  };
}

function auditEvidenceAttach(
  projectRoot: string,
  args: Record<string, unknown>,
  approval: EvidenceAttachApproval,
  report: unknown
): void {
  const result = isEvidenceCollectReport(report) && report.ok ? 'succeeded' : 'failed';
  const issues = isEvidenceCollectReport(report) ? report.issues.map((issue) => ({ code: issue.code, severity: issue.severity })) : [];
  writeAuditEvent(resolveHadaraPaths({ projectRoot }).auditDir, {
    actor: 'agent',
    task_id: typeof args.taskId === 'string' ? args.taskId : undefined,
    event_type: `mcp.evidence.attach.${result}`,
    risk: result === 'succeeded' ? 'medium' : 'blocked',
    summary: `MCP evidence attach ${result} for ${String(args.taskId)}`,
    payload: {
      tool: 'hadara.evidence.attach',
      approval,
      input: {
        taskId: args.taskId,
        kind: args.kind,
        result: args.result,
        visibility: typeof args.visibility === 'string' ? args.visibility : 'public',
        artifactPathProvided: typeof args.artifactPath === 'string'
      },
      ok: result === 'succeeded',
      issues
    }
  });
}

function isEvidenceCollectReport(value: unknown): value is {
  ok: boolean;
  issues: Array<{ severity: 'error'; code: string; message: string }>;
} {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { ok?: unknown; issues?: unknown };
  return typeof candidate.ok === 'boolean' && Array.isArray(candidate.issues);
}

function parseEvidenceKind(value: string): 'test-log' | 'command-log' | 'diff-summary' | 'screenshot' | 'note' {
  if (value === 'test-log' || value === 'command-log' || value === 'diff-summary' || value === 'screenshot' || value === 'note') return value;
  throw new Error(`unsupported evidence kind: ${value}`);
}

function parseEvidenceResult(value: string): 'passed' | 'failed' | 'blocked' | 'unknown' {
  if (value === 'passed' || value === 'failed' || value === 'blocked' || value === 'unknown') return value;
  throw new Error(`unsupported evidence result: ${value}`);
}

function parseEvidenceVisibility(value: string): 'public' | 'private' {
  if (value === 'public' || value === 'private') return value;
  throw new Error(`unsupported evidence visibility: ${value}`);
}
