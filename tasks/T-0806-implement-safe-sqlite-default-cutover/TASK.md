# T-0806 Implement safe SQLite default cutover

## Identity

| Field | Value |
|---|---|
| ID | T-0806 |
| Title | Implement safe SQLite default cutover |
| Status | Draft |
| Created | 2026-11-28T15:14Z |
| Updated | 2026-11-28T15:14Z |

> Command-owned identity: do not hand-edit `ID`, `Title`, `Status`, `Created`, or `Updated`; use `task create` and `task close`.

Schema hint: use `hadara schema --json` or `hadara schema --domain <domain-id> --json` for controlled values before replacing scaffold tokens.

## Goal

| Goal | Notes |
|---|---|
| Make SQLite the usable default authority for explicitly migrated projects and new DB-mode Init projects, with preserved legacy history, recoverable cutover and ordinary task commands. | Static declaration, durable binding and store identity must agree; no read may create, migrate or fall back. |

## Scope

| Boundary | Items |
|---|---|
| In | Versioned static storage declaration and binding; lossless legacy import into explicit historical records; reviewed migration, recovery and rollback; ordinary CLI task/evidence/validation and shared MCP/TUI routing; DB-aware Init/doctor/upgrade; old-writer detection; recovery/transfer compatibility; public schemas and instructions. |
| Out | Automatic cleanup of this repository, Git history rewriting, package publication, broad MCP writes, cloud/multi-host synchronization, general divergent merge, arbitrary binary native evidence, unqualified WSL/network live stores, and S7 external promotion. |

## Plan

| Step | Action | Status |
|---|---|---|
| 1 | Inspect S3-S5 authority and historical-import boundaries; define one cutover contract and ownership. | Done |
| 2 | Implement lossless historical store representation and verified cutover/rollback with explicit writer qualification and shadow-file detection. | Done |
| 3 | Route ordinary CLI/MCP/TUI through the selected authority and integrate DB-aware fresh Init and legacy static adoption. | Done |
| 4 | Validate native lifecycle, legacy repository parity, fail-closed and interrupted transitions, restore/transfer, schemas and platform behavior. | In Progress |
| 5 | Finalize evidence and handoff, close T-0806, then deliver through PR/merge and verify the exact final head and main CI under current authorization. | Pending |

## Acceptance

| ID | Criterion | State | Evidence | Reference |
|---|---|---|---|---|
| AC-1 | Static declaration, durable binding, workspace identity and DB metadata select one authority; missing, corrupt, newer or conflicting state fails without file fallback or read-time writes. | Pending | TBD | docs/design/DB_CAPSULE_STORE.md |
| AC-2 | Frozen legacy inventory, raw source bytes, aliases, failed/malformed evidence, historical proofs, sidecar precedence and unresolved references survive migration and verified restore without fabricated native success. | Pending | TBD | docs/design/DB_CAPSULE_STORE.md |
| AC-3 | Reviewed cutover records writer qualification, requires stopped-known-writer acknowledgement, rechecks input hashes, preserves originals and recovers interrupted publication truthfully. | Pending | TBD | docs/SECURITY_MODEL.md |
| AC-4 | After DB writes, rollback preserves a verified latest snapshot and requires explicit recovery selection; metadata-only reversion cannot silently discard new work. | Pending | TBD | docs/design/DB_CAPSULE_STORE.md |
| AC-5 | Ordinary create, status, author/edit, evidence, validation, handoff, close and reopen operate without physical capsule Markdown or Board mutation; retries and expected-revision guards remain effective. | Pending | TBD | docs/TASK_WORKFLOW_COMMANDS.md |
| AC-6 | CLI, MCP and TUI share active snapshots and revalidate bindings; direct legacy service entry points refuse DB-mode authority and later legacy shadow writes are detected without auto-import. | Pending | TBD | docs/MCP_BRIDGE_CONTRACT.md |
| AC-7 | Fresh DB Init explicitly plans durable initialization; existing file projects and their registry metadata remain compatible, and DB doctor/upgrade never recreate canonical capsule Markdown. | Pending | TBD | docs/ARCHITECTURE.md |
| AC-8 | Public requests/reports agree with standard JSON Schema, complete backups/transfers retain imported history, and platform limits remain truthful. | Pending | TBD | docs/CLI_JSON_CONTRACT.md |
| AC-9 | Existing tracked capsule files and sealed S2 data remain unchanged; meaningful failures are retained and resolved by applicable executed evidence. | Pending | TBD | docs/DEVELOPMENT_SLICES.md |

