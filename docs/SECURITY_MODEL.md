# SECURITY_MODEL

## Default Mode

Assisted mode.

## Invariants

- Never execute destructive commands automatically.
- Never print secrets into logs.
- Never write outside project root unless the user explicitly configures a path.
- Keep installation-owned portable/private state under the resolved portable root's `data/`. The default portable root is `.hadara/local/portable` unless explicitly configured or overridden by HADARA_HOME. Private evidence, secrets, sessions, and audit are durable data even under `.hadara/local/`; delete only identified disposable cache subtrees and preserve pending recovery journals.
- Keep reproducible project state under `docs/`, `tasks/`, `.hadara/`, and context files.
- Public Task Capsule artifacts must be UTF-8 text and pass secret-pattern scanning before they are copied.
- Binary evidence and secret-bearing evidence must stay private until a dedicated sanitized artifact policy exists.
- New private file-mode artifacts are prepared as complete blob/immutable manifest pairs before the canonical evidence append. An opaque binding ties the manifest to the canonical task/evidence ID and expected bytes; public projections omit the binding. A failed preparation cannot leave a successful canonical reference to unfinished material. Unreferenced preparations can remain after interruption and require explicit later recovery; this is not a filesystem-wide transaction. Historical unbound manifests remain readable under their original contract and are not guessed into import relations.
- Private evidence source artifacts are copied into the private portable store only when the source resolves inside the project boundary by default.
- External absolute private evidence paths may be recorded only as sanitized committed evidence metadata unless a future explicit override policy is added.
- Explicit CLI `validation run -- <command...>` is implemented: it launches the supplied executable/arguments in the project root with a timeout and bounded capture, records the actual outcome, and redacts output/argument previews by default. It is not an autonomous general tool runtime or an MCP shell capability. Treat the supplied command as an authorized execution request, not as read-only diagnostics; the wrapper is not a sandbox or a guarantee that every child action passes policy preflight.
- `validation run --direct-result` records an asserted result from a command executed outside the wrapper; it does not prove the wrapper executed that command. `evidence add-command` likewise records an already-run result.
- New validation attempts preserve typed executed/asserted provenance and use distinct attempt IDs. Replaying a new result-recording request with different canonical content is a conflict; legacy keys keep their existing compatibility behavior. Assertions cannot automatically resolve wrapper-executed failures.
- Source fingerprints cover a declared Git-discovered input set before/after execution. They exclude operational task/evidence outputs and ignored dependencies, do not store the full environment, and do not establish a filesystem lock, hermetic execution or retained source bytes. Symlinks, submodules, capture limits and unavailable Git must be reported honestly. Readiness must not treat a formerly bound but now unverifiable pass as a legacy unbound exception.
- A separate `evidence from-command` surface and general agent tool-runtime execution remain deferred. Any such implementation needs an explicit execution contract, policy integration, bounded output, and private-log handling; the historical proposal is `docs/archive/retired-2026-07-26/EVIDENCE_FROM_COMMAND_DESIGN.md`.
- Init v1 apply requires a reviewed plan hash; brownfield apply additionally requires explicit adoption confirmation. Apply recomputes the plan under a project-local lock and rejects stale, conflicting, or partially safe plans before writes.
- Init v1 paths must remain inside the resolved project root, must not traverse symbolic-link path segments, must not collide by case, and must not create nested HADARA projects. Transaction locks and recovery journals stay under ignored `.hadara/local/` runtime state.
- Init v1 rollback restores only journaled transaction-owned mutations and verifies created-file hashes before removal; a path changed by another actor is retained and reported for manual recovery.
- Init v1 upgrade cannot change presets, features, document packs, project configuration, existing document-registry bytes, Task Board content, or optional user-authored documents. Malformed AGENTS managed markers and invalid canonical authority files block the whole upgrade before writes.
- Init v1 Task Board `Result` may come only from the exact optional `TASK.md` Close Summary during a valid close. Lifecycle writers must not infer it from Notes, evidence bodies, or handoff prose, and legacy Board cells must remain byte-preserved when command-owned cells change.

