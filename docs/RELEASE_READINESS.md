# RELEASE_READINESS

This document owns the current release projection and the maintainer release/install runbook. The [development baseline](development/BASELINE.md) records dated external observations and outstanding verification. [Release Notes](RELEASE_NOTES.md) describes shipped changes; [Roadmap](ROADMAP.md) and [Development Slices](DEVELOPMENT_SLICES.md) govern future work.

Release/package/debt tools are repo-local under `tools/dev-surfaces.ts`. They are not the ordinary installed task lifecycle. A read-only gate observes existing evidence; it does not create the proof it is evaluating.

## Current Release State (Managed)

The block below is command-owned and derives from typed, byte-bound publication and verification evidence. Refresh it through `node --import tsx tools/dev-surfaces.ts release current-state --json`, then apply the reviewed `beforeHash` through the same repo-local surface. Do not hand-edit fields to match a release page or turn missing consumer evidence into a pass. Observed external state and evidence accepted by this projection can differ; the baseline records that distinction.

<!-- hadara:release-current:start -->
| Field | Value |
|---|---|
| Source version | 0.6.0-alpha.2 |
| Published prerelease | 0.5.0-rc.6 |
| npm next | 0.5.0-rc.6 |
| npm latest | 0.4.6 |
| GitHub prerelease | v0.5.0-rc.6 |
| Public terminal lifecycle | passed |
| Stable promotion | blocked pending compatible release-input regeneration |
<!-- hadara:release-current:end -->

The source version is read from package metadata. A published artifact keeps its original source commit and byte digests; later source or documentation changes do not retroactively enter that artifact. T-0807 retained `0.6.0-alpha.1`; T-0808 prepares the distinct `0.6.0-alpha.2` candidate with imported-history read improvements. The user has explicitly authorized prerelease publication after qualification and main delivery. The managed public fields still require actual byte-bound publication and public consumer evidence.

## Alpha.2 Qualification and Publication

T-0808 qualifies the owner-level read changes against unchanged full status/list
output on the retained 804-capsule/4,443-evidence migrated history. All 120
installed-candidate samples pass. Full-status process-cold/warm p95 is
5,943.414/4,947.463 ms and list p95 is 5,349.291/4,520.319 ms, each with 30
samples and below the declared 8,000 ms budget. The comparison reuses S7's
alpha.1 distribution; it does not claim a fresh baseline run, OS cache eviction
or universal performance on other hardware/filesystems.

The [alpha.2 qualification record](../tasks/T-0808-accelerate-imported-history-reads-and-qualify-the-sqlite-prerele/QUALIFICATION.md)
binds 1,892 passing source checks, 21 final integrity/diagnostic regressions,
all twelve selected native Linux/Windows CI jobs, exact package smoke and terminal
recycle, independent clean-checkout checks, strict readiness and both dry-run
plans. Actual measurement and retained-report verification are
`ev:T-0808:b877c10ac7274a5681bf028d` and
`ev:T-0808:b4af2186f8c642e8a2cdea72`. Post-measurement preservation
`ev:T-0808:2f851592afa94f0c831690ba` keeps all 6,877 prior capsule files,
sealed S2 and both complete 14,415-file fixture trees unchanged.

The qualified tarball is 663,838 bytes with SHA-256
`131e5ef7c20bae6a9d2bc6ffb6cdfefb59a759dd013e538ecb45cb3d39c9c43f`;
all 352 installed files match locally and on both native platforms. Its source
is `0d497a3ff4e1bb3cfc3a66aaa678b13e7ed50523`; release-input hash is
`sha256:00bc6c9e6bb23e71aec3a260d571fa2483483d5c2354ee8bdd4788a94a995379`.

Source qualification does not replace registry or GitHub publication verification.
The separate release capsule must bind the subsequent successful main run and
its own retained candidate manifest to the same package bytes, source identities,
authorized npm `next` and GitHub prerelease targets. Stable `latest` remains
unchanged. Local credentials are absent; actual Actions outcomes, including any
authentication refusal or partial publication, must be recorded before managed
public release fields change.

## Alpha.2 Publication Execution (T-0809)

