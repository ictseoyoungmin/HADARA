# T-0806 Implement safe SQLite default cutover

## Identity

| Field | Value |
|---|---|
| ID | T-0806 |
| Title | Implement safe SQLite default cutover |
| Status | Done |
| Created | 2026-11-28T15:14Z |
| Updated | 2026-11-28T16:26Z |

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
| 4 | Validate native lifecycle, legacy repository parity, fail-closed and interrupted transitions, restore/transfer, schemas and platform behavior. | Done |
| 5 | Finalize implementation evidence and close-time handoff; prepare the authorized PR/merge and main-CI delivery continuation. | Done |

## Acceptance

| ID | Criterion | State | Evidence | Reference |
|---|---|---|---|---|
| AC-1 | Static declaration, durable binding, workspace identity and DB metadata select one authority; missing, corrupt, newer or conflicting state fails without file fallback or read-time writes. | Met | ev:T-0806:c396f8283e064eae97feeb96; ev:T-0806:33e43165e89c4c568fcf6277 | docs/design/DB_CAPSULE_STORE.md |
| AC-2 | Frozen legacy inventory, raw source bytes, aliases, failed/malformed evidence, historical proofs, sidecar precedence and unresolved references survive migration and verified restore without fabricated native success. | Met | ev:T-0806:03528eb178e34848bd32a3aa; ev:T-0806:c396f8283e064eae97feeb96 | docs/design/DB_CAPSULE_STORE.md |
| AC-3 | Reviewed cutover records writer qualification, requires stopped-known-writer acknowledgement, rechecks input hashes, preserves originals and recovers interrupted publication truthfully. | Met | ev:T-0806:c396f8283e064eae97feeb96; ev:T-0806:03528eb178e34848bd32a3aa; ev:T-0806:33e43165e89c4c568fcf6277 | docs/SECURITY_MODEL.md |
| AC-4 | After DB writes, rollback preserves a verified latest snapshot and requires explicit recovery selection; metadata-only reversion cannot silently discard new work. | Met | ev:T-0806:9d9485834f3a465689eb2a5f; ev:T-0806:c396f8283e064eae97feeb96 | docs/design/DB_CAPSULE_STORE.md |
| AC-5 | Ordinary create, status, author/edit, evidence, validation, handoff, close and reopen operate without physical capsule Markdown or Board mutation; retries and expected-revision guards remain effective. | Met | ev:T-0806:9d9485834f3a465689eb2a5f; ev:T-0806:c396f8283e064eae97feeb96 | docs/TASK_WORKFLOW_COMMANDS.md |
| AC-6 | CLI, MCP and TUI share active snapshots and revalidate bindings; direct legacy service entry points refuse DB-mode authority and later legacy shadow writes are detected without auto-import. | Met | ev:T-0806:c396f8283e064eae97feeb96 | docs/MCP_BRIDGE_CONTRACT.md |
| AC-7 | Fresh DB Init explicitly plans durable initialization; existing file projects and their registry metadata remain compatible, and DB doctor/upgrade never recreate canonical capsule Markdown. | Met | ev:T-0806:9d9485834f3a465689eb2a5f; ev:T-0806:c396f8283e064eae97feeb96; ev:T-0806:33e43165e89c4c568fcf6277 | docs/ARCHITECTURE.md |
| AC-8 | Public requests/reports agree with standard JSON Schema, complete backups/transfers retain imported history, and platform limits remain truthful. | Met | ev:T-0806:9d9485834f3a465689eb2a5f; ev:T-0806:33e43165e89c4c568fcf6277 | docs/CLI_JSON_CONTRACT.md |
| AC-9 | Existing tracked capsule files and sealed S2 data remain unchanged; meaningful failures are retained and resolved by applicable executed evidence. | Met | ev:T-0806:03528eb178e34848bd32a3aa; ev:T-0806:e5b0d30d88a447959c980a66 | docs/DEVELOPMENT_SLICES.md |

## Validation

