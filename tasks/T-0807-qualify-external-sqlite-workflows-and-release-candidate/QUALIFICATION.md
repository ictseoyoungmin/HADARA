# S7 qualification record

This record describes the selected `0.6.0-alpha.1` candidate, actual external
development work, measured operating cost and the limits of the resulting claims.
T-0807's canonical evidence and guarded close own completion. Git delivery and
later publication are separate operations.

## Qualified inputs

| Subject | Exact identity |
|---|---|
| S6 comparison source | `daf144a69692235e5f422d1b39af2751f9307b16` |
| S6 comparison artifact | Source-built `hadara-0.5.0-rc.6.tgz`, 652,727 bytes; `sha256:71e647f7a32bd02312dbdac3d193d21f84d95e8928380f905df748338fdae922` |
| Candidate source | `13d403c903bed2503194a47e36d8806d3a12795b` |
| Candidate source tree | `758d7ba519851451bc22a4d2238b77e1495153b8` |
| Later documentation correction | `21f9d0cd57e0f41e01882ba65d32deabf87f41d0`; two contract documents and their existing documentation assertion only |
| Retained candidate | `hadara-0.6.0-alpha.1.tgz`, 662,676 bytes |
| Candidate SHA-256 | `e2fad397f82e8bedf06b6407689cd56a443043c6731d06ff3321fcbac4a33055` |
| Complete installed content | 352 files; `sha256:5c068b6b64186bfdcc7c1a756e7dc5fba1a653861e4a0b1c966845510629a7ac` |
| Local runtime | Node 22.23.5, npm 11.19.1, Linux x64; Python 3.12.14 for external checks/schema verification |
| Selected native CI runtime | Node 22.23.5 on Linux and Windows; artifact producer pins npm 11.19.1 |

The original qualification/measurement wrappers use `hadara.validation.git-inputs.v1`:
`sha256:a9350e7226af52e5b3c7e1c2b0e17ef233a936d8e545c484ccf768d5c13a560a`
with 828 files. The original candidate, preservation and platform observations use
`hadara.validation.git-inputs.v2`:
`sha256:dec86714b9f8a37bc2de318ed7ca9654b6d883fd66e6a68e1f4ef599e98d31bf`
with 828 files. These are different policy identifiers, not interchangeable hash
values. Final evidence and the allowed operational documents are outside those
source scopes. The release-input hash is separately
`sha256:e3a6f975d985b912a1fb6b8c23b54c0847da9d31c42141b986d9bf544f56f8c2`.

The earlier full-source wrapper records the then-current base HEAD because its
source changes had not yet been committed. Its before/after worktree input
manifest, rather than that informational HEAD label, identifies the executed
inputs. Final verification compares that manifest with the frozen candidate
source under the same v1 policy and separately verifies the v2 candidate subject.

Final review found an existing documentation mismatch: explicit selected file
status returns `hadara.task.status.v2` with fast evaluation in both the measured
S6 baseline and candidate, while the contract incorrectly described `summary.v1`. The correction updates only
`docs/CLI_JSON_CONTRACT.md`, `docs/TASK_WORKFLOW_COMMANDS.md` and the corresponding
existing assertion in `tests/unit/task-workflow-docs.test.ts`. Runtime code,
schemas, measurement harnesses and release inputs are unchanged. The remaining
825 scoped input files retain identical paths, executable modes and bytes.

That correction deliberately changes the validation source manifests. The final
v1 hash is
`sha256:d8422d548a672bfbef266d62bc321d8fc5d5f4e12f7ee9d6eb79c091261674dd`;
the final v2 hash is
`sha256:f6dc0bfc59ce3f9dc7b14db577aeb8bd84a83e6a8522077060db44f0f4cfe9be`.
Both still contain 828 files. An actual full source rerun passed all 1,840 tests
under the final v1 subject (`ev:T-0807:f2d46977aa7043b08b19f061`), and fresh
preservation passed (`ev:T-0807:073c02c5ef1e4d48b0e58460`). A separate clean source
rebuild through the artifact owner (`ev:T-0807:bf4192043bce43e5b99ceca8`) produced
the same complete 662,676-byte tarball. The release-input hash remains unchanged.

The original executions below remain frozen supporting observations with their
original source hashes. The final aggregate requires all of them, verifies the
three-file correction, rebuilt/retained archive equality and all 352 installed
files, and binds that verification to the current source. It does not rerun the
benchmarks or relabel old observations as executions against the new manifest.

