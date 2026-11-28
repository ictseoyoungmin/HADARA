# T-0807 Qualify external SQLite workflows and release candidate

## Identity

| Field | Value |
|---|---|
| ID | T-0807 |
| Title | Qualify external SQLite workflows and release candidate |
| Status | Done |
| Created | 2026-11-28T16:43Z |
| Updated | 2026-11-28T19:03Z |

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
| 3 | Perform real external work, resume/recovery, and matched read/file/context/manual-cost measurements. | Done |
| 4 | Run source, retained package, clean checkout, platform and preservation gates on identified inputs; document limits and candidate publication disposition. | Done |
| 5 | Finalize evidence and close-source prose for guarded close; prepare the authorized PR/merge delivery as post-close continuation. | Done |

## Acceptance

| ID | Criterion | State | Evidence | Reference |
|---|---|---|---|---|
| AC-1 | An installed candidate supports real work in isolated external project copies through authoring, executed validation, handoff, close, resume and restore without physical capsule Markdown; original checkouts receive no writes and their declared preservation checks match. | Met | ev:T-0807:4f59c8d08ccd4790a78a5e3a; ev:T-0807:6a80e4084c2c41c19af773db | docs/design/DB_CAPSULE_STORE.md |
| AC-2 | Exact retained-byte package smoke, terminal recycle and installed workflows exercise selected SQLite authority and retained file compatibility. A separate clean source copy builds, runs the source checks and inspects its built CLI. Public RC6 legacy acceptance remains bound to its own registry artifact. | Met | ev:T-0807:4f59c8d08ccd4790a78a5e3a; ev:T-0807:6a80e4084c2c41c19af773db | docs/RELEASE_READINESS.md |
| AC-3 | Status/list raw distributions for process-cold and same-process warm calls at fixed inventories, plus file churn/context/manual action observations, support only measured claims. Candidate distributions use 30 samples; the explicitly bounded 10k and migrated-history baseline pilots report no p95. | Met | ev:T-0807:4f59c8d08ccd4790a78a5e3a; ev:T-0807:6a80e4084c2c41c19af773db | docs/ROADMAP.md |
| AC-4 | Observed defects are repaired at owning boundaries without weakening evidence, authority, revision, recovery or privacy checks; full source, independent standard-schema and selected platform checks pass. | Met | ev:T-0807:f2d46977aa7043b08b19f061; ev:T-0807:4f59c8d08ccd4790a78a5e3a | docs/ARCHITECTURE.md |
| AC-5 | Prior capsule files and sealed S2 database bytes are unchanged. External originals retain the same HEAD, tracked Git status and changed-owner source SHA-256 with no original writes; untracked/private assets are outside that inventory. Candidate, source and public-package observations and unsupported platforms are explicit. | Met | ev:T-0807:073c02c5ef1e4d48b0e58460; ev:T-0807:4f59c8d08ccd4790a78a5e3a | docs/SECURITY_MODEL.md |

## Validation

The final source differs from the frozen candidate only in two contract documents
and their existing documentation assertion. All original constituent gates remain
mandatory inside the aggregate below; their exact execution IDs and original
source manifests are preserved in `QUALIFICATION.md`. The aggregate verifies their
original observations and complete artifact/source equivalence. It does not claim
that the benchmarks or external workflows were executed again under the new
source manifest.

| Check | Gate | Status | Detail | Evidence |
|---|---|---|---|---|
| S7 source and contract validation | Yes | Passed | Actual rerun after the documentation correction: build/type checks, 1651 product/contract/harness and 189 maintainer tests, 1840 total. | ev:T-0807:f2d46977aa7043b08b19f061 |
| S7 final qualification and measurement verification | Yes | Passed | All 14 groups passed: frozen source/focused/package/clean-checkout/platform/external/schema/release/public-RC6 gates, 744 read samples and four primary scenarios, full baseline/candidate installation binding, current source/preservation runs, exact three-file non-runtime delta, unchanged release inputs and byte-identical clean rebuild. | ev:T-0807:4f59c8d08ccd4790a78a5e3a; ev:T-0807:6a80e4084c2c41c19af773db |
| S7 preservation | Yes | Passed | Actual current-source rerun: 6827 prior capsule files across 804 capsules, sealed 46690304-byte S2 database and file authority preserved. External original preservation remains separately bound to each actual workflow observation. | ev:T-0807:073c02c5ef1e4d48b0e58460 |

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
| External work | Final retained candidate passed 76 actual CLI calls in two isolated external copies, including actual failing/passing regression, explicit acceptance, restart, independent restore and reclose. Each has zero physical capsule Markdown, zero tracked Markdown churn after Init, and zero manual machine-owned metadata edits. Original project checkouts remain inputs only. |
| Measurements | Reproducible installed CLI harnesses retain raw process-cold/warm observations, errors, exact fixture identities, context bytes and authored/manual work. A 10,000-alias synthetic fixture includes explicitly selected T-0000; ordinary automatic allocation remains 9,999. |
| Release candidate | Retain 0.6.0-alpha.1 from source 13d403c903bed2503194a47e36d8806d3a12795b. Local and CI tarballs match exactly; all 352 installed files match on Linux and Windows. A later three-file documentation/assertion correction at 21f9d0cd57e0f41e01882ba65d32deabf87f41d0 passed a fresh 1840-test source gate and clean artifact rebuild with identical tarball bytes. Original measurement subjects remain unchanged. Strict release gate and both dry-run plans pass; publication remains separately gated. |
| Privacy correction | Before staging, the owner preserved exact private preimages, corrected only the unpublished artifact binding, retained the original outcome and other ledger rows, appended an explicit audit and verified idempotent replay. Public evidence anonymizes the private case. No prior committed capsule is eligible. |

