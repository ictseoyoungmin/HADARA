# MCP_BRIDGE_CONTRACT

This document describes the implemented HADARA MCP server and its default and explicitly selected development-store profiles. The authoritative tool names and input schemas are `HADARA_MCP_READ_CAPABILITIES`, `HADARA_MCP_STORE_READ_CAPABILITIES` and `HADARA_MCP_EVIDENCE_ATTACH_CAPABILITY` in `src/services/capability-registry.ts`; `src/mcp/tool-registry.ts` binds them to handlers.

## Current Boundary

`hadara mcp serve` starts the implemented local stdio server in read-only mode. It exposes task, evidence, policy, context, capability, and active-run reports without creating tasks or running an agent.

The implemented `hadara.evidence.attach` tool is available only when the server starts with `--enable-evidence-attach`. Its write behavior and per-call approval metadata are defined separately in `docs/MCP_EVIDENCE_ATTACH_CONTRACT.md`. The default server does not register this tool.

S6 resolves project authority for an unselected server. A valid SQLite project
uses the DB read profile below automatically; file projects retain their existing
v1 contracts. The resolver runs for each message/open, so missing, changed or
restored bindings cannot redirect a running server to retained file data.
`--db @project --project-id <id>` is an explicit equivalent. The selected DB
profile remains read-only and rejects evidence-attach opt-in. S4's independent
development-store profile continues to work without project activation.

### Explicit Development-Store Profile

```bash
hadara mcp serve --db .hadara/store/development/work.sqlite3 --project-id example
```

A registered linked worktree may select `--db @attached` with its project ID.
The shared selector revalidates Git/workspace/static/store/generation identity on
every open. A stale or missing attachment produces a visible error; it cannot
redirect the MCP server to legacy files or initialize a local database.

Both selection options are required together and fixed for the server process.
The DB cannot be changed through tool arguments. This profile registers exactly
`hadara.store.read`, `hadara.store.render`, `hadara.policy.evaluate`, and
`hadara.tools.list`. Legacy task/evidence/context/active-run tools are absent;
calling them fails with `TOOL_NOT_FOUND` rather than reading different authority.
`--enable-evidence-attach` is rejected for the DB profile.

| Tool | Arguments | Payload |
|---|---|---|
| `hadara.store.read` | Optional `taskId`, optional integer `limit` from 1 to 100, default 20 | `hadara.store.read.v1` from the shared read service. |
| `hadara.store.render` | Required `view` (`TASK`, `HANDOFF`, `EVIDENCE`, `BOARD`), optional `taskId` and bounded `limit` | `hadara.store.render.v1`, identical to CLI rendering's JSON envelope. Capsule views require `taskId`. |

Both operations are public, domain-read-only projections. The snapshot includes
logical references, immutable revision identity, explicit visibility and proof
applicability. Private evidence/locators are omitted and authored prose is
secret-pattern redacted. Rendering stays in memory: no output path or edit/import
argument is accepted. Missing/corrupt/incompatible stores return their actual
error without initialization or fallback. SQLite may create WAL coordination
sidecars; both initialization metadata and read reports disclose that read effect.

`tools/list` reports only callable profile tools. `hadara.tools.list` reflects
the selected DB profile and does not advertise legacy evidence attachment as
available within that profile. It remains discovery metadata, not authorization
for any mutation.

## Non-Goals

The current default server does not provide:

- File writes.
- Task creation or task mutation.
- Evidence attachment.
- Handoff updates.
- Shell execution.
- Provider calls.
- Release gates or deployment.

There is no MCP dashboard, controller, task-close, or selected-task-status tool. Use the current CLI task workflow when those task lifecycle operations are required.

## Transport

The implemented entry point is:

```bash
hadara mcp serve
```

The server reads one JSON-RPC request per line from stdin and writes responses to stdout. It implements `initialize`, `tools/list`, and `tools/call`; `initialize` currently reports protocol version `2024-11-05`, the HADARA package version, and mode metadata under `result.capabilities._meta`.

JSON-RPC requests with no `id` are notifications. Notifications produce no response.

## MCP Tool Result Payload

All HADARA MCP read tools return one JSON text payload. The MCP protocol envelope belongs to MCP; the payload text, when parsed as JSON, must be the HADARA command/report schema described by this contract and `docs/CLI_JSON_CONTRACT.md`.

For example, an MCP tool result should carry one text content item whose `text` value is a serialized HADARA report:

