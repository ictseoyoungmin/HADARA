# T-0805 Implement SQLite recovery, exchange and workspace attachment

## Identity

| Field | Value |
|---|---|
| ID | T-0805 |
| Title | Implement SQLite recovery, exchange and workspace attachment |
| Status | Done |
| Created | 2026-11-28T14:06Z |
| Updated | 2026-11-28T14:59Z |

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
| 4 | Verify actual lifecycle/restore/transfer/worktree/crash/privacy behavior, prior-file preservation and supported runtime matrix. | Done |
| 5 | Finalize implementation evidence and close-time handoff; prepare the authorized PR/merge and main-CI delivery continuation. | Done |

## Acceptance

| ID | Criterion | State | Evidence | Reference |
|---|---|---|---|---|
| AC-1 | Backup uses a consistent SQLite snapshot, verifies completed record/object closure, and publishes a completion manifest without replacing prior targets. | Met | ev:T-0805:723b7b56970c4a609b4ba2f7; ev:T-0805:efee71da91cc4478858a20ae | docs/design/DB_CAPSULE_STORE.md |
| AC-2 | Explicit restore to a new private destination preserves historical identities/proofs, rotates generation, interrupts pending runtime, rejects old replay/result authority, and resumes ordinary work. | Met | ev:T-0805:723b7b56970c4a609b4ba2f7; ev:T-0805:efee71da91cc4478858a20ae | docs/design/DB_CAPSULE_STORE.md |
| AC-3 | Shared bundles are filtered and classified report-only; explicit private bundles bind records/objects/checksums. Compatible same-lineage imports are atomic and reject incomplete, colliding or divergent history without altering immutable facts. | Met | ev:T-0805:723b7b56970c4a609b4ba2f7; ev:T-0805:efee71da91cc4478858a20ae | docs/SECURITY_MODEL.md |
| AC-4 | Linked Git worktrees explicitly attach through durable ignored identity-bound locators; every selected open checks common-directory, static identity, store generation and mutation workspace. Missing/stale attachments never select fallback authority. | Met | ev:T-0805:723b7b56970c4a609b4ba2f7; ev:T-0805:efee71da91cc4478858a20ae | docs/SECURITY_MODEL.md |
| AC-5 | CI verification binds exact bundle digest, task/revision/evidence basis and actual selected source manifest; redacted or stale packages cannot claim complete current proof. | Met | ev:T-0805:723b7b56970c4a609b4ba2f7; ev:T-0805:efee71da91cc4478858a20ae | docs/CLI_JSON_CONTRACT.md |
| AC-6 | Explicit recovery policy supports previous-state operating-day backup, separate post-close recovery observation and bounded retention without deleting unrelated material or duplicating close proof. | Met | ev:T-0805:723b7b56970c4a609b4ba2f7; ev:T-0805:efee71da91cc4478858a20ae | docs/design/DB_CAPSULE_STORE.md |
| AC-7 | Source and real CLI checks pass, prior capsule/S2 data remains unchanged, and actual platform/transfer qualification is distinguished from untested support claims. | Met | ev:T-0805:efee71da91cc4478858a20ae; ev:T-0805:d27efb0cf8dc4c7da2248e35; ev:T-0805:66e12da8a5494183b71e0e96 | docs/DEVELOPMENT_SLICES.md |

## Validation

| Check | Gate | Status | Detail | Evidence |
|---|---|---|---|---|
| Source checks | Yes | Passed | Build, tools typecheck, 1532 product/contract/harness and 145 maintainer tests on Node 22.23.5/Linux. | ev:T-0805:efee71da91cc4478858a20ae |
| S5 CLI recovery and transfer | Yes | Passed | 45 real CLI calls; original proof retained, restore/reopen/resume/second proof, private/public bundles, exact CI inputs, deleted-bundle replay and attached primary policy. Standard JSON Schema agrees on 70 samples. | ev:T-0805:723b7b56970c4a609b4ba2f7 |
| Preservation and contracts | Yes | Passed | 6786 prior capsule files plus sealed S2 bytes unchanged; no S2 sidecars; package/lock/static registry retained. CLI gate also compares 70 samples under 109 standard schemas. | ev:T-0805:d27efb0cf8dc4c7da2248e35; ev:T-0805:723b7b56970c4a609b4ba2f7 |
| Platform qualification | Yes | Passed | Node 22.23.5/SQLite 3.54.1: Linux 92 checks; Windows 86 checks and 6 explicit platform-specific skips; both real Windows/Linux closed-snapshot transfers preserved proof, fenced old authority, interrupted 1 intent and resumed 1 execution. WSL unexecuted; Windows directory fsync unsupported. | ev:T-0805:66e12da8a5494183b71e0e96 |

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
| Verification | Built CLI 45 calls and 70 standard-schema samples pass; 6786 historical capsule files and retained sealed S2 bytes preserved. Final local source checks passed 1532 product/contract/harness plus 145 maintainer tests on the same source hash as CLI and preservation gates. |
| Hosted qualification | PR #9 run 46157010175 and push run 46157005727 passed all four native/transfer jobs at source head a415416. First Windows path failures and verifier CRLF mismatch remain recorded; native canonical path identity and an exact LF verifier checkout fixed their owners without weakening checks. |

## Risks / Follow-ups

| ID | Type | Summary | State | Link |
|---|---|---|---|---|
| RF-1 | Follow-up | Default cutover, legacy migration/rollback and old-writer operational transition remain S6. | Deferred | docs/DEVELOPMENT_SLICES.md |
| RF-2 | Risk | Native Windows directory fsync is not supported; four POSIX process-death, one symlink-specific and one trailing-space case were explicitly skipped there. Actual hosted native and cross-platform checks passed within that recorded scope. | Mitigated | ev:T-0805:66e12da8a5494183b71e0e96 |
| RF-3 | Risk | Docker and direct WSL execution are unavailable. Actual Node 22/Linux and hosted native Windows were exercised; WSL and skipped Windows scenarios remain qualification gates before any broader S6/S7 support claim. | Mitigated | ev:T-0805:66e12da8a5494183b71e0e96; docs/DEVELOPMENT_SLICES.md |
| RF-4 | Follow-up | General unrelated-store/divergent-history merge requires a separate origin/local sequence model and is outside the accepted initial synchronization scope. | Deferred | docs/design/DB_CAPSULE_STORE.md |

## Close Summary

The S5 implementation and all seven acceptance criteria are complete under the explicit development-store boundary. Four final executed gates share source manifest `sha256:75a4e1532d86f60ddf49bd30117a789341cae9fd86cf037d775b01711bd2afcf`. The aggregate record is ev:T-0805:969dc30b170243268616d246. Existing capsule data, package/static inputs and sealed S2 bytes are preserved. Default file authority remains active; S6 owns safe cutover and remaining platform/release gates.

Current user authorization continues through PR #9 delivery after this proof-last close. Merge and subsequent main CI are delivery observations and belong in the PR, not edits to these closed capsule sources.

## History

| Date | State | Note |
|---|---|---|
| 2026-11-28 | Draft | Initial task scaffold. |
| 2026-11-28 | In Progress | Selected S5, assigned independent storage/exchange/workspace owners and froze the initial compatibility boundaries. |
| 2026-11-28 | Done | Completed source, actual CLI/standard-schema, preservation and hosted/local platform gates; all final execution subjects are stable and identical. Prepared guarded close and authorized PR/main-CI delivery. |
