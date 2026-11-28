# T-0804 Implement shared SQLite reads and revision-guarded documents

## Identity

| Field | Value |
|---|---|
| ID | T-0804 |
| Title | Implement shared SQLite reads and revision-guarded documents |
| Status | Done |
| Created | 2026-11-28T13:31Z |
| Updated | 2026-11-28T13:55Z |

> Command-owned identity: do not hand-edit `ID`, `Title`, `Status`, `Created`, or `Updated`; use `task create` and `task close`.

Schema hint: use `hadara schema --json` or `hadara schema --domain <domain-id> --json` for controlled values before replacing scaffold tokens.

## Goal

| Goal | Notes |
|---|---|
| Provide coherent DB reads, deterministic on-demand documents, and revision-guarded editing without physical capsule folders. | S4 remains an explicitly selected development-store surface; ordinary file authority changes only after S5/S6. |

## Scope

| Boundary | Items |
|---|---|
| In | Shared consistent snapshot service for CLI/MCP/TUI; TASK/HANDOFF/EVIDENCE/Board rendering; safe explicit document publication; editable authored content with stable IDs and expected revision; schema and user documentation; integration and preservation checks. |
| Out | Default DB activation, populated-store migration, backup/restore/exchange bundles, worktree attachment, new MCP/TUI writes, package release. |

## Plan

| Step | Action | Status |
|---|---|---|
| 1 | Freeze shared read, document, and edit contracts against S3 and current security boundaries. | Done |
| 2 | Implement a consistent shared projection and deterministic rendering; integrate explicitly selected CLI/MCP/TUI reads. | Done |
| 3 | Implement safe export and revision-guarded edit/apply with conflict preservation and strict authored-field ownership. | Done |
| 4 | Exercise real built CLI, consistency/privacy/concurrency boundaries, complete source checks, and prior-capsule preservation; finish docs and close. | Done |

## Acceptance

| ID | Criterion | State | Evidence | Reference |
|---|---|---|---|---|
| AC-1 | CLI, MCP, and TUI consume coherent snapshots from the same explicit development-store selection without creating capsule Markdown. | Met | ev:T-0804:455fea801eb848f4b12d6091; ev:T-0804:10f443a2a3c14278b0858b78 | docs/design/DB_CAPSULE_STORE.md |
| AC-2 | TASK, HANDOFF, EVIDENCE and Board views are deterministic for the same snapshot/template/visibility; output creation, deletion, and re-export do not change revision or close proof. | Met | ev:T-0804:455fea801eb848f4b12d6091; ev:T-0804:10f443a2a3c14278b0858b78 | docs/design/DB_CAPSULE_STORE.md |
| AC-3 | Edit/apply changes only validated authored content with stable IDs and CAS; stale/invalid edits preserve both stored state and submitted input, and retries retain S3 idempotency. | Met | ev:T-0804:455fea801eb848f4b12d6091; ev:T-0804:10f443a2a3c14278b0858b78 | docs/SECURITY_MODEL.md |
| AC-4 | Public projections omit private content/locators and sanitize prose; unsafe paths, partial publication, missing/corrupt stores, and unsupported format/version fail visibly. | Met | ev:T-0804:10f443a2a3c14278b0858b78; ev:T-0804:1c7f4f16f4674f8f92002220 | docs/SECURITY_MODEL.md |
| AC-5 | Source checks and real CLI flows pass; preexisting task files and sealed S2 inputs remain unchanged; public contracts describe actual capabilities. | Met | ev:T-0804:10f443a2a3c14278b0858b78; ev:T-0804:4debf3ee849a4bf6a2b1c296; ev:T-0804:1c7f4f16f4674f8f92002220 | docs/CLI_JSON_CONTRACT.md |

## Validation

| Check | Gate | Status | Detail | Evidence |
|---|---|---|---|---|
| Source checks | Yes | Passed | Node 22.23.5/Linux: build, tool typecheck, 1409 product/contract/harness and 145 maintainer tests; 1554 total. | ev:T-0804:10f443a2a3c14278b0858b78 |
| S4 CLI lifecycle | Yes | Passed | 50 built CLI invocations; revision 5, one current close proof, one actual validation execution across retry, four deterministic views, delete/re-export invariant, guarded edit replay/conflict, actual stdio MCP and TUI parity. | ev:T-0804:455fea801eb848f4b12d6091 |
| Preservation and contracts | Yes | Passed | All 6778 capsule files tracked at S3 main retain bytes and executable modes; actual sealed S2 digest unchanged before/after sidecar-free inspection; package manifests and static registry unchanged. | ev:T-0804:4debf3ee849a4bf6a2b1c296 |
| Schema compatibility | Yes | Passed | Actual public reports and edit requests checked against Draft202012Validator: 11 registered schemas, 52 samples, 35 valid and 17 invalid with internal/standard agreement. | ev:T-0804:1c7f4f16f4674f8f92002220 |