```json
{
  "content": [
    {
      "type": "text",
      "text": "{\"schemaVersion\":\"hadara.task.list.v1\",\"command\":\"task.list\",\"ok\":true,\"count\":0,\"tasks\":[]}"
    }
  ]
}
```

Server internals may use typed payloads, but the external MCP tool result payload is JSON text. Do not wrap HADARA reports in a second custom JSON object inside the text payload.

## General Tool Rules

- Tool names are namespaced with `hadara.`.
- Tool outputs should be JSON-serializable objects.
- Where a tool mirrors an existing CLI command, output should match the existing CLI JSON contract.
- The eight default tools must not write files.
- No registered MCP tool executes shell commands or calls model providers, including opt-in evidence attachment.
- Tools should report validation issues using existing HADARA issue shapes where possible.

## Tool Dispatch Errors

`tools/call` input must have this shape:

```json
{
  "name": "hadara.task.list",
  "arguments": {}
}
```

Tool dispatch failures use JSON-RPC errors for transport-level failure and include a HADARA issue object under `error.data.issue`.

HADARA dispatch issue codes:

| Code | Meaning |
|---|---|
| `TOOL_NOT_FOUND` | The requested MCP tool name is not registered. |
| `TOOL_INPUT_INVALID` | `tools/call` params or tool arguments failed schema validation. |
| `TOOL_NOT_IMPLEMENTED` | The tool is registered but has no handler in the current implementation. |
| `TOOL_FORBIDDEN_BY_PHASE` | The tool exists but is forbidden by the current HADARA phase. |

The additional `TOOL_POLICY_DENIED`, `TOOL_WRITE_FORBIDDEN`, `TOOL_WORKSPACE_BOUNDARY`, `TOOL_ARTIFACT_REDACTION_FAILED`, and `TOOL_SCHEMA_VERSION_MISMATCH` codes are reserved by `docs/MCP_EVIDENCE_ATTACH_CONTRACT.md`. They are not replacements for the current evidence report's `WORKSPACE_*` and artifact-policy issue codes.

Successful JSON-RPC transport does not imply a successful HADARA operation. Parse the text payload and inspect its `ok` and `issues` fields. A missing task, for example, returns a task report with `ok:false` rather than a dispatch error.

## Tools

Current default read-only tools:

```text
hadara.task.list
hadara.task.read
hadara.policy.evaluate
hadara.evidence.list
hadara.context.export
hadara.tools.list
hadara.active.run.read
hadara.active.run.resume
```

`hadara.debt.list` and `hadara.debt.show` were removed from the MCP registry and return `TOOL_NOT_FOUND`. Their historical operational-debt report schemas do not make those tools callable.

`hadara.context.export` returns a memory payload through MCP; it does not generate or mutate `.hadara/context/HADARA_CONTEXT.md`.

### `hadara.context.export`

Export HADARA context as an in-memory read-only payload without writing files.

Input schema:

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "format": { "type": "string", "enum": ["markdown", "json"], "default": "markdown" },
    "summaryOnly": { "type": "boolean", "default": false }
  }
}
```

Output example (selected fields):

```json
{
  "schemaVersion": "hadara.context.export.v1",
  "command": "context.export",
  "ok": true,
  "format": "markdown",
  "mode": "memory",
  "content": "# HADARA_CONTEXT...",
  "contextPath": null,
  "wouldWritePath": ".hadara/context/HADARA_CONTEXT.md",
  "issues": []
}
```

If `summaryOnly` is true before summary generation exists, the tool returns the full context and includes warning issue code `SUMMARY_ONLY_NOT_IMPLEMENTED`.

### `hadara.tools.list`

List current HADARA CLI/MCP capabilities and disabled surfaces for external-agent discovery.

Input schema:

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {}
}
```

Output example (selected fields):

```json
{
  "schemaVersion": "hadara.tools.list.v1",
  "command": "tools.list",
  "ok": true,
  "surfaces": {
    "cli": [
      {
        "name": "hadara task list [--json]",
        "category": "read",
        "stable": true,
        "readOnly": true,
        "enabledByDefault": true,
        "availability": "default",
        "risk": "low",
        "schemaVersion": "hadara.task.list.v1"
      }
    ],
    "mcp": [
      {
        "name": "hadara.task.list",
        "category": "read",
        "stable": true,
        "readOnly": true,
        "enabledByDefault": true,
        "availability": "default",
        "risk": "low"
      },
      {
        "name": "hadara.evidence.attach",
        "category": "write",
        "stable": true,
        "readOnly": false,
        "enabledByDefault": false,
        "availability": "opt-in",
        "risk": "medium",
        "requiresApproval": true,
        "schemaVersion": "hadara.evidence.collect.v1"
      }
    ]
  },
  "disabled": [
    {
      "name": "mcp.shell.execute",
      "category": "execute",
      "availability": "disabled",
      "risk": "high",
      "reason": "MCP shell execution is out of scope for the current read-only bridge."
    }
  ],
  "issues": []
}
```

