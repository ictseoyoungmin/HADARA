# T-0808 Accelerate imported history reads and qualify the SQLite prerelease

## Identity

| Field | Value |
|---|---|
| ID | T-0808 |
| Title | Accelerate imported history reads and qualify the SQLite prerelease |
| Status | Done |
| Created | 2026-11-28T19:22Z |
| Updated | 2026-11-28T20:22Z |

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
| 3 | Measure unchanged read results on the same fixtures, run full source/native gates and retain a fresh byte-bound prerelease. | Done |
| 4 | Finish qualification, release notes, preservation evidence and close-time delivery/publication handoff. | Done |

## Acceptance

| ID | Criterion | State | Evidence | Reference |
|---|---|---|---|---|
| AC-1 | Actual CPU profiles identify the imported-history bottleneck; owner-level changes preserve exact status/list results and meet a same-host p95 budget of 8 seconds for each cold/warm full-status/list group on the retained 804-capsule/4443-evidence fixture, with 30 candidate samples per group. This is a measured fixture budget, not a universal latency guarantee. | Met | ev:T-0808:8fc978007372428a9b971842; ev:T-0808:b877c10ac7274a5681bf028d; ev:T-0808:b4af2186f8c642e8a2cdea72 | QUALIFICATION.md |
| AC-2 | Full-corpus raw/projection integrity, off-page corruption, selected authority, transaction consistency, revision/proof currentness and store generation protections remain enforced. | Met | ev:T-0808:4eba1a867b464de99e378297; ev:T-0808:6dccd42a006345cfba0bc033; ev:T-0808:d2d31619a738492daeeda26a | docs/SECURITY_MODEL.md |
| AC-3 | Full source and selected native Linux/Windows checks pass on identified inputs; retained package smoke, lifecycle recycle and separate clean-checkout checks qualify the exact candidate. | Met | ev:T-0808:d2d31619a738492daeeda26a; ev:T-0808:86815a40b7ad4036ab9b4bc0; ev:T-0808:17fe6a4e74c04591a4dbb64c; ev:T-0808:8d805c5ac2204bf79ff9ff00; ev:T-0808:5ed787fec13a4b569c41fe23 | QUALIFICATION.md |
| AC-4 | Prior capsule files, historical evidence, sealed S2 and measurement inputs remain preserved; new qualification and release limits are documented, and publication can use the exact retained bytes after merge. | Met | ev:T-0808:2f851592afa94f0c831690ba; ev:T-0808:b4af2186f8c642e8a2cdea72; ev:T-0808:becccbf59b594d199adcd490; ev:T-0808:020cd17fd0c247d398ea704d | QUALIFICATION.md; docs/RELEASE_READINESS.md |

## Validation

