# T-0805 Implement SQLite recovery, exchange and workspace attachment

## Identity

| Field | Value |
|---|---|
| ID | T-0805 |
| Title | Implement SQLite recovery, exchange and workspace attachment |
| Status | Draft |
| Created | 2026-11-28T14:06Z |
| Updated | 2026-11-28T14:06Z |

> Command-owned identity: do not hand-edit `ID`, `Title`, `Status`, `Created`, or `Updated`; use `task create` and `task close`.

Schema hint: use `hadara schema --json` or `hadara schema --domain <domain-id> --json` for controlled values before replacing scaffold tokens.

## Goal

| Goal | Notes |
|---|---|
| Recover and transfer native SQLite capsule history, attach same-host Git worktrees explicitly, and verify fixed proof inputs in CI. | S5 completes the explicit development-store recovery/transfer path while keeping default file authority and S6 cutover separate. |

## Scope

| Boundary | Items |
|---|---|
| In | Consistent private backup and new-destination restore; verified record/object closure; generation and writer compatibility fences; public report-only and explicit private restorable bundles; compatible-history selective import; explicit same-host worktree attachment; exact bundle/source proof verification; recovery policy and bounded automatic retention; public contracts and actual platform qualification. |
| Out | Default DB activation, in-place schema upgrade, unrelated/divergent history merging, network-share or cross-host live DB access, automatic old-binary shutdown, public binary export, package release. |

## Plan

| Step | Action | Status |
|---|---|---|
| 1 | Inspect S4 contracts and define recovery, transfer, compatibility and attachment boundaries. | Done |
| 2 | Implement consistent backup/restore, immutable transfer verification, compatible import and explicit attachments in owning modules. | Done |
| 3 | Wire CLI, schemas, recovery policy and fixed-subject CI verification; keep docs aligned. | Done |
| 4 | Verify actual lifecycle/restore/transfer/worktree/crash/privacy behavior, prior-file preservation and supported runtime matrix. | In Progress |
| 5 | Finalize evidence and handoff, close the capsule, deliver through PR/merge and verify main CI. | Pending |

## Acceptance

| ID | Criterion | State | Evidence | Reference |
|---|---|---|---|---|
| AC-1 | Backup uses a consistent SQLite snapshot, verifies completed record/object closure, and publishes a completion manifest without replacing prior targets. | Pending | TBD | docs/design/DB_CAPSULE_STORE.md |
| AC-2 | Explicit restore to a new private destination preserves historical identities/proofs, rotates generation, interrupts pending runtime, rejects old replay/result authority, and resumes ordinary work. | Pending | TBD | docs/design/DB_CAPSULE_STORE.md |
| AC-3 | Shared bundles are filtered and classified report-only; explicit private bundles bind records/objects/checksums. Compatible same-lineage imports are atomic and reject incomplete, colliding or divergent history without altering immutable facts. | Pending | TBD | docs/SECURITY_MODEL.md |
| AC-4 | Linked Git worktrees explicitly attach through durable ignored identity-bound locators; every selected open checks common-directory, static identity, store generation and mutation workspace. Missing/stale attachments never select fallback authority. | Pending | TBD | docs/SECURITY_MODEL.md |
| AC-5 | CI verification binds exact bundle digest, task/revision/evidence basis and actual selected source manifest; redacted or stale packages cannot claim complete current proof. | Pending | TBD | docs/CLI_JSON_CONTRACT.md |
| AC-6 | Explicit recovery policy supports previous-state operating-day backup, separate post-close recovery observation and bounded retention without deleting unrelated material or duplicating close proof. | Pending | TBD | docs/design/DB_CAPSULE_STORE.md |
| AC-7 | Source and real CLI checks pass, prior capsule/S2 data remains unchanged, and actual platform/transfer qualification is distinguished from untested support claims. | Pending | TBD | docs/DEVELOPMENT_SLICES.md |

## Validation

| Check | Gate | Status | Detail | Evidence |
|---|---|---|---|---|
| Source checks | Yes | Passed | exit 0 in 62495ms | ev:T-0805:1b0aebfa5b2f4544aaa43015 |
| S5 CLI recovery and transfer | Yes | Not Run | Actual CLI lifecycle, consistent backup/new-path restore/resume, bundle privacy/import conflicts/CI proof binding, attachment identity and stale generation, policy outcomes. | TBD |
| Preservation and contracts | Yes | Not Run | All preexisting tracked task files, sealed S2 DB and static/package inputs retained; schema compatibility verified. | TBD |
| Platform qualification | Yes | Not Run | Node 22/Linux and Windows native candidate checks, cross-platform closed-snapshot transfer; report any unavailable WSL-specific qualification explicitly. | TBD |

