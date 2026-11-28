# ARCHITECTURE

## Product Boundary

HADARA is a local-first evidence control plane for trustworthy agentic development. It owns the project-local facts and proof that let operators answer: what is active, what changed, what was validated, what can close, and what the next session should do.

It is not positioned as a full agent controller, provider runtime, cloud queue, or general shell-execution platform. Those broader surfaces remain deferred because the current product advantage is portable state, bounded context, evidence integrity, and guarded workflow transitions across whatever coding agent or human operator a project chooses.

## Layers

```mermaid
flowchart TD
  A["Human operators and coding agents"] --> B["CLI · TUI · MCP"]
  B --> C["Task · Evidence · Docs · Policy services"]
  C --> D["Selected capsule store and static files"]
  C --> E["Harness and release gates"]
  E --> F["Bounded deterministic provider fixtures"]
```

MCP remains read-only by default, with the separately gated evidence-attach exception. The diagram describes implemented boundaries; it does not imply autonomous provider or shell execution.

## Current Runtime

S0 accepted the storage contract in [D-0018](DECISIONS.md#d-0018-project-owned-capsule-store-with-on-demand-document-views). S1 introduces a typed legacy storage boundary and corrects validation-attempt identity, source applicability and task-scoped document routing. Existing file projects retain their authority until explicit migration. The dated S0 source/release observations are recorded in the [development baseline](development/BASELINE.md); [T-0801](../tasks/T-0801-establish-typed-capsule-storage-boundary-and-reliable-validation/TASK.md) records S1 evidence.

S2 adds a versioned SQLite staging schema, full legacy source capture, stable task
identity, explicit unresolved references, and bounded import/inspection commands.
[T-0802](../tasks/T-0802-implement-staged-sqlite-capsule-import-and-inspection/TASK.md)
records its implementation and validation. A staging store never selects the
backend for ordinary task, TUI, or MCP commands.

S3 adds native transactional development stores, shared typed readiness, durable
validation intents/results, and atomic final revisions/close proofs.
[T-0803](../tasks/T-0803-implement-transactional-sqlite-capsule-writes-and-close/TASK.md)
owns its evidence. The explicit `store create/write/read/validate` commands work
without capsule Markdown. They do not change the default backend.

S4 connects explicit development-store reads in CLI, MCP, and TUI to one
transactionally coherent snapshot. Deterministic document views and private edit
drafts remain projections; only explicit apply imports authored fields through
the S3 mutation owner. [T-0804](../tasks/T-0804-implement-shared-sqlite-reads-and-revision-guarded-documents/TASK.md)
owns its implementation and evidence.

S5 supplies consistent private snapshots, generation-fenced restore, explicit
exchange, linked workspaces and fixed CI proof input. S6 connects those owners to
ordinary project commands and new Init v1 projects. `project-store-authority`
validates the static declaration, selected registry, binding, checkout/environment,
store identity and retained legacy shadow. `project-store-cutover` owns reviewed
migration, backup verification, binding publication, recovery and rollback.
Native transaction commit and authority publication share `project-store-gate`;
child execution remains outside that gate.

Schema 4 adds immutable historical import tables alongside native revisions.
Imported bytes and historical proofs stay distinguishable from current native
execution. Explicit adoption/resolution keeps permanent task identity while
requiring new applicable evidence. Schemas 2/3 remain readable under their
existing development-store contracts; sealed schema-1 staging is never upgraded
in place. The repository's historical development capsules remain in their
original file authority; feature implementation does not silently migrate them.

Authority resolution reads only the store identity after header, compatibility
and structural checks; it does not construct a task reader or certify historical
content. An actual store open validates the complete retained history, and every
subsequent read or native write transaction validates its own history snapshot
and connection identity before using it. No successful check survives a
transaction boundary. The history validator compares every reconstructed column
and decodes each retained evidence ledger once per invocation. Bounded Board
views project historical summaries without loading their evidence; the complete
corpus validation still covers records outside the displayed page.

Implemented:

- CLI seed
- Path resolver
- Audit writer
- Redaction
- Policy classifier seed
- Policy execution preflight
- Provider contract
- MockProvider
- ScriptedProvider
- Provider fallback executor
- Task Capsule creation
- Task Capsule draft/done validation
- Evidence append and managed public text artifact copy
- Evidence index schema validation
- Explicit `validation run` command execution, bounded capture, and evidence recording; direct-result mode records an already-run assertion instead of launching a command
- Handoff update
- Hermes context export
- CLI JSON envelopes for core commands
- Deterministic harness replay scaffold
- Deterministic fake-shell observation harness
- Minimal deterministic agent loop over ScriptedProvider and fake shell observations
- Read-only MCP stdio server and read tools
- Opt-in MCP evidence attach with approval metadata and private audit records
- Adaptive task-status read model; top-level `status` is a deprecated alias, not a second evaluator
- Integrated read-only terminal TUI with snapshot, interactive, cache, and shared read-model paths
- Release artifact, package smoke, clean-checkout smoke, release gate, dry-run, and approval-gated publish planning surfaces
- Context graph, code index, exact source slices, bounded routing models, and local caches; public work selection starts with `task status`
- Document registry, read maps, managed section patch plans, and protocol consistency diagnostics
- Backend-selected task routing: logical DB snapshots or preserved file-mode Task Board/capsule/handoff sources
- Init v1 canonical model, deterministic plan/report contract, and reviewed safe-apply transaction
- Explicit schema-2/3 development stores and schema-4 project stores with revision/state checks, historical preservation, immutable evidence, idempotent receipts and guarded atomic close

Partially implemented:

- Agent Controller: bounded deterministic loop exists; full autonomous controller is deferred.
- Tool Runtime: fake shell observations and policy preflight exist; a general agent-controlled execution runtime is deferred. Explicit CLI validation execution is a separate implemented surface.
- MCP bridge: read tools and opt-in evidence attach exist; broad write tools, shell execution, and provider calls remain deferred.
- Context routing: bounded and cache-backed paths exist; cold/live graph reads remain filesystem-sensitive on mounted workspaces.
- Release automation: artifact and readiness surfaces exist; public publish mutation remains operator-approved and intentionally narrow.

Not implemented:

- Full Agent Controller
- Real provider adapters
- Tool runtime execution engine
- Broad write-capable MCP tools
- Private evidence encryption
- In-place live schema upgrades, broad divergent merge, WSL qualification and live cross-environment/shared-network stores

## Portable/Project Store Boundary

### Portable Store

`data/` is relative to the resolved portable root. That root is the explicit
portableRoot, then HADARA_HOME, then `.hadara/local/portable` by default
([path resolver](../src/core/paths.ts)). Its private evidence, configuration,
secrets, sessions, and audit records are durable user data, including when the
default location is inside ignored `.hadara/local/`. They are not cache.

### Project Store

`docs/`, `tasks/`, static `.hadara/` protocol metadata, and intentional agent context files belong to the project repository. Removed global state checkpoints are historical records, not current store paths.

For unmigrated file projects, `docs/TASK_BOARD.md`, Task Capsules and task-local `HANDOFF.md` remain canonical. SQLite projects instead own capsule/evidence/revision/proof data in their ignored durable DB and generate those document views explicitly. Static configuration and human-authored source/design documents stay in Git. A clean clone with a SQLite declaration but no binding/store fails visibly until explicit restore or workspace attachment.

Evidence records in `evidence.jsonl` are append-only canonical evidence; generated `EVIDENCE.md` is a human summary. Physical capsule paths are still part of current lifecycle/read contracts. Existing `tasks/` and artifact paths therefore remain in place through S0 and until a later validated migration.

### Typed Legacy Boundary

The S1 capsule domain has no required directory or file path. The legacy read adapter supplies typed observations plus a separate compatibility envelope for existing `task.read.v1` and `task.list.v1` consumers. Mutations delegate to the existing create, evidence and guarded-close owners; their locks, policy checks and public reports remain in force. Read-only consumers do not import mutation orchestration. A legacy content digest is an observation, not a persistent revision counter, atomic multi-file snapshot or CAS guarantee.

Validation distinguishes a check, an individual attempt and the request recording that attempt. New executions always produce distinct attempts. New result-recording requests compare canonical payloads on replay. Executed and asserted provenance stay distinct; new executed checks record bounded before/after source digests and readiness checks their current applicability. These fingerprints exclude declared operational outputs and do not cover ignored dependencies or the full environment. Historical unbound evidence is preserved with its original limitations.

Document routing preserves declared authority and uses explicit task links or registry task mappings for task applicability. Globally active specs and title-word overlap cannot override `only-when-linked`; historical and completed references remain conditional.

### S2 Staged SQLite Boundary

`storage/legacy-import` captures the complete current capsule inventory and the
relevant Board/configuration provenance into bounded memory. Pure legacy parsers
produce the typed projection from those captured bytes; raw sources, unknown
fields, physical evidence line numbers, and compatibility IDs remain separately
retained. The schema stores immutable initial revisions, evidence, per-reference
artifact visibility/availability, import receipts, and unresolved references.
Existing aliases map to permanent task IDs. Imported proofs remain historical.

An explicit reviewed plan publishes a new DB under `.hadara/store/staging/`.
Import uses a transaction with qualified SQLite settings, checks the source again,
and publishes only a completed sealed file without replacing an existing target.
The same source and target reuse the original receipt; changed input requires a
new target. Reads verify the sealed store and its retained source hashes. They
never initialize, migrate, repair, or create SQLite sidecars. S2 stores do not
accept ordinary domain mutations. The schema-2 development WAL store is a separate
S3 surface; live recovery and default activation remain later gates.

Private artifacts recorded by the corrected file writer have an opaque immutable
manifest binding to their canonical evidence ID. The writer completes the blob
and manifest before appending the canonical evidence row. Import verifies only
explicitly linked private objects; old unlinked private material remains
unresolved. Public inspection exposes bounded metadata and counts, with raw
sources, evidence payloads, and private storage references omitted.

### S3 Transactional Development Boundary

`storage/sqlite-operational-store` owns native schema-2/3 state in an explicitly
created `.hadara/store/development/<name>.sqlite3`. Requests bind project/store
identity, generation, actor/workspace labels, operation ID, and request key.
Current revision and per-task state version are checked in short WAL transactions;
immutable revision/evidence/object/proof records, current pointers, operation
receipts, and audit facts commit together. No Markdown is emitted by a write.
The labels record provenance; they do not provide authentication or lease fencing.

The shared validation executor observes real child processes independently of
either persistence adapter. A DB attempt commits its intent before execution and
records its result afterward. Replaying a pending intent never relaunches the
process; interruption and late results remain explicit facts. Readiness evaluates
actual declared checks, explicit acceptance decisions, evidence relations, and
handoff actions. Final close freezes a proof against the new final revision and
rechecks the observed task state before commit. Historical verdict and current
source/evidence applicability remain separate.

S3 supports bounded inline immutable UTF-8 attachments with per-reference
visibility. Its readers verify bytes and stored record digests. Live WAL reads
are domain-read-only and may use SQLite coordination sidecars; sealed S2 reads
retain their zero-filesystem-write contract. Neither reader initializes a missing
store or upgrades it. The development namespace has its own private Git-ignore
policy, and create rejects a target that remains tracked in the Git index.

### S4 Shared Reads and Documents

`storage/sqlite-operational-reader.readView` reads Board metadata, counts, and
selected capsule content/evidence/proof in one SQLite read transaction. The
shared `services/operational-read-model` owns public field allowlists, redaction,
logical capsule references and snapshot identity. Existing S3 `store.read`
retains its envelope while consuming this same owner. Explicit DB MCP uses
versioned `hadara.store.read` and `hadara.store.render` tools; its profile omits
legacy path-based tools and rejects evidence attachment. The DB TUI bypasses
legacy task readers and caches and supports Board and document navigation.

`services/operational-render` is a pure renderer for TASK, HANDOFF, EVIDENCE and
Board views. Output contains template/schema/visibility/snapshot provenance and
no render-time clock or local DB path. Snapshot identity includes relevant evidence
and proof applicability; a revision number alone does not freeze later evidence
or changes to the source being checked. Unrelated task writes do not alter a
selected capsule view. Public views are inspection material, not recovery bundles.

Explicit exports are completed in a temporary file and published without
overwriting any different target. Identical bytes can be reused; post-publication
errors retain the completed output metadata. Private edit drafts preserve exact
authored text with stable section/item identities, immutable base metadata,
readable narrative Markdown and typed JSON sections. Unknown sections fail
explicitly. Apply verifies immutable historical base content before using the
normal expected-revision/idempotency writer, so a successful replay works even
after the capsule advanced. Neither a conflict nor a successful apply rewrites
the submitted draft. Lifecycle completion, evidence and proof remain noneditable.

### Accepted Default DB Target — Not Active

[DB Capsule Store](design/DB_CAPSULE_STORE.md) defines the accepted S1-S7 contract. A migrated project will use typed services over one SQLite store, with immutable capsule revisions and evidence, short atomic domain writes, and explicit Markdown views. Static project configuration, registered human documentation, and source code stay in Git.

The future project store, objects, worktree bindings, and backups are durable ignored data. Only identified cache subtrees are disposable; preserve existing private portable data and pending recovery journals under `.hadara/local/`. Missing stores do not mean empty projects. Backup/restore, complete exchange bundles, private export filtering, qualified runtime support, and legacy-writer fencing are prerequisites to changing authority.

The current file backend remains valid for unmigrated projects. There is no canonical file/DB dual-write mode, no automatic branch-dependent fallback to an old writer, and no automatic multi-host merge. CLI/TUI/MCP will share the same snapshot model; storing capsules in a DB does not expand TUI or MCP mutation permissions.

The target model separates authored content/acceptance from derived recaps and machine-owned lifecycle transitions. It also separates the recorded proof verdict, current subject applicability, evidence availability and later delivery observations. Adding a PR or merge observation need not rewrite closed substantive handoff content; deployment must still finish before close when it is itself an acceptance condition. S3 implements these proof/revision semantics in explicit development stores; they are not claims of atomic file-backend behavior or default backend activation.

### TUI Boundary

The TUI is a read-only terminal work console over existing HADARA read models. Its integrated implementation lives under `src/tui/` and shares services rather than inventing a separate data source.

The TUI must not execute shell commands, call providers, call MCP tools, mutate Task Capsules, write evidence, update handoff, run releases, or treat terminal cache/state as committed evidence. Any TUI cache must stay in ignored machine-local state such as `.hadara/local/tui/`.

### Init v1 Transaction Boundary

Init planning is a zero-write operation. Apply consumes the same generated artifacts and a reviewed plan hash, then recomputes the plan under a project-local lock before mutation. Greenfield and explicitly adopted, conflict-free brownfield projects are supported; a conflict rejects the whole plan.

The apply transaction journals each exact planned path before mutation, writes files through same-directory atomic rename, validates the resulting project config and document registry, and rolls committed entries back in reverse order on failure. Lock and journal state is runtime-only under `.hadara/local/` and is removed after success or complete rollback.

Re-init and upgrade share that transaction but have distinct ownership. Base init is a checksum-preserving no-op for a complete Init v1 project and refuses to repair partial state or change preset/profile configuration. `init upgrade` derives repair inputs from the current canonical project configuration and document registry—not `presetOrigin`—and may create missing core artifacts, refresh HADARA-managed files or the exact AGENTS managed block, regenerate READ_MAP, and append the runtime ignore rule. It preserves configuration, registry bytes when present, Task Board content, and optional user-authored documents.

Init v1 authority is the validated `.hadara/project.json` plus `.hadara/documents.json` pair. `presetOrigin` is scaffold provenance, while any basic/standard/governed label is a derived compatibility view only. Capability invariants belong to the canonical project validator; profile classification must not select document-routing authority or canonical write behavior. `READ_MAP.md` remains a generated projection and its absence is projection drift rather than an alternate authority.

Init v1 Task Boards use one schema-aware lifecycle boundary: `task create` projects immutable identity, compact explicit targets (default `project`), capsule path, Draft status, and `Result=-`; valid close projects Done plus only the exact optional `TASK.md` Close Summary. Legacy five-column Boards remain compatibility inputs whose Notes and extra cells are preserved, not reinterpreted as Result.

Task close projects lifecycle state into Task Capsule docs, `docs/TASK_BOARD.md`, readiness evidence, and close proof only. Development Slices participates only when it explicitly links the task. Fresh Init never gains optional global prose documents through close.

### S5 Recovery, Transfer and Workspace Ownership

`storage/sqlite-operational-transfer` validates bounded immutable row/object
closure and the exact supported schema. `sqlite-operational-recovery` owns
consistent snapshot capture and verified new-path restore with generation and
runtime fences. `sqlite-operational-exchange` owns atomic compatible-history
imports and their separate immutable destination receipts. New/restored stores
use schema 3; existing schema-2 stores remain explicit supported inputs.

`services/operational-store-selection` resolves local targets or an explicitly
registered `@attached` target. The workspace owner verifies Git administration,
static identity and store generation on each open; transports cannot invent
fallback authority. Recovery/exchange services own private namespaces, bundles
and public JSON reports. The recovery-policy service guards public mutation
entry points and records filesystem recovery outcomes separately from domain
receipts and close proofs. A failed post-close backup cannot roll back or conceal
the committed close. Default task routing and S2 inspection remain separate.