| Check | Gate | Status | Detail | Evidence |
|---|---|---|---|---|
| S6 full integration | Yes | Passed | Build, tools typecheck, 1614 product/contract/harness and 145 maintainer checks passed on Node 22.23.5/Linux. Same exact check and argv resolved the earlier full-run failures. | ev:T-0806:c396f8283e064eae97feeb96 |
| S6 CLI cutover and lifecycle | Yes | Passed | 52 actual CLI invocations: 45 successes and 7 intended refusals. No mandatory capsule Markdown; revision 5/current proof; validation executed once; replay, stale edit, four views, recovery and latest-preserving rollback verified. Standard JSON Schema agreed on all 100 cases (94 valid, 6 rejected). | ev:T-0806:9d9485834f3a465689eb2a5f |
| S6 repository preservation | Yes | Passed | 6798 prior capsule files and sealed S2 bytes unchanged. Isolated frozen inventory migrated 804 capsules with 4434 evidence rows and 115 unresolved references; original archive and independently restored history were exact. Package/lock/static registry preserved. | ev:T-0806:03528eb178e34848bd32a3aa |
| S6 platform qualification | Yes | Passed | Node 22.23.5/SQLite 3.54.1 native Linux 76 checks and Windows 71 checks/5 POSIX skips; 42 built-CLI calls on each OS and 10 calls in each real cross-OS schema-4 backup restore. S5 and ordinary CI also passed on push and PR source head 1308ef1. | ev:T-0806:33e43165e89c4c568fcf6277 |

## Inputs / Constraints

| Source | Role | State | Notes |
|---|---|---|---|
| docs/design/DB_CAPSULE_STORE.md | design | active | Accepted authority, migration, proof, recovery and platform contract. |
| docs/DEVELOPMENT_SLICES.md | reference | active | S6 follows completed S3-S5; S7 promotion remains separate. |
| docs/ARCHITECTURE.md | design | active | Shared storage and Init owner boundaries. |
| docs/SECURITY_MODEL.md | constraint | active | Private data, publication, writer and rollback constraints. |
| docs/CLI_JSON_CONTRACT.md | constraint | active | Versioned requests/reports and advanced development stores. |
| docs/MCP_BRIDGE_CONTRACT.md | constraint | active | Existing read-only/default permissions. |
| docs/TASK_WORKFLOW_COMMANDS.md | constraint | active | Status-first and proof-last lifecycle; no hand-authored evidence. |
| docs/HADARA_WORKFLOW.md | constraint | active | Runtime fallback and document coordination. |
| docs/ROADMAP.md | reference | active | Product outcome and release boundaries. |
| User instruction | constraint | active | Continue next development and existing PR/merge workflow; fix discovered owner defects substantively. |

## Changes

| Area | Summary |
|---|---|
| Baseline and scope | Selected S6 from merged S5 main 93da4ae. The actual repository remains in file authority; production transition behavior was exercised on isolated projects and a full repository replica. |
| Historical storage | Schema 4 retains raw source bytes, ordering, aliases, failed/invalid evidence, historical proof claims and unresolved references. Explicit adoption authors revision 2; current applicable evidence is required to resolve historical blockers. |
| Authority and writer coordination | Static declaration, selected registry, durable binding, native root/environment and DB metadata must agree. Shared CLI/MCP/TUI selection and direct legacy guards use one owner; native commits/imports and publication share a bounded process-owned gate. Child validation execution holds no gate. |
| Cutover and recovery | Reviewed plans qualify the writer, require stopped-known-writer acknowledgement, preserve original archives, record candidate identity/frontier before publication, and actually restore a complete backup before binding-last activation. Strict journal validation and exact inactive-owner digests govern recovery. |
| Retry and rollback | Committed retries preserve actual identity and report no duplicate activation. Backup recovery rotates generation while preserving source-proof applicability. Rollback preserves latest native work, reports changes after rename/unlink even if directory sync fails, and resumes from its retained journal. |
| Init and ordinary commands | Fresh Init v1 defaults to SQLite; existing file projects and explicit old --profile adoption stay compatible. Ordinary task/evidence/validation commands support authored content, CAS, request replay, edits/views, native close and historical adoption without mandatory capsule Markdown. |
| Public contracts | Added versioned project workflow and cutover reports, published the existing CLI error envelope, extended schema-4 historical/transfer identities and requests, and kept actual report/schema boundaries aligned. |
| Discovered owner defects | Full-inventory archive path checks now process every unique object in bounded batches. Rollback records the precise publication boundary. Existing attachment opens revalidate current authority. Legacy/Init boundary fixtures and schema registration were corrected without weakening fail-closed behavior. |
| Windows Git qualification | Raw CRLF originals and Git-normalized LF index blobs are different facts. Exact-byte cleanup refusal remains enforced; the successful fixture explicitly preserves bytes, while normalization and independent staged-change regressions prove index/original preservation. |
| Final verification | Four final executed gates share source hash sha256:6330a7ca33096f20a66371f8f7bd5e0c0495bff91eebb095871f40416b0b94eb. The aggregate ev:T-0806:e5b0d30d88a447959c980a66 binds verifier digests and all final observations; 19 failed/blocked observations remain recorded with applicable resolutions. |

