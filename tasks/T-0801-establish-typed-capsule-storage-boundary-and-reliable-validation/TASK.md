# T-0801 Establish typed capsule storage boundary and reliable validation attempts

## Identity

| Field | Value |
|---|---|
| ID | T-0801 |
| Title | Establish typed capsule storage boundary and reliable validation attempts |
| Status | Done |
| Created | 2026-11-28T11:00Z |
| Updated | 2026-11-28T11:23Z |

> Command-owned identity: do not hand-edit `ID`, `Title`, `Status`, `Created`, or `Updated`; use `task create` and `task close`.

## Goal

| Goal | Notes |
|---|---|
| Establish the S1 typed capsule/storage boundary and correct the concrete execution-history and task-routing failures found during S0. | Preserve the current file backend and legacy public reports while making validation subjects, authority, ownership and future DB capabilities explicit. |

## Scope

| Boundary | Items |
|---|---|
| In | Incorporate S0 use findings into the accepted design; introduce a used typed domain/legacy adapter; preserve existing read/guarded mutation semantics; distinguish new validation attempts and request replay; persist honest execution provenance and source applicability; fix task-scoped document routing; validate and deliver through PR/merge. |
| Out | SQLite activation/import/cutover; rewriting historical capsule/evidence bytes; automatic external delivery orchestration; provider/controller/dashboard expansion; package publication or stable promotion. |

## Plan

| Step | Action | Status |
|---|---|---|
| 1 | Merge verified S0 and freeze bounded S1 contracts with known-defect exceptions. | Done |
| 2 | Implement distinct validation attempts, durable provenance and honest source-currentness behavior. | Done |
| 3 | Implement task-applicable routing and the used typed capsule/legacy storage boundary. | Done |
| 4 | Integrate and review compatibility, security and real command behavior; run focused and full checks. | Done |
| 5 | Finish evidence and human-owned documentation and prepare the authorized guarded-close and PR/merge handoff. | Done |

## Acceptance

| ID | Criterion | State | Evidence | Reference |
|---|---|---|---|---|
| AC-1 | The design specifies check/attempt/request identity, validation subjects, authored/derived data, proof/delivery/availability separation, task applicability and bounded S1 capabilities. | Met | ev:T-0801:493200947498493c9dae8731; ev:T-0801:589628edc52c4c2b98308c75 | docs/design/DB_CAPSULE_STORE.md |
| AC-2 | Two real executions remain two attempts; repeat-result sequences preserve new failures/resolutions; recording retries cannot silently replace a different payload or provenance. | Met | ev:T-0801:493200947498493c9dae8731 | src/services/validation-run.ts; src/evidence/evidence.ts |
| AC-3 | New bound validation reports/evidence distinguish actual execution from assertions and state source applicability honestly; old unbound records retain their original meaning. | Met | ev:T-0801:493200947498493c9dae8731 | src/services/validation-run.ts; src/services/task-validation.ts |
| AC-4 | Task routing honors explicit applicability and reading policy, with accurate selection reasons and no read-time mutation or authority promotion. | Met | ev:T-0801:493200947498493c9dae8731 | src/services/docs-registry.ts |
| AC-5 | Existing read/mutation entrypoints use a typed legacy store boundary; domain types do not require a physical capsule directory and public compatibility remains tested. | Met | ev:T-0801:493200947498493c9dae8731; ev:T-0801:589628edc52c4c2b98308c75 | src/storage/; src/services/task-read-model.ts |
| AC-6 | Final source/contract checks and targeted lifecycle scenarios pass, existing capsule/evidence bytes remain unchanged, and runtime support limits are explicit. | Met | ev:T-0801:493200947498493c9dae8731; ev:T-0801:62c8f37f8b6747be817476b2; ev:T-0801:8ec0154709b7429e997f64c7 | docs/DEVELOPMENT_SLICES.md; docs/design/DB_CAPSULE_STORE.md |

## Validation