| Check | Gate | Status | Detail | Evidence |
|---|---|---|---|---|
| Imported history integrity | Yes | Passed | All 11 targeted regressions pass on final source; complete current transaction/history checks retain off-page and generation protections. | ev:T-0808:4eba1a867b464de99e378297 |
| Project history diagnostics | Yes | Passed | All 10 doctor, authority, cleanup and committed-error cases pass on final source. | ev:T-0808:6dccd42a006345cfba0bc033 |
| Read performance qualification | Yes | Passed | All 120 installed samples pass; four p95 values 5943.414, 4947.463, 5349.291 and 4520.319 ms meet the 8000 ms budget. Actual retained verification binds every full output, canonical execution, whole package, frozen source and post-measurement fixture preservation. | ev:T-0808:b877c10ac7274a5681bf028d; ev:T-0808:b4af2186f8c642e8a2cdea72 |
| Full source checks | Yes | Passed | Final source clean-checkout executes npm ci, build, npm run check, built doctor/status and cleanup; the 1892-case source suite includes 1672 product/contract/harness and 220 maintainer cases. | ev:T-0808:d2d31619a738492daeeda26a; ev:T-0808:5b4bdbb0cc5c40c2b578b96f |
| Release qualification | Yes | Passed | Exact retained artifact, installed package smoke, terminal recycle, all 18 strict checks and both non-mutating dry-runs pass on matching release inputs. Actual publication belongs to the authorized release continuation. | ev:T-0808:17fe6a4e74c04591a4dbb64c; ev:T-0808:8d805c5ac2204bf79ff9ff00; ev:T-0808:5ed787fec13a4b569c41fe23; ev:T-0808:b2eac080d803432592bb9568; ev:T-0808:becccbf59b594d199adcd490; ev:T-0808:020cd17fd0c247d398ea704d |
| Native platform qualification | Yes | Passed | All 12 selected jobs and complete Linux/Windows installed bytes pass. Exact reconstructed Windows helper checkout hash resolves the prior verifier assumption while preserving separate artifact build-source checks. | ev:T-0808:86815a40b7ad4036ab9b4bc0; ev:T-0808:88138a2e76ea4852bdf9bbd3 |
| Repository preservation | Yes | Passed | All 6877 prior files across 805 capsules, sealed S2 bytes and original/preserved complete 14415-file fixtures match after measurement; WAL/SHM and Git files included, legacy authority retained. | ev:T-0808:2f851592afa94f0c831690ba; ev:T-0808:b9a3ae17cbc2451eaf6281bc |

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
| Integrity repair | Eleven targeted tests first reproduced nine failures: held readers/writers missed subsequent off-page raw/projection corruption or changed generation. The same command passes all eleven and explicitly resolves the recorded failure ev:T-0808:e0fe29b14b234aeabd0c3ee7 with ev:T-0808:a107fcaca8124446afa1f0fc. Final source rerun ev:T-0808:4eba1a867b464de99e378297 also passes. |
| Diagnostic ownership | Ten additional regressions first failed at doctor, authority inspection, cleanup plan/execute and committed-error reporting; explicit full validation at those owners passes the same checks and resolves both recorded red attempts with ev:T-0808:a7ed6387f8aa4a7599329038. |
| Profile provenance | ev:T-0808:8fc978007372428a9b971842 binds the reduced standalone CPU/call-count observations and exact retained alpha.1 output/fixture identity. The n=2 exploratory timings are not p95 estimates or final alpha.2 qualification. |
| Working-source probe | After removing repeated checked-JSON encoding, exploratory status observations were 5452.734/4633.173 ms and list 4713.617/4737.349 ms. These remain exploratory; the separately frozen installed-artifact measurement now records all 120 samples, exact output parity and final p95 budgets. |
| Final performance | On the same retained fixture/host, full-status cold/warm p95 is 5943.414/4947.463 ms and list cold/warm p95 is 5349.291/4520.319 ms, versus retained S7 alpha.1 20688.101/17742.870 and 18846.245/19683.674 ms. All four n=30 groups pass the declared budget. No baseline rerun or universal latency claim is made. |
| Publication route | Current local npm/GitHub operator credentials are absent. The authorized release will use an explicit committed request and normal Actions credentials, binding the successful main qualification run and exact retained files. Authentication failure must remain a blocked npm result; a GitHub draft alone cannot establish publication. |
| Release implementation review | The runner's 31 focused cases pass. The two preserved red cases cover uncertain publication outcome after process completion and a coerced null approver; actual repaired execution explicitly resolves them. Hosted workflow parsing also found an unsupported job-level runner context; the correction moves runtime paths into a step and retains the original failed run. |
| Frozen candidate | Final source 0d497a3ff4e1bb3cfc3a66aaa678b13e7ed50523; tarball SHA256 131e5ef7c20bae6a9d2bc6ffb6cdfefb59a759dd013e538ecb45cb3d39c9c43f, 663838 bytes; 352 installed files match. The final source, original alpha.1 observations and subsequent publication keep separate identities. |

## Risks / Follow-ups

| ID | Type | Summary | State | Link |
|---|---|---|---|---|
| RF-1 | Risk | Optimizations must not reuse validation after a DB or authority change or skip hidden history. Final 21 targeted cases, the 1892-case suite and native gates pass while each actual transaction retains complete integrity checks. | Mitigated | ev:T-0808:4eba1a867b464de99e378297; ev:T-0808:6dccd42a006345cfba0bc033; ev:T-0808:d2d31619a738492daeeda26a |
| RF-2 | Risk | Shared-host CPU profiles and latency samples do not imply universal performance or OS cache eviction. Full raw samples, reused-baseline provenance and the selected native platform limits remain explicit. | Mitigated | QUALIFICATION.md; docs/ROADMAP.md |
| RF-3 | Follow-up | User authorized release. A separate publication capsule must bind the successful main qualification and exact bytes, observe actual npm/GitHub authentication and verify a newly downloaded public consumer. Local credentials are absent; no publication result is invented. | Deferred | docs/RELEASE_READINESS.md; HANDOFF.md |

## Close Summary

Accelerated imported-history reads while retaining complete transaction integrity and exact output. Qualified alpha.2 with 120 measured samples meeting all four p95 budgets, 1892 passing source checks, native Linux/Windows identity and lifecycle checks, exact package smoke/recycle, and complete prior-data preservation. Retained authorized PR/main and publication continuation with explicit source/artifact boundaries.

## History

| Date | State | Note |
|---|---|---|
| 2026-11-28 | Draft | Initial task scaffold. |
| 2026-11-29 | In Progress | User authorized the next performance work and release. Created a separate branch/capsule; profiling, integrity review and publication-path inspection proceed independently. Node 22.23.5 is the retained supported runtime; Docker is unavailable. |
| 2026-11-29 | In Progress | Preserved 6877 prior capsule files across 805 capsules and the sealed S2 baseline. Recorded the initial integrity regression failure, then the same eleven tests passed after adding complete per-transaction checks. Working-source latency and exact output parity are being measured before the final artifact freeze. |
| 2026-11-29 | Done | Finished owner changes, all final qualification gates, 120 installed measurements, raw-output parity and post-measurement preservation. Preserved and resolved actual failures; completed exact alpha.2 artifact identity, operational documentation and authorized delivery/publication handoff. |
