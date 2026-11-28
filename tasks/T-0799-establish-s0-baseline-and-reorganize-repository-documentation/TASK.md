# T-0799 Establish S0 baseline and reorganize repository documentation

## Identity

| Field | Value |
|---|---|
| ID | T-0799 |
| Title | Establish S0 baseline and reorganize repository documentation |
| Status | Done |
| Created | 2026-11-28T09:59Z |
| Updated | 2026-11-28T10:25Z |

> Command-owned identity: do not hand-edit `ID`, `Title`, `Status`, `Created`, or `Updated`; use `task create` and `task close`.

Schema hint: use `hadara schema --json` or `hadara schema --domain <domain-id> --json` for controlled values before replacing scaffold tokens.

## Goal

| Goal | Notes |
|---|---|
| Establish an accurate S0 baseline and an actionable DB-backed capsule design, with a substantially clearer repository document layout. | Preserve the running file backend and historical evidence while separating current guidance, implementation contracts, and archived planning. |

## Scope

| Boundary | Items |
|---|---|
| In | Verify source and public release observations; accept staged storage ADR; replace stale roadmap/slice/release guidance; reorganize reference documents and the documentation app; repair current routing and links; validate preserved workflow behavior. |
| Out | SQLite implementation or migration; capsule/evidence relocation or deletion; rewriting Git history; changing the package version; publishing a release; enabling deferred provider/controller/MCP capabilities. |

## Plan

| Step | Action | Status |
|---|---|---|
| 1 | Capture the immutable pre-S0 baseline and classify current versus historical documents and path consumers. | Done |
| 2 | Record the accepted staged DB authority, compatibility, recovery, writer fencing, and support decisions. | Done |
| 3 | Reorganize documents and the docs application, preserve original history, and align the current read routes. | Done |
| 4 | Run routing, documentation, site, build, and lifecycle checks; record evidence and finish proof-last close sources. | Done |

## Acceptance

| ID | Criterion | State | Evidence | Reference |
|---|---|---|---|---|
| AC-1 | One dated baseline distinguishes source, published artifacts, verified capabilities, and unresolved RC6 follow-ups. | Met | ev:T-0799:b55fe8a7f1aa422d975210a0; ev:T-0799:8b4f1cfc900d45ceb1ccc765 | docs/development/BASELINE.md |
| AC-2 | D-0018 accepts the project DB and on-demand Markdown design with explicit legacy authority, writer fences, recovery, support, and activation gates. | Met | ev:T-0799:8b4f1cfc900d45ceb1ccc765 | docs/DECISIONS.md; docs/design/DB_CAPSULE_STORE.md |
| AC-3 | Current guidance has a compact indexed layout, prior plans are preserved as historical, and active links and routing resolve. | Met | ev:T-0799:79f7653bbd9443b1a87fafc1 | docs/README.md; docs/development/REPOSITORY_LAYOUT.md |
| AC-4 | The docs site builds at its documented location and CLI/registry/lifecycle compatibility remains valid. | Met | ev:T-0799:011abda0e4424cc399ea505a; ev:T-0799:8b4f1cfc900d45ceb1ccc765 | docs/TASK_WORKFLOW_COMMANDS.md; apps/docs/README.md |
| AC-5 | Existing capsule and evidence bytes remain unchanged; S1 has a concrete bounded starting contract. | Met | ev:T-0799:79f7653bbd9443b1a87fafc1; ev:T-0799:8b4f1cfc900d45ceb1ccc765 | docs/DEVELOPMENT_SLICES.md; docs/design/DB_CAPSULE_STORE.md |

## Validation

| Check | Gate | Status | Detail | Evidence |
|---|---|---|---|---|
| Baseline observations | Yes | Passed | Source and artifact identities separated; npm/GitHub metadata and hosted workflow observations rechecked; no publication or fresh asset download claim. | ev:T-0799:b55fe8a7f1aa422d975210a0; ev:T-0799:8b4f1cfc900d45ceb1ccc765 |
| Documentation and routing | Yes | Passed | 41 current Markdown files, 174 local targets, 92 registered documents with no errors; 6,730 prior capsule/slot files and five exact snapshots preserved. One known archive-candidate warning retained. | ev:T-0799:79f7653bbd9443b1a87fafc1 |
| Source and contracts | Yes | Passed | Node 22.23.5: build and tools typecheck passed; 131 product/contract files with 1,072 tests and 18 maintainer files with 145 tests passed. Prior failed attempt resolved by the same check/argv retry. | ev:T-0799:011abda0e4424cc399ea505a |
| Documentation site | Yes | Passed | Node 22.23.5 in apps/docs: 17 content tests and TypeScript/Vite build passed; Pages paths verified. Direct executions and logs are summarized in the bound review report. | ev:T-0799:8b4f1cfc900d45ceb1ccc765 |
| Diff hygiene | Yes | Passed | exit 0 in 28ms | ev:T-0799:78b3ce1e3d6545dba980c71d |

