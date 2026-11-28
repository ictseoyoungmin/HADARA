# Imported-history read and alpha.2 qualification

T-0808 implements the user-selected follow-up to S7 and qualifies a distinct
`0.6.0-alpha.2` prerelease. This record separates original diagnostic observations,
fresh candidate execution, retained artifact identity, native CI and subsequent
publication. Publication is explicitly authorized, but its actual remote outcomes
belong to the separate release capsule.

## Original inputs and diagnosis

The original source was main
`53fa310cd7ef9e8f886f20fb0b01414020b4f8d9`. S7's retained alpha.1 tarball remains
662,676 bytes with SHA-256
`e2fad397f82e8bedf06b6407689cd56a443043c6731d06ff3321fcbac4a33055`.
Its installed content remains 352 files. The historical fixture has 804 capsules,
4,443 evidence records, zero native capsules and a public bounded Board of 100 rows.
Historical unresolved references remain visible; their presence is not a new
validation failure or permission to silently resolve imported evidence.

Standalone V8 CPU profiles attributed approximately 68% of sampled time to
complete history validation. Actual call interception observed four complete
history validations, eight input validations, eight payload digest calculations
and 101/100 complete historical capsule reads for status/list. The diagnostic
attachment is `ev:T-0808:8fc978007372428a9b971842`. These observations ran before
the final wrapper checks; attachment does not retroactively turn them into
`validation run` executions. Two fresh baseline timings per workload are
exploratory observations, not p95 estimates.

The owner changes decode each retained evidence ledger once per validation,
compare every reconstructed row column by its complete primary key, reuse
canonical-checked encodings only inside one validation, and project Board
summaries without materializing all displayed capsules. Authority selection reads
identity metadata; content readers and certification commands still perform full
validation. Every actual read/write transaction rechecks its current history and
connection identity. No successful validation survives a transaction boundary.

## Integrity regressions

The first eleven-case run reproduced nine failures involving held connections,
off-page raw/projection corruption and changed generation. The original failure
`ev:T-0808:e0fe29b14b234aeabd0c3ee7` is preserved and resolved by an actual rerun of
the same command. A second group exercises doctor, public authority inspection,
cleanup plan/execute and committed-error reporting. Its two red attempts are
preserved; explicit full validation in those owners passes all ten cases.
Final same-source executions pass all eleven integrity cases
(`ev:T-0808:4eba1a867b464de99e378297`) and ten diagnostic cases
(`ev:T-0808:6dccd42a006345cfba0bc033`).

## Measurement contract

The final installed candidate must execute 30 process-cold and 30 same-process
warm samples for each of full status and list: 120 recorded samples, plus six
excluded warmups and three untimed diagnostic/default-status observations. Each
warm call still opens/closes its normal connections and rechecks authority. OS
page cache and shared-host scheduling are uncontrolled.

The acceptance budget was declared before final measurement: each of the four
nearest-rank p95 values must be at most 8,000 ms. This is a fixture/host budget,
not a universal latency guarantee. The comparison reuses S7's alpha.1 report
(`ev:T-0807:4146a88ae51045599cecab26`; attached as
`ev:T-0807:83636b94f5aa47e7abf37f4e`) with its original execution provenance.

| Reused alpha.1 workload/mode | Samples | p50 (ms) | p95 (ms) |
|---|---:|---:|---:|
| Full status, process-cold | 30 | 17,266.500 | 20,688.101 |
| Full status, process-warm | 30 | 15,916.175 | 17,742.870 |
| List, process-cold | 30 | 17,343.933 | 18,846.245 |
| List, process-warm | 30 | 16,169.728 | 19,683.674 |

Every full status result must remain 408,242 bytes with SHA-256
`cba0b644aca735bdfd7ca672e74b8266ab1812c8936e8933bb4e644a914b1701`;
every list result must remain 103,927 bytes with SHA-256
`5730b5186a9da8c2b773063b6913ccd160bc7ef51c14ddebb7b116d1d5cf4e2b`.
Independent report verification checks all raw samples and whole installed
package content, not just the common CLI entrypoint hash.

The actual final measurement ran from 2026-11-28 20:07:34.136 UTC through
20:17:14.540 UTC. Execution is `ev:T-0808:b877c10ac7274a5681bf028d`; the full
159,891-byte report is `ev:T-0808:c0f743027d4a4db7aeda0523` with SHA-256
`e7493d60b233f9310788aae05c93ec34cbbfffe7caaa8e1a79961f7606d35dd5`.
The exact execution wrapper is also retained
(`ev:T-0808:07a9009bcc6d4b4791ae8cda`).

