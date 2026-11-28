# HADARA documentation

Use this index to choose a document by its purpose. Start ordinary task work with
`hadara task status --json`; reading this entire documentation tree is not a prerequisite.

## Current development

| Need | Read |
|---|---|
| Verified starting point for the storage redesign | [S0 baseline](development/BASELINE.md) |
| Product direction and release boundaries | [Roadmap](ROADMAP.md) |
| Implementation order and stage completion | [Development slices](DEVELOPMENT_SLICES.md) |
| Current runtime and accepted target | [Architecture](ARCHITECTURE.md) |
| Why the storage authority is changing | [Decisions, D-0018](DECISIONS.md#d-0018-project-owned-capsule-store-with-on-demand-document-views) |
| DB, capsule, migration, recovery, and writer contracts | [DB capsule store design](design/DB_CAPSULE_STORE.md) |
| Where source, applications, documents, and history belong | [Repository layout](development/REPOSITORY_LAYOUT.md) |

The current runtime still uses file-backed capsules. D-0018 is accepted for staged
implementation; it does not activate SQLite or remove existing task files.

## Use HADARA

| Need | Read |
|---|---|
| Install and complete a first capsule with the 0.5 CLI | [Getting started](GETTING_STARTED.md) |
| Daily work and validation | [Workflow](HADARA_WORKFLOW.md) |
| Status, evidence, close, and write ownership | [Task command semantics](TASK_WORKFLOW_COMMANDS.md) |
| Registered document routes | [Generated registry](DOC_REGISTRY.md), or `hadara docs required-reading --json` |
| Optional Graphify assistance | [Graphify guide](guides/GRAPHIFY_FOR_HADARA_AGENTS.md) |
| Published guide application | [Documentation app](../apps/docs/README.md) |

## Reference contracts

These paths remain stable because the CLI, context export, tests, and existing
projects reference them. Read only the contract relevant to the selected task.

| Contract | Scope |
|---|---|
| [CLI JSON](CLI_JSON_CONTRACT.md) | Implemented command/report semantics |
| [MCP bridge](MCP_BRIDGE_CONTRACT.md) | Current callable read tools and transport boundary |
| [MCP evidence attach](MCP_EVIDENCE_ATTACH_CONTRACT.md) | Opt-in write, approval, artifact, and audit constraints |
| [Schemas](SCHEMAS.md) | Current schema inventory and compatibility classes |
| [Security](SECURITY_MODEL.md) | Current invariants and separately gated DB constraints |
| [Release readiness](RELEASE_READINESS.md) | Evidence-derived release projection and maintainer runbook |
| [Release notes](RELEASE_NOTES.md) | Published RC6 behavior and release history |
| [Operational debt](OPERATIONAL_DEBT.md) | Maintainer-only debt registry and gate semantics |
| [TUI design](design/TUI_DESIGN_NOTES.md) | Read-only terminal interface |
| [Versioned specifications](specs/README.md) | Implemented 0.5 compatibility references |

## Historical records

[Archive](archive/README.md) contains retired plans and preserved pre-S0 source
documents. [History](history/) contains previous shared state and handoff records.
Neither is default required reading. Historical paths inside closed capsules are
retained as provenance; the [layout map](development/REPOSITORY_LAYOUT.md) records
their replacement locations.

[Task Board](TASK_BOARD.md) and `tasks/` remain the current file backend's operational
store. Their historical size is addressed by the gated DB migration, not by moving
or deleting them during documentation cleanup.
