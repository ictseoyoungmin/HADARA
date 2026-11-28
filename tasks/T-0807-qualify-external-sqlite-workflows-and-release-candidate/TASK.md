# T-0807 Qualify external SQLite workflows and release candidate

## Identity

| Field | Value |
|---|---|
| ID | T-0807 |
| Title | Qualify external SQLite workflows and release candidate |
| Status | Draft |
| Created | 2026-11-28T16:43Z |
| Updated | 2026-11-28T16:43Z |

> Command-owned identity: do not hand-edit `ID`, `Title`, `Status`, `Created`, or `Updated`; use `task create` and `task close`.

Schema hint: use `hadara schema --json` or `hadara schema --domain <domain-id> --json` for controlled values before replacing scaffold tokens.

## Goal

| Goal | Notes |
|---|---|
| Qualify the complete SQLite user workflow in installed packages and actual external project copies, measure its operating cost, and prepare a traceable release candidate. | S7 follows the merged S6 source baseline daf144a69692235e5f422d1b39af2751f9307b16. Keep source qualification, retained package qualification, public package observations and publication separate. |

## Scope

| Boundary | Items |
|---|---|
| In | Installed SQLite and retained legacy consumer acceptance; actual bounded development work in isolated copies of external projects; status/list process-cold and process-warm measurements at representative and 1000/10000 capsule inventories; tracked-file/context/manual bookkeeping observations; owner-level fixes for observed workflow defects; candidate packaging and selected Linux/Windows qualification; preservation, documentation and guarded close. |
| Out | Editing original external projects; publishing their changes; automatic migration of this repository; rewriting old capsules; npm publication or release promotion without its explicit external-action authorization; unexecuted platform support claims; live network/Windows-WSL database access; broad provider/controller work. |

## Plan

| Step | Action | Status |
|---|---|---|
| 1 | Inspect installed consumer tooling, external project candidates and actual read paths; freeze measurement definitions and candidate boundaries. | Done |
| 2 | Repair observed workflow/package defects in their owning modules and prepare installed candidate verification. | Done |
| 3 | Perform real external work, resume/recovery, and matched read/file/context/manual-cost measurements. | In Progress |
| 4 | Run source, retained package, clean checkout, platform and preservation gates on identified inputs; document limits and candidate publication disposition. | In Progress |
| 5 | Finalize evidence and close-source prose, guarded close, then deliver the authorized PR and merge with main CI. | Pending |

## Acceptance

| ID | Criterion | State | Evidence | Reference |
|---|---|---|---|---|
| AC-1 | An installed candidate supports real work in isolated external project copies through authoring, executed validation, handoff, close, resume and restore without physical capsule Markdown; original projects remain unchanged. | Pending | TBD | docs/design/DB_CAPSULE_STORE.md |
| AC-2 | Package smoke, terminal recycle and clean-checkout checks exercise the selected SQLite authority and retain legacy consumer compatibility with exact package identity. | Pending | TBD | docs/RELEASE_READINESS.md |
| AC-3 | Status/list raw samples and p50/p95 for process-cold and same-process warm calls at fixed inventories, plus file churn/context/manual action observations, support only measured claims. | Pending | TBD | docs/ROADMAP.md |
| AC-4 | Observed defects are repaired at owning boundaries without weakening evidence, authority, revision, recovery or privacy checks; full source and selected platform checks pass. | Pending | TBD | docs/ARCHITECTURE.md |
| AC-5 | Prior capsules, the sealed S2 database and external originals remain byte-identical; candidate/source/publication observations and unsupported platforms are explicit. | Pending | TBD | docs/SECURITY_MODEL.md |

## Validation

| Check | Gate | Status | Detail | Evidence |
|---|---|---|---|---|
| S7 source and contract validation | Yes | Not Run | Build, type checks, product/contract/harness and maintainer checks for changed owners. | TBD |
| S7 installed external workflows and recovery | Yes | Not Run | Retained candidate, bounded actual external tasks, failing/passing validation, no-Markdown lifecycle, restart and independent restore. | TBD |
| S7 read and workflow measurements | Yes | Not Run | Same host/runtime, raw samples and exact fixture identity; process-cold is not OS-cache-cold. | TBD |
| S7 candidate and public consumer qualification | Yes | Not Run | Exact retained bytes, package/clean-checkout acceptance, selected platform observations and separately identified public RC6 consumer verification. | TBD |
| S7 preservation | Yes | Not Run | Compare prior capsule files, sealed S2 data and original external checkout state. | TBD |

