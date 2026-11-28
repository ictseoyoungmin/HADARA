# DB Capsule Store

Status: **Implemented through S7 qualification. S1–S5 supply typed storage, staged import, transactional writes, document views and recovery. S6 selects SQLite for new Init v1 projects and explicitly migrated projects; existing file projects retain their authority. S7 qualifies the selected Linux/Windows candidate. Publication and additional platform qualification remain separate operations.**

Decision: [D-0018](../DECISIONS.md#d-0018-project-owned-capsule-store-with-on-demand-document-views). Acceptance capsule: [T-0799](../../tasks/T-0799-establish-s0-baseline-and-reorganize-repository-documentation/TASK.md).

This contract governs S1-S7. The [baseline](../development/BASELINE.md) describes the S0 source and release observations; [Architecture](../ARCHITECTURE.md) describes current runtime boundaries. [T-0801](../../tasks/T-0801-establish-typed-capsule-storage-boundary-and-reliable-validation/TASK.md) owns S1, [T-0802](../../tasks/T-0802-implement-staged-sqlite-capsule-import-and-inspection/TASK.md) owns S2 staging, [T-0803](../../tasks/T-0803-implement-transactional-sqlite-capsule-writes-and-close/TASK.md) owns S3 development stores, and [T-0804](../../tasks/T-0804-implement-shared-sqlite-reads-and-revision-guarded-documents/TASK.md) owns S4 documents and transports. Existing file-mode projects still use Task Board, capsule Markdown, task-local handoff, and append-only evidence JSONL. [T-0805](../../tasks/T-0805-implement-sqlite-recovery-exchange-and-workspace-attachment/TASK.md) owns S5. The implemented DB surfaces are bounded by sections 14–18 and the implemented S6 authority transition below. S6 owns explicit activation and S7 owns candidate qualification; Release Readiness records publication separately.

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

### 3.1 Authored and Derived Ownership

The domain distinguishes facts by their owner so one decision need not be copied into several editable summaries.

| Fact | Owner and update rule |
|---|---|
| Goal, scope, criteria, design decisions, risk acceptance | Human or explicitly authorized author; revision-bound content |
| Acceptance fulfillment | Explicit decision with evidence references; passing a command alone cannot mark all criteria Met |
| Check definition and gate flag | Author-defined; a new definition changes what later attempts can satisfy |
| Attempt result, timestamps, output digests, execution provenance | Recorder; immutable after recording |
| Lifecycle transition, close time and proof | Guarded close transaction; generic text edits cannot manufacture completion |
| Handoff actions and risk/follow-up IDs | Authored once, then referenced by stable ID and disposition |
| Recaps, last-completed labels, Board rows and document views | Derived from the selected revision and recorded transitions |
| Commit, PR, merge, deployment and backup observations | Separate delivery/operation records with their own subject and status |

The legacy adapter preserves the existing Markdown workflow, including its required close-time prose. Those parser requirements are compatibility behavior, not a requirement for the future DB model to pre-author a successful lifecycle event. Unknown raw sections and legacy precedence remain inspectable.

## 4. Storage and Transport Boundary

The target transactional service contract is:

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

S1 uses a synchronous internal seam because the existing file services are synchronous. Its read-only adapter is separate from mutation delegation, so reading a task does not initialize writers or import close orchestration. The asynchronous target above is not an already-published API or a promise of DB transactions in the legacy implementation. A content digest identifies the observed legacy content; it is not a durable monotonic revision, an atomic multi-file snapshot, or compare-and-swap protection.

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

### 5.1 Check, Attempt, and Recording Request

These identities have different purposes:

| Identity | Meaning | Retry behavior |
|---|---|---|
| Check key and definition digest | The requirement and exact command being evaluated | Repeated execution can belong to the same check |
| Attempt ID | One actual execution or one explicitly asserted observation | Every new observation has a new ID, even if argv, exit code and output match |
| Recording request ID and canonical payload digest | Delivery of that completed observation to the store | Same request and payload returns the receipt; a different payload conflicts |
| Object digest | Immutable bytes referenced by evidence | Bytes may deduplicate without merging observations |

A failing attempt, a passing repair, and another failing attempt must remain three observations. A later passing attempt may resolve earlier failed attempts for the same check; replaying an old success cannot resolve a new failure. `executed`, `asserted`, and historical/imported provenance participate in the new recording contract and cannot be exchanged by request-key reuse. Existing legacy idempotency keys keep their original compatibility meaning; they do not retroactively acquire the new payload guarantee.

Process execution stays outside a store transaction. The DB stage records execution intent and later result, with interrupted/unknown states after an unreconciled crash. It must not claim exactly-once process execution. S1 fixes observation identity and result recording; it does not provide a durable process launcher or recover results that disappeared before recording.

The S1 strict recording request is bounded to result records without attachments. Combining it with an artifact source is explicitly rejected; existing public/private artifact append and legacy idempotency remain available under their original contract. This avoids pretending that a result receipt already provides an atomic attachment publication transaction.

### 5.2 Validation Subject and Provenance

A result names what was checked, how it was observed, and the limits of reproducing it. Supported target subjects include an immutable Git commit/tree, a manifest-bound source snapshot, an artifact digest, and explicit unbound historical evidence. A commit label alone cannot describe a dirty worktree. A snapshot binds a canonically computed input set and digests, check-definition revision, recorder/executor information, and an allowlisted environment profile; never persist the full process environment.

S1 fingerprints Git-tracked and nonignored untracked source inputs before and after a wrapper-executed command. The record retains the aggregate manifest digest, input count and capture policy, not every source file or a copy of its bytes. Operational exclusions are declared: task/evidence outputs, local state and generated workflow projections do not make a check stale merely because the check records its result. Relevant shared source and human design remain inputs. Ignored dependencies, tool installations, external services and arbitrary environment state are outside that source manifest. Git-unavailable, unsupported-input and changed-during-execution states must be visible rather than filled with a guessed commit.

Matching before/after digests is bounded evidence, not a filesystem lock or proof that an edit could not occur and be reverted while a command ran. Retaining a digest also does not retain the source bytes. An ignored local script can be an execution input without being reproducible from this manifest; attach its sanitized source or state that limitation. Direct-result mode records an assertion and cannot borrow wrapper-executed provenance: its snapshot describes the workspace at assertion-recording time, not the unknown workspace of the external execution. Old records remain unbound when their original source or executor is unknown.

New stable bound passes are evaluated against the current declared source set when used for readiness. Blocking candidates are declared required checks and explicit acceptance/validation evidence references; an unreferenced diagnostic pass does not become a required gate merely by existing. A mismatch requires a new applicable check; it does not alter the recorded historical outcome. Internal close-plan simulation evaluates source currentness against the real project input root, not the temporary directory holding simulated capsule changes. An initially unavailable or historical unbound subject remains a visible compatibility limitation; a formerly bound subject that can no longer be checked cannot silently downgrade to that exception.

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

### 6.1 Proof, Delivery, and Evidence Availability

Keep three questions separate: what verdict was recorded; whether its subject/basis still applies; and whether the required evidence bytes can be inspected now. Availability states include available, missing, corrupt, redacted and unchecked. A recorded pass does not mean an unavailable attachment is healthy. GC must pin objects required by retained proofs and recovery bundles, not only objects referenced by the newest task revision.

| Later change | Effect on an existing proof or attempt |
|---|---|
| Criteria, gate definition, substantive handoff or bound policy changes | Relevant proof basis requires reevaluation |
| Source included in a bound check changes | Historical result remains; current subject match becomes stale |
| Generated view is removed or regenerated | No domain revision or proof change |
| Commit/PR/merge observation is appended after a code-completion close | Separate delivery fact; does not rewrite the closed capsule merely to update a URL |
| Required evidence object is lost or redacted | Historical verdict remains; availability/reviewability becomes incomplete |
| Deployment was itself an acceptance criterion | Successful code validation cannot substitute for that deployment result |

Delivery observations reference the task/revision, immutable source or artifact, external locator, observed status/time and provenance. They use the existing operation/evidence model, not a second mutable handoff or a mandatory new capsule for each push. S1 defines this separation; persistent DB delivery observation/query behavior is a later-stage capability.

Current file-mode close proofs retain their existing capsule/readiness/policy basis. S1 adds applicability checks for new validation evidence; it does not relabel old close proofs as proof of an entire Git tree, backfill missing provenance, or claim atomic DB close.

## 7. Read, Export, and Edit

Preserve `task status` as the normal ingress and `task close` as the ordinary guarded close path. Selected SQLite projects expose `task read/edit/update/export` and operational `store` surfaces through the S6 authority boundary. S2's explicit `store import-legacy` and staging `store inspect` remain separate sealed-store operations; they do not select project authority.

| Target operation | Effect |
|---|---|
| Read JSON/Markdown | Consistent snapshot in stdout/UI; no domain mutation |
| Export Markdown | Explicit filesystem write; no domain mutation |
| Export bundle | Records/manifest and selected objects; no domain mutation |
| Edit/update | Validated content mutation with revision checks |
| Backup | Consistent recovery material; no domain-state rewrite |

Render from one snapshot; identical content, template version, and visibility policy produce identical UTF-8/LF bytes. Put packaging time in separate metadata. Include project/task/revision, schema/template version, and snapshot provenance. Write exports to staging and publish a completed file/archive or versioned directory without partially overwriting a prior export.

`task edit` materializes a temporary view with stable item/section IDs and a base revision. On save, parse only permitted content, validate, and CAS the new revision. A conflict preserves both versions; unknown user sections are retained or explicitly reported. Normal exported files are not watched or automatically written back.

Task applicability is an explicit relation, separate from document status and authority. An active spec applies when the selected task links its source path or the registry names that task in `activeForTasks`; title-word similarity is not evidence of applicability. `only-when-linked` cannot become required reading solely because the raw tier says `active-spec`. Historical, archived, superseded, completed-reference and `never-default` material never reenters default reading through an incidental match. An explicitly linked historical source remains available with its historical authority. Selection reasons identify the actual link or mapping and do not promote a normative document into implementation evidence.

Shared snapshot semantics do not require identical oversized CLI, MCP and TUI payloads. Normal ingress returns current task, blockers, next action and relevant references; explicit detail expansion supplies history and diagnostics. Historical warnings remain visible without duplicating them across every default section. A referenced historical problem that affects current acceptance is relevant and must still surface. Output-size/latency budgets are measured later; the S0 full diagnostic report is not evidence of a measured default-response budget.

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

A review package should state the task/revision, substantive change and acceptance decision, evidence IDs and recorded outcomes, source/artifact subject, verifier identity and current availability. Enumerate omissions/redactions so the reviewer can distinguish a useful report from a restorable store. Delivery observations may be appended after close without changing the reviewed content revision. S1 continues to use the existing capsule and PR evidence surfaces; DB review-package commands wait for S5.

## 10. Backup and Restore

Use SQLite Online Backup or `VACUUM INTO`; do not copy only an open main DB file. Coordinate object retention before/during backup so GC cannot delete snapshot-reachable objects before their pins are established.

1. Produce a consistent snapshot at a new destination.
2. Read the completed snapshot, not the later live DB, for its revision and object set.
3. Include/pin immutable objects and verify hash/size plus DB integrity/foreign keys.
4. Write the completion manifest and publish only the completed backup.
5. Prove restore into a different location can read the same records and resume work.

Require a recoverable backup before schema migration or cutover. The target operating policy also supports manual backups, previous-state backup before the first write of a new operating day, and a post-close backup, with bounded retention. Do not hold a domain write transaction while copying backup material. A post-close backup failure is a separate retryable fact; it does not undo a committed close or require duplicate close evidence.

Local backup protects some corruption/recovery cases; a copy on the same disk does not protect device loss. Report backup age/recovery point. `STORE_MISSING`, `STORE_CORRUPT`, `STORE_VERSION_UNSUPPORTED`, and `STORE_PROJECT_MISMATCH` are distinct. Reads never create, migrate, repair, or promote a fallback. Last-valid snapshot inspection is explicitly read-only and time/revision-labelled.

A Git clone does not restore ignored operational DB history. A DB/object backup also does not necessarily contain the source checkout, ignored execution scripts, dependencies or toolchain needed to rerun a check. Recovery and review manifests state these separate completeness limits; source digest equality alone is not reproducible-build evidence.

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

### 12.1 S1 Runtime Observation

On 2026-11-28, a temporary local Linux x64 probe under Node 22.23.5 observed SQLite 3.54.1. Prepared statements, foreign-key rejection, read-only reads/write rejection, online backup and reading/integrity-checking the completed backup passed. Effective settings were `foreign_keys=1`, `journal_mode=wal`, `synchronous=2` (FULL), and `busy_timeout=1000`. The runtime emitted its experimental SQLite warning. The probe source and JSON observation are retained in T-0801 evidence.

This qualifies API availability on the observed runtime only. It does not complete contention, crash recovery, device durability, Windows/WSL/macOS, HADARA schema/import or lifecycle tests. No operational project DB is created and no runtime requirement or package dependency changes in S1. S2 must pin/recheck its actual engine and support matrix; the broader platform gate remains open.

## 13. Bounded S1 Starting Contract

S1's deliverable is the storage seam and typed domain over the existing file backend, not a live database migration. Keep its implementation in one substantive capsule unless code boundaries justify separate review units.

1. Freeze current lifecycle vocabulary, evidence IDs/semantics, handoff disposition, close basis, and actual read-report/path consumers in characterization fixtures.
2. Define the typed snapshot/command/receipt union and revision/provenance rules; identify legacy-only physical paths explicitly.
3. Extract legacy file reads/writes behind `CapsuleStore` without changing the authoritative files or existing command behavior.
4. Separate reusable domain validation from legacy Markdown parsing and renderer concerns; do not silently replace historical precedence.
5. Specify report/capability version changes and in-memory content adapters; keep physical-path compatibility honest.
6. Review precise SQLite/Node/OS capability requirements and migration inputs for S2, without enabling SQLite or adding a speculative second driver.

S1 acceptance: existing supported read/close outcomes remain equivalent; read paths do not write; typed domain has no mandatory capsule directory; errors and provenance remain visible; evidence and alias fixtures survive unchanged. No new DB-mode CLI promise, automatic rewrite, or repository data removal is needed to finish S1.

Known defects are exceptions to behavioral parity: observation loss through outcome-based deduplication, assertions automatically resolving executed failures, stale bound passes satisfying current readiness, and unrelated specs entering task-default reading are corrected rather than frozen as compatibility. Original records and IDs remain intact.

The seams are `src/storage/capsule-store.ts`, the legacy reader/writer adapters, and typed capsule-domain modules. Later SQLite and bundle code should reuse that boundary. Task read/selection, evidence/normalization, close, context extractors, Init templates, and dev release tooling are consumers, not independent storage authorities.

The existing Markdown acceptance entry parses rows and delegates to `analyzeAcceptanceRows(AcceptanceRow[])`. Typed snapshots use that same policy function, preserving required/deferrable, decision, risk and follow-up conditions without a second validation policy or a mandatory filename.

| S1 capability | Actual boundary |
|---|---|
| Typed task read/list | `CapsuleReader` supplies snapshots; current v1 reports preserve physical paths through a legacy envelope |
| Create/evidence/close mutations | `CapsuleStore` delegates to current guarded legacy owners; existing low-level parser/close filesystem code remains |
| Identity and content revision | Existing task alias plus an observed authored-content digest; no new permanent ID assignment or persisted numeric revision |
| Snapshot/write guarantees | Read-only reads; no claim of atomic multi-file snapshots, CAS, DB transactions or fencing |
| Evidence material | Typed references and explicit availability; existence alone is present-unverified, not verified content |
| Proof and delivery | Historical proof applicability is explicitly not evaluated by the read adapter; delivery observations are typed but unavailable in this backend |
| Transport | Existing public reports remain; no DB-mode command or broader MCP/TUI permission is introduced |

## 14. S2 Staging Contract

S2 is an explicit import and inspection capability. Its implementation capsule is
[T-0802](../../tasks/T-0802-implement-staged-sqlite-capsule-import-and-inspection/TASK.md).
Ordinary task create/read/selection/evidence/close, TUI, and MCP continue to use the
legacy backend. No static declaration, store binding, existing capsule, or Board
is rewritten by import.

```bash
hadara store import-legacy --project-id example --db .hadara/store/staging/review.sqlite3 --json
hadara store import-legacy --project-id example --db .hadara/store/staging/review.sqlite3 --execute --plan-hash sha256:... --json
hadara store inspect --db .hadara/store/staging/review.sqlite3 --project-id example --task T-0001 --json
```

Use the actual hash from the first report. `--project-id` is mandatory for import,
including legacy projects without Init v1 configuration. It labels the staging
identity; it is never inferred from a path or written into static configuration.
An existing canonical project identity must match, and malformed configuration
blocks import. The S2 destination is one safe filename in the durable ignored
staging directory. Arbitrary external targets and store attachments wait for S5.

### Frozen Sources and Preservation

Capture every capsule-tree file and directory, relevant Task Board/configuration
source, and explicitly bound private evidence source. Preserve full raw bytes,
hashes, unknown Markdown/JSON fields, original task aliases, evidence IDs, actual
physical line numbers, compatibility parser ordinals, and Board extra columns.
The source digest binds the actual inventory; it never uses the old 796-capsule
baseline as a fixed target. The typed public read projection is not a lossless
migration input. Parser precedence remains shared with the file backend.

Missing documents/indexes, malformed evidence, missing/corrupt artifacts, unknown
references, ambiguous evidence IDs, and unlinked private material remain explicit
`needs-resolution` records. Alias collisions block rather than assigning one
folder's identity to another. Imported observation/recording times and original
executed/asserted metadata survive; import time and importer provenance are separate.
A stored lifecycle `Done` never implies a new `closed-valid` assertion.

New private file-mode records now bind an immutable private manifest to their
canonical evidence identity. The writer completes its bytes and manifest before
canonical append. The importer verifies only those explicit links, with matching
task/evidence identity, digest, size, and safe ownership. It does not scan an
entire configured portable store or guess old manifest relationships from a
task alias, timestamp, or summary. Historical unbound private sources remain
incomplete. A staging DB containing raw material stays private; public inspection
omits those bytes and locators, and no public binary export is added.

### Schema and Publication

Schema version 1 is bootstrapped only in a new transaction-owned temporary DB.
There is no in-place populated-store upgrade: a future migration needs the S5
verified-backup contract. Project/store/generation identity, schema/minimum
reader/writer metadata, immutable capsule revisions and evidence, source BLOBs,
artifact references, import receipt, and unresolved references are retained in
the DB. Permanent task IDs are distinct from the preserved `T-xxxx` aliases.

The writer checks actual driver APIs and SQLite engine, enables foreign keys,
WAL, FULL synchronous durability, and bounded busy handling, and performs the
import transaction. It then checkpoints, switches the completed staging file to
DELETE journal mode, closes it, and verifies the completed file. The source is
rechecked before publication. A no-clobber publication makes only complete bytes
visible at the requested target. Existing matching input returns the retained
receipt; different source/payload/project input cannot replace that history.

The sealed DELETE mode is specific to immutable S2 staging. SQLite read-only WAL
connections may create `-wal`/`-shm` files, so the inspector checks header/sidecars
before opening. It never opens a live WAL store under a zero-write promise.
Operational S3 writes have the separate WAL/read concurrency contract in section 15. Sealed reads
verify metadata, integrity, counts, and retained source content, and fail visibly
instead of creating an empty or repaired store. Public inspection has a default
20-task limit and an explicit maximum of 100; selecting a missing task fails.

Source before/after checks are bounded observations, not a project-wide lock or
a hermetic source snapshot. A crash can leave an unpublished temporary import;
it is never treated as the final target and is not silently promoted. SQLite
transaction tests and publication checks do not complete power-loss, device,
backup/restore, or cross-platform qualification. This slice is experimental on
the observed local Linux runtime; the later operational platform gates remain.

### Existing Owner Corrections

The same slice repairs continuation validation at its shared semantic owner:
actionable disposition and task-creation permission are independent; every row
is checked, unresolved pre-close actions still block, and delivery prose naming
an existing close proof is not consumed as another close instruction. Public
scanner-approved capsule log artifacts are trackable by normal Git add in this
repository and new Init scaffolds; generic logs and private state stay ignored.

## 15. S3 Transactional Development Store Contract

[T-0803](../../tasks/T-0803-implement-transactional-sqlite-capsule-writes-and-close/TASK.md) owns S3 implementation and validation. Its development target is an explicitly created new schema-2 DB under `.hadara/store/development/<name>.sqlite3`. This namespace does not select the backend for ordinary task commands and never converts a sealed schema-1 import in place. The default file authority, S2 import bytes, static configuration, and existing capsule paths remain owned by their current services until S6.

Native authored content has one typed representation: title, narrative Markdown, acceptance decisions, declared validation checks, risk dispositions, and handoff items. It does not keep a separately editable Markdown rendering of typed tables. Generic updates require an expected revision and cannot assign identity, lifecycle completion, evidence provenance, or close proofs. Immutable revisions, operation receipts, audit facts, and current pointers commit together. An identical recording request reuses its receipt; changing the canonical payload under the same key is a conflict.

Request keys and operation IDs are unique within the selected store; the request
digest includes actor/workspace/run identity rather than silently creating a
separate per-actor namespace. Stored receipts have strict shape, digest, and
operation/audit/reference checks before replay. Any post-commit observation
failure preserves the committed receipt; a published store whose final cleanup
fails retains its actual identity in the report. These facts must not be reported
as a clean rollback.

The explicit development CLI owns store creation, typed writes, bounded reads, and validation execution. It checks the requested project against any present static identity, then matches the store identity and generation supplied by the request. Missing or incompatible DBs never trigger initialization or legacy fallback. Worktree attachment and distributed leases are not enabled by this development surface.

Validation execution uses the same command observation, output redaction, and source capture as the legacy recorder. A durable intent precedes the child process; the result is recorded afterward. Retrying the same intent never launches the command again. An unfinished intent remains pending/unknown until an explicit result or interruption record resolves it. The write transaction does not contain a child process, Git operation, or network request. Public JSON mutation requests cannot assign executed provenance.

Small UTF-8 evidence attachments are bounded inline immutable objects in S3. Object bytes, digest/size, per-reference visibility, the evidence row, and its receipt commit in one DB transaction. Identical bytes do not merge visibility across references. Larger, external, and binary objects require the later object-transfer/recovery contract; no guessed or unfinished object is advertised as available.

Close evaluates typed acceptance, declared checks, evidence resolution, source applicability, and every handoff row against a consistent snapshot. A short write transaction rechecks the revision, evidence/attempt frontier, generation, and request identity before atomically committing the final revision, proof, audit, and receipt. The proof names the final revision and excludes itself from its evidence basis. Authoring changes and later relevant observations can make a recorded proof stale without deleting historical results.

Native evidence references are same-task links in S3. Decision/risk references
must name actual authored records; follow-up references must identify another
existing task and cannot use the current task's alias to evade that rule. A
required check needs an observation bound to its current definition, argv and
source, with its declared provenance. Re-closing a currently valid terminal
capsule reuses its final revision/proof; a new request records only its operation
and audit facts. A later delivery note alone does not invalidate the proof.

The S3 read-only promise applies to domain state. Live WAL readers may need SQLite-managed coordination files; reports explicitly label this effect. They never create a missing main DB, migrate schema, repair data, or change capsule state. S2's sealed inspector retains its stronger zero-filesystem-write contract.

S3 uses a versioned source-manifest policy excluding the declared durable store, object, backup, and export outputs in addition to the existing operational exclusions. Recording a result must not make its own source subject stale in a fresh project without a Git ignore file. Historical v1 observations keep their original input policy and are not reinterpreted under the new exclusions.

## 16. S4 Shared Read and Document Contract

The source build adds `store render`, `store export`, `store edit` and
`store apply-edit` for the same explicit schema-2 development namespace. The
[public command/request contract](../CLI_JSON_CONTRACT.md) owns exact options and
report versions. Ordinary `task` commands and unselected MCP/TUI keep file
authority; S4 neither installs a binding nor upgrades a sealed S2 store.

One read transaction supplies the Board page, counts, commit sequence and selected
capsule. `services/operational-read-model` projects those facts for CLI, DB MCP,
and DB TUI. Selection outside the bounded Board page still returns the selected
capsule; truncation is explicit. Logical `capsule:<id>@<revision>` references
replace guessed physical capsule paths. Missing or incompatible stores fail
visibly without initialization, repair, or file fallback.

The pure renderer emits TASK, HANDOFF, EVIDENCE and BOARD with schema/template,
visibility, source snapshot digest and capsule revision provenance. It produces
well-formed UTF-8/LF bytes without capture time or local DB path. Identical full
snapshot/template/visibility inputs produce identical bytes. A revision number
alone is not the complete snapshot: later evidence, attachment availability or
current source applicability can change a truthful read without an authored
revision. Unrelated store writes do not change a selected capsule's document.
Rendering/export/deletion never changes the stored revision, evidence or proof.

Export publishes a completed individual Markdown file inside `.hadara/exports/`
without replacing different existing bytes; identical output is reused. A
post-publication synchronization/cleanup error retains the actual published
output and its digest. These are public report-only views with secret-pattern
redaction and per-reference private exclusions, not restorable exchange bundles.
Export limits and incomplete/truncated views remain visible.

Edit materialization is separate from public rendering. A private draft under
`.hadara/local/edits/` preserves original authored text, stable section/item IDs,
and immutable project/store/generation/task/revision/digest/lifecycle metadata.
Narrative text remains readable Markdown; structured collections use JSON.
Unusual control text and isolated surrogate code units use lossless JSON-string
encoding. The parser rejects unknown, missing, duplicate, or reordered sections,
unknown fields and ambiguous duplicate JSON keys. It never silently drops extra
user prose, rewrites an existing draft, or treats an ordinary export as an edit.

Explicit apply verifies the historical base, then passes only authored content
and expectedRevision to the S3 mutation owner. Historical validation precedes
replay so a successful request can be retried after its input revision advanced.
An identical request retains its original receipt; changed authored payload or
request identity conflicts under S3 rules. A new request from an old revision
conflicts and retains both stored state and submitted draft. Success also retains
the draft. Closed work requires explicit reopen before later authoring; no edit
field can assign execution provenance, evidence, status completion or proof.

DB MCP exposes read/render and policy/discovery only and rejects the legacy
evidence-attach option. DB TUI supports snapshot and interactive Board/document
navigation without file task readers, workers or caches. It sanitizes terminal
control bytes. Both transports require explicit DB and project selection and
retain the same public read effects and errors as the shared owner. WAL readers
may create SQLite-managed coordination files; domain state remains read-only.

Private store/draft publication verifies Git ignore/index state through one owner.
Missing, failed or timed-out Git inspection is not permission to publish private
bytes. A genuine non-repository is recognized explicitly; tracked-but-deleted
targets and repository/index environment overrides cannot bypass the check.

S4 adds no editor process launcher, watcher, automatic Markdown writeback, binary
export, history merge, backup/restore or worktree attachment. Those boundaries
stay distinct from the completed read/document experience and S5/S6 gates.

## 17. S5 Recovery, Exchange, Worktree and CI Contract

S5 adds explicit development-only commands detailed in
[CLI_JSON_CONTRACT](../CLI_JSON_CONTRACT.md). New stores and restored copies have
physical schema 3 and reader/writer capability 3. Existing schema-2 stores remain
supported without read-time or in-place upgrade. The added immutable
`transfer_imports` table records destination import observations separately from
source operation/evidence sequences. A compatible forward import therefore does
not consume the next source sequence or fabricate an evidence event.

### Consistent backup and isolated restore

Backup uses SQLite `VACUUM INTO` on a read-only source connection. It validates
the completed sealed database, exact known executable schema, foreign keys,
canonical immutable records, execution ownership, operation/proof digests and
all inline object bytes. A private directory publishes its DB first and its
completion manifest last. Partial output is explicitly incomplete; existing
outputs cannot be overwritten. No raw open-main-file copy qualifies as backup.

Restore validates the exact manifest/database and works only at a new private
destination. Schema-2 metadata is upgraded in the isolated copy; immutable
triggers are reinstated before publication. The restored generation changes,
pending attempts receive real interruption records, and historical receipts
retain their original generation. Replaying an inherited request or recording
a late source result is fenced. Original source writers may continue working on
their independent source; they cannot acquire the new destination's authority.
Restored proofs stay historical/current according to their actual immutable
basis and independently captured checkout source. Filesystem cleanup or sync
failure after publication retains the real completion identity in the report.

### Selective exchange and proof input

Default public bundles use the same sanitized read projection as documents and
list their omissions; they are report-only. Explicit private bundles preserve
raw immutable rows and bounded UTF-8 objects in an ignored namespace. Canonical
manifest, records and object hashes bind exact transport identity, selected
capsules, revision/evidence frontier and store lineage. No undeclared task is
automatically selected to complete a private reference. Closure must be complete
before a restorable bundle is accepted.

Imports accept compatible same-lineage immutable subsets or forward histories,
preserve unrelated destination work, and commit inserted facts plus the local
import receipt together. Global sequence or alias collisions, different store
lineage, diverged revisions and incoming pending execution intents are explicit
conflicts. A general merge/reindex model remains outside S5. Exact replay uses
its destination generation and receipt even if a transport directory was later
removed; changed requests cannot borrow that receipt.

CI verification independently captures the checkout source and requires an exact
bundle digest, task/revision and expected source-manifest hash, optionally a Git
commit. It returns recorded proof/verifier identity, evidence digest/frontier,
qualifying evidence IDs and current applicability. Redacted/incomplete bundles,
wrong source subjects or stale proofs cannot establish a full current result.

### Workspaces and optional recovery policy

`@attached` is the only special selector. A durable ignored locator binds the
actual registered Git worktree, reciprocal administration directory, Git common
directory, static project configuration, host/environment, store and generation.
Every open checks these facts; mutation context must use the attached workspace
ID. The service owner resolves the primary store while CLI, MCP and TUI retain
their existing read/write boundaries. No project-ID, remote-URL or branch-name
match alone grants external store authority. Repair/detach uses an observed
locator digest and never switches a missing store to file mode.

Automatic recovery is opt-in and explicitly private. A shared primary policy
specifies operating-day timezone, pre-write daily backups, separate post-close
backups and retention of 1–30 completed snapshots per kind. Daily failure blocks
a new guarded write. Post-close failure retains the committed domain receipt;
retries may complete the missing backup without another proof. A child that
crosses midnight keeps its actual execution observation if the next-day result
backup guard fails. Verified request replay survives later policy errors.
Retention only removes verified policy-owned snapshots after another completed
snapshot is registered; changed inventories and manual/foreign material remain.
This policy is not a database trigger or an external-writer enforcement mechanism.

The tested limits are 256 MiB physical backup DB, 64 MiB logical transfer,
100,000 rows/objects, 1,000 tasks and 1 MiB UTF-8 objects. SQLite schema and
object verification remain bounded. S5 does not add binary/external attachments,
source/dependency/toolchain backup, encryption, multi-host synchronization or
in-place migration. Linux and Windows checks and both closed-snapshot transfer
directions run in `.github/workflows/s5-platform.yml`; their actual evidence
belongs to T-0805. Windows reports directory sync `not-supported`; a later
actual sync error reports `failed`. WSL-specific qualification remains open and
cannot be inferred from ordinary Linux CI. S6 must retain these limits and
unqualified-platform gates during default cutover.

## 18. Program Gates and Validation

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

## Implemented S6 Authority Transition

The current source build implements S6 through T-0806. New Init v1 projects use
schema-4 SQLite authority. Existing file projects activate it only through a
reviewed `store migrate`; explicit development stores and sealed S2 imports keep
their separate contracts. This repository's original development capsules are
preserved in file authority while the implementation is verified on isolated
replicas. S7 external dogfood, workflow-cost measurements and release promotion
remain separate.

### Static and durable ownership

The version-1 static project format adds optional `storage` with
`schemaVersion:hadara.project.storage.v1`, `backend:sqlite`, and reader/writer
protocol floors of 1. Existing configurations without that field keep file mode.
An explicit `documentRegistry:legacy` selector preserves an older registry's
identity and exact bytes; no invalid/missing chosen registry falls back to a
second one. New default Init and the current `--preset` route use this contract;
the older explicit `--profile` brownfield adoption route retains file compatibility.

A private canonical binding selects the permanent project/store, generation,
workspace, native root/environment and DB path. Every project open checks the
static declaration, selected registry, binding, DB identity and retained legacy
shadow. Linked Git workspaces revalidate their local attachment and the primary
binding. Copied bindings, missing stores, newer protocols and mismatches fail
closed. The fixed primary path and restored instance paths cannot be used as
unrestricted development-store selectors.

The database directory, binding, journal, original archives and backups are
ignored durable data. A Git clone carries static source/configuration, so a clone
of a DB project must explicitly restore a verified snapshot or attach a registered
workspace. Reads do not create empty databases. User-authored design documents
and application source remain ordinary tracked files.

### Historical import and current native work

Schema 4 stores the frozen S2 projection in immutable historical tables: original
source bytes and ordering, permanent IDs/aliases, malformed and failed evidence,
relations, private object references, unresolved conditions and historical proof
claims. Backup and private transfer preserve that material. Public reports redact
private locators/raw history; their omission is explicit. A private bundle touching
a frozen history inventory requires all of that inventory's capsules to be
explicitly selected; it never silently broadens the user's selection.

An imported capsule remains a historical snapshot. Explicit `task adopt-legacy`
authors native revision 2 with the same identity. `task resolve-legacy` records
named blocker resolutions against applicable current execution evidence; earlier
rows remain intact. Historical Done/proof fields are not reverified native
success. The original source schema is never modified in place.

### Reviewed transition, publication and retry

A migration plan performs no writes and binds actual input hashes, original modes,
static adoption, qualified runtime/entrypoint and target. Execute requires the
exact hash and explicit acknowledgement that known older writers have stopped.
It archives all captured bytes, prepares a candidate, records its exact identity
and commit frontier before publication, creates a complete private snapshot,
and actually restores that snapshot as verification. Static declaration and
migration guidance are written before the final binding publication.

Each stage has a durable validated journal. Replay verifies every before-image
hash, path, mode, identity and phase requirement. A candidate published immediately
before process death can be recognized without manufacturing a replacement or
adopting a later candidate frontier. Committed replay rechecks current root,
environment, static identity and legacy shadow; it reports no new activation or
domain write. A post-publication error retains the committed identity and exposes
whether authority is currently usable and whether recovery is required.

All native transactions/imports and authority transitions use one process-owned
commit/publication gate. Its complete owner record is atomically published;
validation child execution holds no gate. Interleaved restore cannot commit an
old-generation result or proof after the binding changes. Retained gate/transition
locks require exact reviewed inactive-owner digests; active or uncertain owners
are not automatically stolen. A changed executing writer has its own newly
reviewed resume plan. Qualification is rechecked during unfinished replay.

Already-published older binaries and already-running file writers may ignore new
markers. The protocol therefore requires stopped-writer acknowledgement and
checks exact legacy inventories before publication and on subsequent opens.
Later shadow changes are reported and retained, never auto-imported or silently
made the new baseline. Fresh Init tracks only capsule paths and the reserved
Board; ordinary unrelated application files under `tasks/` remain editable.

### Recovery and rollback

`store recover --backup` verifies an explicitly selected completed snapshot,
retains old DB/binding bytes, and restores a new instance/generation. It preserves
existing static source bytes and does not add a new guide, so restoration alone
does not invalidate an otherwise applicable source proof. Pending inherited
executions are explicitly interrupted by the restore owner. Recognized old-source
corruption can be recovered while unsafe paths and identity conflicts remain
blocked. Even malformed non-UTF-8 binding bytes are archived as opaque originals.

A pre-cutover rollback exists only for a migrated file project. It requires an
explicit reviewed recovery point and first preserves the latest native work in
an exact verified snapshot. Digest, commit frontier and source identity are
checked again before original metadata is restored. Partially applied rollback
reports its actual changes and remains blocked until journal recovery finishes;
newer DB bytes and the saved snapshot are retained. A backend-field edit is not
rollback. Fresh projects recover from selected snapshots instead.

Optional Git cleanup removes only reviewed index entries whose current/indexed
bytes match the retained archive; it preserves physical originals and never
rewrites Git history. Git-normalized index bytes are also preserved and cleanup
is refused until separately reconciled with the retained originals.
Private data must be backed up independently of Git. No
automatic cleanup of this repository is part of the feature implementation.

### Qualification and limits

Native local-filesystem Node 22 Linux/Windows workflows are exercised through
focused fault tests, actual built CLI flows and cross-OS transfers of closed
schema-4 snapshots. POSIX SIGKILL observations apply to Linux; Windows directory
fsync remains unavailable. WSL activation/replay is explicitly blocked until a
separate actual qualification exists. Live Windows/WSL file sharing, network
filesystems, hostile same-owner path replacement, arbitrary binary native evidence,
provider execution and broad MCP writes remain outside the supported boundary.
Legacy byte preservation does not expand the native UTF-8 attachment contract.
No performance improvement is claimed from these correctness gates.
