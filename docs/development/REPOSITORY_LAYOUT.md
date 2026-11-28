# Repository layout and document ownership

S0 separates the shipped CLI, the documentation application, current guidance,
and preserved history. The task files are still the running file backend.

## Top-level ownership

| Path | Responsibility | Storage / packaging |
|---|---|---|
| src/ | Shipped TypeScript CLI, shared services, schemas, MCP, TUI, and harness | Builds into dist/. |
| tests/ | Product, contract, harness, and explicit HADARA-dev regression suites | Test fixtures are not operational task data. |
| tools/ | Maintainer-only release, package, and debt services | Separate entrypoint; not public product commands. |
| scripts/ | Build, measurement, release, and repository maintenance helpers | Follow the relevant runbook before mutation. |
| apps/docs/ | Documentation web app, content, assets, and its own lockfile | Independently built and deployed to Pages; excluded by the root npm files whitelist. |
| docs/ | Current operational anchors, contracts, design, and indexed history | Begin with [the documentation index](../README.md). |
| tasks/ | Existing project-owned capsules, evidence, and bound artifacts | Keep paths and bytes until verified S6 migration. |
| .hadara/ | Static protocol metadata plus explicitly ignored local state | [Metadata boundary](../../.hadara/README.md). |
| examples/ | Reusable consumer examples | Not a second HADARA operational store. |
| python/ | Existing optional bridge packaging | No Python core rewrite or new bridge release is part of S0. |

## Documentation groups

| Location | Use |
|---|---|
| docs/development/ | Dated baseline and repository contributor guidance |
| docs/design/ | Accepted target designs and interface design references |
| docs/guides/ | Optional tooling guides |
| docs/specs/ | Versioned 0.5 implementation/compatibility references, indexed separately from the new program |
| docs/archive/ | Retired plans, old snapshots, and former surfaces; never default required reading |
| docs/history/ | Previous global project/handoff records; historical, not live state |
| docs/assets/ | Repository documentation assets |

The root docs paths for workflow, Task Board, slices, contracts, release readiness,
and schemas are compatibility anchors. Runtime services, the Hermes exporter,
release gates, and existing projects read them. Replacing a full contract with a
redirect would silently remove context from those consumers, so S0 keeps the
paths and reduces obsolete content instead.

## S0 relocation map

| Previous location | Current location | Treatment |
|---|---|---|
| docs/site/ | [apps/docs/](../../apps/docs/README.md) | App moved; Pages paths, cache, build, and artifact location updated. UI/content are preserved. |
| docs/GRAPHIFY_FOR_HADARA_AGENTS.md | [docs/guides/GRAPHIFY_FOR_HADARA_AGENTS.md](../guides/GRAPHIFY_FOR_HADARA_AGENTS.md) | Optional guide, conditional reading. |
| docs/RC2_CONTRACT_FREEZE.md | [pre-S0 archive/RC2_CONTRACT_FREEZE.md](../archive/pre-db-redesign-2026-11-28/RC2_CONTRACT_FREEZE.md) | Historical RC2 record; bytes preserved. |
| Previous ROADMAP, DEVELOPMENT_SLICES, RELEASE_READINESS, RELEASE_NOTES bodies | [pre-S0 archive](../archive/pre-db-redesign-2026-11-28/README.md) | Exact originals retained; current paths have focused responsibilities. |

Historical task documents keep their original source paths as provenance. Use this
map or the source commit to resolve a moved document; do not rewrite closed task
Markdown or evidence merely to modernize links. S0 also preserves the slot registry
because its byte hash participates in existing close proofs.

## One owner for each fact

| Fact | Owner |
|---|---|
| Current task state, evidence, and handoff | Current file backend and its CLI read models |
| Source version | package.json and package-lock.json |
| Observed public release state | Bound release evidence and the release readiness projection |
| Pre-S0 observations and inventory | Dated BASELINE.md; do not update it into a live checkpoint |
| Product direction | ROADMAP.md |
| Stage order and completion | DEVELOPMENT_SLICES.md, backed by actual capsules |
| Architecture decision | DECISIONS.md; detailed target contract in design/DB_CAPSULE_STORE.md |
| Document routing | Existing .hadara/docs-registry.json plus generated DOC_REGISTRY.md |

New optional documents should be linked from an appropriate index and registered
with the existing guarded docs commands. Completed specs should be classified with
`docs complete-spec` or the appropriate status correction. Do not copy old release
snapshots into every document, add history to session-start routes, or create a
second project manifest just to make routing look cleaner.

The legacy READ_MAP remains a compact fallback that points at the canonical
registry and index. The checked-in HADARA_CONTEXT is a compatibility pointer with
no current state. An explicit `hermes export-context` can replace it with a derived
context snapshot; the path is never a separate operational authority.

## Development checks

For CLI/source work, use the [workflow's Docker guidance](../HADARA_WORKFLOW.md)
when available. On a host with the supported toolchain:

```bash
npm ci
npm run build
npm run check
```

For documentation app changes:

```bash
npm --prefix apps/docs ci
npm --prefix apps/docs test
npm --prefix apps/docs run build
```

Check local Markdown links and the document registry whenever moving current
documents. `docs doctor` reports semantic/routing issues but does not replace
Markdown link checking or the documentation app's tests and build.

## Reserved DB layout

The accepted future project layout is specified in [the store design](../design/DB_CAPSULE_STORE.md).
S2 implements only the durable ignored `.hadara/store/staging/` namespace for
explicit sealed import files. Raw-source DB contents stay private; the bounded
inspection report is the review surface. Stage files are not disposable cache
and do not select an operational backend or replace existing capsules.
S3 adds `.hadara/store/development/<name>.sqlite3` for explicit native development
stores. Creation installs and verifies a private namespace-specific `.gitignore`;
the DB and SQLite WAL coordination files are durable operational data. Requests
and disposable development transcripts can use `.hadara/local/`, but this does
not make the stores eligible for cache cleanup. No task folder or Markdown view
is created by a native DB mutation, and no ordinary task/TUI/MCP routing changes.
No store, binding, schema, or DB activation marker is created by S0. Store, objects,
backups, and attachment bindings will be durable project data. Only identified
cache/temporary subtrees are disposable: preserve private data in the current
default `.hadara/local/portable`, pending Init recovery journals, and active edit
work. Ignoring durable data in Git must never make it eligible for
cache cleanup or imply that git clone restores operational history.