## Risks / Follow-ups

| ID | Type | Summary | State | Link |
|---|---|---|---|---|
| RF-1 | Risk | New candidate bytes remain unpublished. Strict readiness and dry-run plans passed, but publication needs an explicit external-action decision and actual registry verification; release credentials are absent in this environment. | Mitigated | ev:T-0807:d475092218da40e99eb2eb55; docs/RELEASE_READINESS.md |
| RF-2 | Risk | Only native Node 22.23.5 Linux and Windows workflows were qualified. WSL, macOS, removable-device durability and network live stores must not inherit those observations; Windows directory fsync and POSIX-only interruption exclusions remain explicit. | Mitigated | ev:T-0807:e8ca923688ae44e5b95e68a5; docs/design/DB_CAPSULE_STORE.md |
| RF-3 | Risk | Shared-host scheduling and uncontrolled OS cache limit generalization. Preserve 744 raw read samples, 40 excluded warmups, explicit n3 baseline pilots without p95 and four single scripted workflows. No universal latency, backend-equivalent journey or human-acceptance claim is made. | Mitigated | QUALIFICATION.md; docs/ROADMAP.md |
| RF-4 | Risk | The owner completed privacy correction before staging. It preserved exact private ledger/artifact/projection preimages, the original event/time/outcome and 23 other ledger rows, added one explicit audit, removed the public payload, and verified replay without a second audit. | Mitigated | ev:T-0807:8490aafec8144cbca21323e5; ev:T-0807:f9e9806252234bbdb6f5f567 |
| RF-5 | Risk | A maintainer test was initially invoked under the product-only Vitest config and reported no test files; the proper maintainer config passed 23 checks. This was a runner-selection failure, not a product pass. | Mitigated | ev:T-0807:83651deb7b85408ab8533dd5, ev:T-0807:5769ecc7a769479cb2199338 |
| RF-6 | Follow-up | The real 804-capsule/4443-evidence migrated history retains a substantial read cost. Candidate fresh-process full status p50/p95 is 17.267/20.688 seconds; list is 17.344/18.846 seconds, with 30 samples per workload/mode. Native synthetic scale gains do not establish imported-history speedup. Preserve this measured limit for a separate owner-level optimization before broad large-history promotion. | Deferred | ev:T-0807:4146a88ae51045599cecab26; docs/DEVELOPMENT_SLICES.md |

## Close Summary

Qualified installed SQLite work and recovery in two external copies; retained exact 0.6.0-alpha.1 candidate bytes; passed 1840 source tests, native Linux/Windows qualification, 285 standard-schema checks and 744 read samples. Verified final documentation-only source transition and preserved prior capsules/S2. Imported-history latency remains an explicit follow-up; candidate publication remains separate.

## History

| Date | State | Note |
|---|---|---|
| 2026-11-28 | Draft | Initial task scaffold. |
| 2026-11-28 | In Progress | User selected the next slice after S6 merge. Began S7 under an isolated branch with read-only package, external-workflow and measurement discovery. |
| 2026-11-28 | In Progress | Completed public RC6 registry-bound consumer qualification and working-source installed preflights; retained final source, platform and measurement gates remain pending. Recorded observed failures instead of replacing their evidence. |
| 2026-11-28 | In Progress | The zero-write privacy preview refused incomplete local Git history. Fetched complete history, reviewed the exact correction plan, executed through the owner and verified private preservation, public removal and idempotent replay before staging. Sanitized baseline observation: ev:T-0807:bb5d681091034aef92844bf0. |
| 2026-11-29 | In Progress | Source gates passed 1840 tests. Retained candidate and CI tarballs match byte-for-byte; native Linux/Windows installed workflow, recycle and smoke gates passed. Final external workflows, independent schemas, preservation and release dry-runs passed. Sequential measurements are running on frozen inputs. |
| 2026-11-29 | In Progress | The first close preview made no writes and refused the unresolved runner-selection failure because RF-5 combined two links with an unrecognized delimiter. Corrected only the risk-link format; the original failed command remains failed and the separately executed correct configuration remains explicit. |
| 2026-11-29 | Done | Completed all acceptance and final current-source gates. Preserved original frozen executions, 744 read observations and four primary workflows; verified full installed identities and byte-identical clean rebuild after the three-file documentation/assertion correction. Finished close-source handoff for guarded close; authorized PR/merge delivery remains post-close continuation. |