## Validation

| Check | Gate | Status | Detail | Evidence |
|---|---|---|---|---|
| Source checks | Yes | Not Run | Run full build, type and product/maintainer checks after integration. | TBD |
| S6 CLI cutover and lifecycle | Yes | Not Run | Execute actual built CLI migration and no-Markdown ordinary lifecycle, CAS/replay, recovery and shadow-write cases. | TBD |
| S6 preservation and schemas | Yes | Not Run | Compare frozen repository inventory, lossless import/recovery and actual requests/reports against standard schemas. | TBD |
| S6 platform qualification | Yes | Not Run | Qualify implemented native transition paths on Linux/Windows, retaining explicit unsupported/unexecuted cases. | TBD |

## Inputs / Constraints

| Source | Role | State | Notes |
|---|---|---|---|
| docs/design/DB_CAPSULE_STORE.md | spec | active | Accepted authority, migration, proof, recovery and platform contract. |
| docs/DEVELOPMENT_SLICES.md | plan | active | S6 follows completed S3-S5; S7 promotion remains separate. |
| docs/ARCHITECTURE.md | design | active | Shared storage and Init owner boundaries. |
| docs/SECURITY_MODEL.md | policy | active | Private data, publication, writer and rollback constraints. |
| docs/CLI_JSON_CONTRACT.md | contract | active | Versioned requests/reports and advanced development stores. |
| docs/MCP_BRIDGE_CONTRACT.md | contract | active | Existing read-only/default permissions. |
| docs/TASK_WORKFLOW_COMMANDS.md | workflow | active | Status-first and proof-last lifecycle; no hand-authored evidence. |
| docs/HADARA_WORKFLOW.md | workflow | active | Runtime fallback and document coordination. |
| docs/ROADMAP.md | plan | active | Product outcome and release boundaries. |
| User instruction | authorization | active | Continue next development and existing PR/merge workflow; fix discovered owner defects substantively. |

## Changes

| Area | Summary |
|---|---|
| Discovery | Confirmed sealed schema-1 history and execution-owned native schema-3 must be bridged explicitly; native evidence cannot impersonate historical execution. |
| Coordination | Historical storage, ordinary workflow and Init owners now integrate through one declaration/binding resolver and serialized native commit/publication gate. |
| Historical storage | Schema 4 retains raw sources, ordering, failed/invalid evidence and unresolved references. Explicit adoption creates native revision 2; applicable current evidence is required to resolve historical blockers. |
| Cutover and recovery | Reviewed plans preserve original archives, create schema-4 candidates, actually restore a complete initial backup, and publish the binding last. Pending and committed interruptions have separate truthful results. |
| Init and commands | New Init v1 projects use SQLite; explicit old --profile brownfield adoption remains file-compatible. Ordinary task/evidence/validation commands use the same DB owner with revision and request identity protection; direct file owners fail closed. |
| Verification in progress | Focused cutover 13 scenarios, Init 109 scenarios and authority boundary checks have executed. Full final-source gates and native platform observations remain pending. |

## Risks / Follow-ups

| ID | Type | Summary | State | Link |
|---|---|---|---|---|
| RF-1 | Risk | Already-published old binaries can ignore new markers; metadata is not an OS-level lockout. | Open | Explicit stopped-writer acknowledgement and later shadow-inventory checks. |
| RF-2 | Risk | Filesystem publication spans declaration, DB and binding; interrupted transitions need a durable journal and accurate post-commit reporting. | Open | Shared cutover/recovery owner. |
| RF-3 | Follow-up | Windows directory fsync and six prior platform exclusions remain explicit; WSL is not executed locally. | Open | docs/design/DB_CAPSULE_STORE.md |
| RF-4 | Follow-up | S7 owns external dogfood, measured workflow cost and release promotion. | Open | docs/DEVELOPMENT_SLICES.md |

## Close Summary


## History

| Date | State | Note |
|---|---|---|
| 2026-11-28 | Draft | Initial task scaffold. |
| 2026-11-29 | In Progress | Selected S6 under current instruction, created isolated branch and established authority/migration acceptance before implementation. |
| 2026-11-29 | In Progress | Integrated schema-4 history, Init default, shared CLI/MCP/TUI reads and commit/publication gate; correcting recovery boundary findings and recording focused execution evidence before final-source gates. |
