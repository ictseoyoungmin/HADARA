# MCP_EVIDENCE_ATTACH_CONTRACT

This document describes the implemented HADARA MCP evidence attach contract. The authoritative input schema is `HADARA_MCP_EVIDENCE_ATTACH_CAPABILITY` in `src/services/capability-registry.ts`; `src/mcp/tool-registry.ts` connects it to the shared evidence writer and private audit logging.

## Phase

Phase: narrow opt-in write-capable evidence contract.

The default MCP runtime remains read-only. `hadara.evidence.attach` may only be advertised when the operator explicitly starts MCP with evidence attach enabled. Enabled evidence attach mode must be reflected in `initialize` metadata.

## Non-Goals

- Advertising write-capable MCP tools by default.
- Shell execution.
- Provider calls.
- Task creation or mutation outside evidence append behavior.
- Handoff updates.

## Policy Relationship

`hadara.policy.evaluate` is an evaluation tool only. It reports policy preflight output and never grants MCP execution authority.

Even when policy output says a command would be allowed by CLI policy, MCP tools must not execute that command. Future write-capable MCP tools need their own explicit phase gates, schema validation, workspace checks, and evidence policy checks.

## Tool

### `hadara.evidence.attach`

Attach evidence to an existing Task Capsule using HADARA evidence store semantics.

Runtime availability:

```bash
hadara mcp serve --enable-evidence-attach
```

Without this explicit flag, `hadara.evidence.attach` does not appear in the MCP protocol method `tools/list` and a call returns `TOOL_NOT_FOUND`. The separate `hadara.tools.list` discovery report still describes it as `availability:"opt-in"`; that report does not enable the tool.

This is the only implemented MCP write tool. It appends evidence to an existing capsule, refreshes its generated `EVIDENCE.md`, optionally stores an artifact, and writes a private audit event. It does not execute validation, create a task, close a task, or alter handoff guidance.

Input schema:

```json
{
  "type": "object",
  "required": ["taskId", "kind", "summary", "result", "approval"],
  "additionalProperties": false,
  "properties": {
    "taskId": { "type": "string", "pattern": "^T-[0-9]{4}$" },
    "kind": {
      "type": "string",
      "enum": ["test-log", "command-log", "diff-summary", "screenshot", "note"]
    },
    "summary": { "type": "string", "minLength": 1 },
    "result": {
      "type": "string",
      "enum": ["passed", "failed", "blocked", "unknown"]
    },
    "visibility": {
      "type": "string",
      "enum": ["public", "private"],
      "default": "public"
    },
    "artifactPath": {
      "type": "string",
      "minLength": 1,
      "description": "Optional path for an existing evidence artifact inside the project workspace. Prefer a project-relative path."
    },
    "approval": {
      "type": "object",
      "required": ["actor", "reason"],
      "additionalProperties": false,
      "properties": {
        "actor": { "type": "string", "minLength": 1 },
        "reason": { "type": "string", "minLength": 1 }
      }
    }
  }
}
```

The adapter retains the legacy `kind` and `result` input vocabulary. The shared writer derives the v2 `category` and `outcome` and preserves the supplied values under `legacy.kind` and `legacy.result`. The MCP schema does not accept `category`, `outcome`, `tags`, `idempotencyKey`, or arbitrary extra fields. Calls have no caller-supplied idempotency key, so a retry can append another record.

`approval.actor` and `approval.reason` are required nonempty strings supplied by the caller and recorded in the audit payload. The current server validates their shape; it does not authenticate the actor or obtain a separate interactive approval.

Initialize metadata:

The following objects are the `result.capabilities._meta` portion of the `initialize` response.

Default read-only startup must report:

```json
{
  "hadara/phase": "read-only-bridge",
  "hadara/readOnly": true,
  "hadara/writes": false,
  "hadara/evidenceAttach": false,
  "hadara/shellExecution": false,
  "hadara/providerCalls": false
}
```

Evidence attach-enabled startup must report:

```json
{
  "hadara/phase": "evidence-attach-enabled",
  "hadara/readOnly": false,
  "hadara/writes": true,
  "hadara/evidenceAttach": true,
  "hadara/shellExecution": false,
  "hadara/providerCalls": false
}
```

Output payload:

The MCP protocol result contains one JSON text payload. Parsed text uses the existing `hadara.evidence.collect.v1` report envelope. A successful append produces a `hadara.evidence.v2` record; the report version and persisted evidence version are separate contracts.

Successful output excerpt (generated identity, timestamp, fingerprint, and append-lock fields omitted):