## Inputs / Constraints

| Source | Role | State | Notes |
|---|---|---|---|
| docs/DEVELOPMENT_SLICES.md | implementation-source | active | S7 scope, prerequisites and completion evidence. |
| docs/design/DB_CAPSULE_STORE.md | design | active | Storage, proof, recovery, platform and user-cost acceptance. |
| docs/ROADMAP.md | constraint | active | Release boundary and measured product completion. |
| docs/RELEASE_READINESS.md | reference | active | Existing package and release gates; historical observations are not current candidate evidence. |
| docs/TASK_WORKFLOW_COMMANDS.md | constraint | active | Append-only evidence and proof-last close. |
| docs/ARCHITECTURE.md | reference | active | Shared ownership and consumer boundaries. |
| docs/SECURITY_MODEL.md | constraint | active | External originals, privacy, execution and store authority. |

## Changes

| Area | Summary |
|---|---|
| Installed acceptance | Package smoke and recycle now exercise selected SQLite authority and retained file compatibility; registry and local tarball subjects carry separate exact-byte provenance. Public RC6 lifecycle passed with 265 installed files matched to its registry tarball (ev:T-0807:eb7845ca6c2a4800a6aaf10b). |
| Shared reads and guidance | Replace repeated task-table scans with indexed alias resolution while preserving full inventory validation; compact status projects the same verified snapshot and terminal semantics. Empty projects and newly created tasks receive executable guidance. |
| Doctor and package commands | Doctor inspects selected DB authority rather than requiring physical capsule files. Native Windows npm/HADARA wrappers use exact selected JavaScript entries without shell argument concatenation. |
| External work | Preliminary isolated external work passed actual failing/passing regression, restart, independent restore and reclose scenarios; final retained-candidate repetition is pending. Original project checkouts remain inputs only. |
| Measurements | Reproducible installed CLI harnesses retain raw process-cold/warm observations, errors, exact fixture identities, context bytes and authored/manual work. A 10,000-alias synthetic fixture includes explicitly selected T-0000; ordinary automatic allocation remains 9,999. |
| Release candidate | Select 0.6.0-alpha.1 and align alpha/RC next-channel policy. Retained candidate qualification and public publication remain separately gated. |
| Privacy correction | A preliminary uncommitted artifact included private external-project metadata. Prepare an owner-mediated correction with a preserved private preimage, verified public binding and explicit audit before any staging or publication. No prior committed capsule is eligible. |

## Risks / Follow-ups

| ID | Type | Summary | State | Link |
|---|---|---|---|---|
| RF-1 | Risk | New candidate bytes are not a public package until a separately authorized publication and registry verification occur. | Open | docs/ROADMAP.md |
| RF-2 | Risk | WSL, macOS, removable-device durability and network live stores must not inherit Linux/Windows observations. | Open | docs/design/DB_CAPSULE_STORE.md |
| RF-3 | Risk | Shared-host timing and OS cache state limit performance generalization; include raw observations and explicit measurement definitions. | Open | docs/ROADMAP.md |
| RF-4 | Risk | The owner completed privacy correction before staging. It preserved exact private ledger/artifact/projection preimages, the original event/time/outcome and 23 other ledger rows, added one explicit audit, removed the public payload, and verified replay without a second audit. | Mitigated | ev:T-0807:8490aafec8144cbca21323e5; ev:T-0807:f9e9806252234bbdb6f5f567 |
| RF-5 | Risk | A maintainer test was initially invoked under the product-only Vitest config and reported no test files; the proper maintainer config passed 23 checks. This was a runner-selection failure, not a product pass. | Mitigated | ev:T-0807:83651deb7b85408ab8533dd5; ev:T-0807:5769ecc7a769479cb2199338 |

## Close Summary


## History

| Date | State | Note |
|---|---|---|
| 2026-11-28 | Draft | Initial task scaffold. |
| 2026-11-28 | In Progress | User selected the next slice after S6 merge. Began S7 under an isolated branch with read-only package, external-workflow and measurement discovery. |
| 2026-11-28 | In Progress | Completed public RC6 registry-bound consumer qualification and working-source installed preflights; retained final source, platform and measurement gates remain pending. Recorded observed failures instead of replacing their evidence. |
| 2026-11-28 | In Progress | The zero-write privacy preview refused incomplete local Git history. Fetched complete history, reviewed the exact correction plan, executed through the owner and verified private preservation, public removal and idempotent replay before staging. Sanitized baseline observation: ev:T-0807:bb5d681091034aef92844bf0. |
