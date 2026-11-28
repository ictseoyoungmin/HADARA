export type CapabilityCategory = 'read' | 'write' | 'execute' | 'provider' | 'release';
export type CapabilityAvailability = 'default' | 'opt-in' | 'disabled' | 'deferred';
export type CapabilityRisk = 'low' | 'medium' | 'high';

export interface CapabilitySurface {
  name: string;
  category: CapabilityCategory;
  stable: boolean;
  readOnly: boolean;
  enabledByDefault: boolean;
  availability: CapabilityAvailability;
  risk: CapabilityRisk;
  requiresApproval?: boolean;
  schemaVersion?: string;
  notes?: string;
}

export type CommandFamily =
  | 'start'
  | 'capsule-lifecycle'
  | 'proof-diagnostics'
  | 'project-health'
  | 'docs-governance'
  | 'release-package'
  | 'dev-validation'
  | 'integrations'
  | 'ui'
  | 'agent-loop'
  | 'install'
  | 'advanced';

export type CommandScope =
  | 'project'
  | 'capsule'
  | 'task'
  | 'evidence'
  | 'proof'
  | 'docs'
  | 'release'
  | 'package'
  | 'dev'
  | 'integration'
  | 'ui'
  | 'local-state';

export type LifecycleStage =
  | 'discover'
  | 'create'
  | 'inspect'
  | 'work'
  | 'evidence'
  | 'phase-check'
  | 'finish'
  | 'ready'
  | 'close'
  | 'audit'
  | 'handoff'
  | 'none';

export type CommandRequiredness =
  | 'primary'
  | 'conditional'
  | 'diagnostic'
  | 'advanced'
  | 'release-only'
  | 'dev-only'
  | 'integration-only'
  | 'deprecated'
  | 'disabled';

export type CommandWriteBoundary =
  | 'read-only'
  | 'task-capsule-create'
  | 'task-close-transaction'
  | 'evidence-append'
  | 'close-evidence-append'
  | 'managed-doc-section'
  | 'shared-doc-suggestion'
  | 'shared-doc-write'
  | 'project-scaffold'
  | 'release-artifact'
  | 'external-subprocess'
  | 'release-mutation'
  | 'local-cache'
  | 'staged-store-import'
  | 'development-store-create'
  | 'development-store-mutation'
  | 'project-store-transition'
  | 'project-store-mutation'
  | 'git-index-cleanup'
  | 'document-export'
  | 'private-edit-document'
  | 'private-recovery-artifact'
  | 'workspace-attachment'
  | 'recovery-policy'
  | 'sqlite-wal-coordination'
  | 'integration-opt-in';

export type CommandActor = 'agent-worker' | 'coordinator' | 'operator' | 'release-operator' | 'human-only';

export interface CommandRegistryExample {
  title: string;
  command: string;
  when: string;
}

export interface CommandRegistryEntry {
  id: string;
  command: string;
  summary: string;
  exposure?: 'public' | 'repo-local';
  canonical: boolean;
  aliasFor?: string;
  deprecatedCandidate?: boolean;
  appearsInDefaultHelp: boolean;
  family: CommandFamily;
  scope: CommandScope;
  lifecycleStage: LifecycleStage;
  requiredness: CommandRequiredness;
  writeBoundary: CommandWriteBoundary;
  readOnly: boolean;
  risk: CapabilityRisk;
  actor: CommandActor;
  status: 'stable' | 'experimental' | 'planned' | 'deprecated' | 'disabled';
  schemaVersion?: string;
  since?: string;
  aliases?: string[];
  implementationFiles?: string[];
  testFiles?: string[];
  docs: string[];
  examples: CommandRegistryExample[];
  related: string[];
  conflictsWith: string[];
  notes?: string;
  capabilitySurfaces?: CapabilitySurface[];
}

export interface DisabledCapabilitySurface {
  name: string;
  category: CapabilityCategory;
  availability: 'disabled' | 'deferred';
  risk: CapabilityRisk;
  reason: string;
}

export interface CapabilityInputSchema {
  type: 'object';
  additionalProperties: boolean;
  properties: Record<string, CapabilitySchemaProperty>;
  required?: string[];
}

export type CapabilitySchemaProperty =
  | { type: 'boolean'; default?: boolean }
  | { type: 'integer'; minimum?: number; maximum?: number; default?: number }
  | { type: 'string'; minLength?: number; pattern?: string; enum?: string[]; default?: string }
  | { type: 'object'; additionalProperties: boolean; required?: string[]; properties: Record<string, CapabilitySchemaProperty> };

export interface McpCapabilityDefinition {
  name: string;
  description: string;
  inputSchema: CapabilityInputSchema;
  surface: CapabilitySurface;
}

const DEFAULT_READ = {
  category: 'read',
  stable: true,
  readOnly: true,
  enabledByDefault: true,
  availability: 'default',
  risk: 'low'
} satisfies Omit<CapabilitySurface, 'name'>;

const TASK_DOCS = ['docs/HADARA_WORKFLOW.md'];

function example(title: string, command: string, when: string): CommandRegistryExample {
  return { title, command, when };
}

function commandEntry(entry: CommandRegistryEntry): CommandRegistryEntry {
  return entry;
}

export const HADARA_COMMAND_REGISTRY_VERSION = 1;