## Staging, Development Stores, and DB-Mode Constraints

[D-0018](DECISIONS.md#d-0018-project-owned-capsule-store-with-on-demand-document-views) and [DB Capsule Store](design/DB_CAPSULE_STORE.md) govern the planned storage transition. Current file authority, public-artifact rules, and read-only TUI/default MCP permissions remain active until the relevant implementation and migration gates pass.

S2 `store import-legacy` defaults to a zero-write source inventory and requires
an explicit matching plan hash for execution. Its only target is a new named file
under `.hadara/store/staging/`; source files and static backend declarations are
unchanged. Stage data is private, ignored, and durable. Raw legacy source bytes
can contain private material and must not be shared as a public report.
`store inspect` returns only redacted bounded metadata. It rejects missing,
incompatible, corrupt, unsealed, or live-WAL stores before opening a write path.
It does not turn imported history into a current close verdict or a restorable
recovery bundle.

S3 adds explicit `store create/write/read/validate` for new schema-2 stores under
`.hadara/store/development/`. Creation checks any present static project identity,
publishes without replacing a target, and installs a namespace-specific ignore
policy before private data is written. A Git-indexed target is rejected even if
its working-tree file was deleted. Mutation requests must match project/store
identity and generation; actor/workspace IDs are provenance labels, not access
control or a worktree attachment. S2 stores are never upgraded in place.

Generic evidence input records assertions only. An executed result must connect
to a durable intent owned by the shared validation execution service. Repeated
pending requests do not run the child again. Close rejects unresolved failures,
unfinished intents, stale source/check definitions, invalid decision/risk/follow-up
references, and handoff actions that violate the shared continuation policy.
Assertions can satisfy a native check only when its declared provenance allows
them; their captured source describes assertion time, not earlier execution.

S3 inline UTF-8 objects are bounded to 1 MiB each, 8 MiB per append, and 32
attachments. Public bytes pass existing secret scanning. Private evidence and
private artifact references are omitted from public snapshots independently of
byte deduplication. Hashes and local audit identify corruption; they do not defend
against a file owner rewriting the whole database. Native source policy v2
excludes declared store/object/backup/export outputs; historical v1 observations
keep their original policy. Live WAL readers can create coordination sidecars
and explicitly report that effect while remaining domain-read-only. S5 adds explicit operational
backup, restore and worktree fencing under the boundary below; default activation
still requires S6.

S4 selects development DB reads explicitly in CLI/MCP/TUI. The DB MCP profile
has read/render tools only plus policy/discovery; it cannot attach evidence,
materialize files, import edits, or fall back to legacy task paths. DB TUI reads
also bypass legacy caches/workers and remove control bytes from terminal display.
Public document rendering applies the shared field allowlist and secret-pattern
redaction to authored prose and evidence metadata; private attachment bytes and
locators are never materialized by these views.

Public Markdown exports are restricted to `.hadara/exports/`; original private
edit text is restricted to `.hadara/local/edits/`. Symlink traversal, unsafe path
components and replacement of different bytes are rejected. Edit files are
created with private permissions and an owned ignore policy. Git inspection
must distinguish a genuine non-repository from missing/broken/timed-out Git;
unavailable inspection cannot authorize private publication. This common rule
also protects development-store creation, including indexed-but-deleted targets.
These path checks protect the declared local boundary, not a hostile file owner
who concurrently replaces the whole project or database.

Edit import validates the exact historical project/store/generation/task/revision
and digest, accepts only authored fields, and delegates CAS and idempotency to
the transactional store. A submitted draft is never modified or deleted on either
success or conflict. Generic imports cannot reopen completed work, forge execution
facts, or replace close proofs. Ordinary exports are not watched and cannot be
imported as edit documents. Local drafts may contain original private authored
text; report JSON includes only their identity, path and digest.

- Project-owned DB, objects, durable store/worktree bindings, and backups are ignored but persistent data. Cache cleanup must never delete them. Static project/document configuration remains tracked and cannot become a second task-state store.
- A new writer must match tracked configuration, durable binding, DB project/store identity, generation, and supported schema. Branch checkout, missing DB, or incompatible metadata must not silently select a legacy writer or create an empty store.
- Published older binaries may ignore new markers. Cutover must use qualified writers and stop legacy writers; the design does not claim an OS-level lockout of arbitrary old programs. Shadow legacy writes are reported, not automatically imported.
- A linked worktree may access a store outside its own root only through an explicit registered attachment. Its durable locator is not disposable cache. Other external backup/export locations require an explicitly configured destination, preserving the existing project-boundary rule.
- Generic capsule editing cannot mutate identity, revision, evidence provenance, close proofs, or lifecycle completion. Use typed transitions, expected revisions, idempotency, and applicable fencing. Local audit/hash records are not a tamper-proof guarantee against a user who controls the files.
- Attachments must be complete and hash-verified before their DB references commit. Public/private classification belongs to each reference and export policy; another public reference to the same bytes does not publish a private one. SQLite storage does not authorize public binary artifacts or add encryption.
- Recorded verdict, current subject match and evidence-byte availability are separate facts. Missing, corrupt, redacted and unchecked evidence is not reported as available. Object retention must protect evidence required by retained close proofs and recovery bundles.
- Post-close delivery observations cannot change authored content, manufacture execution provenance or satisfy a deployment acceptance condition retroactively. Generic edits cannot assign machine-owned lifecycle transitions or convert derived summaries into independent authority.
- Shared exports apply record/field allowlists and existing secret scanning to prose as well as evidence. Private source bytes, legacy raw documents, source maps, and local locators are excluded by default. A bundle with required redacted or missing references is report-only and cannot be restored as complete live state.
- Backup must use a consistent SQLite snapshot and its referenced object set, with integrity/hash checks and protection against concurrent object deletion. Copying only an open main DB file is not a valid backup contract.
- Whole-store restore requires old writers to be stopped or isolated, preserved data, a new generation, invalidated leases, and explicit workspace rebinding. Imported history cannot activate old processes or grant source-workspace authority. Selective import preserves unrelated destination runs and leases.
- Missing/corrupt/incompatible stores have distinct errors. Last-valid snapshots may be inspected read-only; reads never silently initialize, migrate, repair, or promote fallback data to write authority.
- The initial support boundary is one host/environment with a qualified local filesystem. Cross-environment transfer uses verified snapshots/bundles. Simultaneous Windows/WSL access to one live DB, network-share DB operation, and automatic multi-host merge are not part of the initial DB release.

## S5 Implemented Recovery and Transfer Boundary

Complete backups and private bundles require explicit private scope and verified
Git exclusion. Public bundles use the shared field projection and declare
omissions; they cannot be imported or used as complete proof input. Every
restorable input verifies known schema, declared inventory, canonical typed
rows, hashes, object bytes and execution/proof ownership. Filesystem paths cannot
traverse symlinks, and publication cannot replace a different prior target.
Private artifacts are not encrypted; local access controls remain the operator's
responsibility.

New-path restore isolates the old writer and rotates generation. Imported
historical receipts retain provenance without current replay authority. The
schema-3 reader/writer fence causes older schema-2 binaries to refuse the new
store; it does not stop an already-running old process on its independent source.
Selective imports keep unrelated destination work and reject conflicting global
IDs/sequences, aliases, divergent revisions and incoming live execution intents.
Import receipts are immutable destination observations, not new source evidence.

A registered same-host linked worktree can select a primary DB only through its
explicit durable attachment. Every open verifies reciprocal Git registration,
common directory, local environment, static identity and generation. This
prevents a copied `.git` redirect, same remote URL or matching project label from
becoming a substitute for actual workspace registration. Missing/corrupt/stale
locators remain errors. A safe file digest supports explicit repair/detach;
locks left by interruption require deliberate inspection, never automatic theft.

Optional automatic recovery has a narrow deletion grant: retention covers only
verified entries in that identity/generation policy's automatic backup inventory,
per kind, after registering a replacement. Manual snapshots and extra/changed
files are preserved. Required pre-write sync failure blocks a new write; a failed
post-close observation keeps the committed receipt/proof visible. Policies guard
HADARA services and cannot constrain arbitrary external SQLite writers. Native
Windows reports its lack of directory-fsync support honestly; WSL/live network
or mixed-environment access is not qualified by the ordinary Linux matrix.

## Unpublished File Evidence Privacy Correction

The repository-only [privacy correction owner](../tools/PRIVATIZE_UNPUBLISHED_EVIDENCE.md)
can replace one mistakenly public attachment binding in an open, unindexed file
capsule. It requires reviewed before hashes and complete available local Git
history checks for that task identity. The operator must also know the material
has not been shared elsewhere. Committed capsules, close evidence, DB events and
execution/recording metadata are outside this correction boundary.

Exact original ledger, projection and payload bytes remain in ignored private
recovery state. The original event identity, time and outcome remain unchanged;
the public ledger receives a generic private binding and an explicit correction
audit. Interrupted publication blocks ordinary evidence appends and close until
the matching reviewed operation resumes. The pending marker and recovery journal
are durable data and must not be deleted to bypass that gate.

## Blocked by Default

- `rm -rf /`
- `git clean -fdx`
- `git reset --hard`
- `curl | sh`
- `iwr | iex`
- `sudo`
- disk formatting commands
- direct secret dumps

## S6 Project Authority and Recovery

The source build's fresh Init v1 projects select SQLite; existing file projects
require explicit reviewed migration. Static configuration, chosen document
registry, durable binding, root/environment, workspace and store generation must
agree. Missing/corrupt/newer state never authorizes empty-store creation or
legacy fallback. Exact primary paths use the same boundary as `@project`.

Identity selection is not a successful content-integrity report. Actual store
reads, native writes and diagnostics that certify the database validate retained
history explicitly. Read and write transactions bind that validation to their
own SQLite snapshot and recheck the connection identity/generation. A successful
earlier open or read cannot authorize later corrupted history. Bounded displays
still verify the full corpus; no persistent validation cache replaces those checks.

Native commit and authority publication share a process-owned gate; real child
execution holds none. An interrupted owner is never auto-stolen. Explicit
recovery binds the inspected inactive gate/transition lock digests in the same
environment. Recovery journals validate every replay-owned path, text/binary
before-image hash, mode, identity and phase. Partial/committed errors retain actual
outcomes; cleanup failure cannot be represented as an uncommitted operation.

Migration archives raw history privately, verifies a complete snapshot by actual
restore, rechecks original hashes and publishes binding last. Old published
binaries can ignore these guards, so known writers must be stopped and later
legacy shadow changes remain visible. Ordinary source files under `tasks/` in a
fresh project are not mistaken for historical capsules.

Restoration uses a selected verified snapshot and a new generation/instance;
previous DB and binding bytes remain available. Rollback first binds the exact
latest backup digest/frontier and requires an explicit pre-cutover recovery point.
It preserves newer work independently of the old file authority. Historical
proof/evidence never becomes current native success; explicit adoption and
applicable execution-bound resolution own that transition. Default MCP/TUI stay
read-only, and DB mode does not enable the legacy evidence-attach exception.

Private store, original archive and snapshots are durable user data even though
Git ignores them. Optional Git index cleanup does not delete originals. Native
Windows directory synchronization is limited; WSL default activation/replay and
live mixed-environment/network databases remain unqualified.