The PR matrix produced its candidate from GitHub's test merge
`e3f3a748f527d78fa34f01dc93fb66308c867bb6`; its parents identify the selected
source and S6 main. The downloaded CI tarball is byte-for-byte identical to the
local retained candidate. A source commit label alone was not used as proof of
installed identity: every installed file was compared with the selected archive.

The final actual aggregate execution is `ev:T-0807:4f59c8d08ccd4790a78a5e3a`; its complete
[report](artifacts/command-log/2026-11-28T19-00-22.233Z-final-verification.json)
is owner-bound as `ev:T-0807:6a80e4084c2c41c19af773db`. All 14 groups passed. The verifier
also binds every measurement report to the complete source-built S6 installation
(350 files; 347 under `dist`) or candidate installation (352 files; 349 under
`dist`). Their identical CLI entry hashes are not treated as package identity.
The first aggregate execution and its exact verifier bytes remain preserved.

## Functional and contract results

| Gate | Observed result | Canonical evidence |
|---|---|---|
| Final aggregate | All 14 groups passed, including full measurement-installation identity, original execution provenance, corrected-source equivalence and unchanged inputs. | `ev:T-0807:4f59c8d08ccd4790a78a5e3a`; full report `ev:T-0807:6a80e4084c2c41c19af773db` |
| Full source checks | Build, maintainer type checks, 1,651 product/contract/harness tests and 189 maintainer tests; 1,840 passed both before and after the documentation correction. | Original `ev:T-0807:d9b77626d0f9467c926c0f24`; final `ev:T-0807:f2d46977aa7043b08b19f061` |
| Focused release repair | 52 checks passed under the original frozen v1 source subject. | `ev:T-0807:492ff3a1cec94570bd45e9dd` |
| Focused read/doctor repair | 47 checks passed under the original frozen v1 source subject. | `ev:T-0807:0da805fa40804735b859bb7d` |
| External installed work | 76 actual CLI calls across two isolated external project copies, including independent restore and reclose. | `ev:T-0807:40b55f451e2a4af88d61b0d8`; full reduced report `ev:T-0807:809c6a682ad0448c9aecef52` |
| Retained package qualification | Exact artifact/install identity, package smoke, terminal recycle and separate clean source copy checks passed. | `ev:T-0807:25ece68547be42789d1108e7` |
| Native CI | Eight source-head workflow runs, 24 jobs and 92 selected executed qualification steps passed; Linux/Windows each ran the 53-call installed wrapper, actual recycle and package smoke. | `ev:T-0807:e8ca923688ae44e5b95e68a5` |
| Independent standard schemas | Python Draft 2020-12 validator: 254 actual values and 31 derived boundaries, all 285 checks passed; 26 expected-invalid cases were rejected. | `ev:T-0807:7bbaec934d1b4b9580a7b5cf`; full report `ev:T-0807:665a76c6961341a4b7701c6a` |
| Preservation | 6,827 prior files across 804 capsules and the 46,690,304-byte sealed S2 DB remain unchanged. | `ev:T-0807:57a1042fc2c749ad9dd9bb60`; full report `ev:T-0807:d887f659a8a34344902c147f` |
| Release preparation | All 18 strict checks passed; release dry-run matched the three typed artifact/smoke/clean-checkout records and exact tarball. | `ev:T-0807:756123b62b234e2786208cf4`; `ev:T-0807:e9460c4697d74bd2871a07f7` |
| Publication plan | Dry-run prerequisite checks passed with no mutation or supplied approval; missing npm/GitHub release credentials remain explicit warnings. | `ev:T-0807:d475092218da40e99eb2eb55` |

The clean-checkout gate copies identified source, installs its dependencies,
builds, runs `npm run check`, inspects the built doctor/status commands and cleans
up. It does not install the retained tarball. Package smoke, terminal recycle and
the installed wrappers provide that separate artifact acceptance.

The schema count describes sampled actual values and deliberate boundaries, not
285 CLI invocations or exhaustive coverage of every published schema. The first
independent verifier run exposed an incorrect negative-case schema target and a
missing actual compact-response sample. The verifier was corrected to validate
the real nested lifecycle under its own declared schema, and an actual read-only
compact status response was collected. The original failed record/report remain;
the exact check command was rerun and resolved it. Product schemas were unchanged.

## Actual external development

Both cases ran on Linux through the exact installed candidate, using independently
copied committed inputs. The private project is identified only as `private-1` in
public evidence; its source and private recipe are not published.