## Inputs / Constraints

| Source | Role | State | Notes |
|---|---|---|---|
| User direction, 2026-11-28 | constraint | active | Proceed with S0 including substantial repository documentation and folder cleanup. |
| docs/ARCHITECTURE.md; docs/DECISIONS.md; docs/SECURITY_MODEL.md | reference | active | Preserve implemented boundaries while recording the accepted target. |
| docs/ROADMAP.md; docs/DEVELOPMENT_SLICES.md | reference | active | Replace obsolete sequencing with S0-S7 and retain historical plans. |
| docs/TASK_WORKFLOW_COMMANDS.md; AGENTS.md | constraint | active | Use existing task/evidence/close commands and finish prose before proof. |
| Pre-S0 main 4dc8d630477825dcddd107e3023c3e1c602be71b | background | active | Compare existing tracked files and historical records to this immutable source. |

## Changes

| Area | Summary |
|---|---|
| Baseline and design | Recorded verified pre-S0 inventory, release identities and outstanding consumer verification; accepted D-0018 and the complete staged DB-store contract. |
| Current guidance | Replaced accumulated roadmap/slices/release text with focused current sources; preserved the five exact historical records and a relocation map. |
| Repository organization | Moved 29 documentation-app files to apps/docs with Pages path updates; relocated the optional Graphify guide and historical RC2 freeze; added current/spec/development indexes. |
| Routing and ownership | Updated the legacy registry through guarded docs commands, completed stale implemented specs, rendered DOC_REGISTRY, and repaired compact compatibility routing without introducing Init v1 manifests. |
| Contract accuracy | Aligned architecture, security, workflow and MCP/Hermes documentation with implemented behavior and separated the inactive DB target. Preserved durable portable data and recovery-journal boundaries. |
| Validation | Preserved runtime source and package identity; adjusted three documentation/test contracts, including the same concurrent evidence workers launched through the tsx loader; recorded real failures, successful retries and remaining limits. |

## Risks / Follow-ups

| ID | Type | Summary | State | Link |
|---|---|---|---|---|
| RF-1 | Risk | Current runtime still requires task folders and Markdown; premature movement would break reads and close proofs. S0 preserved all prior capsule/slot bytes. | Mitigated | docs/design/DB_CAPSULE_STORE.md; S6 activation gates |
| RF-2 | Follow-up | RC6 public installed-package recycle remains unverified and is separate from S0; successful hosted CI/Pages does not establish consumer acceptance. | Open | T-0797; docs/development/BASELINE.md |
| RF-3 | Follow-up | Implement the typed domain and CapsuleStore boundary over the existing file backend in S1 before SQLite mutation work. | Open | docs/DEVELOPMENT_SLICES.md; docs/design/DB_CAPSULE_STORE.md |
| RF-4 | Risk | Old published writers cannot be retroactively fenced, and Linux/Windows/WSL SQLite support is not yet qualified. | Deferred | D-0018; docs/design/DB_CAPSULE_STORE.md |
| RF-5 | Risk | Legacy historical routing warnings and the VALIDATION_HISTORY archive-candidate warning remain. Rewriting closed evidence or moving a live release-gate path would damage provenance or compatibility. | Accepted | docs/development/REPOSITORY_LAYOUT.md; bound S0 review report |

## Close Summary

Established the verified S0 baseline and accepted the staged DB capsule-store design. Reorganized current guidance and the documentation application, preserved historical capsule/evidence bytes and exact plan snapshots, and passed source, contract, documentation-site and routing checks. S1 starts with a typed domain and legacy storage boundary; DB activation and RC6 consumer promotion remain gated.

## History

| Date | State | Note |
|---|---|---|
| 2026-11-28 | Draft | Initial task scaffold. |
| 2026-11-28 | In Progress | User authorized S0 and substantial document/folder organization; existing runtime and historical capsules are preserved. |
| 2026-11-28 | In Progress | Captured failed environment checks and the app-image link-check mismatch; corrected toolchain/launcher/resolution assumptions, retained failed evidence, and recorded successful retries. |
| 2026-11-28 | Done | Established the S0 baseline, accepted D-0018, completed repository/document organization and evidence-backed verification, and authored bounded S1 continuation before guarded close. |