export const HADARA_COMMAND_REGISTRY: CommandRegistryEntry[] = [
  commandEntry({
    id: 'store.authority', command: 'hadara store authority [--json]',
    summary: 'Inspect static selection, durable binding, transition and lock state without repairing storage.', canonical: true, appearsInDefaultHelp: false,
    family: 'advanced', scope: 'project', lifecycleStage: 'none', requiredness: 'advanced',
    writeBoundary: 'read-only', readOnly: true, risk: 'low', actor: 'operator', status: 'experimental',
    schemaVersion: 'hadara.store.cutover.v1',
    implementationFiles: ['src/cli/store-cutover.ts', 'src/services/project-store-authority.ts', 'src/services/project-store-cutover.ts'],
    testFiles: ['tests/unit/project-store-cutover.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example('Inspect store.authority', 'hadara store authority --json', 'Review the selected authority and exact plan before any transition.')],
    related: ['store.authority', 'store.recover', 'task.status'], conflictsWith: [],
    notes: 'Transitions require explicit stopped-writer acknowledgement; reads never migrate, recreate a missing store, or fall back to files.'
  }),
  commandEntry({
    id: 'store.migrate', command: 'hadara store migrate [--project-id <id>] [--execute --plan-hash <hash> --known-writers-stopped] [--json]',
    summary: 'Review and activate lossless historical SQLite import with verified originals and recovery snapshot.', canonical: true, appearsInDefaultHelp: false,
    family: 'advanced', scope: 'project', lifecycleStage: 'none', requiredness: 'advanced',
    writeBoundary: 'project-store-transition', readOnly: false, risk: 'medium', actor: 'operator', status: 'experimental',
    schemaVersion: 'hadara.store.cutover.v1',
    implementationFiles: ['src/cli/store-cutover.ts', 'src/services/project-store-authority.ts', 'src/services/project-store-cutover.ts'],
    testFiles: ['tests/unit/project-store-cutover.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example('Inspect store.migrate', 'hadara store migrate --json', 'Review the selected authority and exact plan before any transition.')],
    related: ['store.authority', 'store.recover', 'task.status'], conflictsWith: [],
    notes: 'Transitions require explicit stopped-writer acknowledgement; reads never migrate, recreate a missing store, or fall back to files.'
  }),
  commandEntry({
    id: 'store.recover', command: 'hadara store recover [--backup <private-snapshot>] [--execute --plan-hash <hash> --known-writers-stopped] [--lock-digest <hash>] [--gate-lock-digest <hash>] [--json]',
    summary: 'Review and resume a retained transition or restore an explicit snapshot into a new authority generation.', canonical: true, appearsInDefaultHelp: false,
    family: 'advanced', scope: 'project', lifecycleStage: 'none', requiredness: 'advanced',
    writeBoundary: 'project-store-transition', readOnly: false, risk: 'medium', actor: 'operator', status: 'experimental',
    schemaVersion: 'hadara.store.cutover.v1',
    implementationFiles: ['src/cli/store-cutover.ts', 'src/services/project-store-authority.ts', 'src/services/project-store-cutover.ts'],
    testFiles: ['tests/unit/project-store-cutover.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example('Inspect store.recover', 'hadara store recover --json', 'Review the selected authority and exact plan before any transition.')],
    related: ['store.authority', 'store.recover', 'task.status'], conflictsWith: [],
    notes: 'Transitions require explicit stopped-writer acknowledgement; reads never migrate, recreate a missing store, or fall back to files.'
  }),
  commandEntry({
    id: 'store.rollback', command: 'hadara store rollback [--execute --plan-hash <hash> --recovery-point pre-cutover --known-writers-stopped] [--json]',
    summary: 'Preserve latest DB state in a verified backup before explicitly restoring original file authority.', canonical: true, appearsInDefaultHelp: false,
    family: 'advanced', scope: 'project', lifecycleStage: 'none', requiredness: 'advanced',
    writeBoundary: 'project-store-transition', readOnly: false, risk: 'medium', actor: 'operator', status: 'experimental',
    schemaVersion: 'hadara.store.cutover.v1',
    implementationFiles: ['src/cli/store-cutover.ts', 'src/services/project-store-authority.ts', 'src/services/project-store-cutover.ts'],
    testFiles: ['tests/unit/project-store-cutover.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example('Inspect store.rollback', 'hadara store rollback --json', 'Review the selected authority and exact plan before any transition.')],
    related: ['store.authority', 'store.recover', 'task.status'], conflictsWith: [],
    notes: 'Transitions require explicit stopped-writer acknowledgement; reads never migrate, recreate a missing store, or fall back to files.'
  }),
  commandEntry({
    id: 'store.cleanup-legacy', command: 'hadara store cleanup-legacy [--execute --plan-hash <hash>] [--json]',
    summary: 'Optionally remove reviewed historical Git index entries while preserving every original file.', canonical: true, appearsInDefaultHelp: false,
    family: 'advanced', scope: 'project', lifecycleStage: 'none', requiredness: 'advanced',
    writeBoundary: 'git-index-cleanup', readOnly: false, risk: 'medium', actor: 'operator', status: 'experimental',
    schemaVersion: 'hadara.store.cutover.v1',
    implementationFiles: ['src/cli/store-cutover.ts', 'src/services/project-store-authority.ts', 'src/services/project-store-cutover.ts'],
    testFiles: ['tests/unit/project-store-cutover.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example('Inspect store.cleanup-legacy', 'hadara store cleanup-legacy --json', 'Review the selected authority and exact plan before any transition.')],
    related: ['store.authority', 'store.recover', 'task.status'], conflictsWith: [],
    notes: 'Transitions require explicit stopped-writer acknowledgement; reads never migrate, recreate a missing store, or fall back to files.'
  }),
  commandEntry({
    id: 'task.read', command: 'hadara task read --task <task-id> [--json]', summary: 'Read one logical capsule and its current proof applicability.',
    canonical: true, appearsInDefaultHelp: false, family: 'capsule-lifecycle', scope: 'capsule', lifecycleStage: 'inspect',
    requiredness: 'conditional', writeBoundary: 'read-only', readOnly: true, risk: 'low', actor: 'agent-worker', status: 'experimental',
    schemaVersion: 'hadara.project.workflow.v1', implementationFiles: ['src/cli/project-workflow.ts', 'src/services/project-workflow.ts'],
    testFiles: ['tests/unit/project-workflow.test.ts'], docs: TASK_DOCS,
    examples: [example('Inspect command options', 'hadara task read --help', 'Use the selected project SQLite authority and logical task identity.')],
    related: ['task.status', 'task.close'], conflictsWith: [], notes: 'SQLite project workflow; file-authority projects keep their existing command contracts.'
  }),
  commandEntry({
    id: 'task.update', command: 'hadara task update --task <task-id> --expected-revision <n> --content-file <json> [--request-key <key>] [--json]', summary: 'Apply explicitly authored capsule content at its reviewed revision.',
    canonical: true, appearsInDefaultHelp: false, family: 'capsule-lifecycle', scope: 'capsule', lifecycleStage: 'work',
    requiredness: 'conditional', writeBoundary: 'project-store-mutation', readOnly: false, risk: 'medium', actor: 'agent-worker', status: 'experimental',
    schemaVersion: 'hadara.project.workflow.v1', implementationFiles: ['src/cli/project-workflow.ts', 'src/services/project-workflow.ts'],
    testFiles: ['tests/unit/project-workflow.test.ts'], docs: TASK_DOCS,
    examples: [example('Apply authored content', 'hadara task update --task T-0001 --expected-revision 1 --content-file .hadara/local/content.json --json', 'Use the content definition in dist/schemas/store-request.schema.json; prefer task edit for a revision-bound draft.')],
    related: ['task.status', 'task.close'], conflictsWith: [], notes: 'SQLite project workflow; file-authority projects keep their existing command contracts.'
  }),
  commandEntry({
    id: 'task.handoff', command: 'hadara task handoff --task <task-id> --expected-revision <n> --content-file <json> [--request-key <key>] [--json]', summary: 'Replace explicitly authored handoff items with revision conflict protection.',
    canonical: true, appearsInDefaultHelp: false, family: 'capsule-lifecycle', scope: 'capsule', lifecycleStage: 'work',
    requiredness: 'conditional', writeBoundary: 'project-store-mutation', readOnly: false, risk: 'medium', actor: 'agent-worker', status: 'experimental',
    schemaVersion: 'hadara.project.workflow.v1', implementationFiles: ['src/cli/project-workflow.ts', 'src/services/project-workflow.ts'],
    testFiles: ['tests/unit/project-workflow.test.ts'], docs: TASK_DOCS,
    examples: [example('Apply authored handoff', 'hadara task handoff --task T-0001 --expected-revision 2 --content-file .hadara/local/handoff.json --json', 'The file is an array of handoff items; every row declares phase, disposition and createTaskAllowed.')],
    related: ['task.status', 'task.close'], conflictsWith: [], notes: 'SQLite project workflow; file-authority projects keep their existing command contracts.'
  }),
  commandEntry({
    id: 'task.transition', command: 'hadara task transition --task <task-id> --expected-revision <n> --status <Draft|In Progress|Blocked> --reason <text> [--json]', summary: 'Record a supported lifecycle transition without authoring a completion proof.',
    canonical: true, appearsInDefaultHelp: false, family: 'capsule-lifecycle', scope: 'capsule', lifecycleStage: 'work',
    requiredness: 'conditional', writeBoundary: 'project-store-mutation', readOnly: false, risk: 'medium', actor: 'agent-worker', status: 'experimental',
    schemaVersion: 'hadara.project.workflow.v1', implementationFiles: ['src/cli/project-workflow.ts', 'src/services/project-workflow.ts'],
    testFiles: ['tests/unit/project-workflow.test.ts'], docs: TASK_DOCS,
    examples: [example('Inspect command options', 'hadara task transition --help', 'Use the selected project SQLite authority and logical task identity.')],
    related: ['task.status', 'task.close'], conflictsWith: [], notes: 'SQLite project workflow; file-authority projects keep their existing command contracts.'
  }),
  commandEntry({
    id: 'task.reopen', command: 'hadara task reopen --task <task-id> --expected-revision <n> --reason <text> [--json]', summary: 'Explicitly reopen a completed capsule and retain its earlier proof as history.',
    canonical: true, appearsInDefaultHelp: false, family: 'capsule-lifecycle', scope: 'capsule', lifecycleStage: 'work',
    requiredness: 'conditional', writeBoundary: 'project-store-mutation', readOnly: false, risk: 'medium', actor: 'agent-worker', status: 'experimental',
    schemaVersion: 'hadara.project.workflow.v1', implementationFiles: ['src/cli/project-workflow.ts', 'src/services/project-workflow.ts'],
    testFiles: ['tests/unit/project-workflow.test.ts'], docs: TASK_DOCS,
    examples: [example('Inspect command options', 'hadara task reopen --help', 'Use the selected project SQLite authority and logical task identity.')],
    related: ['task.status', 'task.close'], conflictsWith: [], notes: 'SQLite project workflow; file-authority projects keep their existing command contracts.'
  }),
  commandEntry({
    id: 'task.edit', command: 'hadara task edit --task <task-id> --output <private-draft.md> [--json]', summary: 'Export a revision-bound private authored-content draft.',
    canonical: true, appearsInDefaultHelp: false, family: 'capsule-lifecycle', scope: 'capsule', lifecycleStage: 'work',
    requiredness: 'conditional', writeBoundary: 'private-edit-document', readOnly: false, risk: 'medium', actor: 'agent-worker', status: 'experimental',
    schemaVersion: 'hadara.project.workflow.v1', implementationFiles: ['src/cli/project-workflow.ts', 'src/services/project-workflow.ts'],
    testFiles: ['tests/unit/project-workflow.test.ts'], docs: TASK_DOCS,
    examples: [example('Prepare an authoring draft', 'hadara task edit --task T-0001 --output .hadara/local/edits/T-0001.md --json', 'Edit authored sections and structured arrays, then use task apply-edit with this same file; immutable base metadata stays unchanged.')],
    related: ['task.status', 'task.close'], conflictsWith: [], notes: 'SQLite project workflow; file-authority projects keep their existing command contracts.'
  }),
  commandEntry({
    id: 'task.apply-edit', command: 'hadara task apply-edit --edit-file <private-draft.md> [--request-key <key>] [--json]', summary: 'Apply an edited draft through its immutable base revision and authored field allowlist.',
    canonical: true, appearsInDefaultHelp: false, family: 'capsule-lifecycle', scope: 'capsule', lifecycleStage: 'work',
    requiredness: 'conditional', writeBoundary: 'project-store-mutation', readOnly: false, risk: 'medium', actor: 'agent-worker', status: 'experimental',
    schemaVersion: 'hadara.project.workflow.v1', implementationFiles: ['src/cli/project-workflow.ts', 'src/services/project-workflow.ts'],
    testFiles: ['tests/unit/project-workflow.test.ts'], docs: TASK_DOCS,
    examples: [example('Apply a reviewed draft', 'hadara task apply-edit --edit-file .hadara/local/edits/T-0001.md --json', 'A conflicting current revision is refused; export a new draft and reconcile the authored changes.')],
    related: ['task.status', 'task.close'], conflictsWith: [], notes: 'SQLite project workflow; file-authority projects keep their existing command contracts.'
  }),
  commandEntry({
    id: 'task.export', command: 'hadara task export [--task <task-id>] --view <TASK|HANDOFF|EVIDENCE|BOARD> --output <path> [--json]', summary: 'Write an explicitly requested public document without changing capsule revision or proof.',
    canonical: true, appearsInDefaultHelp: false, family: 'capsule-lifecycle', scope: 'capsule', lifecycleStage: 'work',
    requiredness: 'conditional', writeBoundary: 'document-export', readOnly: false, risk: 'medium', actor: 'agent-worker', status: 'experimental',
    schemaVersion: 'hadara.project.workflow.v1', implementationFiles: ['src/cli/project-workflow.ts', 'src/services/project-workflow.ts'],
    testFiles: ['tests/unit/project-workflow.test.ts'], docs: TASK_DOCS,
    examples: [example('Inspect command options', 'hadara task export --help', 'Use the selected project SQLite authority and logical task identity.')],
    related: ['task.status', 'task.close'], conflictsWith: [], notes: 'SQLite project workflow; file-authority projects keep their existing command contracts.'
  }),
  commandEntry({
    id: 'task.render', command: 'hadara task render [--task <task-id>] --view <TASK|HANDOFF|EVIDENCE|BOARD> [--json]', summary: 'Return a public document generated from the shared coherent DB read model.',
    canonical: true, appearsInDefaultHelp: false, family: 'capsule-lifecycle', scope: 'capsule', lifecycleStage: 'inspect',
    requiredness: 'conditional', writeBoundary: 'read-only', readOnly: true, risk: 'low', actor: 'agent-worker', status: 'experimental',
    schemaVersion: 'hadara.project.workflow.v1', implementationFiles: ['src/cli/project-workflow.ts', 'src/services/project-workflow.ts'],
    testFiles: ['tests/unit/project-workflow.test.ts'], docs: TASK_DOCS,
    examples: [example('Inspect command options', 'hadara task render --help', 'Use the selected project SQLite authority and logical task identity.')],
    related: ['task.status', 'task.close'], conflictsWith: [], notes: 'SQLite project workflow; file-authority projects keep their existing command contracts.'
  }),
  commandEntry({
    id: 'task.adopt-legacy', command: 'hadara task adopt-legacy --task <task-id> --expected-revision 1 --content-file <json> [--json]', summary: 'Explicitly create a native authored revision from preserved historical capsule identity.',
    canonical: true, appearsInDefaultHelp: false, family: 'capsule-lifecycle', scope: 'capsule', lifecycleStage: 'work',
    requiredness: 'conditional', writeBoundary: 'project-store-mutation', readOnly: false, risk: 'medium', actor: 'agent-worker', status: 'experimental',
    schemaVersion: 'hadara.project.workflow.v1', implementationFiles: ['src/cli/project-workflow.ts', 'src/services/project-workflow.ts'],
    testFiles: ['tests/unit/project-workflow.test.ts'], docs: TASK_DOCS,
    examples: [example('Inspect command options', 'hadara task adopt-legacy --help', 'Use the selected project SQLite authority and logical task identity.')],
    related: ['task.status', 'task.close'], conflictsWith: [], notes: 'SQLite project workflow; file-authority projects keep their existing command contracts.'
  }),
  commandEntry({
    id: 'task.resolve-legacy', command: 'hadara task resolve-legacy --task <task-id> --expected-revision <n> --content-file <json> [--json]', summary: 'Resolve named historical blockers with applicable current execution evidence.',
    canonical: true, appearsInDefaultHelp: false, family: 'capsule-lifecycle', scope: 'capsule', lifecycleStage: 'work',
    requiredness: 'conditional', writeBoundary: 'project-store-mutation', readOnly: false, risk: 'medium', actor: 'agent-worker', status: 'experimental',
    schemaVersion: 'hadara.project.workflow.v1', implementationFiles: ['src/cli/project-workflow.ts', 'src/services/project-workflow.ts'],
    testFiles: ['tests/unit/project-workflow.test.ts'], docs: TASK_DOCS,
    examples: [example('Inspect command options', 'hadara task resolve-legacy --help', 'Use the selected project SQLite authority and logical task identity.')],
    related: ['task.status', 'task.close'], conflictsWith: [], notes: 'SQLite project workflow; file-authority projects keep their existing command contracts.'
  }),
  commandEntry({
    id: "store.backup", command: "hadara store backup --db <development-db|@project|@attached> --project-id <id> --output .hadara/backups/<name> --include-private [--json]",
    summary: "Capture and verify a complete private SQLite recovery snapshot.",
    canonical: true, appearsInDefaultHelp: false, family: 'advanced', scope: 'project', lifecycleStage: 'none',
    requiredness: 'advanced', writeBoundary: "private-recovery-artifact", readOnly: false, risk: 'medium', actor: 'operator', status: 'experimental',
    schemaVersion: "hadara.store.backup.v1",
    implementationFiles: ['src/cli/store-transfer.ts', 'src/services/operational-recovery.ts'],
    testFiles: ['tests/unit/operational-recovery.test.ts', 'tests/unit/store-transfer-command.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example("Inspect store backup options", "hadara store backup --help", 'Select explicit development-store inputs and scope.')],
    related: ['store.read', 'store.backup', 'store.bundle'], conflictsWith: [],
    notes: "Source reads a consistent snapshot; the completion manifest is published last. Existing targets are preserved; this command never activates a backend."
  }),
  commandEntry({
    id: "store.backup-inspect", command: "hadara store backup-inspect --backup .hadara/backups/<name> --project-id <id> [--json]",
    summary: "Verify an immutable recovery manifest, sealed database and complete object closure.",
    canonical: true, appearsInDefaultHelp: false, family: 'advanced', scope: 'project', lifecycleStage: 'none',
    requiredness: 'advanced', writeBoundary: "read-only", readOnly: true, risk: 'low', actor: 'operator', status: 'experimental',
    schemaVersion: "hadara.store.backup_inspect.v1",
    implementationFiles: ['src/cli/store-transfer.ts', 'src/services/operational-recovery.ts'],
    testFiles: ['tests/unit/operational-recovery.test.ts', 'tests/unit/store-transfer-command.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example("Inspect store backup-inspect options", "hadara store backup-inspect --help", 'Select explicit development-store inputs and scope.')],
    related: ['store.read', 'store.backup', 'store.bundle'], conflictsWith: [],
    notes: "Requires the exact declared inventory and immutable schema, history, receipt and object integrity. No missing output is created."
  }),
  commandEntry({
    id: "store.restore", command: "hadara store restore --backup .hadara/backups/<name> --project-id <id> --db .hadara/store/development/<new>.sqlite3 --actor-id <id> --workspace-id <id> [--json]",
    summary: "Restore verified history to a new schema-3 store and generation.",
    canonical: true, appearsInDefaultHelp: false, family: 'advanced', scope: 'project', lifecycleStage: 'none',
    requiredness: 'advanced', writeBoundary: "development-store-create", readOnly: false, risk: 'medium', actor: 'operator', status: 'experimental',
    schemaVersion: "hadara.store.restore.v1",
    implementationFiles: ['src/cli/store-transfer.ts', 'src/services/operational-recovery.ts'],
    testFiles: ['tests/unit/operational-recovery.test.ts', 'tests/unit/store-transfer-command.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example("Inspect store restore options", "hadara store restore --help", 'Select explicit development-store inputs and scope.')],
    related: ['store.read', 'store.backup', 'store.bundle'], conflictsWith: [],
    notes: "No in-place overwrite or activation. Existing schema-2 snapshots upgrade only in an isolated new copy. Pending intents are interrupted; inherited runtime authority is not resumed."
  }),
  commandEntry({
    id: "store.bundle", command: "hadara store bundle --db <development-db|@project|@attached> --project-id <id> --task <alias-or-id> [--task <alias-or-id> ...] --output <bundle-directory> [--include-private] [--json]",
    summary: "Export explicitly selected capsules with a fixed transport digest.",
    canonical: true, appearsInDefaultHelp: false, family: 'advanced', scope: 'project', lifecycleStage: 'none',
    requiredness: 'advanced', writeBoundary: "document-export", readOnly: false, risk: 'medium', actor: 'operator', status: 'experimental',
    schemaVersion: "hadara.store.exchange.report.v1",
    implementationFiles: ['src/cli/store-transfer.ts', 'src/services/operational-exchange.ts'],
    testFiles: ['tests/unit/operational-exchange.test.ts', 'tests/unit/store-transfer-command.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example("Inspect store bundle options", "hadara store bundle --help", 'Select explicit development-store inputs and scope.')],
    related: ['store.read', 'store.backup', 'store.bundle'], conflictsWith: [],
    notes: "Default public .hadara/exports output is report-only with explicit omissions. Restorable private-inclusive output requires --include-private and .hadara/local/exchange. No undeclared related task is selected automatically."
  }),
  commandEntry({
    id: "store.bundle-inspect", command: "hadara store bundle-inspect --bundle <bundle-directory> --project-id <id> [--bundle-digest <sha256>] [--json]",
    summary: "Verify an exchange manifest and every declared record and object.",
    canonical: true, appearsInDefaultHelp: false, family: 'advanced', scope: 'project', lifecycleStage: 'none',
    requiredness: 'advanced', writeBoundary: "read-only", readOnly: true, risk: 'low', actor: 'operator', status: 'experimental',
    schemaVersion: "hadara.store.exchange.report.v1",
    implementationFiles: ['src/cli/store-transfer.ts', 'src/services/operational-exchange.ts'],
    testFiles: ['tests/unit/operational-exchange.test.ts', 'tests/unit/store-transfer-command.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example("Inspect store bundle-inspect options", "hadara store bundle-inspect --help", 'Select explicit development-store inputs and scope.')],
    related: ['store.read', 'store.backup', 'store.bundle'], conflictsWith: [],
    notes: "Reports report-only versus restorable completeness; undeclared paths, links, hash changes and malformed immutable history are rejected."
  }),
  commandEntry({
    id: "store.import", command: "hadara store import --db <development-db|@project|@attached> --request-file <relative.json> [--json]",
    summary: "Atomically import compatible same-lineage capsule history into schema 3.",
    canonical: true, appearsInDefaultHelp: false, family: 'advanced', scope: 'project', lifecycleStage: 'none',
    requiredness: 'advanced', writeBoundary: "development-store-mutation", readOnly: false, risk: 'medium', actor: 'operator', status: 'experimental',
    schemaVersion: "hadara.store.exchange.report.v1",
    implementationFiles: ['src/cli/store-transfer.ts', 'src/services/operational-exchange.ts'],
    testFiles: ['tests/unit/operational-exchange.test.ts', 'tests/unit/store-transfer-command.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example("Inspect store import options", "hadara store import --help", 'Select explicit development-store inputs and scope.')],
    related: ['store.read', 'store.backup', 'store.bundle'], conflictsWith: [],
    notes: "Requires a complete private bundle, exact digest, destination identity/frontier and request key. Immutable destination import receipts have independent identities; divergence and incoming live intents conflict without overwriting history."
  }),
  commandEntry({
    id: "store.verify-bundle", command: "hadara store verify-bundle --bundle <bundle-directory> --project-id <id> --task <alias-or-id> --revision <integer> --bundle-digest <sha256> --source-hash <sha256> [--head-commit <git-sha>] [--json]",
    summary: "Verify a recorded close proof against fixed bundle, revision and actual checkout inputs.",
    canonical: true, appearsInDefaultHelp: false, family: 'advanced', scope: 'project', lifecycleStage: 'none',
    requiredness: 'advanced', writeBoundary: "read-only", readOnly: true, risk: 'low', actor: 'operator', status: 'experimental',
    schemaVersion: "hadara.store.exchange.report.v1",
    implementationFiles: ['src/cli/store-transfer.ts', 'src/services/operational-exchange.ts'],
    testFiles: ['tests/unit/operational-exchange.test.ts', 'tests/unit/store-transfer-command.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example("Inspect store verify-bundle options", "hadara store verify-bundle --help", 'Select explicit development-store inputs and scope.')],
    related: ['store.read', 'store.backup', 'store.bundle'], conflictsWith: [],
    notes: "CI must supply independent expected values. A public report-only bundle, wrong task revision, changed source or stale proof cannot pass. No evidence or acceptance status is synthesized."
  }),
  commandEntry({
    id: "store.attach", command: "hadara store attach --primary-root <absolute-primary-root> --db .hadara/store/development/<name>.sqlite3 --project-id <id> [--attachment-digest <sha256>] [--json]",
    summary: "Explicitly connect a registered same-host linked worktree to its primary store.",
    canonical: true, appearsInDefaultHelp: false, family: 'advanced', scope: 'project', lifecycleStage: 'none',
    requiredness: 'advanced', writeBoundary: "workspace-attachment", readOnly: false, risk: 'medium', actor: 'operator', status: 'experimental',
    schemaVersion: "hadara.store.workspace.v1",
    implementationFiles: ['src/cli/store-transfer.ts', 'src/services/operational-workspace.ts'],
    testFiles: ['tests/unit/operational-workspace.test.ts', 'tests/unit/store-transfer-command.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example("Inspect store attach options", "hadara store attach --help", 'Select explicit development-store inputs and scope.')],
    related: ['store.read', 'store.backup', 'store.bundle'], conflictsWith: [],
    notes: "Writes an ignored durable locator, separate from disposable cache. Every @attached open rechecks Git registration, host/workspace identity, static configuration and store generation. Changed attachments require the inspected digest."
  }),
  commandEntry({
    id: "store.attachment", command: "hadara store attachment [--json]",
    summary: "Inspect the current worktree locator and its present validity.",
    canonical: true, appearsInDefaultHelp: false, family: 'advanced', scope: 'project', lifecycleStage: 'none',
    requiredness: 'advanced', writeBoundary: "read-only", readOnly: true, risk: 'low', actor: 'operator', status: 'experimental',
    schemaVersion: "hadara.store.workspace.v1",
    implementationFiles: ['src/cli/store-transfer.ts', 'src/services/operational-workspace.ts'],
    testFiles: ['tests/unit/operational-workspace.test.ts', 'tests/unit/store-transfer-command.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example("Inspect store attachment options", "hadara store attachment --json", 'Select explicit development-store inputs and scope.')],
    related: ['store.read', 'store.backup', 'store.bundle'], conflictsWith: [],
    notes: "Returns a safe locator-file digest even when a regular locator is invalid, enabling deliberate digest-guarded repair or detach. Does not create a missing database or use a fallback."
  }),
  commandEntry({
    id: "store.detach", command: "hadara store detach --attachment-digest <sha256> [--json]",
    summary: "Remove exactly the explicitly inspected worktree locator.",
    canonical: true, appearsInDefaultHelp: false, family: 'advanced', scope: 'project', lifecycleStage: 'none',
    requiredness: 'advanced', writeBoundary: "workspace-attachment", readOnly: false, risk: 'medium', actor: 'operator', status: 'experimental',
    schemaVersion: "hadara.store.workspace.v1",
    implementationFiles: ['src/cli/store-transfer.ts', 'src/services/operational-workspace.ts'],
    testFiles: ['tests/unit/operational-workspace.test.ts', 'tests/unit/store-transfer-command.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example("Inspect store detach options", "hadara store detach --help", 'Select explicit development-store inputs and scope.')],
    related: ['store.read', 'store.backup', 'store.bundle'], conflictsWith: [],
    notes: "Only the matching local attachment is removed; the shared store and other worktree locators retain their identities."
  }),
  commandEntry({
    id: "store.recovery-policy", command: "hadara store recovery-policy --db <development-db|@project|@attached> --project-id <id> [--request-file <relative.json>] [--json]",
    summary: "Inspect or explicitly configure automatic private recovery points and retention.",
    canonical: true, appearsInDefaultHelp: false, family: 'advanced', scope: 'project', lifecycleStage: 'none',
    requiredness: 'advanced', writeBoundary: "recovery-policy", readOnly: false, risk: 'medium', actor: 'operator', status: 'experimental',
    schemaVersion: "hadara.store.recovery_policy.v1",
    implementationFiles: ['src/cli/store-transfer.ts', 'src/services/operational-recovery-policy.ts'],
    testFiles: ['tests/unit/operational-recovery-policy.test.ts', 'tests/unit/store-transfer-command.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example("Inspect store recovery-policy options", "hadara store recovery-policy --help", 'Select explicit development-store inputs and scope.')],
    related: ['store.read', 'store.backup', 'store.bundle'], conflictsWith: [],
    notes: "No request means read-only inspection. Configuration explicitly binds identity, private scope, operating-day timezone, daily/prewrite and post-close policies, retention per kind and existing policy digest. Committed receipts remain observable when a later backup fails."
  }),
  commandEntry({
    id: 'store.render',
    command: 'hadara store render --project-id <id> --db <development-db> --view <TASK|HANDOFF|EVIDENCE|BOARD> [--task <alias-or-id>] [--limit <1-100>] [--json]',
    summary: 'Render a deterministic public Markdown view from one coherent development-store snapshot.',
    canonical: true, appearsInDefaultHelp: false, family: 'advanced', scope: 'task', lifecycleStage: 'inspect',
    requiredness: 'diagnostic', writeBoundary: 'sqlite-wal-coordination', readOnly: true, risk: 'low', actor: 'agent-worker', status: 'experimental',
    schemaVersion: 'hadara.store.render.v1', implementationFiles: ['src/cli/store-documents.ts', 'src/services/operational-documents.ts', 'src/services/operational-render.ts'],
    testFiles: ['tests/unit/operational-documents.test.ts'], docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example('Read TASK Markdown', 'hadara store render --project-id example --db .hadara/store/development/work.sqlite3 --task T-0001 --view TASK', 'Writes only stdout; the task remains in the DB.')],
    related: ['store.read', 'store.export', 'store.edit'], conflictsWith: [],
    notes: 'Public read-only projection, with logical references and snapshot provenance. No capsule files or domain mutations; live SQLite coordination sidecars may occur.'
  }),
  commandEntry({
    id: 'store.export',
    command: 'hadara store export --project-id <id> --db <development-db> --view <TASK|HANDOFF|EVIDENCE|BOARD> [--task <alias-or-id>] [--limit <1-100>] --output .hadara/exports/<name>.md [--json]',
    summary: 'Publish one complete public Markdown view without overwriting a different existing file.',
    canonical: true, appearsInDefaultHelp: false, family: 'advanced', scope: 'task', lifecycleStage: 'inspect',
    requiredness: 'advanced', writeBoundary: 'document-export', readOnly: false, risk: 'medium', actor: 'operator', status: 'experimental',
    schemaVersion: 'hadara.store.export.v1', implementationFiles: ['src/cli/store-documents.ts', 'src/services/operational-documents.ts', 'src/services/operational-document-files.ts'],
    testFiles: ['tests/unit/operational-documents.test.ts'], docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example('Export a public handoff', 'hadara store export --project-id example --db .hadara/store/development/work.sqlite3 --task T-0001 --view HANDOFF --output .hadara/exports/T-0001-HANDOFF.md --json', 'An explicit file view, not a backup or an editable authority.')],
    related: ['store.render', 'store.edit'], conflictsWith: [],
    notes: 'Does not change revision, proof, or backend authority. Identical existing bytes are reused; different bytes remain untouched. Inspect output even if post-publication cleanup reports a warning.'
  }),
  commandEntry({
    id: 'store.edit',
    command: 'hadara store edit --project-id <id> --db <development-db> --task <alias-or-id> --output .hadara/local/edits/<name>.md [--json]',
    summary: 'Prepare a private lossless edit document with immutable base metadata and authored fields.',
    canonical: true, appearsInDefaultHelp: false, family: 'advanced', scope: 'task', lifecycleStage: 'work',
    requiredness: 'advanced', writeBoundary: 'private-edit-document', readOnly: false, risk: 'medium', actor: 'operator', status: 'experimental',
    schemaVersion: 'hadara.store.edit.v1', implementationFiles: ['src/cli/store-documents.ts', 'src/services/operational-documents.ts', 'src/services/operational-edit.ts'],
    testFiles: ['tests/unit/operational-edit.test.ts', 'tests/unit/operational-documents.test.ts'], docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example('Prepare a revision-bound draft', 'hadara store edit --project-id example --db .hadara/store/development/work.sqlite3 --task T-0001 --output .hadara/local/edits/T-0001.md --json', 'Edit the generated authored sections, then explicitly apply a versioned request.')],
    related: ['store.apply-edit', 'store.render'], conflictsWith: [],
    notes: 'Preserves original authored text in an ignored private namespace. No editor process, watcher, automatic import, or domain change. Existing different drafts are never overwritten.'
  }),
  commandEntry({
    id: 'store.apply-edit',
    command: 'hadara store apply-edit --db <development-db> --request-file <relative.json> [--json]',
    summary: 'Import a prepared edit through the existing revision and idempotency checks.',
    canonical: true, appearsInDefaultHelp: false, family: 'advanced', scope: 'task', lifecycleStage: 'work',
    requiredness: 'advanced', writeBoundary: 'development-store-mutation', readOnly: false, risk: 'medium', actor: 'agent-worker', status: 'experimental',
    schemaVersion: 'hadara.store.apply_edit.v1', implementationFiles: ['src/cli/store-documents.ts', 'src/services/operational-documents.ts', 'src/services/operational-edit.ts'],
    testFiles: ['tests/unit/operational-documents.test.ts'], docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example('Apply an edited draft', 'hadara store apply-edit --db .hadara/store/development/work.sqlite3 --request-file .hadara/local/apply-edit.json --json', 'The request binds actor, store generation, request key and an editFile prepared by store edit.')],
    related: ['store.edit', 'store.write'], conflictsWith: [],
    notes: 'Only authored content can change. Unknown sections or forged base metadata fail visibly; a stale draft conflicts without rewriting either version. Identical retries return the original receipt.'
  }),
  commandEntry({
    id: 'store.create',
    command: 'hadara store create --project-id <id> --db .hadara/store/development/<name>.sqlite3 [--json]',
    summary: 'Create a new explicit SQLite development store without changing the project backend.',
    canonical: true, appearsInDefaultHelp: false, family: 'advanced', scope: 'project',
    lifecycleStage: 'create', requiredness: 'advanced', writeBoundary: 'development-store-create',
    readOnly: false, risk: 'medium', actor: 'operator', status: 'experimental',
    schemaVersion: 'hadara.store.development.v1',
    implementationFiles: ['src/cli/store-development.ts', 'src/services/operational-store.ts', 'src/storage/sqlite-operational-store.ts'],
    testFiles: ['tests/unit/store-development-command.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example('Create a development store', 'hadara store create --project-id example --db .hadara/store/development/work.sqlite3 --json', 'For an explicit S3 lifecycle exercise; an existing target is never overwritten.')],
    related: ['store.read', 'store.write', 'store.validate'], conflictsWith: [],
    notes: 'Creates a private durable schema-3 store. Existing schema-2 stores remain supported; backend binding and default task routing stay unchanged.'
  }),
  commandEntry({
    id: 'store.write',
    command: 'hadara store write --db .hadara/store/development/<name>.sqlite3 --request-file <relative.json> [--json]',
    summary: 'Apply a typed capsule mutation with store identity, revision checks, and idempotency receipts.',
    canonical: true, appearsInDefaultHelp: false, family: 'advanced', scope: 'task',
    lifecycleStage: 'work', requiredness: 'advanced', writeBoundary: 'development-store-mutation',
    readOnly: false, risk: 'medium', actor: 'agent-worker', status: 'experimental',
    schemaVersion: 'hadara.store.development.v1',
    implementationFiles: ['src/cli/store-development.ts', 'src/services/operational-store.ts', 'src/storage/sqlite-operational-store.ts'],
    testFiles: ['tests/unit/store-development-command.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example('Apply an authored request', 'hadara store write --db .hadara/store/development/work.sqlite3 --request-file .hadara/local/request.json --json', 'The request binds actor/workspace, store generation, request identity and the typed command.')],
    related: ['store.create', 'store.read', 'store.validate'], conflictsWith: [],
    notes: 'Generic JSON cannot assign executed validation provenance or close proof fields. Close commits the guarded final revision and proof together; no Markdown is generated.'
  }),
  commandEntry({
    id: 'store.read',
    command: 'hadara store read --project-id <id> --db .hadara/store/development/<name>.sqlite3 [--task <alias-or-id>] [--limit <1-100>] [--json]',
    summary: 'Read bounded development-store state without changing capsules or creating a missing DB.',
    canonical: true, appearsInDefaultHelp: false, family: 'advanced', scope: 'project',
    lifecycleStage: 'inspect', requiredness: 'diagnostic', writeBoundary: 'sqlite-wal-coordination',
    readOnly: true, risk: 'low', actor: 'agent-worker', status: 'experimental',
    schemaVersion: 'hadara.store.development.v1',
    implementationFiles: ['src/cli/store-development.ts', 'src/services/operational-store.ts', 'src/storage/sqlite-operational-store.ts'],
    testFiles: ['tests/unit/store-development-command.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example('Read a DB capsule', 'hadara store read --project-id example --db .hadara/store/development/work.sqlite3 --task T-0001 --json', 'Returns the selected typed state and explicit proof applicability.')],
    related: ['store.create', 'store.write', 'store.inspect'], conflictsWith: [],
    notes: 'Read-only means no domain mutation. A live WAL reader may create SQLite coordination sidecars; the report labels this effect. S2 sealed inspection keeps its separate zero-write contract.'
  }),
  commandEntry({
    id: 'store.validate',
    command: 'hadara store validate --db .hadara/store/development/<name>.sqlite3 --request-file <relative.json> [--timeout-ms <ms>] [--json] -- <command...>',
    summary: 'Record a durable validation intent, run the explicit command, then record its actual observation.',
    canonical: true, appearsInDefaultHelp: false, family: 'advanced', scope: 'task',
    lifecycleStage: 'evidence', requiredness: 'advanced', writeBoundary: 'external-subprocess',
    readOnly: false, risk: 'high', actor: 'agent-worker', status: 'experimental',
    schemaVersion: 'hadara.store.development.v1',
    implementationFiles: ['src/cli/store-development.ts', 'src/services/operational-store.ts', 'src/services/validation-execution.ts'],
    testFiles: ['tests/unit/store-development-command.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example('Execute a declared check', 'hadara store validate --db .hadara/store/development/work.sqlite3 --request-file .hadara/local/check.json --json -- npm test', 'The request names the declared check and a new execution request; retrying it never launches another process.')],
    related: ['store.write', 'store.read', 'validation.run'], conflictsWith: [],
    notes: 'Execution runs outside SQLite transactions. Unfinished intents remain explicit; receipts do not promise exactly-once execution or sandbox arbitrary child effects. Output and argv previews are bounded and redacted.'
  }),
  commandEntry({
    id: 'store.import-legacy',
    command: 'hadara store import-legacy --project-id <id> --db .hadara/store/staging/<name>.sqlite3 [--execute --plan-hash <hash>] [--json]',
    summary: 'Plan or import legacy capsules into a new sealed staging DB without changing live file authority.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'advanced',
    scope: 'project',
    lifecycleStage: 'none',
    requiredness: 'advanced',
    writeBoundary: 'staged-store-import',
    readOnly: false,
    risk: 'medium',
    actor: 'operator',
    status: 'experimental',
    schemaVersion: 'hadara.store.import_legacy.v1',
    implementationFiles: ['src/cli/store.ts', 'src/storage/legacy-import.ts', 'src/storage/sqlite-store.ts'],
    testFiles: ['tests/unit/store-command.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [
      example('Review a staged legacy import', 'hadara store import-legacy --project-id example --db .hadara/store/staging/review.sqlite3 --json', 'Before explicitly executing the returned source-bound plan.'),
      example('Execute a reviewed import', 'hadara store import-legacy --project-id example --db .hadara/store/staging/review.sqlite3 --execute --plan-hash sha256:... --json', 'After inspecting the inventory and incomplete-reference counts.')
    ],
    related: ['store.inspect', 'task.status'],
    conflictsWith: [],
    notes: 'Default invocation is read-only. Execute publishes only a completed new staging DB; same-input retries reuse its receipt. No binding, cutover, legacy rewrite, domain close, or generic DB writer is activated.'
  }),
  commandEntry({
    id: 'store.inspect',
    command: 'hadara store inspect --db .hadara/store/staging/<name>.sqlite3 [--project-id <id>] [--task <alias-or-id>] [--limit <1-100>] [--json]',
    summary: 'Read bounded metadata and completeness summaries from a sealed staging DB without creating or migrating files.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'advanced',
    scope: 'project',
    lifecycleStage: 'inspect',
    requiredness: 'diagnostic',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'experimental',
    schemaVersion: 'hadara.store.inspect.v1',
    implementationFiles: ['src/cli/store.ts', 'src/services/store-inspect.ts', 'src/storage/sqlite-reader.ts'],
    testFiles: ['tests/unit/store-command.test.ts'],
    docs: ['docs/design/DB_CAPSULE_STORE.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example('Inspect a staging import', 'hadara store inspect --db .hadara/store/staging/review.sqlite3 --task T-0001 --json', 'To review imported identity and unresolved material without exposing raw source content.')],
    related: ['store.import-legacy'],
    conflictsWith: [],
    notes: 'Only completed S2 staging files are accepted. Live WAL stores, missing files, incompatible metadata, and corrupt stores fail explicitly. Import is not a new closed-valid verdict.'
  }),
  commandEntry({
    id: 'help',
    command: 'hadara help [lifecycle|command <id>|family <family>]',
    summary: 'Show registry-backed command guidance.',
    canonical: true,
    appearsInDefaultHelp: true,
    family: 'start',
    scope: 'project',
    lifecycleStage: 'discover',
    requiredness: 'primary',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.command_help.v1',
    docs: ['docs/COMMAND_SURFACE.md'],
    examples: [example('Show lifecycle help', 'hadara help lifecycle', 'At the start of a work session.')],
    related: ['commands', 'task.status'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'commands',
    command: 'hadara commands [--family <family>] [--requiredness <requiredness>] --json',
    summary: 'Emit the machine-readable command registry.',
    canonical: true,
    appearsInDefaultHelp: true,
    family: 'start',
    scope: 'project',
    lifecycleStage: 'discover',
    requiredness: 'primary',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.commands.registry.v1',
    docs: ['docs/COMMAND_SURFACE.md'],
    examples: [example('List capsule lifecycle commands', 'hadara commands --family capsule-lifecycle --json', 'When an agent needs structured command metadata.')],
    related: ['help', 'tools.list'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'schema',
    command: 'hadara schema [--domain <domain>] [--json]',
    summary: 'Look up controlled token vocabularies (TASK.md tables, evidence records, docs registry) before writing values.',
    canonical: true,
    appearsInDefaultHelp: true,
    family: 'start',
    scope: 'project',
    lifecycleStage: 'discover',
    requiredness: 'diagnostic',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'experimental',
    schemaVersion: 'hadara.schema.vocabulary.v1',
    docs: ['docs/SCHEMAS.md', 'docs/HADARA_WORKFLOW.md'],
    examples: [example('Look up risk state tokens', 'hadara schema --domain task.risk.state --json', 'Before writing TASK.md Risks / Follow-ups State values.')],
    related: ['commands', 'docs.register'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'slice.list',
    command: 'hadara slice list [--json]',
    summary: 'List canonical slice state from .hadara/state/slices.json and report projection drift.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'project-health',
    scope: 'project',
    lifecycleStage: 'work',
    requiredness: 'conditional',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'experimental',
    schemaVersion: 'hadara.slice.report.v1',
    docs: ['docs/SCHEMAS.md', 'docs/archive/retired-2026-07-26/specs/0.4.1/rc0-scope.md'],
    examples: [example('List slices', 'hadara slice list --json', 'When selecting or reviewing roadmap slices.')],
    related: ['slice.list', 'task.status'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'slice.add',
    command: 'hadara slice add --id <id> --title <title> [--order <n>] [--capsule <task-id>] [--status <status>] [--purpose <text>] [--done-evidence <text>] [--depends <ids>] [--json]',
    summary: 'Add a slice to canonical state and regenerate the DEVELOPMENT_SLICES projection when it is not hand-edited.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'project-health',
    scope: 'project',
    lifecycleStage: 'work',
    requiredness: 'conditional',
    writeBoundary: 'shared-doc-write',
    readOnly: false,
    risk: 'medium',
    actor: 'agent-worker',
    status: 'experimental',
    schemaVersion: 'hadara.slice.report.v1',
    docs: ['docs/SCHEMAS.md', 'docs/archive/retired-2026-07-26/specs/0.4.1/rc0-scope.md'],
    examples: [example('Add a slice', 'hadara slice add --id M1 --title "Tutorial slice" --json', 'When planning a new roadmap slice.')],
    related: ['slice.list', 'task.status'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'slice.set',
    command: 'hadara slice set --id <id> [--title <title>] [--order <n>] [--capsule <task-id>] [--status <status>] [--purpose <text>] [--done-evidence <text>] [--depends <ids>] [--json]',
    summary: 'Update one slice in canonical state with write-time validated fields and drift-guarded projection refresh.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'project-health',
    scope: 'project',
    lifecycleStage: 'work',
    requiredness: 'conditional',
    writeBoundary: 'shared-doc-write',
    readOnly: false,
    risk: 'medium',
    actor: 'agent-worker',
    status: 'experimental',
    schemaVersion: 'hadara.slice.report.v1',
    docs: ['docs/SCHEMAS.md', 'docs/archive/retired-2026-07-26/specs/0.4.1/rc0-scope.md'],
    examples: [example('Mark a slice done', 'hadara slice set --id M1 --status done --capsule T-0002 --json', 'When a slice starts, completes, or changes capsule binding.')],
    related: ['slice.list', 'task.status'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'slice.migrate',
    command: 'hadara slice migrate [--execute] [--json]',
    summary: 'Import an existing docs/DEVELOPMENT_SLICES.md table into canonical slices state (dry-run by default) and re-render the projection.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'project-health',
    scope: 'project',
    lifecycleStage: 'work',
    requiredness: 'conditional',
    writeBoundary: 'shared-doc-write',
    readOnly: false,
    risk: 'medium',
    actor: 'agent-worker',
    status: 'experimental',
    schemaVersion: 'hadara.slice.report.v1',
    docs: ['docs/SCHEMAS.md', 'docs/archive/retired-2026-07-26/specs/0.4.1/rc0-scope.md'],
    examples: [example('Bootstrap slices state', 'hadara slice migrate --execute --json', 'When adopting the FD-012 slices state prototype in an existing project.')],
    related: ['slice.list', 'task.status'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'slice.render',
    command: 'hadara slice render [--json]',
    summary: 'Explicitly regenerate docs/DEVELOPMENT_SLICES.md from canonical slices state, discarding manual edits after reported drift.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'project-health',
    scope: 'project',
    lifecycleStage: 'work',
    requiredness: 'conditional',
    writeBoundary: 'shared-doc-write',
    readOnly: false,
    risk: 'medium',
    actor: 'agent-worker',
    status: 'experimental',
    schemaVersion: 'hadara.slice.report.v1',
    docs: ['docs/SCHEMAS.md', 'docs/archive/retired-2026-07-26/specs/0.4.1/rc0-scope.md'],
    examples: [example('Regenerate the projection', 'hadara slice render --json', 'After SLICES_RENDER_DRIFT_DETECTED, to discard a manual projection edit.')],
    related: ['slice.list', 'task.status'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'version',
    command: 'hadara version [--verbose] [--json]',
    summary: 'Report CLI version and optional runtime/build freshness metadata.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'project-health',
    scope: 'project',
    lifecycleStage: 'discover',
    requiredness: 'diagnostic',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.runtime.version.v1',
    docs: ['docs/SCHEMAS.md'],
    examples: [example('Show runtime metadata', 'hadara version --verbose --json', 'When checking which CLI build is running.')],
    related: ['doctor', 'status'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'doctor',
    command: 'hadara doctor [--json]',
    summary: 'Run project-level diagnostics for HADARA workspace readiness.',
    canonical: true,
    appearsInDefaultHelp: true,
    family: 'project-health',
    scope: 'project',
    lifecycleStage: 'discover',
    requiredness: 'diagnostic',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.doctor.v1',
    docs: ['docs/HADARA_WORKFLOW.md'],
    examples: [example('Check project health', 'hadara doctor --json', 'When validating project bootstrap state.')],
    related: ['protocol.doctor', 'status'],
    conflictsWith: []
  }),
  {
    id: 'init',
    command: 'hadara init [--project <path>] [--preset minimal|standard|governed] [--adopt --execute --plan-hash <hash>] [--json]',
    summary: 'Initialize a SQLite project with verified recovery data or review brownfield adoption; existing file projects retain their selected backend.',
    canonical: true,
    appearsInDefaultHelp: true,
    family: 'start',
    scope: 'project',
    lifecycleStage: 'create',
    requiredness: 'conditional',
    writeBoundary: 'project-scaffold',
    readOnly: false,
    risk: 'medium',
    actor: 'operator',
    status: 'stable',
    docs: ['docs/HADARA_WORKFLOW.md'],
    schemaVersion: 'hadara.init.adoption.v1',
    examples: [
      example('Initialize the governed preset', 'hadara init --preset governed --json', 'When starting a new empty HADARA project with governance documentation.'),
      example('Review standard brownfield adoption', 'hadara init --preset standard --json', 'In an existing project, returns a zero-write adoption plan before any scaffold mutation.')
    ],
    related: ['init.doctor', 'init.upgrade'],
    conflictsWith: []
  },
  {
    id: 'init.doctor',
    command: 'hadara init doctor [--json]',
    summary: 'Check scaffold drift for initialized HADARA project files.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'project-health',
    scope: 'project',
    lifecycleStage: 'inspect',
    requiredness: 'diagnostic',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.init.followup.v1',
    docs: ['docs/HADARA_WORKFLOW.md'],
    examples: [example('Inspect init drift', 'hadara init doctor --json', 'Before applying init follow-up remediation.')],
    related: ['init.upgrade', 'doctor'],
    conflictsWith: []
  },
  {
    id: 'init.upgrade',
    command: 'hadara init upgrade [--execute --plan-hash <hash>] [--json]',
    summary: 'Preview or apply managed core artifact repairs for an initialized Init v1 project.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'start',
    scope: 'project',
    lifecycleStage: 'create',
    requiredness: 'conditional',
    writeBoundary: 'project-scaffold',
    readOnly: false,
    risk: 'medium',
    actor: 'operator',
    status: 'stable',
    schemaVersion: 'hadara.init.report.v1',
    docs: ['docs/HADARA_WORKFLOW.md'],
    examples: [example('Preview managed upgrade', 'hadara init upgrade --json', 'When Init v1 core artifacts may be missing or stale.')],
    related: ['init.doctor', 'docs.register'],
    conflictsWith: []
  },
  {
    id: 'init.enable-integration',
    command: 'hadara init enable-integration --integration hermes|mcp [--execute] [--json]',
    summary: 'Preview or register integration guidance without enabling runtime behavior.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'integrations',
    scope: 'integration',
    lifecycleStage: 'work',
    requiredness: 'integration-only',
    writeBoundary: 'integration-opt-in',
    readOnly: false,
    risk: 'medium',
    actor: 'operator',
    status: 'stable',
    schemaVersion: 'hadara.init.followup.v1',
    docs: ['docs/MCP_BRIDGE_CONTRACT.md', 'docs/HERMES_INTEGRATION.md'],
    examples: [example('Preview MCP guidance registration', 'hadara init enable-integration --integration mcp --json', 'When preparing integration docs only.')],
    related: ['mcp.serve', 'hermes.detect'],
    conflictsWith: []
  },
  {
    id: 'task.create',
    command: 'hadara task create <title> [--target <namespace:id>]... [--from <template-id>] [--json]',
    summary: 'Create a Task Capsule in the selected project authority; file projects retain their existing capsule layout.',
    canonical: true,
    appearsInDefaultHelp: true,
    family: 'capsule-lifecycle',
    scope: 'task',
    lifecycleStage: 'create',
    requiredness: 'primary',
    writeBoundary: 'task-capsule-create',
    readOnly: false,
    risk: 'medium',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.task.create.v1',
    docs: TASK_DOCS,
    examples: [example('Create a task', 'hadara task create "Implement focused change" --json', 'When no suitable capsule exists.')],
    related: ['task.status'],
    conflictsWith: []
  },
  {
    id: 'task.list',
    command: 'hadara task list [--json]',
    summary: 'List Task Capsules known to the project.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'capsule-lifecycle',
    scope: 'task',
    lifecycleStage: 'discover',
    requiredness: 'conditional',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.task.list.v1',
    docs: TASK_DOCS,
    examples: [example('List tasks', 'hadara task list --json', 'When selecting a capsule manually.')],
    related: ['task.status'],
    conflictsWith: []
  },
  {
    id: 'task.status',
    command: 'hadara task status [--task <task-id>] [--detail fast|full] [--json]',
    summary: 'Read the single lifecycle cockpit: the active capsule when one is selected, next-work selection otherwise, an explicit capsule with --task, or heavier diagnostics with --detail full.',
    canonical: true,
    appearsInDefaultHelp: true,
    family: 'capsule-lifecycle',
    scope: 'capsule',
    lifecycleStage: 'inspect',
    requiredness: 'primary',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.taskSelection.status.v2',
    docs: TASK_DOCS,
    examples: [
      example('Enter the lifecycle', 'hadara task status --json', 'At session start; it selects work or opens the active capsule cockpit.'),
      example('Inspect capsule status', 'hadara task status --task T-0001 --json', 'At loop boundaries for a selected capsule.'),
      example('Inspect compact capsule status', 'hadara task status --task T-0001 --json', 'When shell automation or humans only need phase, readiness, counts, and next action.'),
      example('Inspect full diagnostics', 'hadara task status --task T-0001 --detail full --json', 'When explicit close/protocol diagnostics are needed without finalize planning.')
    ],
    related: ['task.status', 'evidence.list', 'task.close'],
    conflictsWith: []
  },
  {
    id: 'task.close',
    command: 'hadara task close --task <task-id> [--dry-run | --execute --plan-hash <hash>] [--detail full] [--json]',
    summary: 'Close a Task Capsule through the 0.5 proof-last transaction route; clean capsules close in one command, blocked capsules return one recovery action without lifecycle-owned writes.',
    canonical: true,
    appearsInDefaultHelp: true,
    family: 'capsule-lifecycle',
    scope: 'capsule',
    lifecycleStage: 'close',
    requiredness: 'primary',
    writeBoundary: 'task-close-transaction',
    readOnly: false,
    risk: 'medium',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.task.close.v3',
    docs: TASK_DOCS,
    implementationFiles: ['src/cli/task.ts', 'src/task/close/execute.ts', 'src/task/close/plan.ts', 'src/task/close/proof.ts'],
    testFiles: ['tests/unit/task-close.test.ts', 'tests/unit/task-close.test.ts'],
    examples: [
      example('Close a clean task', 'hadara task close --task T-0001 --json', 'For ordinary task completion with a compact summary; the CLI reviews, verifies, writes, appends proof, and audits internally.'),
      example('Preview close readiness', 'hadara task close --task T-0001 --dry-run --json', 'When a human or automation wants the close plan without writes.'),
      example('Inspect full close diagnostics', 'hadara task close --task T-0001 --detail full --json', 'When the complete transaction, locks, finalize source, and diagnostics are needed.'),
      example('Execute an externally reviewed close plan', 'hadara task close --task T-0001 --execute --plan-hash sha256:... --json', 'For advanced reviewed flows that carry an explicit current plan hash.')
    ],
    related: ['task.status', 'task.close-source', 'protocol.doctor'],
    conflictsWith: [],
    notes: 'Default mode executes the guarded close transaction. It internally uses the finalize engine and keeps proof-last, stale-plan guard, idempotent retry, and task-local evidence locality semantics.'
  },
  {
    id: 'task.close-source',
    command: 'hadara task close-source --task <task-id> [--json]',
    summary: 'Report normalized 0.4 close-source units and payload hash.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'capsule-lifecycle',
    scope: 'capsule',
    lifecycleStage: 'close',
    requiredness: 'diagnostic',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.closeSource.v1',
    docs: TASK_DOCS,
    implementationFiles: ['src/cli/task.ts', 'src/task/close/proof.ts'],
    testFiles: ['tests/unit/task-close-source.test.ts'],
    examples: [example('Inspect close source', 'hadara task close-source --task T-0001 --json', 'When reviewing close-source drift boundaries.')],
    related: ['task.close', 'status'],
    conflictsWith: []
  },
  {
    id: 'validation.run',
    command: 'hadara validation run --task <task-id> --check <name> [--timeout-ms <ms>] [--json] -- <command...>',
    summary: 'Run a validation command and preserve its execution evidence under the selected project authority. File retries resolve compatible failures with the same check identity; SQLite requires an authored check and preserves execution-request identity.',
    canonical: true,
    appearsInDefaultHelp: true,
    family: 'capsule-lifecycle',
    scope: 'evidence',
    lifecycleStage: 'evidence',
    requiredness: 'primary',
    writeBoundary: 'external-subprocess',
    readOnly: false,
    risk: 'medium',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.validation.run.v2',
    docs: ['docs/HADARA_WORKFLOW.md'],
    implementationFiles: ['src/cli/validation.ts', 'src/services/validation-run.ts'],
    testFiles: ['tests/unit/validation-run.test.ts'],
    examples: [
      example('Run focused validation', 'hadara validation run --task T-0001 --check "Focused tests" --json -- npm test', 'Execute the declared command. SQLite persists intent first and requires its authored check ID or unique label.'),
      example('Retry a SQLite execution request', 'hadara validation run --task T-0001 --check VC-1 --expected-revision 2 --request-key test-run-1 --json -- npm test', 'Keep the original revision, request key and exact argv; a retry returns its recorded outcome without launching another child.'),
      example('Run and sync a file capsule', 'hadara validation run --task T-0001 --check "Focused tests" --update-task -- npm test', 'File authority only: also update the TASK.md Validation row.'),
      example('Record direct validation result', 'hadara validation run --task T-0001 --check "Focused tests" --direct-result passed --direct-summary "npm test passed directly" --update-task --json -- npm test', 'When the wrapper cannot launch child processes in the current tool environment but the same command was run directly; keep the original command argv after `--` so retry identity is preserved.')
    ],
    related: ['evidence.add-command', 'evidence.project', 'task.close'],
    notes: 'Runs argv directly without shell interpretation; use an explicit shell command when shell features are required. SQLite returns hadara.project.workflow.v1 with operation.validation, saves intent before execution and accepts --expected-revision, --request-key and --actor-id. Define validationChecks through task edit/update; a missing definition returns the exact argvHash for author review. Acceptance remains explicitly authored and source/command/provenance must match. File authority returns hadara.validation.run.v2 by default and additionally supports --update-task, --show-raw-output, --show-raw-argv, --compat v1, --direct-result, --direct-summary, --resolves and --supersedes. These file-only controls are rejected by SQLite. File passed attempts auto-resolve compatible failed/blocked attempts with the same check identity (check label and exact command argv). Direct-result records an already-run result without executing it and does not replace executed-only SQLite evidence. Output and argv previews are bounded and redacted by default.',
    conflictsWith: []
  },
  {
    id: 'evidence.add-command',
    command: 'hadara evidence add-command --task <task-id> --summary <text> [--result <result>] [--outcome <outcome>] [--category <category>] [--artifact-file <path>] [--resolves <id>] [--supersedes <id>] [--idempotency-key <key>] [--json]',
    summary: 'Append already-run command-log evidence to a Task Capsule, rejecting incompatible result/outcome metadata.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'capsule-lifecycle',
    scope: 'evidence',
    lifecycleStage: 'evidence',
    requiredness: 'conditional',
    writeBoundary: 'evidence-append',
    readOnly: false,
    risk: 'medium',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.evidence.collect.v1',
    docs: ['docs/HADARA_WORKFLOW.md'],
    examples: [
      example('Record already-run command evidence', 'hadara evidence add-command --task T-0001 --summary "npm test passed" --result passed --category validation --json', 'When recording a real result that was already executed outside validation run.'),
      example('Bind a reduced command report', 'hadara evidence add-command --task T-0001 --summary "Lifecycle passed" --result passed --category validation --artifact-file artifacts/lifecycle/report.json --json', 'When a sanitized UTF-8 command report must be retained and bound to the evidence record.')
    ],
    related: ['evidence.list', 'evidence.lint', 'task.close'],
    notes: 'The collect response remains `hadara.evidence.collect.v1` with additive v2 metadata, exact sha256/byteLength artifact binding, and appendLock diagnostics for task-scoped append-lock waits. Public artifact files are copied through the shared redaction and UTF-8 policy before artifacts[] is persisted; lint verifies bound bytes and same-key retries fail on artifact conflicts.',
    conflictsWith: []
  },
  {
    id: 'evidence.list',
    command: 'hadara evidence list --task <task-id> [--limit <n>] [--include-private] [--json]',
    summary: 'List Task Capsule evidence ids, category/outcome metadata, and sanitized evidence summaries.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'capsule-lifecycle',
    scope: 'evidence',
    lifecycleStage: 'evidence',
    requiredness: 'conditional',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.evidence.list.v1',
    docs: ['docs/HADARA_WORKFLOW.md'],
    implementationFiles: ['src/cli/evidence.ts', 'src/services/evidence-list.ts'],
    testFiles: ['tests/unit/evidence-list.test.ts', 'tests/unit/evidence-json.test.ts'],
    examples: [example('List evidence ids', 'hadara evidence list --task T-0001', 'Before copying a durable ev: id into --resolves or --supersedes.')],
    related: ['evidence.add-command', 'evidence.lint'],
    conflictsWith: []
  },
  {
    id: 'evidence.project',
    command: 'hadara evidence project --task <task-id> [--execute] [--json]',
    summary: 'Regenerate the EVIDENCE.md projection file from canonical evidence.jsonl without rewriting evidence records.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'capsule-lifecycle',
    scope: 'evidence',
    lifecycleStage: 'evidence',
    requiredness: 'conditional',
    writeBoundary: 'managed-doc-section',
    readOnly: false,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.evidence.projection.v1',
    docs: ['docs/HADARA_WORKFLOW.md'],
    implementationFiles: ['src/cli/evidence.ts', 'src/evidence/evidence.ts'],
    testFiles: ['tests/unit/evidence-projection.test.ts'],
    examples: [example('Preview evidence projection drift', 'hadara evidence project --task T-0001 --json', 'When EVIDENCE.md projection needs repair.')],
    related: ['evidence.add-command', 'evidence.list', 'evidence.lint'],
    conflictsWith: []
  },
  {
    id: 'evidence.lint',
    command: 'hadara evidence lint --task <task-id> [--json]',
    summary: 'Check evidence index structure and semantic issues.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'proof-diagnostics',
    scope: 'evidence',
    lifecycleStage: 'ready',
    requiredness: 'diagnostic',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.evidence.lint.v1',
    docs: ['docs/HADARA_WORKFLOW.md'],
    examples: [example('Lint evidence', 'hadara evidence lint --task T-0001 --json', 'When readiness reports evidence blockers.')],
    related: ['task.close'],
    conflictsWith: []
  },
  {
    id: 'evidence.migrate',
    command: 'hadara evidence migrate --task <task-id> --to v2 [--execute --before-hash <hash>] [--json]',
    summary: 'Preview or apply bounded evidence index migration for a Task Capsule.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'advanced',
    scope: 'evidence',
    lifecycleStage: 'work',
    requiredness: 'advanced',
    writeBoundary: 'evidence-append',
    readOnly: false,
    risk: 'medium',
    actor: 'operator',
    status: 'stable',
    schemaVersion: 'hadara.evidence.migration_preview.v1',
    docs: ['docs/EVIDENCE_SEMANTIC_CONTRACT.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [example('Preview evidence migration', 'hadara evidence migrate --task T-0001 --to v2 --json', 'When older evidence files need migration.')],
    related: ['evidence.lint', 'protocol.remediate'],
    notes: 'This is an operator-selected JSONL migration surface, not evidence rebuild. 0.3.2 does not register or implement `hadara evidence rebuild`; `EVIDENCE.md` remains a non-canonical human summary.',
    conflictsWith: []
  },
  commandEntry({
    id: 'context.graph',
    command: 'hadara context graph [--task <task-id>] [--include-code] --json',
    summary: 'Emit the read-only project context graph, optional task context report, and opt-in code graph extension.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'project-health',
    scope: 'project',
    lifecycleStage: 'inspect',
    requiredness: 'diagnostic',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'experimental',
    schemaVersion: 'hadara.contextGraph.v1',
    since: '0.3.3',
    docs: ['docs/CLI_JSON_CONTRACT.md', 'docs/COMMAND_SURFACE.md', 'docs/SCHEMAS.md'],
    implementationFiles: ['src/cli/context.ts', 'src/context/context-graph-builder.ts', 'src/context/code-graph-extractor.ts'],
    testFiles: ['tests/unit/context-graph-cli.test.ts', 'tests/unit/context-graph-builder.test.ts'],
    examples: [
      example('Read full context graph', 'hadara context graph --json', 'When a worker needs project context routing signals.'),
      example('Read task context graph', 'hadara context graph --task T-0001 --json', 'When a worker needs task-scoped docs, evidence, commands, and known problems.'),
      example('Read code-aware context graph', 'hadara context graph --include-code --json', 'When a worker needs source, test, symbol, and code relation candidates.')
    ],
    related: ['status', 'docs.required-reading', 'task.status'],
    conflictsWith: [],
    notes: 'Read-only projection; persistent cache support is not implemented yet.'
  }),
  commandEntry({
    id: 'context.slice',
    command: 'hadara context slice (--path <path> (--from <line> --to <line>|--symbol <name>|--keyword <text> [--window <lines>]|--tail <lines>|--managed-section <section-id>)|--task <task-id> --candidate <candidate-id> [--include-code]) --json',
    summary: 'Emit deterministic read-only raw context slices from one explicit project file or internal context candidate.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'project-health',
    scope: 'project',
    lifecycleStage: 'inspect',
    requiredness: 'diagnostic',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'experimental',
    schemaVersion: 'hadara.contextSlice.v1',
    since: '0.3.3',
    docs: ['docs/CLI_JSON_CONTRACT.md', 'docs/COMMAND_SURFACE.md', 'docs/SCHEMAS.md'],
    implementationFiles: ['src/cli/context.ts', 'src/context/context-slice.ts'],
    testFiles: ['tests/unit/context-slice.test.ts', 'tests/unit/context-graph-cli.test.ts'],
    examples: [
      example('Read an explicit range', 'hadara context slice --path tasks/T-0001-example/HANDOFF.md --from 1 --to 80 --json', 'When a worker needs exact source text from a known range.'),
      example('Read a symbol neighborhood', 'hadara context slice --path src/cli/context.ts --symbol handleContextCommand --json', 'When a worker needs bounded source around one exported symbol.'),
      example('Read keyword windows', 'hadara context slice --path docs/TASK_BOARD.md --keyword T-0001 --window 20 --json', 'When a worker needs bounded context around known text.'),
      example('Read a managed section', 'hadara context slice --path docs/TASK_BOARD.md --managed-section task-board --json', 'When a worker needs marker-bounded managed content.'),
      example('Read an internal context candidate', 'hadara context slice --task T-0001 --candidate slice-candidate:1:doc:docs/HADARA_WORKFLOW.md --json', 'When a worker wants exact text for an internally ranked slice candidate.')
    ],
    related: ['context.graph', 'docs.managed.list'],
    conflictsWith: [],
    notes: 'C4 implementation reads exact source text through bounded strategies. Candidate slicing resolves through the internal C3 context pack builder and remains read-only.'
  }),
  commandEntry({
    id: 'context.cache.status',
    command: 'hadara context cache status --json',
    summary: 'Inspect read-only C6 context cache freshness, source-manifest staleness, and extractor invalidation keys.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'project-health',
    scope: 'local-state',
    lifecycleStage: 'inspect',
    requiredness: 'diagnostic',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'experimental',
    schemaVersion: 'hadara.context.cacheStatus.v1',
    since: '0.3.3',
    docs: ['docs/CLI_JSON_CONTRACT.md', 'docs/COMMAND_SURFACE.md', 'docs/SCHEMAS.md'],
    implementationFiles: ['src/cli/context.ts', 'src/context/context-cache-store.ts', 'src/context/source-manifest.ts'],
    testFiles: ['tests/unit/context-cache-store.test.ts', 'tests/unit/context-graph-cli.test.ts'],
    examples: [
      example('Read context cache status', 'hadara context cache status --json', 'Before relying on C6 cache-backed context routing performance.')
    ],
    related: ['context.graph', 'status'],
    conflictsWith: [],
    notes: 'Read-only status command; it does not create or update cache files. Use context.cache.warm for explicit source-manifest cache writes.'
  }),
  commandEntry({
    id: 'context.cache.warm',
    command: 'hadara context cache warm [--execute] --json',
    summary: 'Dry-run or execute C6 source-manifest cache warm phase 1 under the ignored local context cache.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'project-health',
    scope: 'local-state',
    lifecycleStage: 'work',
    requiredness: 'diagnostic',
    writeBoundary: 'local-cache',
    readOnly: false,
    risk: 'low',
    actor: 'agent-worker',
    status: 'experimental',
    schemaVersion: 'hadara.context.cacheWarm.v1',
    since: '0.3.3',
    docs: ['docs/CLI_JSON_CONTRACT.md', 'docs/COMMAND_SURFACE.md', 'docs/SCHEMAS.md'],
    implementationFiles: ['src/cli/context.ts', 'src/context/context-cache-store.ts', 'src/context/source-manifest.ts'],
    testFiles: ['tests/unit/context-cache-store.test.ts', 'tests/unit/context-graph-cli.test.ts'],
    examples: [
      example('Preview context cache warm', 'hadara context cache warm --json', 'Before writing the local source-manifest cache.'),
      example('Execute context cache warm', 'hadara context cache warm --execute --json', 'After reviewing the warm plan and accepting the ignored local cache write.')
    ],
    related: ['context.cache.status', 'context.graph'],
    conflictsWith: [],
    notes: 'Phase 1 warm command writes only source-manifest cache. It does not warm graph, code-index, context-pack, or slice caches.'
  }),
  commandEntry({
    id: 'debt.list',
    command: 'hadara debt list [--json]',
    summary: 'List operational debt records.',
    exposure: 'repo-local',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'project-health',
    scope: 'project',
    lifecycleStage: 'inspect',
    requiredness: 'conditional',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.operational_debt.v1',
    implementationFiles: ['tools/dev-surface-handlers.ts', 'tools/dev-surface/debt.ts', 'tools/dev-surface/operational-debt.ts'],
    testFiles: ['tests/unit/operational-debt.test.ts'],
    docs: ['docs/OPERATIONAL_DEBT.md'],
    examples: [example('List debt', 'hadara debt list --json', 'When checking known project risks.')],
    related: ['debt.show', 'release.gate'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'debt.show',
    command: 'hadara debt show <id> [--json]',
    summary: 'Read one operational debt record.',
    exposure: 'repo-local',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'project-health',
    scope: 'project',
    lifecycleStage: 'inspect',
    requiredness: 'conditional',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.operational_debt.show.v1',
    implementationFiles: ['tools/dev-surface-handlers.ts', 'tools/dev-surface/debt.ts', 'tools/dev-surface/operational-debt.ts'],
    testFiles: ['tests/unit/operational-debt.test.ts'],
    docs: ['docs/OPERATIONAL_DEBT.md'],
    examples: [example('Show debt', 'hadara debt show OD-0001 --json', 'When a debt item affects the task.')],
    related: ['debt.list'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'protocol.doctor',
    command: 'hadara protocol doctor [--task <task-id>] [--scope docs|profile|all] [--json]',
    summary: 'Run read-only protocol consistency diagnostics.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'proof-diagnostics',
    scope: 'project',
    lifecycleStage: 'ready',
    requiredness: 'diagnostic',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.protocol.consistency.v1',
    docs: ['docs/HADARA_WORKFLOW.md'],
    examples: [example('Run protocol doctor', 'hadara protocol doctor --scope all --json', 'When project protocol files may be inconsistent.')],
    related: ['protocol.remediate', 'doctor', 'status'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'protocol.remediate',
    command: 'hadara protocol remediate --fix <fix-id> [--task <task-id>] [--execute --before-hash <hash>] [--json]',
    summary: 'Preview or apply bounded protocol remediation actions.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'docs-governance',
    scope: 'project',
    lifecycleStage: 'work',
    requiredness: 'conditional',
    writeBoundary: 'shared-doc-write',
    readOnly: false,
    risk: 'medium',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.protocol.remediation.v1',
    docs: ['docs/HADARA_WORKFLOW.md'],
    examples: [example('Preview remediation', 'hadara protocol remediate --fix evidence-jsonl --task T-0001 --json', 'When protocol doctor reports a supported fix.')],
    related: ['protocol.doctor'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'protocol.migrate',
    command: 'hadara protocol migrate --target 0.3.0 [--task <task-id>] [--profile basic|standard|governed|hadara-dev] [--execute --before-hash <hash>] [--json]',
    summary: 'Preview or apply the 0.3 protocol migration for existing HADARA projects or selected Task Capsules.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'docs-governance',
    scope: 'project',
    lifecycleStage: 'work',
    requiredness: 'conditional',
    writeBoundary: 'shared-doc-write',
    readOnly: false,
    risk: 'medium',
    actor: 'operator',
    status: 'stable',
    schemaVersion: 'hadara.protocol.migration.v1',
    since: '0.3.0-rc.1',
    docs: ['docs/archive/specs/0.3.0/rc1/00_Protocol_Migration_for_0_3_Adoption.md', 'docs/HADARA_WORKFLOW.md'],
    examples: [
      example('Preview project migration', 'hadara protocol migrate --target 0.3.0 --json', 'When upgrading a pre-0.3 initialized HADARA project.'),
      example('Preview task migration', 'hadara protocol migrate --target 0.3.0 --task T-0001 --json', 'When migrating one selected older Task Capsule.')
    ],
    related: ['protocol.doctor', 'docs.doctor', 'docs.managed.list', 'init.upgrade'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'docs.list',
    command: 'hadara docs list [--status <status>] [--read-when <read-when>] [--json]',
    summary: 'List registered HADARA project documents with optional status and read-time filters.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'docs-governance',
    scope: 'docs',
    lifecycleStage: 'inspect',
    requiredness: 'diagnostic',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.docs.list.v1',
    docs: ['docs/DOC_REGISTRY.md', 'docs/SCHEMAS.md'],
    examples: [example('List canonical docs', 'hadara docs list --status canonical --json', 'When deciding which docs are authoritative.')],
    related: ['docs.doctor', 'docs.explain', 'commands'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'docs.doctor',
    command: 'hadara docs doctor [--scope registry|profile|required-reading|links|all] [--json]',
    summary: 'Diagnose document registry drift, required-reading drift, and active-looking unregistered docs.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'docs-governance',
    scope: 'docs',
    lifecycleStage: 'inspect',
    requiredness: 'diagnostic',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.docs.doctor.v1',
    docs: ['docs/DOC_REGISTRY.md', 'docs/SCHEMAS.md'],
    examples: [example('Run docs doctor', 'hadara docs doctor --scope required-reading --json', 'When Required Reading may include stale or unregistered docs.')],
    related: ['docs.list', 'docs.explain', 'init.upgrade'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'docs.explain',
    command: 'hadara docs explain --path <path> [--json]',
    summary: 'Explain one document registry entry and when an agent should read or update it.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'docs-governance',
    scope: 'docs',
    lifecycleStage: 'inspect',
    requiredness: 'diagnostic',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.docs.explain.v1',
    docs: ['docs/DOC_REGISTRY.md', 'docs/SCHEMAS.md'],
    examples: [example('Explain Task Board', 'hadara docs explain --path docs/TASK_BOARD.md --json', 'When deciding whether Task Board is required reading.')],
    related: ['docs.list', 'docs.doctor'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'docs.read-map',
    command: 'hadara docs read-map --task <task-id> [--json]',
    summary: 'Return task-scoped read-first, read-if-needed, do-not-read, and drift-warning guidance from the docs registry.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'docs-governance',
    scope: 'docs',
    lifecycleStage: 'inspect',
    requiredness: 'diagnostic',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'experimental',
    schemaVersion: 'hadara.docs.readMap.v1',
    docs: ['docs/HADARA_WORKFLOW.md', 'docs/SCHEMAS.md'],
    examples: [example('Read task docs map', 'hadara docs read-map --task T-0001 --json', 'Before reading broad design/spec documents for a task.')],
    related: ['docs.inbox', 'docs.list', 'docs.explain', 'task.status', 'status'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'docs.inbox',
    command: 'hadara docs inbox [--json]',
    summary: 'List document registry attention items such as missing registered docs and unregistered active-looking specs.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'docs-governance',
    scope: 'docs',
    lifecycleStage: 'inspect',
    requiredness: 'diagnostic',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'experimental',
    schemaVersion: 'hadara.docs.inbox.v1',
    docs: ['docs/HADARA_WORKFLOW.md', 'docs/SCHEMAS.md'],
    examples: [example('Review docs inbox', 'hadara docs inbox --json', 'When preparing docs registry cleanup or drift review work.')],
    related: ['docs.read-map', 'docs.doctor', 'docs.register'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'docs.add',
    command: 'hadara docs add <architecture|decisions|roadmap|security-model|agent-guide> [--execute --before-hash <hash>] [--json]',
    summary: 'Create an optional project-owned document and register it in the canonical project document registry.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'docs-governance',
    scope: 'docs',
    lifecycleStage: 'work',
    requiredness: 'conditional',
    writeBoundary: 'shared-doc-write',
    readOnly: false,
    risk: 'medium',
    actor: 'agent-worker',
    status: 'experimental',
    schemaVersion: 'hadara.docs.add.v1',
    docs: ['docs/HADARA_WORKFLOW.md'],
    examples: [
      example('Add an agent guide', 'hadara docs add agent-guide --json', 'When a project needs domain-specific guidance for future agents.'),
      example('Add decisions log', 'hadara docs add decisions --json', 'When a durable project decision exists.')
    ],
    related: ['docs.register', 'docs.update', 'docs.doctor'],
    conflictsWith: [],
    notes: 'Dry-run first. Execute requires --before-hash from the reviewed dry-run. Existing files are not overwritten; they are registered instead.'
  }),
  commandEntry({
    id: 'docs.register',
    command: 'hadara docs register --path <path> [--title <title>] [--kind <kind>] [--status <status>] [--read-when <read-when>] [--read-tier <tier>] [--authority <authority>] [--edit-policy <policy>] [--active-for-task <ids>] [--drift <risk>] [--drift-review-required] [--drift-reason <text>] [--required-reading] [--require-exists] [--execute --before-hash <hash>] [--json]',
    summary: 'Register one project document in the canonical project document registry without mutating AGENTS, context, or workflow prose.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'docs-governance',
    scope: 'docs',
    lifecycleStage: 'work',
    requiredness: 'conditional',
    writeBoundary: 'shared-doc-write',
    readOnly: false,
    risk: 'medium',
    actor: 'agent-worker',
    status: 'experimental',
    schemaVersion: 'hadara.docs.register.v1',
    docs: ['docs/HADARA_WORKFLOW.md', 'docs/SCHEMAS.md'],
    examples: [example('Preview spec registration', 'hadara docs register --path docs/specs/example.md --json', 'When adding a project-specific document to the canonical docs registry.')],
    related: ['docs.list', 'docs.doctor', 'docs.explain'],
    conflictsWith: [],
    notes: 'Dry-run first. Init v1 writes .hadara/documents.json; legacy projects retain .hadara/docs-registry.json. Execute requires --before-hash from the reviewed dry-run.'
  }),
  commandEntry({
    id: 'docs.complete-spec',
    command: 'hadara docs complete-spec --path <path> --implemented-by <task-id> [--reason <text>] [--execute --before-hash <hash>] [--json]',
    summary: 'Mark a registered spec as implemented by a Task Capsule and move it out of default active routing.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'docs-governance',
    scope: 'docs',
    lifecycleStage: 'work',
    requiredness: 'conditional',
    writeBoundary: 'shared-doc-write',
    readOnly: false,
    risk: 'medium',
    actor: 'agent-worker',
    status: 'experimental',
    since: '0.4.1-rc.0',
    schemaVersion: 'hadara.docs.completeSpec.v1',
    docs: ['docs/archive/specs/0.4.0/productization-redesign/12_CLI_JSON_Contracts_and_Diagnostics.md', 'docs/archive/specs/0.4.0/productization-redesign/15_Current_CLI_Surface_Audit.md'],
    examples: [example('Preview spec completion', 'hadara docs complete-spec --path docs/specs/example.md --implemented-by T-0001 --json', 'When a registered spec has been implemented and should stop being active default reading.')],
    related: ['docs.register', 'docs.read-map', 'docs.inbox', 'docs.mark'],
    conflictsWith: [],
    notes: 'Dry-run first. Init v1 writes .hadara/documents.json; legacy projects retain .hadara/docs-registry.json. Execute requires --before-hash from the reviewed dry-run.'
  }),
  commandEntry({
    id: 'docs.update',
    command: 'hadara docs update --path <path> --set <field=value> [--set <field=value>...] [--execute --before-hash <hash>] [--json]',
    summary: 'Preview or apply guarded field updates to one docs registry entry.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'docs-governance',
    scope: 'docs',
    lifecycleStage: 'work',
    requiredness: 'conditional',
    writeBoundary: 'shared-doc-write',
    readOnly: false,
    risk: 'medium',
    actor: 'agent-worker',
    status: 'experimental',
    since: '0.4.5',
    schemaVersion: 'hadara.docs.registryMutation.v1',
    docs: ['docs/archive/retired-2026-07-26/specs/0.4.5/docs-registry-v3-and-init-cleanup.md', 'docs/SCHEMAS.md'],
    examples: [example('Preview registry field update', 'hadara docs update --path docs/specs/example.md --set status=reference --json', 'When correcting one registered document field.')],
    related: ['docs.archive', 'docs.supersede', 'docs.unregister', 'docs.render', 'docs.doctor'],
    conflictsWith: [],
    notes: 'Dry-run first. Init v1 writes .hadara/documents.json; legacy projects retain .hadara/docs-registry.json. Execute requires --before-hash from the reviewed dry-run.'
  }),
  commandEntry({
    id: 'docs.archive',
    command: 'hadara docs archive --path <path> --reason <text> [--execute --before-hash <hash>] [--json]',
    summary: 'Archive one registry entry out of default reading through a guarded desired-state update.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'docs-governance',
    scope: 'docs',
    lifecycleStage: 'work',
    requiredness: 'conditional',
    writeBoundary: 'shared-doc-write',
    readOnly: false,
    risk: 'medium',
    actor: 'agent-worker',
    status: 'experimental',
    since: '0.4.5',
    schemaVersion: 'hadara.docs.registryMutation.v1',
    docs: ['docs/archive/retired-2026-07-26/specs/0.4.5/docs-registry-v3-and-init-cleanup.md', 'docs/SCHEMAS.md'],
    examples: [example('Preview archive', 'hadara docs archive --path docs/specs/old.md --reason "No longer current" --json', 'When a document should remain as non-default history.')],
    related: ['docs.update', 'docs.supersede', 'docs.unregister', 'docs.doctor'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'docs.supersede',
    command: 'hadara docs supersede --path <old> --by <new> --reason <text> [--execute --before-hash <hash>] [--json]',
    summary: 'Mark one registry entry as superseded by another registered document.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'docs-governance',
    scope: 'docs',
    lifecycleStage: 'work',
    requiredness: 'conditional',
    writeBoundary: 'shared-doc-write',
    readOnly: false,
    risk: 'medium',
    actor: 'agent-worker',
    status: 'experimental',
    since: '0.4.5',
    schemaVersion: 'hadara.docs.registryMutation.v1',
    docs: ['docs/archive/retired-2026-07-26/specs/0.4.5/docs-registry-v3-and-init-cleanup.md', 'docs/SCHEMAS.md'],
    examples: [example('Preview supersede', 'hadara docs supersede --path docs/specs/old.md --by docs/specs/new.md --reason "Replaced" --json', 'When one current document replaces another.')],
    related: ['docs.update', 'docs.archive', 'docs.unregister', 'docs.doctor'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'docs.unregister',
    command: 'hadara docs unregister --path <path> --reason <text> [--execute --before-hash <hash>] [--json]',
    summary: 'Remove one entry from docs registry desired state through a guarded command.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'docs-governance',
    scope: 'docs',
    lifecycleStage: 'work',
    requiredness: 'conditional',
    writeBoundary: 'shared-doc-write',
    readOnly: false,
    risk: 'medium',
    actor: 'agent-worker',
    status: 'experimental',
    since: '0.4.5',
    schemaVersion: 'hadara.docs.registryMutation.v1',
    docs: ['docs/archive/retired-2026-07-26/specs/0.4.5/docs-registry-v3-and-init-cleanup.md', 'docs/SCHEMAS.md'],
    examples: [example('Preview unregister', 'hadara docs unregister --path docs/specs/stale.md --reason "No desired-state value" --json', 'When a stale entry should be deleted from desired state.')],
    related: ['docs.update', 'docs.archive', 'docs.supersede', 'docs.doctor'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'docs.render',
    command: 'hadara docs render [--execute --before-hash <hash>] [--json]',
    summary: 'Regenerate the canonical document-routing projection through a guarded command.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'docs-governance',
    scope: 'docs',
    lifecycleStage: 'work',
    requiredness: 'conditional',
    writeBoundary: 'shared-doc-write',
    readOnly: false,
    risk: 'medium',
    actor: 'agent-worker',
    status: 'experimental',
    since: '0.4.5',
    schemaVersion: 'hadara.docs.registryMutation.v1',
    docs: ['docs/archive/retired-2026-07-26/specs/0.4.5/docs-registry-v3-and-init-cleanup.md', 'docs/SCHEMAS.md'],
    examples: [example('Preview docs registry render', 'hadara docs render --json', 'When syncing the human DOC_REGISTRY projection from JSON.')],
    related: ['docs.update', 'docs.register', 'docs.doctor'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'docs.managed.list',
    command: 'hadara docs managed list [--json]',
    summary: 'List managed Markdown sections discovered in known HADARA document targets.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'docs-governance',
    scope: 'docs',
    lifecycleStage: 'inspect',
    requiredness: 'diagnostic',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    docs: ['docs/SCHEMAS.md'],
    examples: [example('List managed sections', 'hadara docs managed list --json', 'When auditing which doc regions are command-owned.')],
    related: ['docs.managed.explain', 'docs.patch'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'docs.managed.explain',
    command: 'hadara docs managed explain --path <path> [--json]',
    summary: 'Explain managed Markdown sections in one document.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'docs-governance',
    scope: 'docs',
    lifecycleStage: 'inspect',
    requiredness: 'diagnostic',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    docs: ['docs/SCHEMAS.md'],
    examples: [example('Explain Task Board markers', 'hadara docs managed explain --path docs/TASK_BOARD.md --json', 'Before planning a bounded patch.')],
    related: ['docs.managed.list', 'docs.patch'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'docs.patch',
    command: 'hadara docs patch --path <path> --section <id> --content-file <path> [--execute --before-hash <hash>] [--json]',
    summary: 'Preview or apply a hash-guarded replacement of one managed Markdown section body.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'docs-governance',
    scope: 'docs',
    lifecycleStage: 'work',
    requiredness: 'advanced',
    writeBoundary: 'managed-doc-section',
    readOnly: false,
    risk: 'medium',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.docs.patchPlan.v1',
    docs: ['docs/SCHEMAS.md'],
    examples: [example('Preview managed patch', 'hadara docs patch --path docs/TASK_BOARD.md --section task-board --content-file .hadara/local/patches/task-board.md --json', 'Before applying a bounded generated-section update.')],
    related: ['docs.managed.explain', 'protocol.remediate'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'docs.mark',
    command: 'hadara docs mark --path <path> --status <status> [--correction] [--by <path>] --reason <text> [--execute --before-hash <hash>] [--json]',
    summary: 'Preview or apply registry-only document cleanup status transitions; --correction allows guarded ordinary metadata corrections such as canonical -> reference.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'docs-governance',
    scope: 'docs',
    lifecycleStage: 'work',
    requiredness: 'advanced',
    writeBoundary: 'shared-doc-write',
    readOnly: false,
    risk: 'medium',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.docs.mark.v1',
    docs: ['docs/SCHEMAS.md'],
    examples: [example('Preview supersede', 'hadara docs mark --path docs/specs/old.md --status superseded --by docs/specs/new.md --reason "Replaced" --json', 'When retiring stale default-reading docs.')],
    related: ['docs.required-reading', 'docs.doctor'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'docs.required-reading',
    command: 'hadara docs required-reading [--json]',
    summary: 'Report effective default required reading after cleanup status exclusions.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'docs-governance',
    scope: 'docs',
    lifecycleStage: 'inspect',
    requiredness: 'diagnostic',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.docs.requiredReading.v1',
    docs: ['docs/SCHEMAS.md'],
    examples: [example('Show effective reading', 'hadara docs required-reading --json', 'When checking whether stale docs remain default reading.')],
    related: ['docs.mark', 'docs.doctor'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'tools.list',
    command: 'hadara tools list [--json]',
    summary: 'List CLI/MCP capability surfaces and disabled surfaces.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'integrations',
    scope: 'integration',
    lifecycleStage: 'inspect',
    requiredness: 'integration-only',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.tools.list.v1',
    docs: ['docs/SCHEMAS.md'],
    examples: [example('List tools', 'hadara tools list --json', 'When exposing current CLI/MCP capabilities.')],
    related: ['commands', 'mcp.serve'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'policy.preflight-shell',
    command: 'hadara policy preflight-shell <command> [--mode <mode>] [--json]',
    summary: 'Evaluate shell policy without executing a command.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'advanced',
    scope: 'project',
    lifecycleStage: 'work',
    requiredness: 'advanced',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.policy.preflight.v1',
    docs: ['docs/SECURITY_MODEL.md'],
    examples: [example('Preflight shell command', 'hadara policy preflight-shell "npm test" --mode assisted --json', 'Before asking to execute a command.')],
    related: ['policy.preflight-shell'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'dev.docker-check',
    command: 'hadara dev docker-check [--focused <test...>] [--full] [--sync-dist] [--json]',
    summary: 'Run Docker-backed development validation wrapper.',
    exposure: 'repo-local',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'dev-validation',
    scope: 'dev',
    lifecycleStage: 'work',
    requiredness: 'dev-only',
    writeBoundary: 'external-subprocess',
    readOnly: false,
    risk: 'medium',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.dev.docker_check.v1',
    implementationFiles: ['tools/dev-surface-handlers.ts', 'tools/dev-docker-check.ts'],
    testFiles: ['tests/unit/dev-docker-check.test.ts', 'tests/unit/dev-docker-script.test.ts'],
    docs: ['docs/HADARA_WORKFLOW.md'],
    examples: [example('Run focused Docker check', 'hadara dev docker-check --focused tests/unit/help.test.ts --json', 'When host Node/npm is not the preferred validation path.')],
    related: [],
    conflictsWith: []
  }),
  commandEntry({
    id: 'hermes.detect',
    command: 'hadara hermes detect [--json]',
    summary: 'Detect Hermes integration availability.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'integrations',
    scope: 'integration',
    lifecycleStage: 'inspect',
    requiredness: 'integration-only',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'operator',
    status: 'stable',
    schemaVersion: 'hadara.hermes.detect.v1',
    docs: ['docs/HERMES_INTEGRATION.md'],
    examples: [example('Detect Hermes', 'hadara hermes detect --json', 'Before using Hermes-specific context export.')],
    related: ['hermes.export-context', 'init.enable-integration'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'hermes.export-context',
    command: 'hadara hermes export-context [--json]',
    summary: 'Export CLI-owned HADARA context for Hermes integration.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'integrations',
    scope: 'integration',
    lifecycleStage: 'work',
    requiredness: 'integration-only',
    writeBoundary: 'local-cache',
    readOnly: false,
    risk: 'medium',
    actor: 'operator',
    status: 'stable',
    schemaVersion: 'hadara.hermes.export-context.v1',
    docs: ['docs/HERMES_INTEGRATION.md'],
    examples: [example('Export Hermes context', 'hadara hermes export-context --json', 'After confirming Hermes integration guidance applies.')],
    related: ['hermes.detect'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'mcp.serve',
    command: 'hadara mcp serve [--enable-evidence-attach] [--db <development-db> --project-id <id>]',
    summary: 'Start the stdio MCP server with read-only defaults and opt-in evidence attach.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'integrations',
    scope: 'integration',
    lifecycleStage: 'none',
    requiredness: 'integration-only',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'operator',
    status: 'stable',
    docs: ['docs/MCP_BRIDGE_CONTRACT.md'],
    examples: [example('Start MCP server', 'hadara mcp serve', 'When an MCP client needs HADARA read tools.')],
    related: ['tools.list', 'init.enable-integration'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'install.plan',
    command: 'hadara install plan [--platform <platform>] [--source <path>] [--target <path>] [--json]',
    summary: 'Create a read-only installer dry-run plan with redacted path references.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'install',
    scope: 'project',
    lifecycleStage: 'none',
    requiredness: 'advanced',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'operator',
    status: 'stable',
    schemaVersion: 'hadara.install.plan.v1',
    docs: ['docs/ROADMAP.md'],
    examples: [example('Plan install', 'hadara install plan --json', 'When preparing a portable install.')],
    related: ['smoke.package', 'release.artifact'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'smoke.run',
    command: 'node --import tsx tools/dev-surfaces.ts smoke run [--profile core|release-readiness] [--json]',
    summary: 'Run reduced core feature smoke checks over service/read-model surfaces.',
    exposure: 'repo-local',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'dev-validation',
    scope: 'dev',
    lifecycleStage: 'ready',
    requiredness: 'dev-only',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.featureSmoke.v1',
    implementationFiles: ['tools/dev-surface-handlers.ts', 'tools/dev-surface/feature-smoke.ts'],
    testFiles: ['tests/unit/feature-smoke.test.ts'],
    docs: ['docs/HADARA_WORKFLOW.md'],
    examples: [example('Run core smoke', 'node --import tsx tools/dev-surfaces.ts smoke run --profile core --json', 'When validating reduced CLI feature coverage.')],
    related: ['smoke.clean-checkout', 'smoke.package'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'smoke.clean-checkout',
    command: 'node --import tsx tools/dev-surfaces.ts smoke clean-checkout --execute [--workspace <dir>] [--task <task-id>] [--json]',
    summary: 'Run explicit source-checkout smoke validation in a disposable copy.',
    exposure: 'repo-local',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'dev-validation',
    scope: 'dev',
    lifecycleStage: 'ready',
    requiredness: 'dev-only',
    writeBoundary: 'external-subprocess',
    readOnly: false,
    risk: 'medium',
    actor: 'agent-worker',
    status: 'stable',
    schemaVersion: 'hadara.cleanCheckoutSmoke.v1',
    implementationFiles: ['tools/dev-surface-handlers.ts', 'tools/dev-surface/clean-checkout-smoke.ts', 'tools/dev-surface/smoke-evidence.ts'],
    testFiles: ['tests/unit/clean-checkout-smoke.test.ts'],
    docs: ['docs/RELEASE_READINESS.md'],
    examples: [example('Run clean checkout smoke', 'node --import tsx tools/dev-surfaces.ts smoke clean-checkout --execute --json', 'Before release hardening or package validation.')],
    related: ['smoke.run', 'smoke.package'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'smoke.package',
    command: 'node --import tsx tools/dev-surfaces.ts smoke package [--dry-run|--execute] [--from <tarball|dir>] [--source-root <dir>] [--evidence-root <dir>] [--smoke-project-root <dir>] [--json]',
    summary: 'Preview or execute reduced npm package smoke validation.',
    exposure: 'repo-local',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'release-package',
    scope: 'package',
    lifecycleStage: 'ready',
    requiredness: 'release-only',
    writeBoundary: 'external-subprocess',
    readOnly: false,
    risk: 'medium',
    actor: 'release-operator',
    status: 'stable',
    schemaVersion: 'hadara.packageSmoke.v1',
    implementationFiles: ['tools/dev-surface-handlers.ts', 'tools/dev-surface/package-smoke.ts', 'tools/dev-surface/smoke-evidence.ts'],
    testFiles: ['tests/unit/package-smoke-dry-run.test.ts', 'tests/unit/package-smoke-schema.test.ts'],
    docs: ['docs/RELEASE_READINESS.md'],
    examples: [
      example('Preview package smoke', 'node --import tsx tools/dev-surfaces.ts smoke package --dry-run --json', 'Before executing isolated package smoke validation.'),
      example('Execute package smoke with explicit roots', 'node --import tsx tools/dev-surfaces.ts smoke package --execute --source-root . --evidence-root . --smoke-project-root /tmp/hadara-package-smoke-consumer --task T-XXXX --attach-evidence --json', 'When release evidence and disposable consumer execution roots must be explicit.')
    ],
    related: ['smoke.run', 'release.gate'],
    conflictsWith: [],
    notes: 'Canonical package smoke entry after package-smoke naming was consolidated into the smoke family.',
    capabilitySurfaces: [
      {
        name: 'node --import tsx tools/dev-surfaces.ts smoke package --dry-run --json',
        category: 'read',
        stable: true,
        readOnly: true,
        enabledByDefault: true,
        availability: 'default',
        risk: 'low',
        schemaVersion: 'hadara.packageSmoke.v1',
        notes: 'Read-only package-smoke dry-run planner. Reports rootRoles for sourceRoot, evidenceRoot, and smokeProjectRoot.'
      },
      {
        name: 'node --import tsx tools/dev-surfaces.ts smoke package --execute --json',
        category: 'execute',
        stable: true,
        readOnly: false,
        enabledByDefault: true,
        availability: 'default',
        risk: 'medium',
        schemaVersion: 'hadara.packageSmoke.v1',
        notes: 'Explicit local package-smoke execution in a disposable smokeProjectRoot; installed subprocesses do not inherit HADARA_PROJECT_ROOT from the source checkout.'
      }
    ]
  }),
  commandEntry({
    id: 'package.recycle',
    command: 'hadara package recycle [--execute] [--package <specifier>] [--expected-version <version>] [--source-root <dir>] [--evidence-root <dir>] [--smoke-project-root <dir>] [--include-graph] [--terminal-lifecycle] [--json]',
    summary: 'Preview or execute installed-package recycle validation from the package registry.',
    exposure: 'repo-local',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'release-package',
    scope: 'package',
    lifecycleStage: 'ready',
    requiredness: 'release-only',
    writeBoundary: 'external-subprocess',
    readOnly: false,
    risk: 'medium',
    actor: 'release-operator',
    status: 'stable',
    schemaVersion: 'hadara.packageRecycle.v1',
    implementationFiles: ['tools/dev-surface-handlers.ts', 'tools/dev-surface/package-recycle.ts'],
    testFiles: ['tests/unit/package-recycle.test.ts'],
    docs: ['docs/RELEASE_READINESS.md', 'docs/CLI_JSON_CONTRACT.md'],
    examples: [
      example('Preview installed-package recycle', 'hadara package recycle --package hadara@latest --expected-version 0.4.0 --json', 'Before running registry-backed consumer install validation.'),
      example('Execute installed-package recycle', 'hadara package recycle --execute --package hadara@latest --expected-version 0.4.0 --source-root . --evidence-root . --task T-XXXX --attach-evidence --json', 'After an npm publish when verifying consumer install paths.'),
      example('Execute recycle with explicit consumer root', 'hadara package recycle --execute --package hadara@next --expected-version 0.5.0-rc.1 --source-root . --evidence-root . --smoke-project-root /tmp/hadara-recycle-consumer --task T-XXXX --attach-evidence --json', 'When the installed smoke project must be isolated from the source and evidence roots.'),
      example('Execute recycle with graph diagnostics', 'hadara package recycle --execute --package hadara@latest --expected-version 0.4.0 --include-graph --json', 'When intentionally running the broader context graph smoke.'),
      example('Execute terminal lifecycle acceptance', 'hadara package recycle --execute --terminal-lifecycle --package hadara@next --expected-version 0.5.0-rc.6 --task T-XXXX --attach-evidence --json', 'When release acceptance must prove real close, stale-plan fencing, fresh-plan execute idempotency, audit, and idle routing.')
    ],
    related: ['smoke.package', 'release.closeout', 'release.publish'],
    conflictsWith: [],
    capabilitySurfaces: [
      {
        name: 'hadara package recycle --json',
        category: 'read',
        stable: true,
        readOnly: true,
        enabledByDefault: true,
        availability: 'default',
        risk: 'low',
        schemaVersion: 'hadara.packageRecycle.v1',
        notes: 'Read-only installed-package recycle dry-run planner. Reports rootRoles for sourceRoot, evidenceRoot, and smokeProjectRoot.'
      },
      {
        name: 'hadara package recycle --execute --json',
        category: 'execute',
        stable: true,
        readOnly: false,
        enabledByDefault: true,
        availability: 'default',
        risk: 'medium',
        schemaVersion: 'hadara.packageRecycle.v1',
        notes: 'Explicit npm registry and isolated-prefix consumer package validation. The smoke reads the installed command surface, runs inside smokeProjectRoot without inherited HADARA_PROJECT_ROOT, prefers current task status, and keeps broad context graph diagnostics behind --include-graph.'
      }
    ]
  }),
  commandEntry({
    id: 'release.dry-run',
    command: 'hadara release dry-run [--json]',
    summary: 'Run final read-only release readiness dry-run.',
    exposure: 'repo-local',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'release-package',
    scope: 'release',
    lifecycleStage: 'ready',
    requiredness: 'release-only',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'medium',
    actor: 'release-operator',
    status: 'stable',
    schemaVersion: 'hadara.releaseDryRun.v1',
    docs: ['docs/RELEASE_READINESS.md'],
    implementationFiles: ['tools/dev-surface-handlers.ts', 'tools/dev-surface/release-dry-run.ts'],
    testFiles: ['tests/unit/release-dry-run.test.ts'],
    examples: [example('Run release dry-run', 'hadara release dry-run --json', 'Before publish/deploy readiness checks.')],
    related: ['release.gate', 'release.publish', 'release.artifact'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'release.current-state',
    command: 'hadara release current-state [--execute --before-hash <hash>] [--json]',
    summary: 'Project the single current release-state block from byte-bound typed evidence.',
    exposure: 'repo-local',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'release-package',
    scope: 'release',
    lifecycleStage: 'ready',
    requiredness: 'release-only',
    writeBoundary: 'shared-doc-write',
    readOnly: false,
    risk: 'medium',
    actor: 'release-operator',
    status: 'experimental',
    since: '0.5.0-rc.6',
    schemaVersion: 'hadara.releaseCurrentStateProjection.v1',
    docs: ['docs/RELEASE_READINESS.md', 'docs/specs/0.5.0-rc6/00_TERMINAL_LIFECYCLE_EVIDENCE_AND_CLOSE_CURRENTNESS_HARDENING.md'],
    implementationFiles: ['tools/dev-surface-handlers.ts', 'tools/dev-surface/release-current-state.ts'],
    testFiles: ['tests/unit/release-current-state.test.ts'],
    examples: [
      example('Preview release current state', 'hadara release current-state --json', 'Before updating the managed release current-state block.'),
      example('Apply reviewed release current state', 'hadara release current-state --execute --before-hash sha256:<hash> --json', 'After reviewing the dry-run facts and exact before hash.')
    ],
    related: ['release.dry-run', 'release.closeout', 'release.gate'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'release.closeout',
    command: 'hadara release closeout --version <version> --task <task-id> [--json]',
    summary: 'Plan release closeout document updates without writing files.',
    exposure: 'repo-local',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'release-package',
    scope: 'release',
    lifecycleStage: 'ready',
    requiredness: 'release-only',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'release-operator',
    status: 'stable',
    schemaVersion: 'hadara.releaseCloseout.v1',
    implementationFiles: ['tools/dev-surface-handlers.ts', 'tools/dev-surface/release-closeout.ts'],
    testFiles: ['tests/unit/release-closeout.test.ts'],
    docs: ['docs/RELEASE_READINESS.md', 'docs/RELEASE_NOTES.md', 'docs/TASK_BOARD.md'],
    examples: [example('Plan release closeout', 'hadara release closeout --version 0.3.4 --task T-0418 --json', 'After publish/recycle work when aligning release state docs.')],
    related: ['release.dry-run', 'release.publish', 'release.gate'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'release.publish',
    command: 'hadara release publish [--mode dry-run|execute] [--json]',
    summary: 'Check or request approval-gated publish/deploy readiness.',
    exposure: 'repo-local',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'release-package',
    scope: 'release',
    lifecycleStage: 'none',
    requiredness: 'release-only',
    writeBoundary: 'release-mutation',
    readOnly: false,
    risk: 'high',
    actor: 'release-operator',
    status: 'stable',
    schemaVersion: 'hadara.releasePublish.v1',
    implementationFiles: ['tools/dev-surface-handlers.ts', 'tools/dev-surface/release-publish.ts'],
    testFiles: ['tests/unit/release-publish.test.ts'],
    docs: ['docs/RELEASE_READINESS.md'],
    examples: [example('Dry-run publish readiness', 'hadara release publish --mode dry-run --json', 'Before any release mutation request.')],
    related: ['release.dry-run', 'release.gate'],
    conflictsWith: [],
    capabilitySurfaces: [
      {
        name: 'hadara release publish --mode dry-run --json',
        category: 'release',
        stable: true,
        readOnly: true,
        enabledByDefault: true,
        availability: 'default',
        risk: 'medium',
        schemaVersion: 'hadara.releasePublish.v1',
        notes: 'Read-only publish/deploy readiness report.'
      },
      {
        name: 'hadara release publish --mode execute --json',
        category: 'release',
        stable: true,
        readOnly: false,
        enabledByDefault: true,
        availability: 'default',
        risk: 'high',
        requiresApproval: true,
        schemaVersion: 'hadara.releasePublish.v1',
        notes: 'Approval-gated execute request surface.'
      }
    ]
  }),
  commandEntry({
    id: 'release.artifact',
    command: 'hadara release artifact --execute [--source-root <dir>] [--evidence-root <dir>] [--output <dir>] [--journal <file>|--from-journal <file>] [--task <task-id>] [--json]',
    summary: 'Build whitelisted release artifact tarball, checksum, and manifest.',
    exposure: 'repo-local',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'release-package',
    scope: 'release',
    lifecycleStage: 'ready',
    requiredness: 'release-only',
    writeBoundary: 'release-artifact',
    readOnly: false,
    risk: 'medium',
    actor: 'release-operator',
    status: 'stable',
    schemaVersion: 'hadara.releaseArtifact.v1',
    implementationFiles: ['tools/dev-surface-handlers.ts', 'tools/dev-surface/release-artifact.ts', 'tools/dev-surface/release-artifact-evidence.ts'],
    testFiles: ['tests/unit/release-artifact.test.ts'],
    docs: ['docs/RELEASE_READINESS.md'],
    examples: [
      example('Build release artifact journal from clean source', 'hadara release artifact --execute --source-root /tmp/hadara-release-src --output /tmp/hadara-release-out --journal /tmp/hadara-release-results/artifact.json --json', 'When preparing package artifacts without writing evidence into the clean source tree.'),
      example('Attach release artifact journal evidence', 'hadara release artifact --from-journal /tmp/hadara-release-results/artifact.json --evidence-root . --attach-evidence --task T-XXXX --json', 'After reviewing the artifact result JSON from a separate evidence workspace.')
    ],
    related: ['release.dry-run', 'smoke.package'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'release.gate',
    command: 'hadara release gate [--mode advisory|strict] [--json]',
    summary: 'Evaluate release readiness gates.',
    exposure: 'repo-local',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'release-package',
    scope: 'release',
    lifecycleStage: 'ready',
    requiredness: 'release-only',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'medium',
    actor: 'release-operator',
    status: 'stable',
    schemaVersion: 'hadara.releaseGate.v1',
    implementationFiles: ['tools/dev-surface-handlers.ts', 'tools/dev-surface/operational-debt.ts'],
    testFiles: ['tests/unit/operational-debt.test.ts'],
    docs: ['docs/RELEASE_READINESS.md'],
    examples: [example('Run strict release gate', 'hadara release gate --mode strict --json', 'Before final release work.')],
    related: ['release.dry-run', 'debt.list'],
    conflictsWith: []
  }),
  commandEntry({
    id: 'tui',
    command: 'hadara tui [--snapshot] [--compact] [--json] [--db <development-db> --project-id <id> [--task <alias-or-id>] [--view <BOARD|TASK|HANDOFF|EVIDENCE>]]',
    summary: 'Start or snapshot the read-only terminal work console.',
    canonical: true,
    appearsInDefaultHelp: false,
    family: 'ui',
    scope: 'ui',
    lifecycleStage: 'none',
    requiredness: 'advanced',
    writeBoundary: 'read-only',
    readOnly: true,
    risk: 'low',
    actor: 'operator',
    status: 'stable',
    docs: ['docs/design/TUI_DESIGN_NOTES.md'],
    examples: [example('Snapshot TUI', 'hadara tui --snapshot --json', 'When testing terminal console rendering.')],
    related: ['task.status'],
    conflictsWith: []
  })
];

export interface CommandRegistryFilters {
  family?: CommandFamily;
  requiredness?: CommandRequiredness;
  includeRepoLocal?: boolean;
}

export function listCommandRegistryEntries(filters: CommandRegistryFilters = {}): CommandRegistryEntry[] {
  return HADARA_COMMAND_REGISTRY.filter((entry) => {
    if (filters.includeRepoLocal !== true && entry.exposure === 'repo-local') return false;
    if (filters.family && entry.family !== filters.family) return false;
    if (filters.requiredness && entry.requiredness !== filters.requiredness) return false;
    return true;
  }).map(cloneCommandRegistryEntry);
}

export function findCommandRegistryEntry(id: string): CommandRegistryEntry | undefined {
  const entry = HADARA_COMMAND_REGISTRY.find((candidate) => candidate.id === id);
  return entry ? cloneCommandRegistryEntry(entry) : undefined;
}

export function projectCommandEntryToCapabilities(entry: CommandRegistryEntry): CapabilitySurface[] {
  if (entry.capabilitySurfaces) return entry.capabilitySurfaces.map((surface) => ({ ...surface }));
  const surface: CapabilitySurface = {
    name: entry.command,
    category: capabilityCategoryForEntry(entry),
    stable: entry.status === 'stable',
    readOnly: entry.readOnly,
    enabledByDefault: true,
    availability: entry.status === 'disabled' ? 'disabled' : 'default',
    risk: entry.risk
  };
  if (entry.risk === 'high' && !entry.readOnly) surface.requiresApproval = true;
  if (entry.schemaVersion) surface.schemaVersion = entry.schemaVersion;
  if (entry.notes) surface.notes = entry.notes;
  return [surface];
}

export const HADARA_CLI_CAPABILITIES: CapabilitySurface[] = listCommandRegistryEntries().flatMap(projectCommandEntryToCapabilities);

function cloneCommandRegistryEntry(entry: CommandRegistryEntry): CommandRegistryEntry {
  return {
    ...entry,
    aliases: entry.aliases ? [...entry.aliases] : undefined,
    implementationFiles: entry.implementationFiles ? [...entry.implementationFiles] : undefined,
    testFiles: entry.testFiles ? [...entry.testFiles] : undefined,
    docs: [...entry.docs],
    examples: entry.examples.map((item) => ({ ...item })),
    related: [...entry.related],
    conflictsWith: [...entry.conflictsWith],
    capabilitySurfaces: undefined
  };
}

function capabilityCategoryForEntry(entry: CommandRegistryEntry): CapabilityCategory {
  if (entry.requiredness === 'release-only' || entry.scope === 'release') return 'release';
  if (entry.writeBoundary === 'external-subprocess') return 'execute';
  if (entry.writeBoundary === 'release-mutation') return 'release';
  if (entry.writeBoundary === 'read-only' || entry.readOnly) return 'read';
  return 'write';
}

export const HADARA_MCP_READ_CAPABILITIES: McpCapabilityDefinition[] = [
  {
    name: 'hadara.task.list',
    description: 'List Task Capsules known to the project.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {}
    },
    surface: { ...DEFAULT_READ, name: 'hadara.task.list' }
  },
  {
    name: 'hadara.task.read',
    description: 'Read a single Task Capsule summary and standard capsule files.',
    inputSchema: {
      type: 'object',
      required: ['taskId'],
      additionalProperties: false,
      properties: {
        taskId: { type: 'string', pattern: '^T-[0-9]{4}$' },
        includePrivate: { type: 'boolean', default: false }
      }
    },
    surface: { ...DEFAULT_READ, name: 'hadara.task.read' }
  },
  {
    name: 'hadara.policy.evaluate',
    description: 'Evaluate policy for a shell-like command without executing it.',
    inputSchema: {
      type: 'object',
      required: ['command'],
      additionalProperties: false,
      properties: {
        command: { type: 'string', minLength: 1 },
        mode: { type: 'string', enum: ['readonly', 'assisted', 'trusted', 'auto', 'release'], default: 'assisted' }
      }
    },
    surface: { ...DEFAULT_READ, name: 'hadara.policy.evaluate' }
  },
  {
    name: 'hadara.evidence.list',
    description: 'List evidence index records for one Task Capsule without reading artifact contents.',
    inputSchema: {
      type: 'object',
      required: ['taskId'],
      additionalProperties: false,
      properties: {
        taskId: { type: 'string', pattern: '^T-[0-9]{4}$' },
        limit: { type: 'integer', minimum: 0, maximum: 500, default: 50 },
        includePrivate: { type: 'boolean', default: false }
      }
    },
    surface: { ...DEFAULT_READ, name: 'hadara.evidence.list' }
  },
  {
    name: 'hadara.context.export',
    description: 'Export HADARA context as an in-memory read-only payload without writing files.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        format: { type: 'string', enum: ['markdown', 'json'], default: 'markdown' },
        summaryOnly: { type: 'boolean', default: false }
      }
    },
    surface: { ...DEFAULT_READ, name: 'hadara.context.export' }
  },
  {
    name: 'hadara.tools.list',
    description: 'List current HADARA CLI/MCP capabilities and disabled surfaces.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {}
    },
    surface: { ...DEFAULT_READ, name: 'hadara.tools.list', schemaVersion: 'hadara.tools.list.v1' }
  },
  {
    name: 'hadara.active.run.read',
    description: 'Read the single active-run projection without mutating local state.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {}
    },
    surface: { ...DEFAULT_READ, name: 'hadara.active.run.read', schemaVersion: 'hadara.active_run.projection.v1' }
  },
  {
    name: 'hadara.active.run.resume',
    description: 'Read resume guidance derived from the active-run projection without mutating local state.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {}
    },
    surface: { ...DEFAULT_READ, name: 'hadara.active.run.resume', schemaVersion: 'hadara.active_run.resume.v1' }
  }
];

export const HADARA_MCP_STORE_READ_CAPABILITIES: McpCapabilityDefinition[] = [
  {
    name: 'hadara.store.read',
    description: 'Read a coherent public snapshot from the explicitly selected development store; no domain writes.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      taskId: { type: 'string', minLength: 1 }, limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 }
    } },
    surface: { ...DEFAULT_READ, name: 'hadara.store.read', stable: false, enabledByDefault: false,
      availability: 'opt-in', schemaVersion: 'hadara.store.read.v1', notes: 'Only available when the server explicitly selects a development DB and project identity.' }
  },
  {
    name: 'hadara.store.render',
    description: 'Render TASK, HANDOFF, EVIDENCE, or BOARD in memory from one development-store snapshot; no document writes.',
    inputSchema: { type: 'object', required: ['view'], additionalProperties: false, properties: {
      taskId: { type: 'string', minLength: 1 }, limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
      view: { type: 'string', enum: ['TASK', 'HANDOFF', 'EVIDENCE', 'BOARD'] }
    } },
    surface: { ...DEFAULT_READ, name: 'hadara.store.render', stable: false, enabledByDefault: false,
      availability: 'opt-in', schemaVersion: 'hadara.store.render.v1', notes: 'Only available in an explicitly selected development DB server. Materialization and editing remain CLI-only.' }
  }
];

export const HADARA_MCP_EVIDENCE_ATTACH_CAPABILITY: McpCapabilityDefinition = {
  name: 'hadara.evidence.attach',
  description: 'Attach evidence to an existing Task Capsule using HADARA evidence store semantics.',
  inputSchema: {
    type: 'object',
    required: ['taskId', 'kind', 'summary', 'result', 'approval'],
    additionalProperties: false,
    properties: {
      taskId: { type: 'string', pattern: '^T-[0-9]{4}$' },
      kind: { type: 'string', enum: ['test-log', 'command-log', 'diff-summary', 'screenshot', 'note'] },
      summary: { type: 'string', minLength: 1 },
      result: { type: 'string', enum: ['passed', 'failed', 'blocked', 'unknown'] },
      visibility: { type: 'string', enum: ['public', 'private'], default: 'public' },
      artifactPath: { type: 'string', minLength: 1 },
      approval: {
        type: 'object',
        required: ['actor', 'reason'],
        additionalProperties: false,
        properties: {
          actor: { type: 'string', minLength: 1 },
          reason: { type: 'string', minLength: 1 }
        }
      }
    }
  },
  surface: {
    name: 'hadara.evidence.attach',
    category: 'write',
    stable: true,
    readOnly: false,
    enabledByDefault: false,
    availability: 'opt-in',
    risk: 'medium',
    requiresApproval: true,
    schemaVersion: 'hadara.evidence.collect.v1',
    notes: 'Available only when hadara mcp serve starts with --enable-evidence-attach and each call includes approval metadata.'
  }
};

export const HADARA_DISABLED_CAPABILITIES: DisabledCapabilitySurface[] = [
  {
    name: 'mcp.shell.execute',
    category: 'execute',
    availability: 'disabled',
    risk: 'high',
    reason: 'MCP shell execution is out of scope for the current read-only bridge.'
  },
  {
    name: 'mcp.provider.call',
    category: 'provider',
    availability: 'deferred',
    risk: 'high',
    reason: 'Real provider calls are deferred until provider adapter preparation is complete.'
  },
  {
    name: 'mcp.release.execute',
    category: 'release',
    availability: 'deferred',
    risk: 'high',
    reason: 'Release and packaging execution is deferred to a later release-gate slice.'
  },
  {
    name: 'mcp.write.*',
    category: 'write',
    availability: 'disabled',
    risk: 'high',
    reason: 'Broad MCP writes are disabled; only explicitly enabled evidence attach is implemented.'
  }
];