| Observation | Anonymous private case | Public RefAs case |
|---|---|---|
| Input selection | Complete committed source snapshot, 480 files | Explicit bounded committed selection, 15 files |
| Actual regression checks | 2 focused checks | 3 focused checks |
| Existing focused checks | 5 | 34 |
| CLI invocations | 38 | 38 |
| Authored draft applications | 3 | 3 |
| Explicit handoff writes | 2 | 2 |
| Definition-discovery reads/refusals | 2 | 2 |
| Physical capsule Markdown | 0 | 0 |
| Tracked Markdown churn after Init | 0 | 0 |
| Manual machine-owned metadata edits | 0 | 0 |
| Unexpected manual repairs | 0 | 0 |
| Planned independent recovery | 1 | 1 |
| Close / reopen / reclose revision | 5 / 6 / 9 | 5 / 6 / 9 |
| Retained proofs after reclose | 2, current final proof | 2, current final proof |

The public fixture comes from
[`ictseoyoungmin/refas`](https://github.com/ictseoyoungmin/refas), commit
`285413169bf8fd5aeb666061ff6a113ef364f6f3`. The bounded task rejects a JSON boolean
as an integer production revision counter. Its failing regression, one-line owner
fix and passing focused checks were performed only in the independent copy. This
does not claim execution of the complete original project's test suite.

Each case retains the actual failed check and later applicable passing evidence.
Successful validation does not author acceptance: the work explicitly supplies
acceptance and handoff data. Validation retry does not execute the command again.
An explicit closed backup restores the same snapshot into a new store generation;
old-generation retry is refused. Fresh validation after reopen produces a new
current close proof. Requested document export and deletion do not change the
stored close snapshot.

Original preservation means identical HEAD, tracked Git status and changed-owner
source SHA-256, with no writes to the originals. It does not claim an inventory of
all untracked or private assets. Zero machine-owned bookkeeping does not mean zero
authoring: the draft/handoff work above remains deliberate user-owned work.

## Measurements

Native scale, representative-history and primary-workflow measurements are
complete. The fixed definitions are:
fresh-process time includes startup and output; same-process calls still open,
validate and close the ordinary store connection. Neither mode clears the OS
page cache. Full status is used for matched timing; ordinary default status is
observed separately for context size. Percentiles use nearest rank over the
successful samples, and any failed sample fails its functional report.

All runs use the same Linux x64 host and Node 22.23.5 executable. The host reports
an Intel Xeon Platinum 8573C, nine available logical CPUs and 10,475,802,624 bytes
of memory. Scheduler load and OS cache are uncontrolled. The comparisons are
local observations, not universal latency guarantees or OS-cache-cold results.

### Native full reads

All values below are milliseconds. Each 1k group and each candidate 10k group has
30 recorded fresh-process samples and 30 same-process samples after three
excluded warmups. The S6 10k baseline is a bounded three-sample pilot with one
excluded warmup; its p95 is intentionally absent. The native candidate execution
is `ev:T-0807:d3464dcfe25946b09ea6a897`. Baseline harness observations retain raw
reports but have no retroactive `validation.run` execution receipt.

| Capsules / workload | S6 fresh p50 / p95 | Candidate fresh p50 / p95 | S6 warm p50 / p95 | Candidate warm p50 / p95 |
|---|---|---|---|---|
| 1,000 / full status | 581.646 / 739.020 | 384.501 / 442.942 | 344.657 / 418.783 | 136.461 / 155.943 |
| 1,000 / list | 557.524 / 709.052 | 350.268 / 500.523 | 307.870 / 381.387 | 111.966 / 127.837 |
| 10,000 / full status | 29,051.635 / unavailable | 1,216.092 / 1,432.137 | 28,198.463 / unavailable | 927.281 / 1,020.238 |
| 10,000 / list | 28,427.845 / unavailable | 1,110.444 / 1,319.857 | 28,084.957 / unavailable | 887.810 / 997.025 |

All 372 recorded native samples passed. The full responses retain their bounded
100-row inventory, actual total and truncation indication. The observed median
improvement at 10k compares a three-sample baseline with a 30-sample candidate;
it is exploratory and does not establish an old-version tail percentile.

For the 1k selected-task default response, S6 emitted 93,813 bytes and the
candidate emitted 1,450 bytes. The candidate 10k default was 1,451 bytes. Those
compact responses retain the actual inventory total and the selected task's
revision/state while exposing a detail command. They return one selected row;
the matched timed full status still emits 93,833 bytes at 1k and 93,841 at 10k.
This context-size result is separate from the full-read latency comparison.

The separate JavaScript filesystem diagnostic at 1k reports the same read-call
counts before and after the SQL lookup fix. It does not observe SQLite's native
I/O or kernel reads, and its counters are not disk-I/O totals. Full inventory
integrity checks remain part of the ordinary reader.

The synthetic 10,000-task fixture uses the existing explicit alias `T-0000` in
addition to `T-0001` through `T-9999`. Ordinary automatic allocation still has a
9,999-alias limit. A read-scale fixture does not extend backup/exchange bounds.

### Representative history and authored work

The frozen history fixture contains 804 capsules and 6,828 files including the
Board, 15,743,033 bytes. It preserves both the file view and an explicitly
migrated DB view. Legacy list returns all 804 tasks while the DB Board returns
at most 100 with total/truncation; legacy full readiness and imported historical
status also retain different semantics. Backend timings cannot be treated as
unqualified equivalent-work speedups.

The following history values are milliseconds. Candidate and baseline file
history have 30 samples per workload/mode after three excluded warmups. The
baseline migrated-history comparison is an explicit three-sample pilot after one
excluded warmup, with no p95. Candidate execution is
`ev:T-0807:4146a88ae51045599cecab26`; baseline file execution is
`ev:T-0807:cb97483eef3247228747981b`. The migrated baseline pilot execution is
`ev:T-0807:3c17cf60e2f546ba9398d02c`.

| History / workload | S6 fresh p50 / p95 | Candidate fresh p50 / p95 | S6 warm p50 / p95 | Candidate warm p50 / p95 |
|---|---|---|---|---|
| Files / full status | 2,132.276 / 2,373.430 | 2,291.121 / 3,912.392 | 1,684.591 / 1,849.244 | 1,866.332 / 2,181.650 |
| Files / list | 235.151 / 358.263 | 232.050 / 560.263 | 27.173 / 33.593 | 32.961 / 48.073 |
| Migrated DB / full status | 19,841.553 / unavailable | 17,266.500 / 20,688.101 | 15,137.624 / unavailable | 15,916.175 / 17,742.870 |
| Migrated DB / list | 17,899.287 / unavailable | 17,343.933 / 18,846.245 | 16,383.912 / unavailable | 16,169.728 / 19,683.674 |

All 372 recorded history samples passed, giving 744 recorded read samples across
native and historical fixtures. The migrated DB retains 804 tasks, 4,443 evidence
rows, revision 1 for the selected historical task and `IMPORT_NEEDS_RESOLUTION`.
File full status retains the same 25 diagnostic codes in both builds: 14 malformed
references, ten missing references and one required-reading drift. A successful
read therefore does not certify current close validity for these old capsules.

The candidate's default selected migrated status is 1,791 bytes and one selected
row, compared with 408,242 bytes for full detail. It preserves the actual total,
revision, historical phase and unresolved-import issue. The existing file route
returns `hadara.task.status.v2` with fast detail by default (3,844 bytes); its full
detail is 48,719 bytes. Omitting expensive diagnostics in the fast file view is
not evidence that those issues have been resolved.

The native-scale gain does not establish an imported-history speedup. Migrated
full-read medians and p95 values span roughly 16-21 seconds in these candidate distributions. File
status also shows a higher candidate tail in this observation. Shared-host
variability and the bounded migrated baseline prevent a generalized regression
or improvement claim, but the remaining absolute history latency is a material
product limitation. No performance budget was established before measurement.

Four scripted lifecycle scenarios passed, each reaching `closed-valid` after
exactly one actual validation execution. Their canonical execution IDs are:
S6 SQLite `ev:T-0807:f65f7b708de64890a78d1806`, S6 files
`ev:T-0807:fa8e9a3323da4141a585a7fc`, candidate SQLite
`ev:T-0807:140de3fad13146df9a00b5ae` and candidate files
`ev:T-0807:806d304f7159430385f50803`.

| Authored-work observation | SQLite, both versions | Files, both versions |
|---|---|---|
| Actual CLI calls | 12 | 6 |
| Primary lifecycle calls | 6 | 6 |
| Authored content writes | 3 | 3 |
| Manual bookkeeping writes | 0 | 1 explicit History completion row |
| Tracked operational Markdown modifications | 0 | 1 Board file |
| New untracked capsule Markdown files | 0 | 3 |
| Actual validation executions | 1 | 1 |
| Final state | `closed-valid` | `closed-valid` |

| Single scenario | Total CLI duration, ms | Total CLI response bytes |
|---|---|---|
| S6 SQLite | 4,337.250 | 42,975 |
| Candidate SQLite | 3,402.020 | 38,436 |
| S6 files | 1,750.193 | 11,795 |
| Candidate files | 1,876.240 | 11,798 |

These are individual scripted scenarios, not latency distributions or equal
journeys across backends. Human recommendation acceptance and human authoring
time were not measured; installation duration and acceptance rate remain null.
The public primary reports substitute only the runtime executable path at
declared JSON pointers (two for each SQLite scenario and one for each file
scenario). Exact raw reports and child output remain private, with separate
hash/length bindings. All metrics, actions and outcomes are unchanged by that
projection; its stdout hash is distinct from the raw child stdout hash.

The scripted lifecycle measures an already available installed CLI, not a
first-time registry download or human authoring time. SQLite setup uses the actual
minimal Init plan/execute commands. The retained-file comparison uses its
installed legacy initializer API to construct the fixture before ordinary CLI
work. Setup calls, primary calls, authoring and retry probes remain separate
counts; total command counts must not be presented as identical user journeys.

Static inspection identifies a concrete follow-up boundary. The ordinary primary
project route resolves authority in the
[CLI router](../../src/cli/project-workflow.ts),
[workflow service](../../src/services/project-workflow.ts) and
[store selector](../../src/services/operational-store-selection.ts), before opening
the actual read connection. Schema-4 opens run
[full retained-history validation](../../src/storage/sqlite-operational-history.ts).
That validation invokes import validation directly and again while rebuilding the
expected rows. The [import validator](../../src/storage/sqlite-store.ts) also
decodes and splits the source ledger separately for each evidence row. The
[Board reader](../../src/storage/sqlite-operational-reader.ts) constructs full
historical capsules before retaining only summary fields.

These repeated operations are visible in the code; their individual shares of
the measured latency have not been profiled. The next optimization should define
safe reuse within one read operation, validate each corpus/ledger representation
once where possible, and build summaries from verified data. It must retain
off-page corruption rejection, raw-byte/projection binding, retained-shadow change
detection and store identity/generation checks. No current correctness failure or
universal performance budget is inferred from this inspection.

## Changes justified by observations

The shared reader now resolves aliases through indexed lookup rather than a join
predicate that repeatedly scanned the task table. Full-inventory validation,
including off-page corruption detection, is retained. Compact default status
projects that same verified state; full service detail remains available. An
empty store offers creation, a new task offers revision-bound editing, and a
closed task remains terminal with no new action. Its informational detail command
does not become a lifecycle continuation.

Doctor checks selected SQLite authority without requiring a physical `tasks/`
directory or replacing a missing/corrupt store. Native Windows package helpers
resolve the selected npm/HADARA JavaScript entries under the current Node runtime
without constructing shell command strings. Installed qualification verifies the
complete selected package, preserves bounded early-failure reports and keeps
official registry provenance distinct from a local same-version archive.

Alpha/RC version policy and operator instructions agree on the `next` channel.
Candidate qualification does not change a registry tag. The source remains
`0.6.0-alpha.1`; no npm publication, GitHub Release creation or stable promotion was
performed for it.

## Failures, privacy and retained limits

Failed implementation, fixture and runner observations remain in the append-only
ledger. Applicable later executions link their resolutions. The initial use of a
product-only Vitest configuration for a maintainer test is explicitly disposed in
TASK RF-5; it is not reinterpreted as a product pass. The first schema verifier
report is retained as a recorded observation and linked to its actual passing
rerun.

Before any staging or publication, a preliminary artifact containing private
external-project metadata was corrected through its owning protocol. Exact
private ledger/artifact/projection preimages remain preserved. The original event,
time and outcome and 23 other ledger rows were retained; one explicit correction
audit was appended, and replay returned the same receipt. The correction refuses
committed, indexed, closed or incompletely inspected history and does not make
old published evidence eligible. Public reports identify the private case only by
its anonymous fixture label.

The public `0.5.0-rc.6` consumer is a different subject: the actual official
registry archive has SHA-256
`f078d6edc4529943dd0842b787a6dc98fb04e4bdbefbd7e138dbcfe6c4202e1f`,
437,608 bytes and 265 verified installed files. Its legacy terminal lifecycle
passed under `ev:T-0807:eb7845ca6c2a4800a6aaf10b`. This resolves the dated RC6
consumer follow-up without certifying an unpublished 0.6 public package. The
S6 source-built comparison artifact is also separately identified by the
measurement reports and is not substituted for that registry archive.

Selected support is native Node 22.23.5 Linux/Windows on local filesystems with
bounded UTF-8 attachments. Existing Windows directory-fsync and POSIX-only
interruption exclusions remain. WSL, macOS, removable-device power-loss
durability and live network/cross-environment database sharing are not qualified.
This development repository retains its original file authority; S7 does not
migrate it automatically.

Publication is a separate decision under `docs/RELEASE_READINESS.md`. Review the
retained artifact's exact digest and source lineage, provide the authorized
publication environment, and perform matching registry/consumer verification for
the newly published version before claiming public acceptance.