| Fresh alpha.2 workload/mode | Samples | p50 (ms) | p95 (ms) | p95 reduction from retained alpha.1 |
|---|---:|---:|---:|---:|
| Full status, process-cold | 30 | 4,707.485 | 5,943.414 | 71.27% |
| Full status, process-warm | 30 | 4,203.139 | 4,947.463 | 72.12% |
| List, process-cold | 30 | 4,603.216 | 5,349.291 | 71.62% |
| List, process-warm | 30 | 3,997.577 | 4,520.319 | 77.04% |

All 120 measured calls succeeded; each group meets the declared p95 budget.
Every complete stdout hash, byte length and summarized outcome matches the fixed
alpha.1 reference, including all six warmups. Diagnostic outcomes and the separate
default-status context also match. No other local builds or test suites ran during
the timed measurement window. The original alpha.1 distribution was reused from
S7, not rerun or relabeled as a new execution.

The final retained-report verification actually passed
(`ev:T-0808:b4af2186f8c642e8a2cdea72`; complete report
`ev:T-0808:1aa730ae72f846d9963088c3`). It independently recomputes every
percentile, verifies full response parity, binds the canonical executed wrapper
and source subjects, verifies the complete installed package and unchanged build,
and requires a later exact post-measurement preservation execution.

## Preservation and support boundaries

The preservation check pins all 6,877 prior files across 805 capsule directories,
including the closed S7 capsule, and the 46,690,304-byte sealed S2 database
(`09fffee4eb754444ccd5c84be52d590894c713b3f5b1b31de8ffe3cf70b21965`).
The development repository retains legacy file authority.

The 14,415-file complete fixture inventory was captured before T-0808 profiling;
its SHA-256 is
`8186974482c05cd8432eb71483a850243dd58b098ac80dc0d99bf56a17f9a70b`.
It includes WAL/SHM and fixture Git files without exclusions, and is distinct
from S7's capsule-only inventory. Both the original fixture and its separate
preservation copy must match after the final measurements.

The actual post-measurement check passed
(`ev:T-0808:2f851592afa94f0c831690ba`; full report
`ev:T-0808:b9a3ae17cbc2451eaf6281bc`, exact wrapper
`ev:T-0808:4caeaa8dc672497aa68d94b1`). All 6,877 prior capsule files and sealed
S2 bytes match. Both complete fixture trees match all 14,415 files with zero
added, missing or changed files, including WAL/SHM and Git files. Authority
remains `legacy-files`, and the verification reports zero issues.

The selected runtime is Node 22.23.5 on native Linux and Windows; the retained
packer is npm 11.19.1. Docker is unavailable on this execution host. Linux
measurements do not establish Windows latency, macOS support, network-share
locking, removable-drive behavior or arbitrary native/binary attachments.

## Final candidate results

The retained candidate was built from clean source
`0d497a3ff4e1bb3cfc3a66aaa678b13e7ed50523`. Its 833-file v1 source manifest is
`sha256:4b41f0843a65be990de35b9855eeb0fa09956ece60c9b9460012c05a35307f93`;
the v2 manifest is
`sha256:c53113658ffafcfa8eebb59a635869efa7c98380f4b275ac5f71e3869cb38924`.
Release inputs are
`sha256:00bc6c9e6bb23e71aec3a260d571fa2483483d5c2354ee8bdd4788a94a995379`.
Task evidence and the operational release/development projections are excluded
from these source manifests; their later completion does not change the tested
source identity.

| Retained file | Bytes | SHA-256 |
|---|---:|---|
| `hadara-0.6.0-alpha.2.tgz` | 663,838 | `131e5ef7c20bae6a9d2bc6ffb6cdfefb59a759dd013e538ecb45cb3d39c9c43f` |
| `hadara-0.6.0-alpha.2.tgz.sha256` | 91 | `1d14fda16d722d6914211ac7ed808d82b453cec37b72ed9ad0f49aecd7cb8850` |
| `hadara-0.6.0-alpha.2.tgz.manifest.json` | 32,205 | `d04f576ff888f400389dd28937b8e0b1b1b6c378793efa62c60d82cdf115677c` |
| `candidate-manifest.json` | 1,313 | `98bf02c679eff7e42e90191b6e504e2080a632d630f3f4cb28645c9f328d3a0c` |