The report is discovery-only. It does not enable disabled tools, execute commands, call providers, or mutate files. `availability` is the machine-readable status: `default` means usable in the current CLI or MCP profile, `opt-in` means an explicit profile or flag is required, `disabled` means intentionally unavailable, and `deferred` means reserved for later work. `enabledByDefault` is retained as a compatibility boolean.

The MCP protocol method `tools/list` lists only callable tools for this server process. The HADARA tool `hadara.tools.list` also describes the opt-in evidence capability and disabled/deferred surfaces. In a default server it reports evidence attachment as `availability:"opt-in"` and `enabledByDefault:false`; in an attachment-enabled server those values become `"default"` and `true`. Discovery metadata never enables a tool by itself.

### `hadara.active.run.read`

Read the single active-run projection without mutating local state.

Input schema:

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {}
}
```

Output example (selected fields):

```json
{
  "schemaVersion": "hadara.active_run.projection.v1",
  "command": "active-run.projection",
  "ok": true,
  "path": ".hadara/local/state/active-run.json",
  "activeRun": null,
  "handoff": {
    "fresh": true,
    "staleReason": null
  },
  "resume": null,
  "issues": []
}
```

Malformed local active-run state must degrade into warning issues instead of throwing transport errors.
When the manifest `capsule` path differs from the canonical Task Capsule path resolved by `taskId`, the report should include warning issue code `ACTIVE_RUN_CAPSULE_MISMATCH` and use the canonical path in resume guidance.

### `hadara.active.run.resume`

Read resume guidance derived from the active-run projection. Despite the name, this is a read-only guidance report; it must not mutate active-run state, update handoff, execute commands, call providers, or resume an agent process.

Input schema:

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {}
}
```

Output example (selected fields):

```json
{
  "schemaVersion": "hadara.active_run.resume.v1",
  "command": "active-run.resume",
  "ok": true,
  "activeRun": null,
  "resumePrompt": {
    "summary": "No active run is currently recorded.",
    "mustRead": ["docs/TASK_BOARD.md"],
    "nextActions": ["Pick or create one Task Capsule before implementation."],
    "constraints": ["Do not assume multi-agent queues."]
  },
  "issues": []
}
```

### `hadara.task.list`

List Task Capsules known to the project.

