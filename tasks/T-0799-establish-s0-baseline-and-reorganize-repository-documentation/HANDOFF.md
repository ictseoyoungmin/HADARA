# Handoff

## Identity

| Field | Value |
|---|---|
| ID | T-0799 |
| Title | Establish S0 baseline and reorganize repository documentation |
| Status | Done |
| Created | 2026-11-28T09:59Z |
| Updated | 2026-11-28T10:25Z |

## Last Completed

| Item | Evidence |
|---|---|
| Verified the pre-S0 source, public RC6 metadata, hosted CI/Pages observations and immutable migration inventory; retained the unresolved public consumer recycle. | ev:T-0799:b55fe8a7f1aa422d975210a0; ev:T-0799:8b4f1cfc900d45ceb1ccc765 |
| Accepted D-0018 with the complete staged DB-store contract and explicit file-backend authority until qualified cutover. | ev:T-0799:8b4f1cfc900d45ceb1ccc765 |
| Reorganized current documents, exact historical snapshots, the document registry and apps/docs while preserving 6,730 prior capsule/slot files. | ev:T-0799:79f7653bbd9443b1a87fafc1 |
| Passed Node 22 source/contract checks with 1,217 tests and the documentation app with 17 tests plus build. | ev:T-0799:011abda0e4424cc399ea505a; ev:T-0799:8b4f1cfc900d45ceb1ccc765 |

## Pre-Close Operator Action

| Step | Disposition | Create Task | Reason | Required Reading |
|---|---|---|---|---|
| No external operator action remains for S0. | terminal | no | No publishing, DB activation, or historical capsule mutation is required by this capsule. | docs/TASK_WORKFLOW_COMMANDS.md |

## Post-Close Continuation

| Step | Disposition | Create Task | Reason | Required Reading |
|---|---|---|---|---|
| Start S1: define the typed capsule domain, CapsuleStore interface, legacy file backend adapter and versioned shared read/report contracts. | actionable | yes | This is the next bounded storage-program stage. Preserve current CLI behavior and close semantics, make physical directories optional in the domain, and qualify the proposed driver contract without activating SQLite. Select this work under the current user instruction before creating its capsule; this handoff does not start it automatically. | docs/design/DB_CAPSULE_STORE.md; docs/DEVELOPMENT_SLICES.md; docs/development/BASELINE.md; docs/ARCHITECTURE.md |

## Carry Forward Warnings

| Warning | Impact | Mitigation |
|---|---|---|
| DB target is accepted but inactive. | Current operations still depend on existing capsules, Markdown and evidence JSONL. | Keep the legacy adapter authoritative until S6; do not remove tasks or enable a second writer. |
| Capsule totals grow after the dated pre-S0 inventory. | Freezing future importer tests at 796 capsules/4,286 records would omit S0 and later work. | Inventory the actual frozen migration source and preserve incomplete provenance. |
| Old published binaries cannot be forced to honor a new DB marker. | They may write shadow file state after a future cutover. | Qualify a compatible writer/entrypoint and detect shadow writes; never silently merge or fall back. |
| Portable private data and pending recovery journals are durable. | Broad cleanup of ignored local data could destroy evidence or recovery state. | Clean only identified disposable caches and preserve configured private stores, active edits and Init journals. |
| Public RC6 consumer recycle remains pending. | Hosted workflow success and S0 checks do not authorize stable promotion. | Keep the T-0797 follow-up separate and attach actual installed-package lifecycle evidence when selected. |
| Docker and new cross-platform DB qualification were not available in S0. | Local Node 22 success does not qualify Windows/WSL/macOS SQLite or hosted UI access. | Retain the explicit platform, backup, crash and recovery gates for later stages. |
| Historical warnings remain intentionally visible. | Legacy references and VALIDATION_HISTORY can still appear in diagnostics. | Use the relocation map and source commit; do not rewrite closed capsule bytes to silence diagnostics. |
