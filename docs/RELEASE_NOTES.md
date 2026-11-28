# RELEASE_NOTES

## Release Identity and Scope

Use [Release Readiness](RELEASE_READINESS.md) for the command-owned release projection and maintainer runbook, and [Development Baseline](development/BASELINE.md) for dated external observations and unresolved verification. Version numbers alone do not establish artifact identity or prove that the current checkout matches a published package.

The S0 documentation reorganization does not publish a new version, migrate any project to DB storage, or modify an existing release artifact. Planned DB behavior is described in [D-0018](DECISIONS.md) and the [DB capsule-store design](design/DB_CAPSULE_STORE.md).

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

**RC6 public installed-package recycle remains a separate, unverified follow-up in the inspected evidence.** Source tests, an available registry package, a public GitHub release, and successful documentation deployment do not prove the installed consumer lifecycle. Record that result through a new bounded follow-up when the actual consumer run is performed.

## Earlier Releases

The complete earlier release notes, including stable 0.4.6 and every prior prerelease, are preserved in the [pre-redesign release-notes snapshot](archive/pre-db-redesign-2026-11-28/RELEASE_NOTES.md). The [archive manifest](archive/pre-db-redesign-2026-11-28/README.md) records its source commit and SHA-256. Historical entries describe the implementation and observations at their original time; their references to future work or current versions do not override the present baseline.