Input schema:

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {}
}
```

Output example (selected fields):

```json
{
  "schemaVersion": "hadara.task.list.v1",
  "command": "task.list",
  "ok": true,
  "count": 1,
  "tasks": [
    {
      "id": "T-0042",
      "title": "Hermes/MCP Read-Only Contract",
      "status": "Draft",
      "slug": "hermes-mcp-read-only-contract",
      "capsule": "tasks/T-0042-hermes-mcp-read-only-contract"
    }
  ],
  "issues": []
}
```

### `hadara.task.read`

Read a single Task Capsule summary and standard capsule files.

Input schema:

```json
{
  "type": "object",
  "required": ["taskId"],
  "additionalProperties": false,
  "properties": {
    "taskId": { "type": "string", "pattern": "^T-[0-9]{4}$" },
    "includePrivate": { "type": "boolean", "default": false }
  }
}
```

By default, `task.read` excludes private evidence records from `evidenceIndex` and from `files["evidence.jsonl"]`. Set `includePrivate: true` to include sanitized private evidence metadata. Private artifact paths and artifact contents are never returned.

In `task.read`, `files["evidence.jsonl"]` is a sanitized read-model view, not a byte-for-byte copy of the underlying file. The current `files` map contains exactly `TASK.md`, `EVIDENCE.md`, `evidence.jsonl`, and `HANDOFF.md`; a missing file has an empty string value. Legacy sidecars such as `PLAN.md` and `ACCEPTANCE.md` are not returned by this tool.

The three Markdown files are read directly from the current workspace and are not filtered by `includePrivate`. They must follow the project rule that secrets, private logs, and machine-local state are not written to shared capsule documents.

Output example (selected fields):

```json
{
  "schemaVersion": "hadara.task.read.v1",
  "command": "task.read",
  "ok": true,
  "taskId": "T-0042",
  "task": {
    "id": "T-0042",
    "title": "Hermes/MCP Read-Only Contract",
    "status": "Draft",
    "slug": "hermes-mcp-read-only-contract",
    "capsule": "tasks/T-0042-hermes-mcp-read-only-contract"
  },
  "files": {
    "TASK.md": "...",
    "EVIDENCE.md": "...",
    "evidence.jsonl": "",
    "HANDOFF.md": "..."
  },
  "evidenceIndex": [],
  "issues": []
}
```

### `hadara.evidence.list`

List evidence index records for one Task Capsule without reading artifact contents.

The report envelope remains `hadara.evidence.list.v1`. Its records can originate from persisted `hadara.evidence.v1` or `hadara.evidence.v2` records. The read model adds `sourceLine` and `persistedSchemaVersion`; v1 records also receive semantic fields and a line-derived compatibility ID with `idStability:"unstable-on-reorder"`, while v2 records retain their durable persisted IDs. New evidence appends use v2. `task.read` uses the same sanitized index parser.

Private records are excluded by default. With `includePrivate:true`, their summaries are redacted and artifact references are omitted. The limit is applied in index order after visibility filtering; `count` is the number returned, not the total number stored.

Input schema:

```json
{
  "type": "object",
  "required": ["taskId"],
  "additionalProperties": false,
  "properties": {
    "taskId": { "type": "string", "pattern": "^T-[0-9]{4}$" },
    "limit": { "type": "integer", "minimum": 0, "maximum": 500, "default": 50 },
    "includePrivate": { "type": "boolean", "default": false }
  }
}
```

Output example (selected fields):

```json
{
  "schemaVersion": "hadara.evidence.list.v1",
  "command": "evidence.list",
  "ok": true,
  "taskId": "T-0042",
  "count": 0,
  "records": [],
  "issues": []
}
```

### `hadara.policy.evaluate`

Evaluate policy for a shell-like command without executing it.

Terminology:

- `policy.check-shell` is the shell command risk/decision read model.
- `policy.preflight-shell` is the execution preflight report; it includes execution gate fields such as `willExecute: false`.
- `hadara.policy.evaluate` is the MCP tool name. It returns the `hadara.policy.preflight.v1` / `policy.preflight-shell` report and must not execute the command.

Input schema:

```json
{
  "type": "object",
  "required": ["command"],
  "additionalProperties": false,
  "properties": {
    "command": { "type": "string", "minLength": 1 },
    "mode": {
      "type": "string",
      "enum": ["readonly", "assisted", "trusted", "auto", "release"],
      "default": "assisted"
    }
  }
}
```

Output example (selected fields):

```json
{
  "schemaVersion": "hadara.policy.preflight.v1",
  "command": "policy.preflight-shell",
  "ok": true,
  "input": {
    "command": "npm run check",
    "mode": "assisted"
  },
  "decision": {
    "action": "ask",
    "risk": "low",
    "reason": "Assisted mode still requires approval for safe shell commands."
  },
  "execution": {
    "status": "requires_approval"
  },
  "issues": []
}
```

This tool does not execute the command. Its output is a policy evaluation result, not execution authorization for MCP. Even if CLI policy would allow a command, MCP tools must not execute it unless a separate write/execution-capable contract and implementation explicitly allow that behavior.

## Relationship To CLI JSON

The bridge should treat `docs/CLI_JSON_CONTRACT.md` as the source for command/report envelope behavior. MCP should not invent competing command schemas when a CLI JSON schema already exists.

`hadara.task.read` is an MCP capsule-content report; it is not a CLI `task read` command or a full task-status report. Current lifecycle guidance comes from `hadara task status --json` or `hadara task status --task T-XXXX --json`. Historical workbench and dashboard schemas do not define additional MCP tools.

## Implementation and Contract Checks

The server is implemented in `src/mcp/server.ts`, tool inputs in `src/services/capability-registry.ts`, dispatch validation in `src/mcp/tool-dispatch.ts`, and handlers in `src/mcp/tool-registry.ts`. Current behavior is covered by `tests/unit/mcp-server.test.ts`, `tests/unit/mcp-tools.test.ts`, `tests/contract/mcp-bridge-contract.test.ts`, and `tests/contract/hermes-compatibility-fixture.test.ts`. The evidence-attach guard and safety tests cover the optional write profile.
