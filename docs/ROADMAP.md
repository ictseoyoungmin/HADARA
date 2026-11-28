# ROADMAP

## Product Direction

HADARA preserves a project's work, evidence, and continuation across human operators, coding agents, and sessions. The next program makes that continuity less expensive to maintain: capsules become structured work objects in a project-owned database, and Markdown becomes an output requested for review or exchange.

The accepted target is [D-0018](DECISIONS.md) and the [DB capsule-store design](design/DB_CAPSULE_STORE.md). [Development Slices](DEVELOPMENT_SLICES.md) owns the S0-S7 implementation order and status. [Development Baseline](development/BASELINE.md) records the dated source, published artifacts, current capabilities, and unresolved follow-ups. This roadmap owns direction and completion conditions, not a second copy of release or task state.

## Current Product and Target Product

The 0.5 baseline uses file-backed capsules. The 0.6 storage program adds S3–S7
database lifecycle, document views, recovery/exchange and explicit project
cutover; new Init v1 projects select SQLite. Exact source, candidate and public
package identities are recorded in Release Readiness. Existing projects retain file
authority until an explicit verified migration. S7 owns external dogfood,
measured workflow costs and candidate qualification; publication and promotion
require their own explicitly authorized release step.

Preserve these existing guarantees throughout the transition:

- `task status` is the normal ingress for selecting and resuming work.
- Validation and durable evidence support acceptance; a prose claim of completion is insufficient.
- Task status and a valid close proof remain distinct. Repeated close must preserve terminal semantics and refuse stale plans.
- CLI, TUI, and MCP consume shared read models with explicit write boundaries.
- Project state belongs to the project. Installation preferences and private runtime data do not become an alternative task authority.
- Source code, human-owned design and policy documents, and static project configuration remain ordinary Git files.

## DB Capsule-Store Program

### Establish the contract before changing the default

S0 fixes the current baseline and storage decision. S1 separates typed task semantics from file paths and freezes the store and report interfaces while retaining the file backend. S2 imports legacy data into a staged database and preserves original identity, evidence, unknown sections, and incomplete records without falsely declaring them healthy.

### Make the complete user path usable

After the importer, S3 implements transactional writes and close, S4 provides shared reads and on-demand document editing/output, and S5 provides backup, restore, exchange bundles, worktree attachment, and CI proof input. These tracks may overlap where their contracts are stable. A database writer alone is not a usable replacement for the current product.

S3–S5 development surfaces are explicit selections and do not enable the default
DB backend. S4 document export is a public inspection view; private edit drafts
and revision-guarded imports are authoring tools. None of these outputs substitutes
for S5's separately verified consistent backup, object closure, complete exchange or restore contract. S5 development stores use schema 3 and preserve existing schema-2 authority. S6 project stores use schema 4 to retain lossless imported history; actual cutover, old-writer transition and outstanding platform gates remain explicit.

### Cut over only after recovery and exchange work

S6 makes migration explicit, selects one writer authority, checks old-writer compatibility, and performs any separately selected Git cleanup. S7 validates actual work in external projects and supported operating environments before a release candidate is promoted. The exact deliverables and gates are in [Development Slices](DEVELOPMENT_SLICES.md).

## Release Boundaries

- S0 does not change the package version or publish a new artifact. A source checkout containing new documentation must not be presented as byte-identical to an earlier published package.
- Preserve existing 0.5 file projects while explicitly selected/new Init v1 projects use the implemented DB authority. T-0808 selects `0.6.0-alpha.2` for imported-history read improvements and transaction integrity; its exact qualification and subsequent publication remain separately recorded. Alpha and RC publication use `next`; stable versions use `latest`.
- Do not switch the default backend after S3 alone. Read/edit/export, backup/restore, exchange, old-writer fencing, and legacy/fresh-project migration must be ready together.
- Code and static docs travel with Git. A clean clone without an operational store must report that state explicitly and explain how to attach or restore the project's work history.
- Published artifacts remain immutable. Package publication, public consumer verification, source CI, and documentation-site deployment are separate observations with separate completion evidence.
- The dated RC6 public installed-package follow-up is resolved by T-0807's actual registry-bound consumer run, as recorded in [Release Readiness](RELEASE_READINESS.md#release-follow-ups). Candidate verification remains separate from that immutable public artifact.

## Product Completion Criteria

The storage program is complete when a task can be created, authored, validated, handed off, closed, and resumed without a physical capsule directory. Removing exported Markdown must not change its revision or invalidate its proof. Normal lifecycle operations must not generate or update tracked HADARA capsule Markdown.

The same work must survive conflicting edits, repeated requests, interrupted transactions, a different restore location, and the selected Windows/Linux/WSL support matrix. Imported evidence must keep its identity and meaning. Missing or corrupt stores must not be reported as empty successful projects.

Measure the user cost: tracked-file churn, required reads and context size, manual bookkeeping, incorrect next-work recommendations, and recovery intervention. Establish cold/warm status and list latency at 1,000 and 10,000 capsules on fixed hardware before setting performance budgets. Test counts and historical Done percentages are not product-completion metrics.

## Deferred Boundaries

The storage program does not reopen the removed browser dashboard or add a full agent controller, model/provider hosting, cloud queue, broad MCP writes, multi-host database replication, CRDT, or a general event-sourcing platform. TUI and MCP retain their current permission boundaries. New database support does not imply live SQLite access across Windows and WSL processes or a shared network filesystem.

`hadara-capsulet` remains a separate lightweight Markdown product. An explicit exchange adapter may be considered later; its users do not need the HADARA database merely to use Capsulet. The current documentation site lives under `apps/docs/` and does not need a second parallel implementation.

## Planning History

The [pre-redesign roadmap](archive/pre-db-redesign-2026-11-28/ROADMAP.md) preserves the original version-by-version and phase-by-phase narrative exactly. The [archive manifest](archive/pre-db-redesign-2026-11-28/README.md) identifies its source commit and content hash. Historical capability tracks are reference material, not current prerequisites or authorization to reopen completed work.
