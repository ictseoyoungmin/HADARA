# T-0808 Accelerate imported history reads and qualify the SQLite prerelease

## Identity

| Field | Value |
|---|---|
| ID | T-0808 |
| Title | Accelerate imported history reads and qualify the SQLite prerelease |
| Status | Draft |
| Created | 2026-11-28T19:22Z |
| Updated | 2026-11-28T19:22Z |

> Command-owned identity: do not hand-edit `ID`, `Title`, `Status`, `Created`, or `Updated`; use `task create` and `task close`.

Schema hint: use `hadara schema --json` or `hadara schema --domain <domain-id> --json` for controlled values before replacing scaffold tokens.

## Goal

| Goal | Notes |
|---|---|
| Reduce the measured cost of migrated-history status/list while preserving complete integrity checks, and qualify an exact new SQLite prerelease artifact. | User explicitly authorized the next development and release. Implement, qualify and merge this capsule, then perform the authorized publication and public consumer verification in a separate release capsule so immutable source qualification and publication evidence remain distinct. |

## Scope

| Boundary | Items |
|---|---|
| In | Profile the retained S7 804-capsule/4443-evidence history; repair measured storage/read ownership costs; enforce snapshot, authority, off-page integrity and currentness invariants; matched cold/warm measurement; full source and native platform gates; exact artifact/install qualification; preserve previous capsules and sealed S2; prepare release notes, an explicit byte-bound Actions publication request route and the authorized publication handoff. |
| Out | Migrating this development repository; changing old capsule evidence; broad schema migration or new caching authority; weakening complete integrity checks; stable-channel promotion or claims for unqualified operating systems/filesystems. |

## Plan

| Step | Action | Status |
|---|---|---|
| 1 | Freeze source/fixture identities and profile actual migrated status/list; inspect the authenticated publication path. | Done |
| 2 | Repair measured costs in the owning storage/read modules and add invariant-focused regressions. | Done |
| 3 | Measure unchanged read results on the same fixtures, run full source/native gates and retain a fresh byte-bound prerelease. | Pending |
| 4 | Finish qualification, release notes and preservation evidence; close, PR and merge; continue the separately authorized publication. | Pending |

## Acceptance

| ID | Criterion | State | Evidence | Reference |
|---|---|---|---|---|
| AC-1 | Actual CPU profiles identify the imported-history bottleneck; owner-level changes preserve exact status/list results and meet a same-host p95 budget of 8 seconds for each cold/warm full-status/list group on the retained 804-capsule/4443-evidence fixture, with 30 candidate samples per group. This is a measured fixture budget, not a universal latency guarantee. | Pending | Not yet executed. | docs/DEVELOPMENT_SLICES.md |
| AC-2 | Full-corpus raw/projection integrity, off-page corruption, selected authority, transaction consistency, revision/proof currentness and store generation protections remain enforced. | Pending | Not yet executed. | docs/SECURITY_MODEL.md |
| AC-3 | Full source and selected native Linux/Windows checks pass on identified inputs; retained package smoke, lifecycle recycle and separate clean-checkout checks qualify the exact candidate. | Pending | Not yet executed. | docs/RELEASE_READINESS.md |
| AC-4 | Prior capsule files, historical evidence, sealed S2 and measurement inputs remain preserved; new qualification and release limits are documented, and publication can use the exact retained bytes after merge. | Pending | Not yet executed. | docs/ROADMAP.md |

## Validation

| Check | Gate | Status | Detail | Evidence |
|---|---|---|---|---|
| Imported history integrity | Yes | Not Run | Targeted real regressions for complete snapshot/history validation and selected read semantics. | Not yet executed. |
| Project history diagnostics | Yes | Not Run | Doctor, public authority, cleanup and committed-error reporting retain full content-integrity semantics. | Not yet executed. |
| Read performance qualification | Yes | Not Run | Actual installed cold/warm full status/list, exact fixture and package identity, raw samples and output equivalence. | Not yet executed. |
| Full source checks | Yes | Not Run | Build, tool type checks, product/contract/harness and maintainer suites. | Not yet executed. |
| Release qualification | Yes | Not Run | Retained artifact, installed package smoke/recycle, clean-checkout checks and strict readiness on matching source. | Not yet executed. |
| Native platform qualification | Yes | Not Run | Current candidate Linux/Windows workflows and cross-platform storage gates. | Not yet executed. |
| Repository preservation | Yes | Not Run | Exact prior capsule inventory, sealed S2 bytes and original measurement fixture identities. | Not yet executed. |