The user-authorized request was committed at
`64f859407880bc888df4868e446dfdd174852d46`, after all five workflows on merged
main `7aceca81fcd07e99fa58f0ba81b5f5be1253c88f` passed. Its retained package
matches T-0808's exact tarball and all 352 installed files. Actual publication
run [46187464617](https://github.com/ictseoyoungmin/HADARA/actions/runs/46187464617)
passed request/main qualification, then failed while downloading the Actions
artifact with `REMOTE_HTTP_415`. Publish and public-consumer steps were skipped;
this attempt performed no npm or GitHub release mutation.

The failure is `ev:T-0809:da57ca502ec840ff91eab47e`, with exact downloaded
failure reports and workflow observations retained separately. The owning client
now separates Actions ZIP JSON negotiation from release-asset octet-stream
negotiation. The actual regression first reproduced HTTP 415, then all 34 cases
passed (`ev:T-0809:7a7333eeec8d4d96a1b91d7e`). A repaired main qualification and
replacement request were independently verified against the successful main
S7 run [46188089574](https://github.com/ictseoyoungmin/HADARA/actions/runs/46188089574),
artifact15280875914, after CI/S5/S6/S7 all passed on536bc3. All352 installed
files and the original tarball/checksum/manifest remain identical. Actual
replacement-request verification is `ev:T-0809:5248e4a69de44351a5f9a883`;
the first hosted failure remains unresolved until the next real preparation
passes. The replacement request changes only source/qualification/candidate
identities; approved notes and public targets remain unchanged.

## Retained Alpha.1 Qualification (T-0807)

T-0807 retains `hadara-0.6.0-alpha.1.tgz` from source
`13d403c903bed2503194a47e36d8806d3a12795b`, with SHA-256
`e2fad397f82e8bedf06b6407689cd56a443043c6731d06ff3321fcbac4a33055`
and length 662,676 bytes. The independently downloaded native-CI artifact is
byte-identical. Linux and Windows installations match all 352 package files.

The [S7 qualification record](../tasks/T-0807-qualify-external-sqlite-workflows-and-release-candidate/QUALIFICATION.md)
links source checks, actual external development, installed package smoke and
terminal recycle, separate clean-checkout validation, standard-schema checks,
preservation, measurements and their limits. Final package evidence is
`ev:T-0807:25ece68547be42789d1108e7`; the native platform observation is
`ev:T-0807:e8ca923688ae44e5b95e68a5`.
A later correction to two contract documents and their existing assertion at
`21f9d0cd57e0f41e01882ba65d32deabf87f41d0` passed a fresh 1840-test source gate.
Its clean rebuild produced the identical retained tarball; release inputs and
all package files remain unchanged. Final verification `ev:T-0807:4f59c8d08ccd4790a78a5e3a`
retains the original execution subjects and separately binds the corrected source.


The strict release gate and release dry-run passed against matching typed
artifact, package-smoke and clean-checkout evidence. Publication dry-run also
passed its prerequisite plan, while reporting absent npm/GitHub release tokens
and no supplied publication approval. No candidate publication or promotion was
executed. A later authorized release must use the retained bytes and matching
source lineage, then record registry and newly published consumer verification.

## Release Follow-ups

The inspected RC6 publication and its separately executed public installed-package
terminal lifecycle are verified. T-0807 records the official npm registry URL,
SHA-512/SHA-1 integrity, SHA-256 tarball identity, all 265 installed files and the
actual legacy close/stale-plan/terminal retry/resume results in
[the command-generated consumer report](../tasks/T-0807-qualify-external-sqlite-workflows-and-release-candidate/artifacts/command-log/2026-11-28T17-03-39.780Z-public-rc6-success.json)
(`ev:T-0807:eb7845ca6c2a4800a6aaf10b`). This resolves the dated T-0797 consumer
follow-up without changing its historical evidence or certifying the 0.6 candidate.
The current-state projection requires this verified registry/install provenance;
a same-version local tarball or standalone version-only lifecycle report cannot
establish public package acceptance.

The T-0798 hosted CI and documentation-deployment workflows have successful observations. That resolves the question of whether those hosted runs succeeded; it does not prove the public package lifecycle or a browser UI inspection. Keep subsequent observations in new evidence instead of editing closed capsule history.

## Release Readiness Recycle Runbook

Use separate roots so attaching evidence does not dirty the source being validated:

| Root | Responsibility |
|---|---|
| `sourceRoot` | Clean committed source for build, artifact, package, and compatibility checks; prefer container-native ext4 when using Docker. |
| `evidenceRoot` | Workspace that receives capsule evidence and reduced reports. |
| `smokeProjectRoot` | Disposable consumer project, never the HADARA development repository. |

1. Prepare the selected committed source and a known toolchain. The SQLite candidate matrix pins Node 22.23.5 on native Linux and Windows; the historical file release used the Docker `node:22-bookworm` workflow. Confirm the executed CLI origin and package version instead of assuming a global `hadara` is the checkout build.
2. Build and validate the clean source. Generate the release artifact with an explicit retained output directory and a journal outside the source checkout.
3. Attach the artifact journal from `evidenceRoot`; run package smoke against those exact retained bytes and run clean-checkout smoke with explicit root roles.
4. Run strict gate, release dry-run, and publication dry-run against the matching source/evidence pair. Review all failures and artifact provenance before publication.
5. When external mutation is explicitly authorized, use the operator publication helper or the committed-request Actions route below for the selected npm and GitHub targets. Keep the exact bytes until all selected uploads and verification are complete.
6. Record post-publication verification and run the installed-package recycle in a separate consumer workspace. Stable promotion requires the appropriate evidence and a separate decision.

Release artifact evidence flow is explicit and must avoid self-invalidating clean-tree loops. For example:

```bash
node --import tsx tools/dev-surfaces.ts release artifact --execute --source-root /tmp/hadara-release-src --output /tmp/hadara-release-out --journal /tmp/hadara-release-results/artifact.json --json
node --import tsx tools/dev-surfaces.ts release artifact --from-journal /tmp/hadara-release-results/artifact.json --evidence-root . --attach-evidence --task <task-id> --json
node --import tsx tools/dev-surfaces.ts release gate --mode strict --json
node --import tsx tools/dev-surfaces.ts release dry-run --json
```

Same-root clean artifact generation with `--attach-evidence` is rejected as `RELEASE_ARTIFACT_SELF_INVALIDATION_RISK` unless an explicit reviewed override applies. `scripts/release/prepare-publish-env.sh <TASK_ID>` prepares the operator environment and exposes the release-note path; it is not permission to publish.

### Authorized Retained Prerelease Through Actions

`.github/workflows/release-prerelease.yml` executes an explicit committed
`tasks/T-*/release-request.json`. A push to `main` that adds or changes exactly
one request starts publication; workflow dispatch may select an already committed
request on `main`. Treat committing that approved request as the external mutation
step. Ordinary source changes and PR runs do not trigger this publisher.

The request binds the repository, successful S7 `main` push run and attempt,
immutable Actions artifact ID, source commit, v2 source manifest, release-input
hash, package version, exact retained file hashes and lengths, npm `next`, expected
dist-tags, GitHub prerelease tag, and committed release-note bytes. The runner
rejects a different current source, missing native qualification, a mismatching
existing version/tag/asset, and archive entries outside its five-file allowlist.
It installs the retained tarball with scripts disabled and checks the complete
installed contents. It does not build or repack the artifact.

GitHub publication uses the workflow's ordinary `contents: write` permission.
npm uses `NPM_TOKEN` if configured or the supported trusted-publisher identity;
the workflow does not configure trust or invent credentials. A known npm
authentication refusal remains a failed/blocked npm outcome and may retain an
exact-asset GitHub draft for review. That draft is not a public release and does
not produce a successful npm publication receipt. Other npm failures stop before
the secondary mutation. Successful npm publication is checkpointed before GitHub
handling; a retry reconciles the existing exact bytes instead of publishing them
again or overwriting conflicting assets.

The workflow retains reduced execution/identity reports on success or failure.
After public npm and GitHub identities agree, it independently downloads and
installs `hadara@next`, checks the selected version and full package contents, and
runs terminal lifecycle acceptance. Record those actual typed reports through the
release capsule's evidence owner and refresh the managed projection. Keep earlier
attempt receipts when recovering a partial publication; reconciliation alone
does not claim that the retry performed the original npm mutation.

### Partial Publication Recovery

A successful npm mutation records `<version>-npm-publication-report.json`; completed GitHub handling also records `<version>-operator-publication-report.json`. If npm succeeded and GitHub did not, do not repeat npm publication. Use `scripts/release/manual-publish-rc.sh <task-id> --github-only --retained-artifact-dir <dir> --github-repo <owner/name> --git-remote-url <remote>` with the original reports and exact artifacts. The prior npm destination, source lineage, and hashes must reconcile before the next mutation.

Record public artifact locators under `$HADARA_RELEASE_WORKSPACE/<release>/`; keep actual host paths in ignored `.hadara/local/release-workspace.json`. A reconstructed checksum, manifest, or tarball is not the original simply because its version string matches.

## Clean Checkout Package Smoke Plan

`node --import tsx tools/dev-surfaces.ts smoke clean-checkout --execute --json` uses a disposable source copy. The sequence is `npm ci`, `npm run build`, `npm run check`, `node dist/cli/main.js doctor --json`, and `node dist/cli/main.js task status --json`. Attach evidence separately, then run the strict read-only release gate.

This smoke performs no packaging or release execution: no `npm pack`, installation, publication, or external release mutation. `node dist/cli/main.js release gate --mode strict --json` is a legacy compatibility spelling; the maintained source-checkout entry is `tools/dev-surfaces.ts`.

## Executable Package Smoke Artifact Boundary

- Allowed workspace: `/tmp/hadara-package-smoke/<run-id>` or an explicitly selected disposable directory outside the source checkout.
- Package artifact paths: `tasks/<task-id>/artifacts/package-smoke/` in the current file backend.
- Redaction and audit handling: raw npm logs, secrets, private paths, and private-store details stay out of public summaries.
- Evidence/report shape: reduced `hadara.packageSmoke.v1` reports describe execution, cleanup, and failure boundaries.
- The release gate performs no package-smoke execution.

## Package Smoke Command Surface

```bash
node --import tsx tools/dev-surfaces.ts smoke package --dry-run --json
node --import tsx tools/dev-surfaces.ts smoke package --task <task-id> --json
node --import tsx tools/dev-surfaces.ts smoke package --workspace /tmp/hadara-package-smoke/<run-id> --json
node --import tsx tools/dev-surfaces.ts smoke package --keep-temp --json
node --import tsx tools/dev-surfaces.ts smoke package --from ./dist-release/hadara-<version>.tgz --json
node --import tsx tools/dev-surfaces.ts smoke package --execute --from ./dist-release/hadara-<version>.tgz --json
```

Omitting `--execute` returns a plan. Supported controls include `--timeout <seconds>`, `--attach-evidence`, and `--private-logs`. Package smoke must not be callable from MCP by default. Do not use `release smoke` as the primary command surface. The release gate must not call `node --import tsx tools/dev-surfaces.ts smoke package`.

For public consumer verification, use repo-local `package recycle --execute --package hadara@next --expected-version <version>` with explicit source/evidence/smoke roots and `--terminal-lifecycle` when terminal close acceptance is required. `hadara@latest` selects the stable channel. The recycle path uses an isolated install prefix, verifies installed identity, exercises the consumer project, and records reduced results; it must not publish or regenerate the release artifact. Broad installed graph diagnostics require `--include-graph`.

For an unpublished retained candidate, select `--package <absolute.tgz>` with
`--expected-version <version>`. The report labels `source:tarball` and verifies
the copied bytes and complete installed inventory. Registry mode records the
effective registry, pins the observed version and verifies its integrity before
installing those exact bytes. Both exercise the ordinary selected storage flow.
DB terminal retries retain revision/proof; a new request can append one receipt
and audit transaction. This differs from a file backend terminal zero-write.

## Package Metadata Release Readiness

- Package name decision: `hadara`.
- npm registry observation: the dated registry and dist-tag observation is recorded in the baseline and supported publication evidence; do not infer public state from source metadata alone.
- Current package is `private: false` and uses the MIT license.
- Current binary remains `bin.hadara` at `./dist/cli/main.js`.
- Current `files` whitelist is `dist/`, `README.md`, `LICENSE`, and `package.json`.
- Scoped fallback decision: do not silently switch names; a different name requires an explicit release-target decision.
- Version policy: `0.x.y-alpha.N` and `0.x.y-rc.N` use npm `next`; stable `0.x.y` releases use `latest` unless the release capsule explicitly selects another channel. Alpha and RC metadata use canonical nonnegative numeric identifiers. The shared release gate accepts these selected lines; the operator helper treats prereleases as GitHub prereleases and never defaults them to `latest`. Qualification does not authorize publication.
- MIT license decision: adopt MIT; `LICENSE` exists and is included in the package whitelist.
- Publish target decision: npm package first, GitHub Release second, Docker image deferred.
- Installed CLI verification must use `hadara doctor --json` and verify the selected installed version and CLI origin.

### Historical Metadata Compatibility Rules

The existing read-only gate still checks these legacy policy strings. They describe the earlier metadata transition and remain compatibility constraints, not current open tasks:

- Bootstrap metadata mode: version `0.0.0-bootstrap`, `private: true`, no package publishability.
- Release-candidate metadata mode: version `0.x.y-rc.N`, `private: false`, `files` whitelist present, `LICENSE` present, package smoke evidence present.
- T-0142 transitions `private` to false only after the package files whitelist, root README, license decision, and package-smoke evidence gates exist.
- Final `files` whitelist target: `dist/`, `README.md`, `LICENSE`, `package.json`, plus installer and portable files only after those files exist.
- Do not add `files` entries for missing installer or portable paths in T-0127.
- T-0142 performs no publish, no GitHub Release creation, no Docker image build, and no registry mutation; it transitions metadata and regenerates reduced release evidence only.
- Before adding more T-0128+ release/install/package-smoke readiness markers, prefer moving the structured readiness source to `docs/RELEASE_READINESS.md` or `docs/release-readiness.json`.

## CI Release Workflow Target Decision

- Primary release target: npm package.
- Secondary release target: GitHub Release with tarball, checksum, and manifest when those assets are selected by the release contract. npm and GitHub observations remain independent; selected assets must match the reviewed bytes.
- Deferred release target: Docker image. A future server/runtime need must justify container publication separately.
- npm publish token name: `NPM_TOKEN`.
- GitHub Release token name: `GITHUB_TOKEN` or `HADARA_GITHUB_RELEASE_TOKEN`.
- Token values must never be written to repository files, public evidence, release artifacts, logs, manifests, or context export. Report token presence only.
- Publish/deploy remains explicit approval only. A read-only gate or successful test does not authorize external mutation.
- Evidence freshness must compare evidence to the release candidate window.
- Evidence cross-check should follow this order: record exists, artifact exists, artifact schema valid, `sourceReport.ok` true when present, category/mode/result match the expected check.

The existing `release publish --mode dry-run|execute --json` report surface is distinct from the operator shell helper and committed-request Actions runner. Its guarded execute request does not itself run npm/GitHub publication. The operator helper and request runner own their explicitly authorized mutation and retained-artifact recovery paths. Other ecosystems remain descriptors or previews until their executable provider contracts are implemented.

For legacy gate compatibility, the original non-mutating design boundary remains explicit: T-0139 performs no publish, no GitHub Release creation, no Docker image build, no registry mutation, no GitHub API call, and no token loading.

## Release Artifact Output Boundary

`release artifact --execute` builds a local package; it does not publish it. Retained output requires `--output <dir>`; `dist-release/` is an ignored suggested location, not a committed artifact store. Reduced public reports bind tarball/checksum/manifest identity and must not expose raw logs or private paths. Keep the exact selected bytes through all secondary uploads and public consumer verification.

The artifact builder does not execute package publication, GitHub release creation, Docker build/push, or the install matrix. A release candidate whose source inputs changed needs a new compatible artifact and smoke evidence; version equality is insufficient.

## Installer Script Surface and Schema

These are the retained installer/portable contracts. Reserved paths and schema fields are not proof that an executable installer or every platform is implemented. The current public planner is `hadara install plan --json`; `--mode execute` returns `INSTALL_EXECUTION_DISABLED` without installer mutation.

Reserved scripts: `scripts/install.sh`, `scripts/install.ps1`. Reserved launchers: `portable/bin/hadara`, `portable/bin/hadara.cmd`, `portable/bin/hadara.ps1`.

- Installer scripts install or plan installation from a tarball or directory.
- Installer scripts must support dry-run planning before mutation.
- Installer scripts must emit `hadara.install.plan.v1` JSON for dry-run planning.
- Installer scripts must not use `sudo` by default.
- Installer scripts must not force `npm install -g`.
- Installer scripts must not mutate shell profiles or PATH by default.
- Portable launchers invoke an installed or portable HADARA bundle.
- Portable launchers do not install dependencies.
- Portable launchers do not mutate PATH.
- Portable launchers do not modify project files.

### Locations and Runtime

- Linux/POSIX/WSL prefix suggestion: `~/.local/share/hadara`
- Linux/POSIX/WSL bin link suggestion: `~/.local/bin/hadara`
- Windows prefix suggestion: `%LOCALAPPDATA%\HADARA`
- Windows cmd launcher suggestion: `%LOCALAPPDATA%\HADARA\bin\hadara.cmd`
- Windows PowerShell launcher suggestion: `%LOCALAPPDATA%\HADARA\bin\hadara.ps1`
- Default POSIX/WSL/Windows install paths are suggestions, not silent decisions.
- Windows USB portable root: user-selected removable drive, for example `L:\HADARA`.
- WSL USB portable root for `--platform usb`: user-selected mounted removable drive, for example `/mnt/l/HADARA`.
- The drive letter or mount path must not be assumed. USB install roots must be explicitly provided.
- `--platform wsl` uses Linux-style default install suggestions; mounted removable drives use the explicit USB path.
- Installer plans must validate Node 22. WSL install plans must reject Windows `node.exe` shims and use Linux Node.js.

The future DB support matrix additionally requires a verified SQLite engine, driver capabilities, filesystem/journal behavior, and actual OS execution. Passing these existing planner checks does not establish DB support; see the accepted design and baseline.

### Dry-run Schema and Mutation Boundary

- Schema id: `hadara.install.plan.v1`.
- Target paths must be public path references, not raw absolute path strings.
- `target.prefix.pathRedacted: true` is required for public install-plan output.
- `target.launcher.pathRedacted: true` is required for public install-plan output.
- `source.pathRedacted: true` is required when source path details appear in public install-plan output.
- `execution.executeEnabled` must state whether mutation is available to the current command implementation.
- `mode: execute` is schema-reserved only until an explicit later capsule implements mutation.
- T-0129 dry-run implementation must reject execute mode or return `INSTALL_EXECUTION_DISABLED`.
- The schema fixture documents a future execute mode but does not authorize installer execution.

`wouldWrite: true` describes a planned future action, not an executed write. Public JSON must not prompt or reveal private paths; raw logs stay temporary or private/local. USB plans without an explicit root fail with `USB_ROOT_REQUIRED`.

The release gate checks installer surface and schema markers only. The release gate must not execute `scripts/install.sh`. The release gate must not execute `scripts/install.ps1`. It must not create launchers or mutate install directories, PATH, shell profiles, user machines, or package registries.

## Install Matrix Smoke Plan

T-0130 defines install-matrix smoke planning only. The retained rows identify coverage that needs real execution evidence; their presence is not a support claim.

- Matrix row: Linux source checkout
- Matrix row: Linux package install
- Matrix row: WSL source checkout
- Matrix row: Windows source checkout
- Matrix row: Windows package install
- Matrix row: USB portable on Windows
- Matrix row: USB portable on WSL
- Matrix row: installed CLI major-feature smoke

Docker/Linux validation does not replace real Windows validation. USB rows must require explicit user-selected USB roots. Package-install rows are blocked until package smoke and release artifacts exist. WSL evidence must identify Linux Node.js rather than a Windows shim; source-checkout fallback invocation is not installed-launcher proof.

Matrix evidence must record platform, source kind, installer/package form, command form, and reduced public result. Raw logs and private paths must stay temporary or private/local. The release gate must not execute install matrix smoke. Record gaps explicitly and link actual per-platform observations before declaring support.

## Release Gate Evidence and Remote Observation

`node --import tsx tools/dev-surfaces.ts release gate --mode advisory|strict --json` observes existing package-smoke, clean-checkout smoke, release-artifact, and remote-CI records. It must not run checks, `npm pack`, install packages, build Docker images, publish, call providers, or invoke MCP release/package/install tools. Advisory and strict modes change the verdict, not mutation authority.

Remote CI observation is separate from local evidence; local Docker validation remains the primary reproducible check for the existing release workflow. Historical remote provenance is retained in `docs/VALIDATION_HISTORY.md`; the baseline links the observed current-source CI and Pages runs. A successful workflow for one source commit does not validate later edits or a different package artifact.

## Historical Detail

The [pre-redesign release-readiness snapshot](archive/pre-db-redesign-2026-11-28/RELEASE_READINESS.md) preserves prior version narratives, task-by-task release records, and earlier plan language exactly. Its [manifest](archive/pre-db-redesign-2026-11-28/README.md) records provenance and the SHA-256. Historical prose is never an alternate current release authority or an instruction to reopen closed work.