All four final executed gates used stable source manifest `sha256:7361ec1e6d95fd92dfaf1371fd0025ca4abfae56a19080edb60abdb7278c172d`. The retained verification artifact is bound by ev:T-0804:80b65ca39469495289c1c27f. Earlier failed checks remain recorded and explicitly resolved by the matching repaired validation; they were not deleted or reclassified.

## Inputs / Constraints

| Source | Role | State | Notes |
|---|---|---|---|
| docs/design/DB_CAPSULE_STORE.md | design | active | Accepted S1-S7 contracts, especially shared snapshots, rendering, editing, privacy, and activation gates. |
| docs/DEVELOPMENT_SLICES.md | reference | active | S4 follows completed S3; S5 and S6 remain prerequisites for default activation. |
| docs/ARCHITECTURE.md | reference | active | Service/storage/transport ownership. |
| docs/SECURITY_MODEL.md | constraint | active | Public/private, local paths, read-only transports and mutation ownership. |
| docs/CLI_JSON_CONTRACT.md | constraint | active | Explicit development requests and versioned reports. |
| docs/MCP_BRIDGE_CONTRACT.md | constraint | active | Read-only MCP and separately gated legacy evidence attach. |
| docs/TASK_WORKFLOW_COMMANDS.md | constraint | active | Evidence-backed proof-last closure and authorized delivery. |

## Changes

| Area | Summary |
|---|---|
| Planning | Selected S4 from current main cd1fabcd405329223075a34fb85833b1d60c2260 and created an isolated worktree. |
| Shared reads | Board/counts/selected capsule now share one read transaction; CLI/MCP/TUI use the same public projection and logical references. |
| Documents | Four deterministic public views, no-clobber publication, and private lossless edit drafts with historical base verification and S3 CAS/replay. |
| Owner fixes | Reproduced Unicode output-byte mismatch and Git inspection failure permitting indexed private output; repaired renderer/publication and shared Git ownership checks. |
| Contracts | Added versioned S4 reports/edit requests and registered-schema references; source documentation describes actual selection, read and mutation boundaries. |
| Validation | Qualified Node 22/Linux and retained real CLI/schema/preservation verifiers plus the final reduced report; updated existing exact command-usage assertions for the supported options. |

## Risks / Follow-ups

| ID | Type | Summary | State | Link |
|---|---|---|---|---|
| RF-1 | Follow-up | Backup/restore, complete exchange bundles, worktree attachment and broader runtime/OS qualification remain S5 gates. | Deferred | docs/DEVELOPMENT_SLICES.md |
| RF-2 | Risk | No default DB cutover or implicit file fallback in S4. | Mitigated | docs/design/DB_CAPSULE_STORE.md |
| RF-3 | Risk | Docker is unavailable. Final local gates passed on Node 22.23.5/Linux x64; only the environment-specific UNDICI-EHPA warning was silenced while proxy behavior and product diagnostics remained enabled. Hosted CI is verified during authorized delivery. | Mitigated | artifacts/command-log/2026-11-28T13-54-33.349Z-s4-final-verification.json |

## Close Summary

Implemented explicit development-store shared reads, four deterministic public views, safe document publication, and revision-guarded private edit/apply. All four final execution gates passed on one stable source manifest; prior capsule files and sealed S2 data remain intact. Default file authority and S5/S6 activation gates remain unchanged.

## History

| Date | State | Note |
|---|---|---|
| 2026-11-28 | Draft | Initial task scaffold. |
| 2026-11-28 | In Progress | Implemented S4 shared reads/documents/transports and focused checks; final integrated source, built CLI and preservation gates remain in progress. |
| 2026-11-28 | Done | Completed all five acceptance criteria and four final execution gates, retained and resolved earlier failures, and finalized the close-time handoff for authorized PR/merge delivery. |