## Inputs / Constraints

| Source | Role | State | Notes |
|---|---|---|---|
| docs/DEVELOPMENT_SLICES.md | implementation-source | active | Selected imported-history follow-up after S7. |
| docs/design/DB_CAPSULE_STORE.md | design | active | Snapshot, integrity, evidence, recovery and measured cost contract. |
| docs/ARCHITECTURE.md | reference | active | Shared owner boundaries and selected DB authority. |
| docs/SECURITY_MODEL.md | constraint | active | Full history/currentness checks, durable state and publication credentials. |
| docs/RELEASE_READINESS.md | reference | active | Exact retained artifact and authorized publication process. |
| docs/ROADMAP.md | constraint | active | Prerelease channel and support boundaries. |
| docs/TASK_WORKFLOW_COMMANDS.md | constraint | active | Real evidence, explicit acceptance and guarded close. |
| tasks/T-0807-qualify-external-sqlite-workflows-and-release-candidate/QUALIFICATION.md | reference | active | Frozen baseline observations and retained artifact/fixture subjects. |

## Changes

| Area | Summary |
|---|---|
| Discovery | Current main 53fa310cd7ef9e8f886f20fb0b01414020b4f8d9 is clean; the selected source is 0.6.0-alpha.1 and remains distinct from public RC6. |
| Measured ownership | Standalone CPU profiles show four full-history validations and eight input/digest passes per ordinary read; historical Board construction materializes 100 full capsules. New owner code removes repeated encoding and separates identity routing from actual content validation. |
| Integrity repair | Eleven targeted tests first reproduced nine failures: held readers/writers missed subsequent off-page raw/projection corruption or changed generation. The same command now passes all eleven and explicitly resolves the recorded failure ev:T-0808:e0fe29b14b234aeabd0c3ee7 with ev:T-0808:a107fcaca8124446afa1f0fc. Final source rerun remains required. |
| Diagnostic ownership | Ten additional regressions first failed at doctor, authority inspection, cleanup plan/execute and committed-error reporting; explicit full validation at those owners passes the same checks and resolves both recorded red attempts with ev:T-0808:a7ed6387f8aa4a7599329038. |
| Profile provenance | ev:T-0808:8fc978007372428a9b971842 binds the reduced standalone CPU/call-count observations and exact retained alpha.1 output/fixture identity. The n=2 exploratory timings are not p95 estimates or final alpha.2 qualification. |
| Working-source probe | After removing repeated checked-JSON encoding, fresh status observations were 5452.734/4633.173 ms and list 4713.617/4737.349 ms. All full JSON bytes match alpha.1; final frozen installed-artifact measurement is still pending. |
| Publication route | Current local npm/GitHub operator credentials are absent. The authorized release will use an explicit committed request and normal Actions credentials, binding the successful main qualification run and exact retained files. Authentication failure must remain a blocked npm result; a GitHub draft alone cannot establish publication. |

## Risks / Follow-ups

| ID | Type | Summary | State | Link |
|---|---|---|---|---|
| RF-1 | Risk | Optimizations may accidentally reuse validation after a DB or authority change, or stop checking hidden history. | Open | docs/SECURITY_MODEL.md |
| RF-2 | Risk | Shared-host CPU profiles and latency samples do not imply universal performance or OS cache eviction. | Open | docs/ROADMAP.md |
| RF-3 | Follow-up | User authorized release; npm and GitHub authentication must be verified without exposing secrets, and publication must retain exact candidate identity. | Open | docs/RELEASE_READINESS.md |

## Close Summary


## History

| Date | State | Note |
|---|---|---|
| 2026-11-28 | Draft | Initial task scaffold. |
| 2026-11-29 | In Progress | User authorized the next performance work and release. Created a separate branch/capsule; profiling, integrity review and publication-path inspection proceed independently. Node 22.23.5 is the retained supported runtime; Docker is unavailable. |
| 2026-11-29 | In Progress | Preserved 6877 prior capsule files across 805 capsules and the sealed S2 baseline. Recorded the initial integrity regression failure, then the same eleven tests passed after adding complete per-transaction checks. Working-source latency and exact output parity are being measured before the final artifact freeze. |
