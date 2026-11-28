# DB Capsule Store

Status: **Accepted for staged implementation; not implemented or active in S0.**

Decision: [D-0018](../DECISIONS.md#d-0018-project-owned-capsule-store-with-on-demand-document-views). Acceptance capsule: [T-0799](../../tasks/T-0799-establish-s0-baseline-and-reorganize-repository-documentation/TASK.md).

This contract governs S1-S7. The [baseline](../development/BASELINE.md) describes the existing source and release observations; [Architecture](../ARCHITECTURE.md) describes current runtime boundaries. Existing file-mode projects still use Task Board, capsule Markdown, task-local handoff, and append-only evidence JSONL. S0 does not move these files, install a DB driver, change the package version, or expose the proposed commands below.

## 1. Authority and Scope

The target is one project-owned logical store with on-demand document views. A capsule can exist, be inspected, resumed, validated, and closed without a physical capsule folder or Markdown scaffold. Free-form Markdown remains a supported content format inside typed revisions.

| Data | Authority after successful DB cutover | Git default |
|---|---|---|
| Source, human design, policy, ADRs | Existing project files | Tracked |
| Static project identity/capabilities, document registry | Validated project configuration | Tracked |
| Capsule content, lifecycle, acceptance, handoff | SQLite revisions and current-revision pointers | Ignored, durable |
| Evidence, relationships, close proofs | Immutable DB records | Ignored, durable |
| Run/workspace scope, leases, operation receipts | DB with local bindings | Ignored, durable |
| Large attachments | Immutable content-addressed objects referenced by DB | Ignored, durable |
| TASK/HANDOFF/EVIDENCE/Board views | Snapshot renderer output | Only by explicit export |
| Context/TUI indexes | Regenerable cache | Ignored |

There is no canonical file/DB dual-write mode. Unmigrated projects retain the legacy backend. D-0017 static configuration must not accumulate current-task, evidence-outcome, or release-observation fields. Full event sourcing, cloud services, automatic multi-host merge, and browser-dashboard restoration are outside this program.

## 2. Durable Layout

| Proposed path | Purpose |
|---|---|
| `.hadara/store/project.sqlite3` | Primary project's operational DB |
| `.hadara/store/binding.json` | Durable backend/project/store/generation binding |
| `.hadara/store/attachment.json` in a linked worktree | Explicit durable locator for an attached primary store |
| `.hadara/store/project.sqlite3-wal`, `-shm` | SQLite-managed live sidecars |
| `.hadara/objects/sha256/<prefix>/<digest>` | Completed immutable object bytes |
| `.hadara/backups/` | Verified recovery snapshots and manifests |
| `.hadara/exports/` | Explicitly requested documents or exchange bundles |
| `.hadara/local/` | Known caches, temporary edit work, and existing local operation state |

Ignore the specific dynamic paths, not all of `.hadara/`. Store/binding/attachment/object/backup data is not cache. Cache cleanup targets only known disposable subtrees; it must preserve unfinished operation journals, active edit work, and existing Init recovery state until their owner completes or recovers. The current default portable root is `.hadara/local/portable`; its private evidence, secrets, audit, and session data are not disposable either. A migration must inventory configured private stores separately and preserve their privacy and ownership. Exports are removed only by an explicit cleanup request.

Paths are resolved against project/store ownership. An external attachment or backup destination must be explicitly registered/configured; a matching remote URL or project ID is not permission to open another store. Installation-owned portable configuration/private audit remains separate from project state.

## 3. Domain Model and Preservation

Use a permanent `taskId`, with the existing `T-xxxx` as a human-facing alias. Directory, slug, branch name, and absolute path are not task identity. Alias collisions on import require an explicit mapping or a conflict; permanent IDs are never silently reassigned.

One capsule revision covers its content, acceptance, handoff, and lifecycle. Do not combine unrelated versions of those fields. Structured fields include goal/scope, plan items, acceptance criteria, risks, source references, and stable follow-up IDs; narrative text is Markdown TEXT. Preserve whether a follow-up was original, discovered, reviewer-requested, or generated, and its source task/revision and resolution reference.

| Logical relation | Contract |
|---|---|
| `store_meta` | Project/store identity, generation, schema/min-writer version, commit sequence |
| `tasks`, `capsule_revisions` | Current pointer and immutable `(task_id, revision)` content |
| Acceptance items/links | Revision-bound criteria and typed evidence references |
| `evidence_records`, `evidence_relations` | Immutable payloads, sequence, subject, actor/run, resolves/supersedes links |
| `close_proofs` | Frozen close basis, final revision, evidence frontier, verifier identity |
| Workspaces/runs/leases | Scoped current work; owner, generation, fencing epoch, expiry |
| `operations`, `audit_events` | Request identity/receipt and transactionally recorded audit history |
| Objects/evidence-object links | Digest/size/type/location; visibility belongs to each reference |
| Legacy aliases/import sources | Original IDs, paths, row order, hashes, parser version, retained raw content |
| `unresolved_import_refs` | Preserved legacy references that cannot yet satisfy normal FK contracts |

Normalize searchable/referenced fields where needed; do not author acceptance independently in both JSON and child rows. Audit events are not a complete event-sourcing reconstruction source. Recover from consistent DB snapshots and object closure.

Freeze the full existing lifecycle vocabulary: `Draft`, `In Progress`, `Blocked`, `Done`, `Partial`, `Superseded`, and `Archived`. Preserve v1 row/fingerprint references and v2 `ev:` IDs, including failed/blocked records. Distinguish observation, recording, and import times, and `executed`, `asserted`, and `imported` provenance. Migration never upgrades an assertion into an executed check.

The typed model must preserve the current semantic gates, not only visible prose:

| Record | Required semantics |
|---|---|
| Acceptance item | Stable ID, criterion, origin, required/deferrable flags, normalized status and raw status, evidence IDs, decision/risk/follow-up references |
| Validation check | Stable check identity, definition, gate flag, command identity, declared result provenance, and linked actual attempts; a required check cannot be inferred merely from existing evidence |
| Handoff continuation | Stable item ID, action, pre/post-close phase, disposition, `createTaskAllowed`, reason, source/revision, resolution and required-reading references |
| Legacy unresolved reference | Original text, source path/section/row, parser identity, ambiguity reason, and a close-blocking resolution state |

Acceptance statuses include `Met`, `Not Met`, `In Progress`, `Pending`, `TBD`,
`Deferred`, `Blocked`, `Partial`, `Not Applicable`, `Superseded`,
`Follow-up Created`, `Accepted Risk`, and `Unknown`. Retain current alias rules and
raw values; do not coerce every incomplete case to one boolean. Deferred/risk
acceptance must keep its required/deferrable and referenced-decision conditions.
An actionable handoff with `Create Task=no` remains non-creating after import;
disposition alone cannot grant task-creation permission.

## 4. Storage and Transport Boundary

The minimal service contract is:

```ts
// Target interface; not an existing public API.
interface CapsuleStore {
  readSnapshot(query: CapsuleQuery): Promise<CapsuleSnapshot>;
  mutate(command: CapsuleCommand, context: MutationContext): Promise<MutationReceipt>;
}
type MutationContext = {
  actorId: string;
  workspaceId: string;
  runId?: string;
  operationId: string;
  requestKey: string;
  storeGeneration: string;
  fencingEpoch?: number;
};
```

`CapsuleCommand` is a validated discriminated union. Revision-replacing content,
acceptance, and handoff command variants require `expectedRevision` in their own
type/schema; an omitted value yields `EXPECTED_REVISION_REQUIRED`. Create and
append variants define their own identity/preconditions. Do not model the guard
as a universally optional field. Generic patches cannot edit identity, revision,
proof, evidence provenance, or lifecycle completion. Domain validation accepts
typed data, not physical filenames or Markdown tables.

CLI/TUI/MCP consume the same snapshot. Domain capsule types have no mandatory `dir`; physical paths belong to legacy provenance or explicit materialization. Use logical references such as `capsule:<id>@<revision>` and `evidence:<id>`.

S1 freezes versioned reports and capability negotiation. Do not fill old path fields with invented paths. Content-only adapters may render in memory; consumers requiring files need explicit export or receive `CAPABILITY_UNAVAILABLE`. TUI/default MCP read-only boundaries and the existing evidence-attach permission gate remain unchanged.

## 5. Writes, Idempotency, and Objects

A content mutation performs the following in one short DB transaction:

1. Resolve the request key within its scope. Same key plus same canonical request digest returns the previous receipt; a different payload is a conflict.
2. Check current revision, store generation, and any required lease/fencing epoch.
3. Validate the typed command and append the new revision/child records.
4. Advance the current pointer and record the audit event and operation receipt.
5. Commit, then return the result. No Markdown is generated as part of this write.

Use bounded busy handling. Serialized SQL writes do not replace revision checks. Long tests, model calls, child processes, Git, and network activity stay outside write transactions. External mutations need recorded intent/result and reconciliation, not claims of DB/filesystem atomicity.

Write attachment bytes to staging, validate hash/size/policy, complete their content-addressed location, then commit evidence references. A DB reference must not advertise an unfinished object as available. Crashes can leave orphans; recovery distinguishes those from missing referenced bytes. Object GC protects current references and retained backup/bundle pins.

The same hash may have public and private references. Export policy evaluates the selected reference; a public reference never promotes a private one. Hashes and local append-only APIs provide identity/integrity checks, not tamper-proof attestation against the file owner.

## 6. Close Proof Contract

The close basis binds:

- Project/task identity and the intended final capsule revision digest.
- Acceptance and handoff content used in the decision.
- Qualifying evidence IDs/payload digests and the relevant evidence frontier.
- Immutable code commit, source snapshot, or artifact subject.
- Applicable policy/schema digest and verifier version.

Exclude the new proof itself, generated documents, current wall-clock rendering time, and whole-DB bytes. Trusted lifecycle bookkeeping records cannot recursively change their own substantive proof basis or satisfy unrelated acceptance criteria.

Read a consistent basis, evaluate readiness and proof inputs outside the write transaction, then use a short transaction to recheck revision, relevant evidence changes, generation/fence, and request identity. Tests execute through the explicit validation workflow before close; close must not silently launch tests, model calls, or network actions. Commit final capsule revision, proof, handoff/follow-up state, audit event, and receipt together. A close from revision 7 to final revision 8 binds revision 8, not its already-superseded input revision.

`Done` is lifecycle history; `closed-valid` is a proof verdict for a specific subject and basis. Later content/evidence/subject changes can make current applicability stale without deleting historical proof. Dirty-worktree checks use explicit before/after fingerprints and state their limitations; they do not claim to exclude arbitrary external edits. Current-workspace matching is separate from what an immutable proof actually validated.

## 7. Read, Export, and Edit

Preserve `task status` as the normal ingress and `task close` as the ordinary guarded close path. Proposed `task read/edit/update/export` and `store` surfaces are not current commands and must wait for implementation and report contracts.

| Target operation | Effect |
|---|---|
| Read JSON/Markdown | Consistent snapshot in stdout/UI; no domain mutation |
| Export Markdown | Explicit filesystem write; no domain mutation |
| Export bundle | Records/manifest and selected objects; no domain mutation |
| Edit/update | Validated content mutation with revision checks |
| Backup | Consistent recovery material; no domain-state rewrite |

Render from one snapshot; identical content, template version, and visibility policy produce identical UTF-8/LF bytes. Put packaging time in separate metadata. Include project/task/revision, schema/template version, and snapshot provenance. Write exports to staging and publish a completed file/archive or versioned directory without partially overwriting a prior export.

`task edit` materializes a temporary view with stable item/section IDs and a base revision. On save, parse only permitted content, validate, and CAS the new revision. A conflict preserves both versions; unknown user sections are retained or explicitly reported. Normal exported files are not watched or automatically written back.

## 8. Workspaces and Writer Compatibility

Separate project ID, store instance ID, store generation, workspace ID, run ID, permanent task ID, and display alias. Scope current-task selection by workspace/run/actor. Branch names are hints; commit/tree/source digests identify evidence subjects.

On one host/environment, linked worktrees may explicitly attach to the primary checkout's store. Keep each attachment locator durable, ignored, and outside cache cleanup. Validate the expected project/store identity on open. Use Git worktree/common-directory APIs rather than assuming `.git` is a directory.

New writers check tracked static configuration, durable binding, and DB metadata together. Branch checkout can remove or change tracked configuration; disagreement is `STORE_BINDING_CONFLICT`, not permission to fall back to file writes. An unavailable attachment/store is `STORE_MISSING`, not a new empty DB. Moving/removing the primary checkout requires explicit store relocation or locator repair.

Before cutover, qualify a compatible writer and route project agents to its actual version/entrypoint. Already published binaries may ignore new markers. Do not promise to block arbitrary old processes through metadata alone; stop known legacy writers and report later shadow file writes without automatic import. Unsupported schema or writer versions fail closed for mutation; never auto-downgrade.

Lease-protected writes match both generation and fencing epoch. Expiry alone does not authorize an old process to resume writing. Automatic cross-clone/multi-host synchronization and divergent-history merging are deferred; imports accept new records or verifiable fast-forwards and report conflicts.

## 9. Exchange, Privacy, and CI

Git clone supplies code, policy, and static configuration, not ignored operational history. A declared DB project without its store reports that absence; the operator explicitly restores/imports material or creates a separate local store.

An exchange archive contains versioned `manifest.json`, typed `records.jsonl`, selected `objects/`, checksums, and optional Markdown `views/`. Manifest fields bind project/origin identity, selected revisions, reader compatibility, visibility, snapshot identity, and completeness. Validate sizes, paths, symlinks, hashes, and project identity before import; reject traversal and unresolved identifier collisions.

| Completeness | Meaning | Allowed use |
|---|---|---|
| `restorable` | Required record/FK references and objects are complete and verified | Compatible explicit import/restore |
| `report-only` | Required records/objects are redacted, missing, or intentionally omitted | Inspection and clearly bounded evidence review |

Do not create fake evidence rows to satisfy FK closure. Private-inclusive recovery bundles require an explicitly selected authorized scope. Shared exports apply record/field allowlists and existing secret scanning to goal, notes, handoff, and evidence. Private raw bytes, legacy source documents/maps, and local locators are excluded by default. Public binary export is not authorized merely by adding a DB/object store.

CI consumes a bundle or performs its own checks against a fixed code/release subject. Bind commit/input digest, task/revision, evidence-set digest, bundle digest, and verifier/schema identity; a mutable artifact URL is insufficient. A small review manifest may be committed by explicit project choice. Do not auto-commit every event, all generated Markdown, or the DB. Publication remains subject to existing external-action permissions.

## 10. Backup and Restore

Use SQLite Online Backup or `VACUUM INTO`; do not copy only an open main DB file. Coordinate object retention before/during backup so GC cannot delete snapshot-reachable objects before their pins are established.

1. Produce a consistent snapshot at a new destination.
2. Read the completed snapshot, not the later live DB, for its revision and object set.
3. Include/pin immutable objects and verify hash/size plus DB integrity/foreign keys.
4. Write the completion manifest and publish only the completed backup.
5. Prove restore into a different location can read the same records and resume work.

Require a recoverable backup before schema migration or cutover. The target operating policy also supports manual backups, previous-state backup before the first write of a new operating day, and a post-close backup, with bounded retention. Do not hold a domain write transaction while copying backup material. A post-close backup failure is a separate retryable fact; it does not undo a committed close or require duplicate close evidence.

Local backup protects some corruption/recovery cases; a copy on the same disk does not protect device loss. Report backup age/recovery point. `STORE_MISSING`, `STORE_CORRUPT`, `STORE_VERSION_UNSUPPORTED`, and `STORE_PROJECT_MISMATCH` are distinct. Reads never create, migrate, repair, or promote a fallback. Last-valid snapshot inspection is explicitly read-only and time/revision-labelled.

Whole-store restore stops or isolates destination writers, protects the prior store, rebinds workspaces, changes store generation, invalidates active leases, and marks inherited runs interrupted/paused. Preserve permanent task/evidence IDs and origin provenance. Reacquiring work needs fresh fencing. A source still active elsewhere remains an independent store, not an automatically synchronized peer.

Selective capsule import into an existing store is a normal transactional import under that destination's current generation. It does not invalidate unrelated destination runs/leases. Source runtime authority, machine paths, and active leases are never imported as active state; historical execution metadata remains provenance only.

## 11. Legacy Migration and Rollback

Test fresh Init v1 projects and the mixed legacy HADARA repository separately. The latter predates the current canonical manifest pair; static-config adoption must be an explicit plan step, not an assumption.

Preserve the existing parser's precedence for ACCEPTANCE/RISKS/PLAN/TESTS sidecars, Task Board Notes/extra columns, pre/post-close handoff, raw unknown sections, original hashes, and artifact references. Freeze an inventory for the actual migration date; later capsules must not disappear because a pre-S0 count was used as a fixed target.

| Stage | Required result |
|---|---|
| Inventory | Files, hashes, parser/schema versions, record identities, missing/conflicting refs |
| Staging import | New DB plus retained raw sources; original files unchanged |
| Parity | Equivalent task state, acceptance, evidence resolution, handoff, and aliases |
| Export/restore | Verified record/object closure in a new location |
| Writer fence | Qualified writer entry, known legacy writers stopped |
| Final recheck | Original file set/hashes unchanged or reviewed delta imported |
| Cutover | Recoverable transition of static declaration, durable binding, and DB |
| Retention/cleanup | Recoverable original archive before optional Git tracking removal |

Unresolved legacy references retain source text/location/reason and keep the capsule `needs-resolution`; validators must not lose those blockers. This migration exception does not let normal new writes invent evidence. Missing historical evidence remains incomplete, never fabricated success.

Original file-based proofs remain historical proofs with original bytes/rules/verifier provenance. Unknown historical source or verifier identity remains unknown and may be `historical-unverifiable`; never fill it with the current importer version. Import is not a new `closed-valid` result. Reopened or current-subject claims require new verification. After the first DB write, reverting only a backend flag is not rollback: use a validated reverse export or explicitly selected recovery snapshot while preserving newer data. Git history rewriting is outside this migration.

## 12. Runtime and Platform Qualification

Choose one driver. The first candidate is `node:sqlite`; qualify it against a pinned supported Node patch/OS matrix before accepting it. Keep a native dependency alternative out of the product unless this candidate fails a concrete requirement. S0 does not change the current Node requirement.

Verify actual `sqlite_version()`, needed `DatabaseSync`/backup/read-only/prepared-statement APIs, foreign-key support, and effective PRAGMAs. Require a WAL-reset-fixed SQLite engine: 3.51.3+ or the documented fixed backports 3.44.6/3.50.7. Node major alone is not an engine qualification. Default target settings are `foreign_keys=ON`, WAL, `synchronous=FULL`, and bounded busy handling; inspect their effective values.

| Environment | Target DB support decision | Qualification |
|---|---|---|
| Linux native local filesystem | Intended first support | Locking, concurrent writes, crash/recovery, backup/restore |
| Windows native local filesystem | Intended support, not established by Linux CI | Same scenarios on Windows |
| WSL Linux-local filesystem | Intended support, separate execution environment | Same scenarios under WSL |
| Windows/WSL transfer | Closed verified snapshots/bundles | Rebind and resume in another path/environment |
| Simultaneous Windows/WSL access to one live DB | Unsupported in initial DB release | No shared live-file promise |
| Network-share/multi-host live DB | Unsupported | Use an explicit future service design if required |
| USB/removable media | Transfer medium; live DB needs filesystem qualification | Preserve existing portable behavior without assuming DB safety |
| macOS | Unqualified in this program's initial matrix | No DB support claim before execution evidence |

The existing Ubuntu/Node 22 CI and the one reviewed host are not this matrix's completion evidence. FULL durability still depends on working storage/OS behavior and does not replace backup. No encryption or new security boundary is implied by SQLite adoption.

## 13. Bounded S1 Starting Contract

S1's deliverable is the storage seam and typed domain over the existing file backend, not a live database migration. Keep its implementation in one substantive capsule unless code boundaries justify separate review units.

1. Freeze current lifecycle vocabulary, evidence IDs/semantics, handoff disposition, close basis, and actual read-report/path consumers in characterization fixtures.
2. Define the typed snapshot/command/receipt union and revision/provenance rules; identify legacy-only physical paths explicitly.
3. Extract legacy file reads/writes behind `CapsuleStore` without changing the authoritative files or existing command behavior.
4. Separate reusable domain validation from legacy Markdown parsing and renderer concerns; do not silently replace historical precedence.
5. Specify report/capability version changes and in-memory content adapters; keep physical-path compatibility honest.
6. Review precise SQLite/Node/OS capability requirements and migration inputs for S2, without enabling SQLite or adding a speculative second driver.

S1 acceptance: existing supported read/close outcomes remain equivalent; read paths do not write; typed domain has no mandatory capsule directory; errors and provenance remain visible; evidence and alias fixtures survive unchanged. No new DB-mode CLI promise, automatic rewrite, or repository data removal is needed to finish S1.

Likely seams are `src/storage/capsule-store.ts`, `legacy-file-store.ts`, and typed capsule validation/rendering modules. Later SQLite and bundle code should reuse that seam. Task read/selection, evidence/normalization, close, context extractors, Init templates, and dev release tooling are consumers, not independent storage authorities.

## 14. Program Gates and Validation

| Stage | Outcome | Gate |
|---|---|---|
| S0 | Baseline, D-0018, current/planned doc separation | File runtime and historical evidence preserved |
| S1 | Typed domain, legacy adapter, report contracts | Equivalent current semantics and honest path capability |
| S2 | SQLite schema, staged legacy importer | Frozen inventory preserved; exceptions explicit |
| S3 | Transactional writes and close | Retry/conflict/crash/subject semantics |
| S4 | Shared reads, renderer, editor | Usable without physical Markdown; stable export |
| S5 | Backup, exchange, CI, worktree attachment | Restore/resume, privacy closure, support evidence |
| S6 | Explicit cutover and optional tracking cleanup | One authority, recoverable originals, writer boundary |
| S7 | External dogfood and release readiness | Less work to maintain state; no evidence/resume regression |

S3 alone cannot change the default backend. S4/S5 capabilities must be available and verified before S6. Measure workflow/file/context overhead and cold/warm status/list behavior; do not promise an unmeasured speedup or equate added test count with user benefit.

Required scenarios include:

- Lifecycle and resumed session without `tasks/` or generated Markdown; normal operational tracked-MD changes are zero.
- Deleting/re-exporting generated views does not change capsule revision or proof validity.
- Two edits to the same expected revision conflict without silent overwrite; request-key retries are idempotent.
- Failure during transaction or object publication preserves committed-state consistency and exposes missing/orphan distinctions.
- Close binds its final revision and evidence frontier; source changes cannot borrow an unrelated prior pass.
- Legacy sidecars, Notes, aliases, failure evidence, raw unknown content, and unresolved blockers survive import.
- A redacted report-only bundle cannot be restored as complete state; private text/reference classification survives deduplication.
- Backup and restore preserve object closure and resume in another location without activating stale runtime authority.
- Branch changes, missing attachments, incompatible versions, and legacy shadow writes do not silently switch authority.
- Actual supported OS/Node/SQLite combinations satisfy locking, crash recovery, and backup tests.

## References

- [Current architecture](../ARCHITECTURE.md), [security boundaries](../SECURITY_MODEL.md), [roadmap](../ROADMAP.md), [S0 baseline](../development/BASELINE.md).
- [SQLite WAL](https://www.sqlite.org/wal.html): concurrency, live sidecars, host boundary, WAL-reset fix.
- [SQLite transactions](https://www.sqlite.org/lang_transaction.html): write serialization and transaction behavior.
- [SQLite backup](https://www.sqlite.org/backup.html), [VACUUM INTO](https://www.sqlite.org/lang_vacuum.html): consistent snapshot creation.
- [SQLite synchronous](https://www.sqlite.org/pragma.html#pragma_synchronous), [foreign keys](https://www.sqlite.org/foreignkeys.html): durability and per-connection constraints.
- [Node 22 SQLite](https://nodejs.org/docs/latest-v22.x/api/sqlite.html): qualify actual supported patches instead of copying newer-major APIs.
- [Git worktree](https://git-scm.com/docs/git-worktree), [rev-parse](https://git-scm.com/docs/git-rev-parse): worktree and common-directory resolution.