## Risks / Follow-ups

| ID | Type | Summary | State | Link |
|---|---|---|---|---|
| RF-1 | Risk | Already-published old binaries can ignore new markers; metadata does not provide an OS-level lockout. | Mitigated | Explicit stopped-writer acknowledgement, shared current-writer gate and later shadow-inventory checks; ev:T-0806:c396f8283e064eae97feeb96. |
| RF-2 | Risk | Filesystem publication spans declaration, DB and binding; interruption can occur before or after actual publication. | Mitigated | Validated phase journal, verified backups, exact owner recovery and truthful post-publication/rollback outcomes; ev:T-0806:c396f8283e064eae97feeb96; ev:T-0806:33e43165e89c4c568fcf6277. |
| RF-3 | Follow-up | Windows directory fsync and previously recorded platform exclusions remain explicit; five S6 POSIX SIGKILL cases are skipped on Windows. WSL activation/replay is blocked pending actual qualification. | Deferred | docs/design/DB_CAPSULE_STORE.md; ev:T-0806:33e43165e89c4c568fcf6277. |
| RF-4 | Follow-up | S7 owns external dogfood, measured workflow cost, outstanding qualification and release promotion. | Deferred | docs/DEVELOPMENT_SLICES.md |
| RF-5 | Risk | Git-normalized or independently staged index bytes may differ from preserved originals. | Mitigated | Optional cleanup refuses and preserves those bytes until separately reconciled; docs/design/DB_CAPSULE_STORE.md; ev:T-0806:33e43165e89c4c568fcf6277. |

## Close Summary

All nine acceptance criteria and four final execution gates are complete within the recorded native local-filesystem scope. The aggregate ev:T-0806:e5b0d30d88a447959c980a66 binds the stable source manifest `sha256:6330a7ca33096f20a66371f8f7bd5e0c0495bff91eebb095871f40416b0b94eb`, actual source qualification at commit 1308ef1, verifier digests and retained failure/resolution history. Existing capsule data, package/static inputs and sealed S2 bytes remain preserved; this repository still uses file authority.

Current user authorization continues through PR #10 delivery after proof-last close. Exact final-head CI, merge and subsequent main CI are delivery observations and belong in the PR, not edits to closed capsule sources. Package publication, actual repository cutover and S7 external promotion are separate work.

## History

| Date | State | Note |
|---|---|---|
| 2026-11-28 | Draft | Initial task scaffold. |
| 2026-11-29 | In Progress | Selected S6 under current instruction, created isolated branch and established authority/migration acceptance before implementation. |
| 2026-11-29 | In Progress | Integrated schema-4 history, Init default, shared CLI/MCP/TUI reads and commit/publication gate; retained implementation, schema, integration and platform failures while repairing their owning boundaries. |
| 2026-11-29 | In Progress | Corrected pre-close source-document role vocabulary; retained the no-write blocked observation and the subsequent executable plan with no error issues (ev:T-0806:aff5f625e8124239b227c0a1 resolved by ev:T-0806:3c0ca57213514729ad5551fb). |
| 2026-11-29 | Done | Completed 1759 source checks, 52 actual CLI calls, 100 standard-schema cases, full-repository preservation and both native/cross-OS qualification directions on one stable source. Prepared guarded close and authorized PR/main-CI delivery. |