## Inputs / Constraints

| Source | Role | State | Notes |
|---|---|---|---|
| docs/design/DB_CAPSULE_STORE.md | design | active | Accepted S1-S7 authority, recovery, transfer, privacy, provenance and platform contracts. |
| docs/DEVELOPMENT_SLICES.md | reference | active | S5 follows S4; S6 owns default cutover. |
| docs/ARCHITECTURE.md | reference | active | Storage/service/transport ownership. |
| docs/SECURITY_MODEL.md | constraint | active | Private scope, path safety, worktree and execution boundaries. |
| docs/CLI_JSON_CONTRACT.md | constraint | active | Versioned requests and reports. |
| docs/ROADMAP.md | reference | active | Product and release boundaries. |
| docs/TASK_WORKFLOW_COMMANDS.md | constraint | active | Evidence-backed proof-last closure; current user authorizes continued PR/merge delivery. |

## Changes

| Area | Summary |
|---|---|
| Baseline | Verified S4 main f8f582a6fe1fdf8d596669b1b3ddada4a2174e19 and selected S5 under the new user instruction; reused the clean isolated worktree on a new branch. |
| Recovery design | Preserve immutable original generation in historical receipts, separate it from current replay/result authority; fresh/restored stores use physical schema 3 and reader/writer capability 3, including independent immutable destination import receipts. Existing schema-2 stores remain supported without in-place upgrade. |
| Exchange design | Preserve immutable global sequence/key facts. Accept compatible same-store lineage; explicitly reject independent or divergent histories instead of silently reindexing evidence. |
| Attachment design | Explicit @attached selection binds actual reciprocal Git worktree registration/common directory, static project identity, host/environment, store/generation and generated workspace identity; no default authority switch. |
| Recovery policy | Explicit private opt-in; timezone-based prior-state daily snapshot and independent post-close observation; retention per kind only removes verified automatic inventory after completed replacement. Committed replay remains observable under later policy failure. |
| Transfer integrity | Verify exact executable schema, canonical rows/object closure and operation-to-fact plus fact-to-operation ownership. Legitimate asserted check metadata remains distinct from executed result provenance. |
| Public contracts | Eleven explicit S5 CLI routes and bounded JSON contracts; success envelopes require actual completion/receipt/proof/attachment facts. Identity strings count Unicode code points and reject lossy UTF-8 input before SQLite publication. |
| Verification | Built CLI 45 calls and 70 standard-schema samples pass; 6786 historical capsule files and retained sealed S2 bytes preserved. Full local source checks passed 1528 product/contract/harness plus 145 maintainer tests before the Windows path follow-up. |
| Hosted qualification | PR #9 carries actual Linux/Windows native and two cross-platform jobs. First Linux native run passed; Windows Git/private-path observation failed and prevented transfer execution. Failure is retained while shared path ownership is diagnosed. |

## Risks / Follow-ups

| ID | Type | Summary | State | Link |
|---|---|---|---|---|
| RF-1 | Follow-up | Default cutover, legacy migration/rollback and old-writer operational transition remain S6. | Deferred | docs/DEVELOPMENT_SLICES.md |
| RF-2 | Risk | Windows directory fsync differs from Linux; reports must disclose the actual publication durability and hosted checks must establish support. | Open | docs/design/DB_CAPSULE_STORE.md |
| RF-3 | Risk | Docker and direct WSL execution are unavailable locally; use real supported Node 22 and hosted qualification without claiming unexecuted environments. | Open | docs/HADARA_WORKFLOW.md |
| RF-4 | Follow-up | General unrelated-store/divergent-history merge requires a separate origin/local sequence model and is outside the accepted initial synchronization scope. | Deferred | docs/design/DB_CAPSULE_STORE.md |

## Close Summary


## History

| Date | State | Note |
|---|---|---|
| 2026-11-28 | Draft | Initial task scaffold. |
| 2026-11-28 | In Progress | Selected S5, assigned independent storage/exchange/workspace owners and froze the initial compatibility boundaries. |
