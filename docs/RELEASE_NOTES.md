# RELEASE_NOTES

## Release Identity and Scope

Use [Release Readiness](RELEASE_READINESS.md) for the command-owned release projection and maintainer runbook, and [Development Baseline](development/BASELINE.md) for dated external observations and unresolved verification. Version numbers alone do not establish artifact identity or prove that the current checkout matches a published package.

The S0 documentation reorganization did not publish a new version, migrate any project to DB storage, or modify an existing release artifact. The subsequent storage implementation follows [D-0018](DECISIONS.md) and the [DB capsule-store design](design/DB_CAPSULE_STORE.md).

## 0.6.0-alpha.2 — Imported-history reads and snapshot integrity

This prerelease retains the 0.6 SQLite workflow below and reduces repeated work
when reading migrated capsule history. [T-0808](../tasks/T-0808-accelerate-imported-history-reads-and-qualify-the-sqlite-prerele/TASK.md)
owns source, package and measured qualification. Release Readiness owns the
publication state; these notes do not assert that a registry upload has occurred.

- Validate each retained evidence ledger's physical lines once per validation,
  compare complete reconstructed rows directly, and reuse only canonical-checked
  record encodings within that same validation call.
- Resolve authority metadata separately from reading task content. Bounded Board
  views project summaries directly; all retained history, including records
  outside the displayed page, remains checked.
- Validate the current history and connection generation inside every read and
  native write transaction. A long-lived reader or writer cannot rely on an
  earlier successful open after underlying history changes.
- Keep full database checks in doctor, public authority inspection, reviewed Git
  tracking cleanup and committed-error reporting. Failed checks preserve the
  original files/index and accurately report a committed recovery outcome.

The representative benchmark keeps the S7 804-capsule/4443-evidence input and exact
output semantics. Raw measurements, support limits and the selected same-host
latency budget belong to the qualification record. Native Node 22.23.5 Linux and
Windows remain the selected platform matrix; the stable npm channel is unchanged
by a prerelease publication.

## 0.6.0-alpha.1 Candidate — Unpublished

The source candidate connects the S1–S6 storage owners to ordinary task work and
the S7 installed-package qualification. New Init v1 projects select SQLite;
existing file projects retain their backend until a reviewed migration. The
candidate does not change the bytes or npm tags of the published RC6 package.

- Create, author, validate, hand off, close and resume without physical capsule
  Markdown. Explicit authored acceptance remains separate from passing checks.
- Read one verified snapshot through CLI, MCP and TUI; request Markdown views or
  revision-bound edit drafts when needed. Compact status preserves the full
  source/proof checks, and indexed alias lookup avoids repeated task-table scans.
- Preserve imported history, failed evidence and unresolved references. Private
  backup, recovery to a new generation, selected exchange and registered worktree
  attachment retain their explicit integrity and environment boundaries.
- Bind installed qualification to every file in the retained tarball, exercise
  native Linux/Windows helpers, and preserve early failures as structured reports.
  Doctor validates selected SQLite authority without requiring a tasks directory.

[T-0807](../tasks/T-0807-qualify-external-sqlite-workflows-and-release-candidate/TASK.md)
owns the actual external-workflow, measurement, artifact and platform evidence.
The selected runtime is Node 22.23.5; WSL, macOS, live network stores and mixed
Windows/WSL access are not certified by the Linux/Windows checks. Automatic
four-digit task aliases provide T-0001–T-9999; the 10,000-capsule read fixture also
uses the explicit T-0000 slot. Qualification does not authorize npm publication
or stable promotion.

## 0.5.0-rc.6

RC6 strengthens lifecycle evidence, terminal close behavior, and exact-artifact publication. The public prerelease is [v0.5.0-rc.6](https://github.com/ictseoyoungmin/HADARA/releases/tag/v0.5.0-rc.6). Its tag resolves to source commit `e8143c0fe86dcb29aa8f99cb70612b4bd606c800`; later repository documentation and deployment-workflow changes are not part of those retained package bytes.

### Lifecycle and Evidence

- Command-generated terminal lifecycle acceptance distinguishes a correctly refused stale close plan from a successful fresh terminal-plan retry. The fresh retry must be a zero-write idempotent no-op with no additional close proof.
- Structured acceptance, validation, risk, and handoff evidence references resolve through one source-location-aware resolver. Malformed or missing references block close instead of becoming apparent proof.
- Pre-Close and Post-Close handoff phases are checked for consistency so a terminal capsule does not carry unresolved same-capsule close work as its continuation.
- Evidence artifact binding checks exact bytes and report semantics. An overall success summary cannot override a failing nested result.

### Release Identity and Recovery

- Retained tarball, checksum, and manifest identities bind publication to the reviewed source and release-input hash.
- npm and GitHub publication are separate mutation boundaries. A completed npm publication is retained if the later GitHub step fails; supported recovery verifies the prior publication and reuses its exact artifacts.
- Destination provenance, incomplete publication reports, and current-source compatibility are checked explicitly. A regenerated file is not represented as the original artifact.
- The release-current projection consumes typed, byte-bound observations. Missing observation or consumer evidence remains unknown or pending instead of being inferred from narrative history.

### Documentation and Generated Workflow

- The operator-supplied documentation site is integrated under `docs/site/` as a reproducible static site.
- Generated workflow, validation-recovery identity, Task Board metadata, and close-recovery routing received follow-up hardening before the retained RC6 artifact was prepared.
- The later T-0798 commit adds the GitHub Pages Actions deployment workflow. Its successful hosted run is a repository-deployment observation, separate from the published RC6 package and browser UI validation.

### Publication and Remaining Verification

[T-0797](../tasks/T-0797-publish-the-retained-rc6-bytes-to-npm-next-and-prepare-github-dr/TASK.md) records publication to npm `next` and public GitHub prerelease promotion using the retained artifact. The package remains on the prerelease channel; S0 does not promote the stable tag.

The S0 inspection left public installed-package recycle unverified. T-0807 later
completed the actual RC6 consumer run with official registry integrity, 265
installed files matched to the tarball, actual validation, stale-plan refusal,
terminal retry and resumed selection. Its
[byte-bound report](../tasks/T-0807-qualify-external-sqlite-workflows-and-release-candidate/artifacts/command-log/2026-11-28T17-03-39.780Z-public-rc6-success.json)
resolves that follow-up without rewriting the earlier publication or capsule.

## Earlier Releases

The complete earlier release notes, including stable 0.4.6 and every prior prerelease, are preserved in the [pre-redesign release-notes snapshot](archive/pre-db-redesign-2026-11-28/RELEASE_NOTES.md). The [archive manifest](archive/pre-db-redesign-2026-11-28/README.md) records its source commit and SHA-256. Historical entries describe the implementation and observations at their original time; their references to future work or current versions do not override the present baseline.