| Check | Gate | Status | Detail | Evidence |
|---|---|---|---|---|
| Validation attempt and subject regressions | Yes | Passed | Final full gate includes repeated outcomes, resolution, strict replay/conflicts, privacy, source changes and guarded close regressions. | ev:T-0801:493200947498493c9dae8731 |
| Task-scoped routing | Yes | Passed | Final full gate includes explicit linking, unrelated active specs, historical authority and zero-write reads; focused routing/session checks also passed 41 cases. | ev:T-0801:493200947498493c9dae8731 |
| Storage boundary and compatibility | Yes | Passed | Typed acceptance policy, legacy/Init v1 reads, mixed evidence/private filtering, content digests and existing guarded mutations pass through the used seam. | ev:T-0801:493200947498493c9dae8731 |
| Source and contracts | Yes | Passed | exit 0 in 45040ms | ev:T-0801:493200947498493c9dae8731 |
| Preservation and delivery preparation | Yes | Passed | 6741 baseline tracked task files and protected inputs unchanged; prior two close previews remain closed-valid with zero writes; SQLite API probe passed within its declared Linux-only scope. | ev:T-0801:62c8f37f8b6747be817476b2; ev:T-0801:8ec0154709b7429e997f64c7 |

## Inputs / Constraints

| Source | Role | State | Notes |
|---|---|---|---|
| User instruction, 2026-11-28 | constraint | active | Reflect the review in the design, proceed with implementation, and work through PR/merge. |
| docs/design/DB_CAPSULE_STORE.md; docs/DEVELOPMENT_SLICES.md | design | active | S1 retains legacy authority while defining the DB-ready domain and adapters. |
| docs/ARCHITECTURE.md; docs/DECISIONS.md; docs/SECURITY_MODEL.md | reference | active | Preserve ownership, permissions, guarded close and private-store boundaries. |
| T-0799; T-0800 | background | active | S0 demonstrated attempt dedupe, final-source verification gaps and task-routing overreach; keep original records unchanged. |
| Pre-S1 main b0f347fa8594c2585499498a101ac39ecf35bae4 | background | active | Merged S0 baseline for compatibility and preservation comparisons. |

## Changes

| Area | Summary |
|---|---|
| S1 contracts | Authored/derived ownership; check/attempt/recording identity; bounded source subjects; proof/currentness/availability/delivery separation; task applicability; exact legacy capabilities and later DB gates. |
| Implementation | Used synchronous legacy reader/writer boundary with shared typed acceptance policy, distinct attempts and strict result recording, bounded source-currentness gates, and exact task source-link routing. Existing public reports and guarded mutation owners are preserved. |
| Runtime observation | Linux x64 Node 22.23.5 / SQLite 3.54.1 API probe passed prepared statements, FK rejection, read-only mode, backup and snapshot integrity; platform/concurrency/crash qualification remains deferred. |

## Risks / Follow-ups

| ID | Type | Summary | State | Link |
|---|---|---|---|---|
| RF-1 | Risk | Legacy files do not offer DB atomicity or retroactive exact-source proof guarantees. | Mitigated | Keep legacy capabilities and unknown provenance explicit. |
| RF-2 | Follow-up | SQLite schema/import, transactional DB writes, export/edit and recovery remain later stages. | Open | docs/DEVELOPMENT_SLICES.md |
| RF-3 | Follow-up | Public RC6 installed-package verification remains separate from the S1 source branch. | Open | docs/development/BASELINE.md |
| RF-4 | Risk | Source fingerprints exclude ignored dependencies, environment/external state and declared workflow outputs; before/after equality is not hermetic execution or a filesystem lock. | Mitigated | docs/design/DB_CAPSULE_STORE.md, section 5.2 |
| RF-5 | Follow-up | Authorized PR/merge delivery follows the implementation close; CI/head/merge observations belong to the PR and must not rewrite the closed proof basis. | Open | HANDOFF.md, Post-Close Continuation |

## Close Summary

Established the typed legacy capsule boundary and reliable, source-applicable validation without activating SQLite or rewriting historical evidence.

## History

| Date | State | Note |
|---|---|---|
| 2026-11-28 | Draft | Created after merging S0 PR #4 at b0f347f. |
| 2026-11-28 | In Progress | User authorized incorporating the design review and proceeding through implementation, PR and merge. |
| 2026-11-28 | In Progress | Explicit task routing reproduced the old failures and passed 41 focused tests; runtime API probe passed; storage and validation changes are under integration review. |
| 2026-11-28 | In Progress | Initial validation integration reported 151/153 passed; failure evidence ev:T-0801:fbf034b1d57e4987a65144ed is preserved and explicitly resolved by the final executed source gate. |
| 2026-11-28 | Done | Source build, tools typecheck, 1108 product/contract tests and 145 maintainer tests passed with one stable 689-file input digest; preservation, scoped runtime review and independent boundary review are complete. Implementation close precedes the already-authorized PR/merge delivery. |