All 352 installed files match the retained tarball and manifest; the complete
installed-content digest is
`sha256:a3d4cda45600b65686cf7b1049d9f84388b8b3b74c053ff04d90e0bc268ee614`.
Artifact evidence is `ev:T-0808:17fe6a4e74c04591a4dbb64c`; package smoke is
`ev:T-0808:8d805c5ac2204bf79ff9ff00`. The installed local-tarball recycle
(`ev:T-0808:5ed787fec13a4b569c41fe23`) closes a SQLite capsule without capsule
Markdown, executes validation once, preserves its receipt on retry, leaves final
revision 5 and one close proof unchanged, refuses a stale plan and accepts the
fresh terminal plan. This is a local candidate execution, not public npm
consumer acceptance.

A separate clean checkout actually performs dependency installation, build,
`npm run check`, built doctor/status and cleanup. Its final-source validation is
`ev:T-0808:d2d31619a738492daeeda26a`, with typed reduced smoke evidence
`ev:T-0808:5b4bdbb0cc5c40c2b578b96f`. The complete source suite passes 1,892
cases: 1,672 product/contract/harness and 220 maintainer cases. The strict release
gate passes all 18 checks (`ev:T-0808:b2eac080d803432592bb9568`).

Release dry-run passes the matching artifact, smoke and source prerequisites
(`ev:T-0808:becccbf59b594d199adcd490`). Publication dry-run records the current
approval actor/reason and absent local credentials
(`ev:T-0808:020cd17fd0c247d398ea704d`). These commands perform no publication;
the authorized Actions request must use the subsequent successful main run.

## Downloaded native CI qualification

All four final-source branch-push workflows and their twelve selected jobs passed:
[CI](https://github.com/ictseoyoungmin/HADARA/actions/runs/46184108377),
[S5](https://github.com/ictseoyoungmin/HADARA/actions/runs/46184108396),
[S6](https://github.com/ictseoyoungmin/HADARA/actions/runs/46184108285) and
[S7](https://github.com/ictseoyoungmin/HADARA/actions/runs/46184108302).
The corresponding four PR workflows also passed at this source commit. Main
delivery and its CI observations are subsequent work.

The retained verifier checks the actual API run/job/step observations, all three
downloaded artifact ZIP digests, the exact five-file candidate archive, all 352
installed files and the native reports. Each OS report records 53 installed CLI
invocations, real lifecycle work, failed-history retention, independent recovery,
validation execution once, and revision/proof-preserving retries. The actual
verification execution is `ev:T-0808:86815a40b7ad4036ab9b4bc0`; its complete
reduced report is `ev:T-0808:88138a2e76ea4852bdf9bbd3`.

The first retained-report verifier failed because it equated the Windows
maintainer helper checkout hash with the Linux artifact build-source hash. Both
installed packages were already byte-identical. The failed execution
`ev:T-0808:878e1b7d7a2e425fbe26a8a7`, its original verifier and actual failure
stdout remain preserved. The corrected same-argv execution explicitly resolves
that failure. It still independently checks the artifact release-input owner,
then reconstructs the Windows helper checkout with read-only Git filters over
the same 414 frozen Git blobs. The 412 converted files exactly produce the
observed Windows hash
`sha256:d0b5836bd2ef9197c20632885eea82ee3ecc3f374625750d67fe94d445a7e3a4`.
This is a reconstructed checkout profile; the job did not log its Git setting,
and the report explicitly records `configurationObserved: false`.

## Preserved release-path failures

The 31 focused publication-runner cases initially exposed two failures involving
an uncertain npm result after process completion and a null approval actor. Their
actual repaired rerun explicitly resolves the recorded red attempt. A completed
npm subprocess is now checkpointed as unconfirmed before registry verification;
later lookup failure cannot be reported as proof that no publication occurred.

The first hosted workflow run rejected job-level `runner.temp` expressions before
creating jobs. The exact failed run
[46183718134](https://github.com/ictseoyoungmin/HADARA/actions/runs/46183718134)
is retained as `ev:T-0808:19bf024b0793412cb79332ca`. The final source derives
runtime directories in an executed step, where the required environment exists.
`ev:T-0808:e36e0fdfcacb483fb47a2eb5` records the correction and subsequent hosted
workflow observations, resolving the configuration failure. No publication
request has been executed within this qualification capsule.