```json
{
  "schemaVersion": "hadara.evidence.collect.v1",
  "command": "evidence.collect",
  "ok": true,
  "taskId": "T-0046",
  "evidence": {
    "schemaVersion": "hadara.evidence.v2",
    "taskId": "T-0046",
    "category": "note",
    "summary": "Contract accepted.",
    "outcome": "passed",
    "visibility": "public",
    "artifacts": [],
    "tags": [],
    "legacy": { "kind": "note", "result": "passed" },
    "markdownPath": "tasks/T-0046-evidence-attach-tool-contract/EVIDENCE.md",
    "markdownAppended": true,
    "jsonlAppended": true,
    "existing": false
  },
  "issues": []
}
```

The full record also carries a durable `id`, `fingerprint`, `idSource:"persisted"`, `idStability:"durable"`, and `time`; the collection result includes `appendLock` diagnostics. Public artifact references can include byte hashes and lengths. Private artifact paths and contents are stored outside shared capsule files.

## Implemented Guards and Audit Boundary

The current implementation:

- Registers the tool only when the server enables evidence attachment.
- Validates the declared input schema and requires per-call approval metadata before calling the evidence handler.
- Requires `taskId` to resolve to an existing Task Capsule.
- Preserves the portable/project store boundary and resolves artifact paths, including symlinks, within the project workspace.
- Applies the shared public artifact policy before copying public artifacts; rejected secret-bearing or unsupported artifact content produces an evidence report failure.
- Serializes evidence appends with the shared task-scoped evidence lock and regenerates `EVIDENCE.md` from the index.
- Returns the shared evidence collect report for normal append successes and handled collection failures.
- Never executes shell commands or calls model providers.

After collection returns, the handler writes `mcp.evidence.attach.succeeded` or `mcp.evidence.attach.failed` to the private portable audit store, including approval metadata and reduced issue codes. Calls rejected during dispatch or input validation do not reach this audit handler. Evidence persistence and audit logging are separate writes; the adapter does not provide an atomic transaction across them.

## Tool Dispatch Error Taxonomy

Dispatch and schema-validation failures use JSON-RPC errors with a HADARA issue under `error.data.issue`. For example, an attachment-disabled server returns `TOOL_NOT_FOUND`; missing approval or an invalid argument returns `TOOL_INPUT_INVALID`.

Handled collection failures are normal MCP text payloads with `schemaVersion:"hadara.evidence.collect.v1"`, `ok:false`, and report-level issues such as `TASK_NOT_FOUND`, `WORKSPACE_FILE_OUTSIDE`, or `PUBLIC_ARTIFACT_SECRET_DETECTED`. Clients must inspect the report even when the JSON-RPC call succeeds.

The following issue codes remain reserved in `src/mcp/tool-dispatch.ts`. The current attachment handler does not translate collection errors into these codes:

| Code | Meaning |
|---|---|
| `TOOL_POLICY_DENIED` | A tool call was denied by an explicit HADARA policy gate. |
| `TOOL_WRITE_FORBIDDEN` | The current MCP phase or mode forbids write behavior. |
| `TOOL_WORKSPACE_BOUNDARY` | A file path failed project/workspace boundary validation. |
| `TOOL_ARTIFACT_REDACTION_FAILED` | A public artifact failed text, binary, or secret redaction policy. |
| `TOOL_SCHEMA_VERSION_MISMATCH` | A caller requested or returned an unsupported schema version. |

Existing read/dispatch issue codes remain valid:

| Code | Meaning |
|---|---|
| `TOOL_NOT_FOUND` | The requested MCP tool name is not registered. |
| `TOOL_INPUT_INVALID` | `tools/call` params or tool arguments failed schema validation. |
| `TOOL_NOT_IMPLEMENTED` | The tool is registered but has no handler in the current implementation. |
| `TOOL_FORBIDDEN_BY_PHASE` | The tool exists but is forbidden by the current HADARA phase. |

## Implementation and Contract Checks

`src/mcp/server.ts` controls the process mode and initialize metadata. `src/mcp/tool-registry.ts` owns attachment dispatch and private audit logging. `src/cli/evidence-json.ts` and `src/evidence/evidence.ts` own the shared report and append behavior.

`tests/contract/mcp-evidence-attach-guard.test.ts` verifies default exclusion, explicit enablement, and reserved error-code names. `tests/contract/mcp-evidence-attach-safety.test.ts` verifies v2 append output, artifact boundaries, rejected public secrets, approval validation, and audit events. `tests/unit/mcp-server.test.ts` and `tests/unit/tools-list.test.ts` verify mode and discovery metadata.
