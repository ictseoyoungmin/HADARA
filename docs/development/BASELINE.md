# S0 development baseline

This is a dated observation of the repository **before S0**, not a live status
checkpoint. Observed on **2026-11-28, Asia/Seoul**. The S0 implementation capsule is
T-0799. Use [Development slices](../DEVELOPMENT_SLICES.md) for stage progress and
`hadara task status --json` for operational work selection.

## Source and publication are separate identities

| Observation | Verified value | Source |
|---|---|---|
| Pre-S0 main | `4dc8d630477825dcddd107e3023c3e1c602be71b` | [Commit](https://github.com/ictseoyoungmin/HADARA/commit/4dc8d630477825dcddd107e3023c3e1c602be71b), rechecked with `git fetch origin main` |
| Source package | `0.5.0-rc.6` | [Pinned package.json](https://github.com/ictseoyoungmin/HADARA/blob/4dc8d630477825dcddd107e3023c3e1c602be71b/package.json) |
| npm stable / next | `latest=0.4.6`; `next=0.5.0-rc.6` | `npm view hadara dist-tags --json`, 2026-11-28 |
| Public RC6 | `v0.5.0-rc.6`; draft false; prerelease true; three assets | [GitHub release](https://github.com/ictseoyoungmin/HADARA/releases/tag/v0.5.0-rc.6), read-only release API verification in T-0799 |
| Retained RC6 artifact source | `e8143c0fe86dcb29aa8f99cb70612b4bd606c800` | [T-0797 publication report](../../tasks/T-0797-publish-the-retained-rc6-bytes-to-npm-next-and-prepare-github-dr/artifacts/operator-publication/0.5.0-rc.6-operator-publication-report.json) |
| Pre-S0 main CI | Success | [CI run](https://github.com/ictseoyoungmin/HADARA/actions/runs/32646906505) |
| Pre-S0 main Pages workflow | Success, including the successful retry | [Pages run](https://github.com/ictseoyoungmin/HADARA/actions/runs/32646906515) |

The published tarball, pre-S0 main, and the S0 branch are different source subjects.
An unchanged package version does not make them the same release artifact. S0 does
not publish a package, change `latest`, or establish stable-promotion readiness.
The API-reported asset digests are metadata observations; they are not a fresh
download-and-hash verification of all asset bytes.

Release observations are attached through the normal evidence writer. The
[release readiness projection](../RELEASE_READINESS.md) consumes bound typed
observations; other current documents link to it instead of maintaining separate
npm/GitHub status tables.

## Implemented capability baseline

| Area | Implemented behavior | Boundary / evidence |
|---|---|---|
| Task lifecycle | Create/list/status, real validation evidence, guarded proof-last close, recovery, and source-currentness checks | [Task services](../../src/task/), [workflow contract](../TASK_WORKFLOW_COMMANDS.md) |
| Capsule authority | Task Board, TASK.md, task-local HANDOFF, and append-only evidence.jsonl; EVIDENCE.md is a view | [D-0016](../DECISIONS.md#d-0016-task-local-markdown-owns-inspectable-intent), [capsule implementation](../../src/task/task-capsule.ts) |
| Init v1 | Static project/document manifests, deterministic planning, reviewed apply, bounded upgrade, legacy isolation | [Init source](../../src/init/), [architecture](../ARCHITECTURE.md) |
| Evidence | Persisted v2 IDs, legacy v1 reads, structured references, text artifact byte binding, resolution semantics, and append locking | [Evidence implementation](../../src/evidence/) |
| Read interfaces | CLI JSON, shared read models, read-only terminal TUI, and MCP reads | [Services](../../src/services/), [TUI](../../src/tui/), [MCP](../../src/mcp/) |
| MCP mutation | Evidence attach only through explicit opt-in, approval metadata, and audit | [Attach contract](../MCP_EVIDENCE_ATTACH_CONTRACT.md) |
| Developer tooling | Release/package/debt tooling under tools/, separate from the shipped command surface | [Developer entrypoint](../../tools/dev-surfaces.ts) |
| Documentation site | Vite/React app, content contract tests, and GitHub Pages workflow; moved to apps/docs in S0 | [App](../../apps/docs/README.md), [workflow](../../.github/workflows/docs-pages.yml) |

The browser dashboard was removed in T-0691. A full autonomous controller, real
provider runtime, broad MCP writes, cloud queue, and private evidence encryption
are not implemented product capabilities. Deterministic provider/harness scaffolds
do not establish those capabilities.

The obsolete `.hadara/state/current.json` authority was superseded by D-0016.
There is no current runtime reference to that filename. This repository itself
still uses the legacy scaffold and `.hadara/docs-registry.json`; the current
product can create Init v1 projects, but S0 does not silently adopt this repository
by introducing `.hadara/project.json` or `.hadara/documents.json`.

## Immutable migration inventory

Counts below come from the pre-S0 Git tree, before T-0799 was created. They describe
tracked working-tree files, not Git history/object storage. Nested consumer
projects under task artifacts are excluded from the top-level capsule count.

| Measure | Pre-S0 count |
|---|---:|
| Tracked files | 7,402 |
| Files under tasks/ | 6,729 (90.9%) |
| Tracked bytes | 24,428,262 |
| Bytes under tasks/ | 14,274,795 (58.4%) |
| Markdown under tasks/ | 5,590 |
| Immediate capsule Markdown files | 5,496 |
| Top-level capsules | 796 |
| Evidence records in immediate capsule indexes | 4,286 |
| v1 / v2 evidence records | 1,015 / 3,271 |
| JSON parse errors in those indexes | 0 |

Four historical capsules have no evidence.jsonl: **T-0001, T-0003, T-0006, T-0007**.
The importer must retain their incomplete provenance and must not manufacture
passing evidence. S1 and later tasks increase the live totals; migration must
inventory its own frozen source instead of treating these baseline numbers as
forever-current acceptance counts.

Before cleanup, the roadmap, development slices, release readiness, and release
notes mixed accumulated history with current guidance. Their exact originals are
preserved in the [pre-S0 archive](../archive/pre-db-redesign-2026-11-28/README.md).
The old slice log stopped at T-0728 while the Board reached T-0798. Neither task
counts nor historical test counts are a product-completion percentage.

## Unresolved observations and follow-ups

| Item | State at S0 | Required resolution |
|---|---|---|
| RC6 public installed-package recycle | Unverified follow-up from T-0797 | Run the published consumer package through command-generated terminal lifecycle acceptance; attach actual evidence before a stable-promotion claim. |
| First hosted Pages workflow | Resolved observation | T-0798's operator waiting note predates the successful hosted run; retain the closed handoff bytes and record the later observation here. |
| Hosted site browser/access QA | Not performed in S0 | Treat visual/access verification as separate from Actions success; execute if required by later release review. |
| DB store and export | Accepted design only | Implement S1-S7; no SQLite authority exists after S0. |
| Old published writers | No retroactive fence | Qualify a compatible maintenance writer and a verified entrypoint before any DB cutover; detect shadow file writes without auto-merging. |

Later observation (2026-11-29 KST): T-0807 completed that RC6 consumer follow-up
against the official registry's exact bytes and all installed files. See
[current release readiness](../RELEASE_READINESS.md#release-follow-ups) and
`ev:T-0807:eb7845ca6c2a4800a6aaf10b`. The dated baseline row above records what was
known at S0; this later success is not a publication or promotion of the 0.6 source.

## Runtime and platform support

| Surface | S0 evidence / commitment |
|---|---|
| Current CLI | Existing Node 22 guidance and Ubuntu/Node 22 CI are retained. No engine requirement is changed in S0. |
| Local S0 validation | Host Node 24.22.3; the full source/contract gate and docs app passed with isolated Node 22.23.5 on Linux. Docker is unavailable. T-0799 records actual checks, the earlier failed attempts, and the targeted environment-warning adjustment; these results are not inferred from the old CI. |
| Proposed SQLite driver | One node:sqlite adapter is the first candidate. S1 must qualify the precise Node patch, SQLite engine, required API, and OS combination before freezing support. |
| DB target environments | Linux native, Windows native, and WSL Linux-local filesystems require actual locking, crash, backup, and restore checks. They are not passed merely because the design names them. |
| Shared live DB | Multiple hosts/network shares and simultaneous Windows/WSL access to one live DB are outside the initial support contract. Use verified offline transfer. |
| Other environments | macOS and live writes on removable filesystems require explicit qualification; USB can carry verified backups/bundles. |

See [the accepted design](../design/DB_CAPSULE_STORE.md) for exact durability,
backup, object, binding, and support gates. The next implementation unit is S1's
typed domain and storage boundary; S0 does not pre-create a runtime database.
