# HADARA Documentation Archive

This directory preserves completed or superseded planning material without presenting it as current implementation guidance.
Archive files are never default required reading. Use them only for historical investigation or when a current document links to a specific record.

## Committed archive map

| Previous location | Archive location | Reason |
|---|---|---|
| `docs/specs/0.3.0/` | `docs/archive/specs/0.3.0/` | Completed Phase 7 and 0.3.0 planning. |
| `docs/specs/0.3.1/` | `docs/archive/specs/0.3.1/` | Completed Phase 8/state-governance planning. |
| `docs/specs/0.3.3/` | `docs/archive/specs/0.3.3/` | Implemented context, lifecycle, and dogfood specifications. |
| `docs/specs/0.3.4/` | `docs/archive/specs/0.3.4/` | Completed agent-UX hardening specification. |
| `docs/specs/0.4.0/` | `docs/archive/specs/0.4.0/` | Implemented 0.4.0 productization and state-first design. |
| completed agent-UX / proof-reliability plans | `docs/archive/specs/agent-ux/`, `docs/archive/specs/rc3-proof-reliability/` | Completed supporting workstreams. |
| tracked root next/handoff refactor plan | `docs/archive/specs/root/` | Completed command-priority refactor planning. |
| `docs/REFACTOR_LOG.md` | `docs/archive/history/REFACTOR_LOG.md` | Historical log already classified never-default. |
| Pre-S0 ROADMAP, DEVELOPMENT_SLICES, RELEASE_READINESS, RELEASE_NOTES | [pre-db-redesign-2026-11-28/](pre-db-redesign-2026-11-28/README.md) | Exact source snapshots before the DB program and document consolidation. |
| `docs/RC2_CONTRACT_FREEZE.md` | [pre-db-redesign-2026-11-28/RC2_CONTRACT_FREEZE.md](pre-db-redesign-2026-11-28/RC2_CONTRACT_FREEZE.md) | Completed RC2 freeze; original bytes retained. |

Current [docs/specs](../specs/README.md) retains implemented RC2, RC3, and RC6
compatibility references at their stable paths. The accepted storage program is
in [docs/design/DB_CAPSULE_STORE.md](../design/DB_CAPSULE_STORE.md), with its execution
sequence in [Development Slices](../DEVELOPMENT_SLICES.md).

## Workspace-only archive

Previously ignored or untracked local planning/evaluation material is preserved under `docs/archive/local-specs/` (plus the pre-existing permission-bound `docs/archive/specs/temp_plan/`) and remains ignored by Git. This prevents local evaluation artifacts and image baselines from becoming release contents while removing them from active spec discovery.

## Rules

- Do not add archive documents to default Required Reading.
- Do not edit archived source to make it look current; add a current decision or spec instead.
- Active documents and command registry entries must use the archive path when they intentionally reference preserved history.
- Historical Task Capsules may keep their original path text; this map is the compatibility pointer.
