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
Final same-source executions are recorded below when complete.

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

The selected runtime is Node 22.23.5 on native Linux and Windows; the retained
packer is npm 11.19.1. Docker is unavailable on this execution host. Linux
measurements do not establish Windows latency, macOS support, network-share
locking, removable-drive behavior or arbitrary native/binary attachments.

## Final candidate results

Pending the frozen source, retained artifact, installed measurements, complete
source/clean-checkout checks and downloaded native-CI evidence. This section must
be completed before T-0808 acceptance and guarded close.
