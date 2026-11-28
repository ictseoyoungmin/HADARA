# CLI_JSON_CONTRACT

This document defines HADARA CLI JSON output behavior for external agents and future MCP bridge adapters.

## Stability Rule

HADARA CLI commands may expose command-specific JSON schemas. External agents should inspect `schemaVersion`, `command`, and `ok` before reading command-specific fields.

Phase 6 workflow-compression reports should also expose common multi-agent-compatible metadata where applicable:

| Common Schema | Purpose |
|---|---|
| `hadara.actor_context.v1` | Actor/run identity with default `unknown` / `local` / `operator` / `null` values when optional CLI actor metadata is absent. |
| `hadara.plan_context.v1` | Dry-run plan identity, affected files, optional before-hash, optional idempotency key, and `reviewed:false`. |
| `hadara.next_action.v1` | Structured next command guidance with write boundary, recommended actor role, before-hash requirement, and stale-plan risk. |

Phase 6.1 workflow-compression commands use optional actor CLI option names consistently: task close and dev docker-check accept `--agent-id`, `--run-id`, `--actor-role`, and `--parent-run-id`. Existing defaults remain valid when the options are absent. Future reviewed-plan commands should use `--idempotency-key` where a command contract accepts caller-supplied idempotency metadata.

T-0254 adds this common metadata to task close reports as additive report fields. Existing command invocations still do not accept actor options; reports use the default local operator actor context until later command-specific adoption.

Failure output has two layers:

1. Normal command failures use the command-specific schema for that command.
2. Early CLI parse, global option, or validation failures use the shared fallback schema `hadara.cli.error.v1`.

## Command-Specific Failures

### S6 Project Authority and Ordinary Workflow

The source build selects SQLite for new Init v1 projects and for existing projects
that explicitly execute `store migrate`. Existing file projects keep their
contracts below. This source capability is not a publication or version claim
for an older npm artifact with the same package version. Check `hadara version
--json`, `storageProtocol:1`, and the actual `cliEntry` before changing authority.

A tracked `.hadara/project.json` storage declaration and ignored durable
`.hadara/store/binding.json` jointly select one project/store/generation/workspace.
`@project` resolves that authority; exact primary/instance paths undergo the same
checks. `@attached` revalidates a registered linked checkout against its primary.
Development stores remain explicit independent selections. Missing, conflicting,
unsupported or corrupt authority is an error; normal reads do not migrate,
create an empty replacement, or use retained Markdown as fallback.

Ordinary DB commands return `hadara.project.workflow.v1`, `authority:project`,
`domainWrites`, `readEffects`, explicit issues and next actions. Full reads include
`readModel` (`hadara.store.read.v1`); a mutation includes `operation`
(`hadara.store.development.v1`) and its immutable receipt; document work includes
`document` with the corresponding S4 schema. Inspect nested receipts even when
`ok:false`: a later projection or cleanup failure cannot undo an earlier commit.
Successful reads may coordinate SQLite WAL files but do not change domain state.

From the 0.6 alpha candidate, ordinary `task status` defaults to `detail:fast`:
`summary` contains task/Board selection, total task count, explicit truncation,
the same snapshot digest and compact task identities/revisions/status. Selected
native tasks include current proof applicability, public evidence count and
attempt count; preserved unresolved references remain visible. The verified full
read and proof evaluation still occur. Compact output is a presentation boundary,
not a weaker validation path. Use `--detail full` or `task read --task <id>` for
the complete `readModel`; `detailCommand` is an informational route, not a new
terminal action. Other read commands retain their full contract.
An empty Board reports `phase:create-task` and an executable create action.
A failed read never recommends selecting a nonexistent capsule. Creation returns
an edit action; an idempotent create retry routes to current task status.

| Ordinary DB command | Contract |
|---|---|
| `task create <title>` | Creates one native revision with a permanent ID and local alias; no capsule files. |
| `task list`, `task status [--task <id>]`, `task read --task <id>` | One coherent bounded public read; status without a task exposes selection, not an inferred hidden active capsule. |
| `task update --task <id> --expected-revision <n> --content-file <json>` | Explicit `OperationalCapsuleContent` authored fields, using the public store request content definition. |
| `task handoff --task <id> --expected-revision <n> --content-file <json>` | Explicit array of handoff items; every row uses the shared disposition policy. |
| `task transition --task <id> --expected-revision <n> --status <token> --reason <text>` | Supported native Draft/In Progress/Blocked transition; cannot manufacture Done. |
| `task reopen --task <id> --expected-revision <n> --reason <text>` | Explicitly resumes completed work while retaining prior proofs. |
| `task edit --task <id> --output .hadara/local/edits/<name>.md` | Private draft bound to project/store/generation/task/base revision and digest. |
| `task apply-edit --edit-file <path> [--request-key <key>]` | Authored-field import through the revision and request owner; original draft remains intact. |
| `task render --view TASK\|HANDOFF\|EVIDENCE\|BOARD [--task <id>]` | In-memory public document from the shared read model. |
| `task export --view <view> [--task <id>] --output <path>` | Explicit public export; deleting it does not alter a revision or proof. |
| `validation run --task <id> --check <declared-id-or-label> -- <argv...>` | Persists intent before real execution; exact check definition/argv/source/provenance must agree. |
| `evidence add-command --task <id> ...` | Explicit asserted evidence; never substitutes for an executed-only check. |
| `task close --task <id> [--dry-run]` | Shared readiness and current-source assessment; ordinary close commits final revision/proof/receipt/audit atomically. |

Revision-bearing mutations accept `--request-key` and `--actor-id` where the
command advertises them. Named validation/close retries require the original
`--expected-revision` as well as the same key, avoiding ambiguity after later
edits. A retry returns its original receipt and never launches the child again.
`task close --execute --plan-hash <hash>` supports explicitly reviewed close;
any changed revision, evidence frontier, intent, source or evaluation basis
invalidates that plan. A passed check does not automatically mark acceptance Met.
Legacy file-only finalize/projection commands refuse DB authority rather than
editing historical originals. `evidence project` renders in memory; writing an
explicit export requires both `--execute` and `--output`.

Historical reads expose a separate `historical` snapshot with
`importedHistory.historicalProof:not-reverified`. Adoption is explicit:
`task adopt-legacy --task <id> --expected-revision 1 --content-file <json>` creates
native revision 2 with the original permanent identity and alias. Historical
source/evidence bytes remain immutable. `task resolve-legacy --task <id>
--expected-revision <n> --content-file <json>` takes exactly `referenceIds`,
`evidenceRefs`, and `reason`; it records named resolutions only against applicable
current execution evidence. Missing references, failed/invalid historical rows,
and original proof claims never become success just because migration completed.

### S6 Reviewed Storage Transitions

`store migrate`, `store recover`, `store rollback`, `store cleanup-legacy`, and
`store authority` return `hadara.store.cutover.v1`. Transition commands default to
zero-write plans; `store authority` is read-only inspection. Plans bind source
inventory, static configuration, qualified implementation and selected recovery
input. `ok:true` on a plan authorizes no implicit execution.

```bash
hadara store migrate --project-id <permanent-id> --json
hadara store migrate --project-id <permanent-id> --execute --plan-hash <hash> --known-writers-stopped --json
hadara store authority --json
hadara store recover --json
hadara store recover --execute --plan-hash <hash> --known-writers-stopped --json
hadara store recover --backup .hadara/backups/<selected> --json
hadara store recover --backup .hadara/backups/<selected> --execute --plan-hash <hash> --known-writers-stopped --json
hadara store rollback --json
hadara store rollback --execute --plan-hash <hash> --recovery-point pre-cutover --known-writers-stopped --json
```

An existing static project ID is retained; `--project-id` is needed when adopting
older registry-only projects. The selected legacy registry remains byte-preserved
and is declared explicitly instead of converting it into a fresh documents file.

Migration archives original bytes, imports schema-4 history, creates a consistent
private backup, and actually restores that backup into a verification copy before
publishing the binding. Interrupted work leaves an explicit transition journal.
`recovery.required` distinguishes an incomplete/partially applied transition from
a successful active authority. Once binding publication committed, errors preserve
the observed store identity and outcome. Verified identical replay has
`replayed:true`, `activationChanged:false`, `domainWrites:false`, and no new writes.

Native commits/imports and authority changes share a short process-owned gate;
validation child execution holds no gate. A crash can leave a transition lock and
an authority gate. Inspect their exact digests; recovery accepts `--lock-digest`
and `--gate-lock-digest` only for demonstrably inactive owners in the same
environment. Active, malformed or uncertain ownership is preserved. A changed
executing writer requires a newly reviewed recovery plan. Unsupported WSL cannot
resume an unfinished activation merely by presenting an older plan.

Backup recovery creates a new isolated instance/generation and retains the prior
binding and source DB. Existing static source bytes are preserved, so an otherwise
identical source remains eligible for its historical proof. Rollback after native
writes first preserves the exact latest verified snapshot, then restores the
explicit pre-cutover file point. Merely editing the backend field is not rollback.
Optional `store cleanup-legacy --execute --plan-hash <hash>` changes only reviewed
Git index entries; all physical originals remain, and no history rewrite or
automatic cleanup of user files is performed.

### S2 Staged Store Reports

`hadara store import-legacy --project-id <id> --db .hadara/store/staging/<name>.sqlite3 --json`
returns `hadara.store.import_legacy.v1` in `mode: plan` without writes. Execute
requires `--execute --plan-hash <reported-hash>` and the same explicit project and
destination. The hash binds the parser version and complete current source
inventory. Normal task commands keep file authority; `stagedOnly:true` and
`restoreQualified:false` remain explicit even when the import itself succeeds.

`ok:true` means the plan or staged preservation operation succeeded. Inspect
`resolutionState`, counts, and grouped issue codes before treating any imported
data as complete. Missing/invalid/private/unresolved source records do not become
healthy evidence merely because their raw bytes were preserved. Original IDs and
historical proofs remain historical. Identical retries reuse the original receipt;
changed input or an unrelated existing target conflicts and is never overwritten.

`writes` records actual publication, and successful identical retry reports
`reused:true` with no writes. If publication completed but later synchronization,
notification, or cleanup failed, the failure report retains the receipt and the
published target in `writes`; it cannot claim that nothing was written. Retry
checks the existing receipt and does not repeat the import into that target.

`hadara store inspect --db .hadara/store/staging/<name>.sqlite3 [--project-id <id>] [--task <alias-or-id>] [--limit <1-100>] --json`
returns `hadara.store.inspect.v1`, `mode:read-only`, `writes:[]`, and
`activationChanged:false`. The default limit is 20 tasks. The public report is an
allowlisted redacted metadata projection: store/project/generation, schema,
receipt, counts, artifact availability, task identities/revisions/lifecycle, and
unresolved counts. It omits raw sources, authored prose, evidence payloads, and
private storage bindings. `historicalProof:not-reverified` prevents confusing
inspection with a close audit. A selected task that is absent is an explicit
failure. Missing, corrupt, incompatible, unsealed, or live-WAL stores fail without
initializing or repairing anything. Ordinary v1 file-path reports are unchanged.

These commands are experimental advanced CLI capabilities. They do not add MCP
mutation permission or general DB editing. Unknown/duplicate/contradictory CLI
options fail before mutation; early parse failures use `hadara.cli.error.v1`.

### S3 Development Store Reports and Requests

The source build exposes four explicit advanced commands. They return
`hadara.store.development.v1`, `authority:development-only`,
`activationChanged:false`, and `restoreQualified:false`.

| Command | Operation and success meaning |
|---|---|
| `store create --project-id <id> --db .hadara/store/development/<name>.sqlite3` | Create a new private schema-3 store and return its identity. Existing targets are never replaced. |
| `store write --db <development-db> --request-file <relative.json>` | Apply one typed request and return the committed receipt, or the original receipt on an identical replay. |
| `store read --project-id <id> --db <development-db> [--task <alias-or-id>] [--limit <1-100>]` | Read bounded task metadata or a selected typed capsule; no domain mutation or missing-DB initialization. |
| `store validate --db <development-db> --request-file <relative.json> [--timeout-ms <ms>] -- <command...>` | Persist an execution intent, run the explicit command outside the transaction, then record its observed result. `ok` means a passing result was recorded or replayed. |

Use `--json` before the child-command separator. Arguments after `--`, including
`--project`, `--json`, and `--help`, belong only to the child. Leading HADARA global
options remain before this boundary after normalization.

Request files use `hadara.store.request.v1` with exactly `schemaVersion`,
`context`, and `command`. The context contains `projectId`, `storeId`,
`storeGeneration`, `actorId`, `workspaceId`, `operationId`, `requestKey`, and an
optional `runId`. Scoped identities are nonempty, at most 256 Unicode code points,
well-formed UTF-8, without edge whitespace or control characters; malformed
surrogate input is rejected before SQLite binding. Store identity and generation come from the created store's
response. Actor/workspace labels record provenance; they do not authenticate an
actor or grant a lease. A present `.hadara/project.json` must be valid and match
the selected project. Request files must be bounded UTF-8 JSON inside the project
without symlink traversal. Put operational request files under `.hadara/local/`
so changing them does not change the source being validated.

Creation installs an owned exclusion file inside the development-store directory
before publishing private data, including when the project has no root Git ignore
file. It preserves an existing conflicting ignore policy and fails visibly rather
than overwriting it. This directory and its DBs remain durable state, not cache.

| Typed command | Command-owned preconditions |
|---|---|
| `capsule.create` | Native typed `content`, optional unique alias; the store assigns permanent identity and initial revision. |
| `capsule.update` | `taskId`, `expectedRevision`, complete authored `content`; cannot assign lifecycle or proof fields. |
| `capsule.handoff` | `taskId`, `expectedRevision`, typed `items`; every item is validated. |
| `capsule.transition` | `taskId`, `expectedRevision`, `Draft`, `In Progress`, or `Blocked` status and a reason. |
| `capsule.reopen` | `taskId`, `expectedRevision`, and a reason; preserves the earlier proof as history. |
| `evidence.append` | `taskId` and an asserted evidence input; arbitrary executed metadata is rejected. |
| `capsule.close` | `taskId`, `expectedRevision`; the service captures the source and the store builds the proof. |
| `validation.interrupt` | `taskId`, `attemptId`, and an explicit reason; an unfinished attempt is never silently treated as successful. |
| `validation.begin` | Only through `store validate`: `taskId`, `expectedRevision`, and declared `checkId`. The actual argv hash, timeout, and source policy bind the request. |

The [request schema](../src/schemas/store-request.schema.json) defines the native
content and command shapes. Native content stores authored narrative plus typed
acceptance, checks, risks, decisions, and handoff; it has no independently editable
Markdown copy of those tables. Assigning acceptance `Met` remains an explicit
authoring decision with actual evidence references.

`domainWrites` describes committed domain changes in this invocation. Identical
replays return `replayed:true` and `domainWrites:false`; a failed post-commit or
post-publication cleanup retains the committed receipt or identity. Inspect those
facts even when `ok:false`. Live reads report
`readEffects:sqlite-wal-coordination`: SQLite may manage WAL coordination files,
while the main database and capsule state remain read-only. This is distinct from
S2 sealed inspection's zero-filesystem-write guarantee.

A validation response includes the intent `receipt`, the `resultReceipt` when a
result is durable, and explicit attempt state. Repeating a completed request does
not execute the process again and returns the recorded outcome. A pending or
interrupted request remains visible and never automatically reruns; use a new
request for a deliberate new execution. A result observed but not recorded is
reported as `result-unrecorded`. No receipt guarantees exactly-once external
execution or sandboxed child effects.

The public projection omits private evidence records and private artifact
references, and redacts bounded command/output/error previews. Small UTF-8
attachments are stored as verified inline objects with per-reference visibility;
external/binary/oversized objects are rejected in S3. A private reference is not
made public by a second public reference to identical bytes. Source policy v2
excludes the declared store/object/backup/export paths and preserves v1 semantics
for historical and ordinary legacy observations. Native close separates its
recorded verdict from current source applicability and object availability.

### S4 Shared Reads, Documents, and Guarded Edits

The shared native read report is `hadara.store.read.v1`. It includes one coherent
Board/selected-capsule snapshot, explicit truncation, logical capsule references,
snapshot digest, public visibility and SQLite WAL coordination effects. Existing
CLI `store read` keeps its S3 `hadara.store.development.v1` envelope for compatibility,
but delegates to this same service; DB MCP and TUI expose the new shared model.

| Command | Report | Effect |
|---|---|---|
| `store render --db <db> --project-id <id> --view <TASK\|HANDOFF\|EVIDENCE\|BOARD> [--task <id>] [--limit <1-100>]` | `hadara.store.render.v1` | Render in memory. Plain output is Markdown; `--json` returns the document envelope. |
| `store export` with the same selection plus `--output .hadara/exports/<name>.md` | `hadara.store.export.v1` | Publish a complete public view without replacing a different existing file. |
| `store edit --db <db> --project-id <id> --task <id> --output .hadara/local/edits/<name>.md` | `hadara.store.edit.v1` | Create a private authored-content draft. Does not launch an editor or change the DB. |
| `store apply-edit --db <db> --request-file <relative.json>` | `hadara.store.apply_edit.v1` | Validate the draft and apply one S3 `capsule.update` with expected revision and request identity. |

All commands accept `--json`. TASK/HANDOFF/EVIDENCE require a selected task;
BOARD reports a bounded list (default 20, maximum 100). Safe nested output
directories are allowed inside the declared namespaces. Paths cannot traverse
symlinks or `..`; output files end in `.md`. Rendered documents include
`schemaVersion:hadara.store.document.v1`, `templateVersion:hadara.markdown.v1`,
`view`, `content`, `sha256`, `byteLength`, `snapshotDigest`, and task/revision for
capsule views. Byte determinism applies to the complete snapshot, including
evidence/proof applicability, not to revision alone after independent facts change.

`domainWrites` remains false for read/render/export/edit preparation. Output
publication reports its relative `path`, SHA-256, byte length, `created`,
`reused`, `complete`, and observed `directorySync` when publication synchronizes a directory. Different existing bytes cause
`DOCUMENT_TARGET_CONFLICT`; no previous export or draft is overwritten. A failure
after completed publication retains `output` even with `ok:false`. Deleting or
regenerating exports cannot affect capsule revision or proof. Export documents
exclude private evidence and use secret-pattern redaction; they are not backups.

`store edit` preserves the original authored revision, including text that public
rendering would redact. Its file is private, ignored, and never echoed in report
JSON. The draft begins with immutable base metadata followed by named Markdown
narratives and JSON collections with stable IDs. Only these authored sections
are writable. Add arbitrary new prose within Notes; unknown/missing/duplicate
sections, unknown fields or duplicate JSON keys fail visibly. The codec preserves
empty collections, absent optional decisions, Unicode and authored line breaks;
editor CRLF/BOM transport is accepted. Control text requiring exact preservation
uses a JSON-string section. Draft size is bounded to 8 MiB and content retains the
S3 native limits. Published views are bounded to 16 MiB.

Apply requests have exactly this shape (replace identities with the actual store
response and use a unique request key for a deliberate new edit):

```json
{
  "schemaVersion": "hadara.store.edit.request.v1",
  "context": {
    "projectId": "example",
    "storeId": "the-created-store-id",
    "storeGeneration": "the-created-generation",
    "actorId": "operator",
    "workspaceId": "local-workspace",
    "operationId": "edit-0001",
    "requestKey": "edit-0001"
  },
  "editFile": ".hadara/local/edits/T-0001.md"
}
```

The service verifies every immutable base field against the historical revision
and matches project/store/generation with the mutation context. The original
S3 writer then owns expected-revision checking, strict content validation, audit
and operation receipt. An identical request replay works after the revision
advanced; a changed authored payload under the same key conflicts. A stale new
request returns `REVISION_CONFLICT`. On both success and failure the submitted
file is retained; the report's `edit` metadata includes its digest and base
revision. Resolve a conflict by preparing a new draft and deliberately reapplying
the intended changes. The service does not perform a silent merge. Lifecycle,
evidence provenance and proof are not editable; completed tasks require an
explicit `capsule.reopen` before further authoring.

For read-only transports, start `hadara mcp serve --db <db> --project-id <id>` or
`hadara tui --db <db> --project-id <id>`. DB MCP exposes `hadara.store.read`,
`hadara.store.render`, policy and discovery tools; legacy file-based tools and
evidence attachment are unavailable in this selected profile. DB TUI accepts
`--task`, `--view`, and `--snapshot --json`, returning
`hadara.tui.store.snapshot.v1` with the exact shared read model. Its Board is
bounded to 100 capsules; an explicit `--task` can select one outside that page.
The interactive DB view supports navigation, scrolling and refresh, without the
legacy cache. Failed reads produce `ok:false` and no fallback view.

### S5 Recovery, Exchange, Worktrees, and Fixed CI Inputs

S5 keeps the development store explicit. New stores and restored copies use
physical schema 3 with reader/writer capability 3. Existing schema-2 stores keep
capability 2 and support ordinary reads/writes and backup; they are not upgraded
on open. Import requires a schema-3 destination. Restore a verified schema-2
backup into a **new path** to obtain schema 3. S2 sealed imports retain their
separate format and inspector. The historical `restoreQualified:false` field in
S3/S4 reports stays unchanged: an ordinary read or write does not establish a
recovery test. S5 completion and verification are reported by the commands below.

| Command | Report schema | Required inputs and effects |
|---|---|---|
| `store backup` | `hadara.store.backup.v1` | `--db`, `--project-id`, `--output .hadara/backups/<name>`, `--include-private`. Consistent source snapshot; verified DB and manifest published without replacement. |
| `store backup-inspect` | `hadara.store.backup_inspect.v1` | `--backup .hadara/backups/<name>`, `--project-id`. Verify the exact completed inventory, immutable history and objects. |
| `store restore` | `hadara.store.restore.v1` | `--backup`, `--project-id`, `--db .hadara/store/development/<new>.sqlite3`, `--actor-id`, `--workspace-id`. Publish a new generation; preserve history and interrupt inherited pending attempts. |
| `store bundle` | `hadara.store.exchange.report.v1` | `--db`, `--project-id`, one or more `--task`, `--output`. Default public output under `.hadara/exports/<name>` is report-only. `--include-private` requires `.hadara/local/exchange/<name>` and produces a complete bounded bundle. |
| `store bundle-inspect` | `hadara.store.exchange.report.v1` | `--bundle`, `--project-id`, optional `--bundle-digest`. Verify transport bytes and classify completeness. |
| `store import` | `hadara.store.exchange.report.v1` | `--db`, `--request-file`. Import compatible same-lineage history and commit an independent destination receipt atomically. |
| `store verify-bundle` | `hadara.store.exchange.report.v1` | `--bundle`, `--project-id`, `--task`, `--revision`, `--bundle-digest`, `--source-hash`, optional `--head-commit`. Re-evaluate the exact recorded proof against the actual checkout subject. |
| `store attach` | `hadara.store.workspace.v1` | `--primary-root`, `--db`, `--project-id`, optional `--attachment-digest` for explicit replacement. Write the current registered linked worktree's durable locator. |
| `store attachment` | `hadara.store.workspace.v1` | Inspect the current locator and validity, including a safe file digest for deliberate repair of an invalid regular locator. |
| `store detach` | `hadara.store.workspace.v1` | `--attachment-digest`. Remove only the matching local locator. |
| `store recovery-policy` | `hadara.store.recovery_policy.v1` | `--db`, `--project-id`, optional `--request-file`. Without a request, inspect only; with a request, configure explicit private automatic backups. |

These commands emit JSON and accept `--json`; duplicate options and child-command
separators are rejected. Only `store bundle --task` is repeatable. Existing
`store export` remains the S4 single-Markdown-view operation.

Backup directories contain exactly `store.sqlite3` and `manifest.json`. The
manifest is linked last and binds original project/store/generation, byte hash,
logical digest, commit sequence, counts and verified integrity/object closure.
Its `sourceCompleteness` states that checkout, dependencies and toolchain are not
included. Restore preserves IDs, revisions, evidence, audit and close proofs,
rotates generation and records interruption of inherited pending intents. It
never replaces the source, resumes a copied process or transfers source-workspace
authority. A newer old-generation result or request cannot be accepted as a new
write. Completed publication remains in `backup` or `restore` when a later
synchronization/cleanup error makes `ok:false`; operators must inspect that
completion identity before choosing a new output name.

Bundle directories contain `manifest.json`, canonical typed `records.jsonl`, and
exactly the declared `objects/<sha256>.txt` files. The manifest digest binds the
records/object hashes and explicit task scope. Public bundles enumerate omitted
private records/objects, authored history and execution ledger; they cannot pass
restore or full proof verification. Private bundles include immutable closure
and original bytes, require an ignored namespace and retain the same bounded
UTF-8 object policy. Related capsule references require explicit selection;
there is no automatic expansion into other private task histories.

Import requests contain exactly:

```json
{
  "schemaVersion": "hadara.store.import.request.v1",
  "context": {
    "projectId": "example",
    "storeId": "destination-store-id",
    "storeGeneration": "destination-generation",
    "actorId": "operator",
    "workspaceId": "destination-workspace",
    "operationId": "import-0001",
    "requestKey": "import-0001"
  },
  "bundlePath": ".hadara/local/exchange/reviewed",
  "expectedBundleDigest": "sha256:<64-lowercase-hex-digits>",
  "expectedCommitSequence": 12
}
```

The destination must share the permanent store lineage and contain an identical
immutable subset or compatible forward history. Aliases, permanent IDs, global
evidence/operation sequences and revision histories cannot be silently remapped.
Unrelated, divergent or colliding histories fail atomically. Incoming pending
runtime intents are rejected; unrelated destination attempts stay intact.
`hadara.store.import.operation.v1` records imported task/revision/evidence scope,
origin/destination generation and exact bundle digest in immutable
`transfer_imports`. These observations consume no native commit sequence, so a
later compatible forward import remains possible. Identical retries verify and
return the original destination receipt; a changed request conflicts. Restored
receipt history does not grant replay authority in its new generation.

`--db @attached` explicitly selects the current worktree locator for existing
read/write/validate/render/export/edit/apply commands and recovery/bundle/import
operations. MCP/TUI can use the same selector. Each open rechecks registered Git
worktree/common-directory identity, reciprocal Git administration registration,
host/environment, canonical roots, tracked static configuration and store
identity/generation. Writes must use the attachment's returned `workspaceId`.
No missing, stale or mismatched attachment falls back to local files or an empty
DB. A locator is private durable state at `.hadara/store/attachment.json`.
Attachment repair/detach requires its observed digest; an interrupted lock must
be inspected explicitly before removal.

Recovery configuration uses `hadara.store.recovery.policy.request.v1` with
`projectId`, `storeId`, `generation`, `includePrivate:true`, booleans `daily` and
`postClose`, `retain` from 1 to 30 **per backup kind**, and a supported IANA
`timeZone`. Replacing a different policy requires `expectedPolicyDigest` from
inspection. An example is `daily:true`, `postClose:true`, `retain:7`,
`timeZone:"Asia/Seoul"`. Attachment users share the primary store's policy.
No policy is created by reading or by an ordinary write without opt-in.

Daily policy completes and verifies the first operating-day snapshot before a
new guarded service mutation. Validation checks this before intent and result
writes; a process that crosses the day boundary can finish execution while a
failed second guard leaves its observation `result-unrecorded`. Post-close
backup is separate: failure returns the actual committed receipt/proof and an
unsuccessful `recovery` observation. Retrying the same close retains its original
receipt and proof and may retry the snapshot. A verified committed replay is not
hidden by a later broken pre-write policy. Retention removes only verified
policy-owned automatic snapshots of the same kind, after registering a completed
replacement. Manual snapshots, foreign files and changed inventories are
preserved. Interrupted or conflicting policy locks are never auto-broken.

These policies guard the public service writes, not an external process writing
SQLite directly. Filesystem backups and DB commits are separate transactions;
backup observations never become acceptance evidence or change close proof.

The bounded implementation permits 256 MiB physical recovery DBs, a 64 MiB
logical transfer payload, at most 100,000 typed rows/objects, 1,000 selected tasks,
and existing 1 MiB UTF-8 objects. Exceeding these limits fails explicitly. Native
Linux and Windows are candidate runtimes with per-run platform evidence in
T-0805; a Linux-only test does not qualify Windows or WSL. Directory publication
reports `synced`, `not-supported` on native Windows, or `failed` after an actual
sync error. This reports observed directory synchronization, not a hardware
power-loss guarantee. Direct WSL qualification remains outstanding. Same-host
local live stores and closed verified transfers are distinct support boundaries;
network shares and mixed Windows/WSL live access remain unsupported.

### Existing Command Reports

If a command can safely construct its normal report, it should return that command's JSON schema even when `ok` is `false`.

Examples include:

- `hadara.init.v1`
- `hadara.doctor.v1`
- `hadara.task.list.v1`
- `hadara.policy.check.v1`
- `hadara.policy.preflight.v1`
- `hadara.hermes.detect.v1`
- `hadara.hermes.export-context.v1`
- `hadara.evidence.collect.v1`
- `hadara.evidence.list.v1`
- `hadara.operational_debt.v1`
- `hadara.operational_debt.show.v1`
- `hadara.tools.list.v1`
- `hadara.ops.status.v1`
- `hadara.protocol.consistency.v1`
- `hadara.protocol.remediation.v1`
- `hadara.protocol.migration.v1`
- `hadara.releaseGate.v1`
- `hadara.context.export.v1` (MCP read-only memory payload)

Agents should treat `issues` as the primary machine-readable failure detail when present.

`hadara version --verbose --json` returns `hadara.runtime.version.v1`. It is a read-only runtime origin report for distinguishing the currently executed CLI entry from other possible builds such as Docker temp-copy `dist`, workspace `dist`, or a globally installed `hadara`. It reports `cliEntry`, `cwd`, `projectRoot`, package version, git branch/head when available, Node version, `build.distMtime`, `build.sourceMtime`, and `build.distLooksStale`.

`hadara protocol doctor --json` defaults to the broad read-only all-scope protocol report. It returns `hadara.protocol.consistency.v1` with `scope: "all"`, aggregating docs, profile, and active-task detail without writing files.

`hadara init [--preset minimal|standard|governed] --json` returns `hadara.init.report.v1` with a deterministic zero-write plan. Apply requires `--execute --plan-hash <hash>`. Re-running base init without configuration arguments is a no-op on a complete Init v1 project; explicit `--preset` or `--profile` is rejected once initialized. `hadara init upgrade --json` uses the same report schema and only plans missing core artifacts, HADARA-managed template/block refreshes, read-map regeneration, and the runtime-local ignore rule. It never changes presets, features, document packs, configuration, the document registry, or optional user-authored documents. `hadara init doctor --json` and `init enable-integration` remain compatibility follow-up reports under `hadara.init.followup.v1`. `init register-doc` was removed; use `docs register`.

`hadara task upgrade-scaffold --task <id> --json` has been fully removed from public routing; use `protocol doctor` and `protocol remediate`.

`hadara task create <title> [--target <namespace:id>]... [--from <template-id>] --json` returns `hadara.task.create.v1`. It creates a Draft Task Capsule and matching Task Board row. Init v1 Boards default targets to `project`; repeated `--target` values preserve caller order and accept `project`, `release:<id>`, `milestone:<id>`, `component:<id>`, or `task:<id>`. The report may include additive `template` metadata when `--from` selects a supported template. Templates prefill capsule docs with expected evidence and out-of-scope boundaries, but they must not mark the task Done, attach evidence, run validation, or close the task. Unknown templates return `TASK_TEMPLATE_UNKNOWN` with `supportedTemplates` and create no capsule. T-0265 adds bounded collision retry for sequential task ids; exhausted directory/Task Board id collisions return `TASK_CREATE_COLLISION_RETRIES_EXHAUSTED` instead of silently reusing an id.

`hadara protocol remediate --fix <name> --json` returns `hadara.protocol.remediation.v1` in dry-run mode by default. It previews only allowlisted bounded fixes; planned writes expose `summary.beforeHash`, and execute mode requires `--execute --before-hash <hash>` with the reviewed dry-run hash before applying writes. Execute keeps per-action before-hash/existence checks, temp-file writes, rollback-attempt issue reporting, and no broad document rewrite behavior.

`hadara protocol migrate --target 0.3.0 --json` returns `hadara.protocol.migration.v1` in dry-run mode by default. It detects pre-0.3, partial-0.3, and 0.3 scaffold signals, then plans bounded project-scope adoption writes for docs registry, command-surface docs, managed Required Reading markers, and protocol version metadata. `--task <task-id>` limits migration to the selected Task Capsule. Execute mode requires `--execute --before-hash <hash>` from the reviewed dry-run report and rechecks per-action before existence/hash before writing.

`hadara task status --json` is the single lifecycle status ingress. The former top-level `hadara status` alias and project/global status diagnostics are removed; agents and integrations must use the task status command.

For retained file authority, `hadara task status --json` without a task selector returns `hadara.task.status.summary.v1` by default. This adaptive projection contains the selected task or recommendation, phase/readiness, one next action, and a `focus` block with only the documents to read and concrete edit points. `--detail full --json` returns the complete `hadara.task.status.v2` or `hadara.taskSelection.status.v2` diagnostic report. It must not create tasks, update project docs, append evidence, infer completion, or execute the reported action. `--task <id>` uses the selected-task contract below.

For retained file authority, `hadara task status --task <id> --json` returns `hadara.task.status.v2` with fast evaluation by default. It reports the selected task's phase, health, readiness and action guidance. Fast evaluation may skip close-grade readiness/protocol diagnostics. `hadara task status --task <id> --detail full --json` uses the same schema with full diagnostics; use `hadara task close --task <id> --dry-run --json` for close planning. There is no legacy task-status compatibility projection. Selected SQLite authority uses the `hadara.project.workflow.v1` contract described above.

`hadara task close --task <id> --json` returns compact `hadara.task.close.summary.v1` and suppresses phase-by-phase progress. It contains the close state, terminal/plan state, plan hash, write summary, next action, compact issues, and a `detailCommand`; proof-last semantics are unchanged. `hadara task close --task <id> --detail full --json` returns the complete `hadara.task.close.v3` transaction, including locks, operation state, close-plan source, and progress diagnostics. Dry-run and reviewed-plan forms support the same detail switch.

Removed lifecycle surface: `hadara task complete --task <id> --json` is no longer routed as a public command. Use `hadara task status --task <id> --json` for selected-task guidance. The historical `hadara.task.complete_flow.v1` shape remains implementation history only.

`hadara task close --task <id> --detail full --json` exposes `source.closePlan` as internal diagnostic metadata for the close plan used by `task close`.

When audit evidence exists but close-source hashes drift after close, the internal close-plan source keeps the task repair-required: the close step becomes required, internal diagnostic actions may mention recovery metadata, and issues include `TASK_CLOSE_PLAN_CLOSE_SOURCE_DRIFT_GUIDANCE`. Public callers should follow the top-level `task close` recovery action, finish close-source edits before executing the repair plan, and treat `source.closePlan` actions as diagnostic internal metadata.

Removed handoff surface: `hadara handoff suggest --task <id> --json` is no longer routed as a public command. Use `hadara task status --task <id> --json` for selected-task guidance and `hadara task close --task <id> --dry-run --json` for close diagnostics, then edit shared handoff docs deliberately before task close when needed. The historical `hadara.handoff.suggestion.v1` shape remains implementation history only.

`hadara handoff stale-problems --json` has been fully removed from public routing. Use `hadara task status --json` and deliberate shared handoff edits instead.

`hadara dev docker-check [--focused <test...>] [--full] [--sync-dist --before-hash <hash>] --json` returns `hadara.dev.docker_check.v1`. It is the official Phase 6 Docker validation wrapper for reproducible temp-copy validation. It runs Docker as an external subprocess, creates a run-scoped temp workspace with `.git`, `.hadara`, `node_modules`, and `dist` excluded, runs `npm ci`, then focused tests, a full check, or both. `--sync-dist` must be explicit before the wrapper copies Docker-built `dist` back to the workspace, and T-0263 requires the reviewed `--before-hash` to match the current workspace `dist/cli/main.js` hash before the copy executes. If no pre-sync hash exists, operators must use explicit `--allow-missing-before-hash`; otherwise the report returns `HADARA_DIST_SYNC_BEFORE_HASH_REQUIRED` or `HADARA_DIST_SYNC_BEFORE_HASH_MISMATCH` with `distSync.conflictDetected:true` and no output mutation. Reports include dist sync before/after hashes, `reviewedBeforeHash`, `beforeHashMatched`, `allowMissingBeforeHash`, and conflict metadata. T-0261 clarifies mutation fields: compatibility `execution.projectMutation:false` means no project source mutation, `execution.projectSourceMutation:false` says that directly, and `execution.outputMutation:true` means workspace output such as `dist` was changed. JSON output omits raw subprocess logs, private paths, and environment secrets, and includes an evidence-ready summary.

`hadara release closeout --version <version> --task <id> --json` returns `hadara.releaseCloseout.v1`. It is a read-only release closeout planning report over release readiness, release notes, optional shared docs, and the selected release capsule docs. It classifies surfaces as `current`, `stale`, or `missing`, reports expected/matched/missing signals and surface roles, and returns suggested Markdown fragments. It must not write files, append evidence, build artifacts, publish packages, or create GitHub releases.

`hadara release artifact --execute [--source-root <dir>] [--evidence-root <dir>] [--output <dir>] [--journal <file>] --json` returns `hadara.releaseArtifact.v1`. `sourceRoot` is the clean source tree used for package staging and `npm pack`; `evidenceRoot` is the project where evidence may later be attached. Reports expose `rootRoles`, source git metadata when available, and `selfInvalidationRisk`. If `--attach-evidence` is requested while `sourceRoot == evidenceRoot` and the source requires a clean git preflight, the command fail-closes with `RELEASE_ARTIFACT_SELF_INVALIDATION_RISK` unless an explicit override is supplied. `--journal <file>` writes the reduced result JSON outside the source tree first; `--from-journal <file> --evidence-root <dir> --attach-evidence --task <id>` can later attach that report without rebuilding artifacts.

`node --import tsx tools/dev-surfaces.ts smoke package [--dry-run|--execute] [--from <tarball|dir>] [--source-root <dir>] [--evidence-root <dir>] [--smoke-project-root <dir>] --json` returns `hadara.packageSmoke.v1`. Reports expose `rootRoles.sourceRoot`, `rootRoles.evidenceRoot`, and `rootRoles.smokeProjectRoot`. `sourceRoot` is the checkout/package source used for `npm pack`; `evidenceRoot` is the project that receives attached evidence; `smokeProjectRoot` is the disposable consumer project used by installed smoke subprocesses. Compatibility `--project` still aliases source and evidence roots and reports a warning when explicit root roles are omitted. Installed smoke subprocesses must not inherit source `HADARA_PROJECT_ROOT`. npm package smoke uses per-step timeout accounting with default/effective seconds and `timeoutStepIds`; the default npm timeout is 300 seconds unless `--timeout` is supplied.

`hadara package recycle [--execute] [--package <specifier>] [--expected-version <version>] [--source-root <dir>] [--evidence-root <dir>] [--smoke-project-root <dir>] [--include-graph] --json` returns `hadara.packageRecycle.v1`. Dry-run mode is the default and plans the post-publish consumer-path recycle without registry access or install mutation. Reports expose `rootRoles.sourceRoot`, `rootRoles.evidenceRoot`, and `rootRoles.smokeProjectRoot`; compatibility `--project` aliases source and evidence roots with a warning. Execute mode explicitly runs npm registry metadata checks, isolated-prefix package install, installed `hadara version --json`, installed `hadara commands --json` command-surface discovery, lifecycle help, disposable `hadara init`, current `task status` selection/read-model smokes, public task-close dry-run smoke, context slice, and cleanup inside `smokeProjectRoot` without inherited source `HADARA_PROJECT_ROOT`. The installed package must expose the current task-status route; legacy lifecycle fallback is not part of the release recycle contract. Broad installed `context graph --json` smoke is opt-in via `--include-graph`. Reports include per-step timeout policy and identify slow timeout steps through `timeoutStepIds`; the default recycle timeout is 300 seconds unless `--timeout` is supplied. Reports must not include raw npm logs, package contents, private paths, environment secrets, publish execution, or release mutation markers.

Compatibility surfaces outside the current public command set do not have stable JSON response contracts. Consumer migration: read the close audit verdict from public `task close --task <id> --json`/`--dry-run --json` or from `task status --task <id> --detail full --json` `state.closeState`; use `task status --json` for next-work selection, `task status --task <id> --json` for selected-task reads, `validation run` or `evidence add-command` for evidence, `policy preflight-shell` for shell policy reads, `docs register/list/doctor/mark` for docs governance, repo-local `node --import tsx tools/dev-surfaces.ts smoke package` for package smoke validation, and `protocol remediate` for scaffold remediation.

As of T-0254, task lifecycle reports expose additive `actor`, `nextActions`, and optional `primaryNextAction` metadata. `nextActions` preserve existing human-friendly fields such as `kind`, `message`, and `command`, and add Phase 6 fields: `summary`, `writeBoundary`, `recommendedActorRole`, `requiresBeforeHash`, and `stalePlanRisk`.

The historical `hadara.task.close.v1` report shape remains an internal finalize engine contract. The report may include additive `lifecycle` guidance that states the three-layer close model: validation proves readiness, close records the proof, and audit checks the already-recorded close evidence. `lifecycle.closeEvidenceLoopBoundary.excludedFromCurrentValidationLoop` remains true because close evidence is appended after validation. As of T-0256, reports may also include additive `closeEvidenceWrite` metadata with an idempotency key, duplicate detection, no-op/append/warning action, and superseded evidence ids. Public callers should use `hadara task close --task <id> --json`; `hadara.task.close.v1` is historical/internal source metadata.

The historical `hadara.task.audit_close.v1` report shape remains an internal finalize/status audit contract and may include additive `auditVerdict` fields for recorded/current report hashes, source hashes, read-only status, and the post-close verdict. As of T-0256, audit reports may also include `closeEvidenceAudit` with the latest non-superseded close evidence id, superseded close evidence ids, duplicate close evidence count, and a compact idempotency verdict. Public callers should read current audit state from `task close --task <id> --dry-run --json`, `task close --task <id> --json`, or `task status --task <id> --detail full --json`.

The historical next-work projection is now internal to `task status --json`; public `hadara task next --json` is no longer routed.

`hadara evidence from-command` is intentionally not implemented. The design boundary lives in `docs/archive/retired-2026-07-26/EVIDENCE_FROM_COMMAND_DESIGN.md`; until a future capsule implements it, shell-executing evidence capture must not be inferred from `evidence add-command`.

`hadara validation run ... --json` returns `hadara.validation.run.v2`. v2 exposes `argvHash`, redacted bounded `argvPreview`, `argvRedacted`, `argvPreviewLimitBytes`, `argvPreviewTruncated`, and `argvOmittedBytes`; it does not expose legacy raw `argv` unless the caller explicitly opts into `rawArgv` with `--show-raw-argv`. Legacy consumers that still require raw `argv` must call `hadara validation run --compat v1 --json`, which returns additive `hadara.validation.run.v1` compatibility output: it retains raw `argv` while also carrying v2 argv metadata, and is not a byte-for-byte historical exact-key projection. `status` is the controlled `Passed|Failed|Blocked` token and `detail` is a bounded human explanation; consumers must not parse detail text to infer state. `result` remains a deprecated compatibility alias for `status`. New Task Capsules use `Check | Gate | Status | Detail | Evidence`; legacy Result tables remain readable and writable without forced migration.

`hadara evidence list --task <id> --json` returns `hadara.evidence.list.v1`. Each record exposes the persisted evidence shape plus id-discovery fields: `id`, `idSource`, `idStability`, `persistedSchemaVersion`, `category`, `outcome`, `tags`, and `legacy`. Persisted v2 records use durable `ev:` ids with `idSource: "persisted"` and `idStability: "durable"`; legacy compatibility ids are exposed for inspection and are not the preferred durable reference for `resolves:` or `supersedes:` examples.

`hadara evidence migrate --task <id> --to v2 --json` returns `hadara.evidence.migration_preview.v1`. Dry-run mode is read-only and reports `beforeHash`, planned v2 transforms, skipped records, warning issues, and execution metadata. Execute mode requires `--execute --before-hash <hash>`, rewrites only the selected task's `evidence.jsonl` through temp-file/rename when the hash matches and no blocking skipped records exist, preserves existing v2 records, and must not rewrite `EVIDENCE.md`, other tasks, artifacts, or project docs. Migration is operator-selected per task; agents should not infer broad historical migration as the default next step.

0.3.2 does not define a JSON schema for `hadara evidence rebuild` and does not implement rebuild preview or execute behavior. `evidence.jsonl` remains the canonical append-only evidence source, while `EVIDENCE.md` is a non-canonical human summary. Future rebuild design must define whether a reported `wouldChange` means formatting regeneration, managed-section drift, or data inconsistency before exposing preview semantics, and any later execute path must be dry-run-first and before-hash guarded.

S1 adds optional `attempt.id`, `attempt.recordingRequestId`, `attempt.provenance` and `attempt.subject` to validation reports. Every new execution/observation receives its own attempt ID; check identity still groups comparable attempts. Persisted v2 evidence can carry `validation` (`hadara.validation.attempt.v1`) and `recording` (request ID plus canonical payload digest). Missing metadata on old records remains unknown/unbound. New recording-request replay is strict for supported result-only payloads; artifact-bearing strict requests are explicitly unsupported in S1 and retain the separate existing artifact/idempotency contract. No new public recording-request flag is introduced.

Provenance distinguishes wrapper execution, injected executors and direct assertions, records the recorder Node/platform/architecture, and labels the inherited environment as uncaptured. The source subject states its capture policy, before/after aggregate input digests and stable/unstable/unavailable status. It covers Git-tracked and nonignored untracked actual source bytes and executable modes, with explicit operational exclusions. Git HEAD is informational; staging or committing unchanged source does not change the input digest. These fields do not assert retained source bytes, a hermetic environment or an immutable external artifact. `ok`/`status` still describe the observed command outcome; close-grade readiness separately checks the applicability of a new bound pass. Assertions do not automatically resolve executed failures.

A direct assertion's source observation describes the workspace at recording time, not the external command's unknown execution inputs. Close-grade source applicability is blocking for declared required checks and explicit acceptance/validation evidence references. An unreferenced diagnostic pass does not become a required gate merely because it is present in the evidence history.

S1 preserves `hadara.task.read.v1`, `hadara.task.list.v1`, `hadara.docs.readMap.v1` and current create/close/evidence report shapes. Internal path-free snapshots and legacy physical-path compatibility data are separate. Read-map reasons now identify exact task source links or `activeForTasks` mappings; a globally active spec alone cannot override `only-when-linked`, and declared authority is retained.

Deferred Evidence v2 items remain future candidate scope unless a later contract explicitly adds them: rebuild preview/execute, generic caller-selected `check-id`/`subject` CLI options, and a new add-command report schema id. S1's typed validation metadata is not a general artifact/DB subject command. Current consumers should rely on `evidence list` for durable id discovery and `evidence add-command` v1 collect reports with additive v2 metadata.

The historical active-run projection/resume reports remain internal service and MCP read-model shapes. Public `hadara run-state show/resume` is no longer routed; use `hadara task status --json`.

## Task Workflow Command Semantics

The task workflow surface is intentionally staged. `docs/TASK_WORKFLOW_COMMANDS.md` is the operator-facing source for the full loop. The file-backed task rows below describe retained legacy authority; selected SQLite authority uses the `hadara.project.workflow.v1` contract above.

| Command | JSON Schema | Write Policy | `ok` Semantics |
|---|---|---|---|
| Removed: `status --json` | No public report. | Removed from public routing; use `task status --json`. | N/A. |
| Removed: `status --detail full --json` | No public report. | Removed from public routing, including the former `--compat v1` operations path; use `task status --detail full --json`. | N/A. |
| `docs doctor [--scope <scope>] --json` | `hadara.docs.doctor.v1` | Read-only registry, required-reading, and active-guidance currentness diagnostics. Existing `health: healthy|warning|drifted` remains compatibility metadata; additive `currentnessVerdict: clean|warning|drifted` is the explicit product verdict, and `semanticDriftIssues` counts stale command/version guidance drift. | `ok:true` means no error-severity doctor issue; it does not imply `currentnessVerdict:clean`. |
| `task status --json` | `hadara.task.status.summary.v1` | Compact adaptive lifecycle ingress with focused reads/edits and one next action. Use `--detail full` for the complete v2 report. | Status report was generated; not that work is ready to close. |
| `task create <title> [--target <namespace:id>]... [--from <template-id>] --json` | `hadara.task.create.v1` | Writes a Draft Task Capsule and Task Board row only. | Capsule creation succeeded. |
| `task status --task T-XXXX --json` | `hadara.task.status.v2` | Read-only selected-task cockpit with fast evaluation by default. Use `--detail full` for full diagnostics under the same schema. | Report generation succeeded for an existing task; not a readiness gate. |
| `task close --task T-XXXX --json` | `hadara.task.close.summary.v1` | Compact result of the default proof-last close transaction. Use `--detail full` for `hadara.task.close.v3`. | Final audit reaches `closed-valid`; blocked reports include recovery guidance and use task-style failure exit 6. |
| `dev docker-check [--focused <test...>] [--full] [--sync-dist --before-hash <hash>] --json` | `hadara.dev.docker_check.v1` | Runs Docker subprocess; writes workspace `dist` only when `--sync-dist` is explicit and the reviewed before-hash guard passes. | Requested Docker validation completed without blocking issues, including any requested dist-sync freshness guard. |
| `release artifact --execute [--source-root <dir>] [--evidence-root <dir>] [--output <dir>] [--journal <file>] --json` | `hadara.releaseArtifact.v1` | Builds tarball/checksum/manifest from sourceRoot, records a journal JSON before evidence attach, reports self-invalidation risk, and fail-closes same-root clean-preflight evidence writes unless explicitly overridden. | Artifact report was generated; `ok:true` only when package staging, pack, checksum, manifest, package-content verification, and self-invalidation guard pass. |
| `evidence list --task T-XXXX [--json]` | `hadara.evidence.list.v1` | Read-only evidence id discovery; no evidence append or rebuild. | Evidence list report was generated. |
| `evidence add-command --task T-XXXX ... [--outcome <outcome>] [--category <category>] [--artifact-file <path>] [--resolves <id>] [--supersedes <id>] [--idempotency-key <key>] --json` | `hadara.evidence.collect.v1` evidence append response | Writes command-log evidence; `--artifact-file` copies a sanitized UTF-8 report through the shared public artifact policy and persists its task-local path plus `sha256` and `byteLength` in v2 `artifacts[]` and legacy `evidencePath`. Artifact bytes participate in the v2 fingerprint; lint verifies bound bytes, and a same-key retry with different bytes fails closed. Explicit v2 metadata/tags are additive and result/outcome mismatches fail before append. | Evidence append succeeded or returned the existing keyed record only when bound artifact bytes match; artifact policy/integrity/idempotency failures are reported before evidence append. |
| `context graph [--task T-XXXX] [--include-code] --json` | `hadara.contextGraph.v1` | Read-only projection; no evidence append, validation execution, document patch, cache write, or local-state mutation. `--include-code` additively includes C2 SourceFile/TestFile/FixtureFile/ConfigFile/Symbol nodes and code relation edges, including code-index budget/degraded metadata in the code-index state source. | Context graph report was generated; warning-level degradation is reported in `summary.degraded`/`issues`, while graph or state projection errors return `ok:false`. |
| Removed: `context pack ... --json` | `hadara.contextPack.v1` | Public routing was removed in 0.5.0. Use `task status --json`, `task status --task T-XXXX --json`, and docs/read-map surfaces for normal task ingress and file routing; use `context graph --task T-XXXX --json` only for explicit graph diagnostics. | Historical/internal implementation schema only; no public command contract. |
| Removed: `session start ... --json` | `hadara.sessionStart.v1` | Public routing was removed in 0.5.0. Use `status --json` for project/session ingress, `task status --task T-XXXX --json` for selected-task guidance, and docs/read-map surfaces for file-routing context. | Historical implementation schema only; no public command contract. |
| `context cache status --json` | `hadara.context.cacheStatus.v1` | Read-only cache-status projection; no cache creation, warm execution, evidence append, validation execution, document patch, source mutation, or graph/code-index consumption. It performs metadata-first source discovery and compares it with any cached source manifest. | Cache status report was generated. Missing cache is an `ok:true` miss; stale/corrupt states are explicit in `summary.mode`, `manifest.status`, and `issues`. |
| `context cache warm [--execute] --json` | `hadara.context.cacheWarm.v1` | Dry-run by default. `--execute` writes only the local source-manifest cache at `.hadara/local/cache/context/source-manifest.json` when missing, stale, corrupt, or schema-mismatched; no graph/code-index/context-pack/context-slice cache writes, evidence append, validation execution, document patch, or source mutation. | Warm report was generated. Dry-run reports planned writes without mutating the workspace; execute either refreshes the source-manifest cache or reports a fresh no-op. |
| `node --import tsx tools/dev-surfaces.ts smoke package [--dry-run\|--execute] [--from <tarball\|dir>] [--source-root <dir>] [--evidence-root <dir>] [--smoke-project-root <dir>] --json` | `hadara.packageSmoke.v1` | Dry-run by default. Reports source/evidence/smoke project root roles, per-step timeout policy, packs from sourceRoot, attaches evidence to evidenceRoot, and executes installed smoke inside smokeProjectRoot without inherited source `HADARA_PROJECT_ROOT`. | Package smoke report was generated; execute returns `ok:true` only when package build/install/init/status smoke and cleanup pass. Timeout failures identify the step id. |
| `package recycle [--execute] [--package <specifier>] [--expected-version <version>] [--source-root <dir>] [--evidence-root <dir>] [--smoke-project-root <dir>] [--include-graph] --json` | `hadara.packageRecycle.v1` | Dry-run by default. Execute mode runs npm registry reads, isolated-prefix install, installed command-surface discovery, current-or-legacy installed CLI smokes inside smokeProjectRoot, per-step timeout reporting, and temp cleanup; it never publishes or mutates release targets. Broad context graph smoke is opt-in via `--include-graph`. | Recycle report was generated; execute returns `ok:true` only when registry metadata, installed version, command-surface/init/status/task-close/context smokes, and cleanup pass. Timeout failures identify the step id. |
| Internal code index read model | `hadara.codeIndex.v1` | Read-only internal projection used by `context graph --include-code`; default file/byte/single-file budgets can produce explicit degraded partial output, but no dedicated public `hadara code` command, cache write, source mutation, or validation execution is added. | Schema-valid code index reports can be produced by internal helpers and projected into `hadara.contextGraph.v1` when code inclusion is requested. |

## Early Failure Fallback

If parsing or validation fails before a command-specific report can be built, JSON mode returns:

```json
{
  "schemaVersion": "hadara.cli.error.v1",
  "command": "cli.error",
  "ok": false,
  "input": {
    "command": "run",
    "subcommand": null
  },
  "issues": [
    {
      "severity": "error",
      "code": "PERMISSION_MODE_UNSUPPORTED",
      "message": "unsupported permission mode: banana"
    }
  ]
}
```

Known fallback issue codes include:

| Code | Meaning |
|---|---|
| `PERMISSION_MODE_UNSUPPORTED` | `--mode` is not one of `readonly`, `assisted`, `trusted`, `auto`, or `release`. |
| `EVIDENCE_RESULT_UNSUPPORTED` | `--result` is not one of `passed`, `failed`, `blocked`, or `unknown`. |
| `EVIDENCE_RESULT_OUTCOME_MISMATCH` | `evidence add-command` received incompatible explicit `--result` and `--outcome` values. |
| `EVIDENCE_VISIBILITY_UNSUPPORTED` | `--visibility` is not one of `public` or `private`. |
| `CLI_ARGS_*` | Strict CLI argument parsing rejected a malformed option. |
| `WORKSPACE_*` | Workspace/project path resolution rejected an unsafe or invalid path. |
| `CLI_COMMAND_FAILED` | Fallback for unexpected command failure. |

## Exit Codes

JSON shape and process exit code are related but separate.

| Category | Exit Code |
|---|---:|
| Generic CLI parse/global failure | 1 |
| Policy denied or invalid policy input | 2 |
| Run, evidence, harness, and task-style failures | 6 |
| Doctor failure | 7 |

External agents should use both `ok` and the process exit code. When they disagree due to a transport or host issue, treat the command as failed and surface the raw stderr/stdout to the operator.

## MCP Bridge Implication

The MCP bridge should preserve these CLI semantics where it delegates to existing command/report builders:

- MCP tool success should wrap a valid HADARA command report.
- MCP tool failure should preserve the underlying `schemaVersion`, `command`, `ok`, and `issues` fields when available.
- Early adapter validation failures may use MCP protocol errors, but the response payload should still prefer HADARA issue codes when possible.

## TUI Implication

The planned terminal TUI may use CLI JSON reports as a mockup or compatibility data source, but the integrated production TUI should prefer shared TypeScript read-model services so it does not depend on subprocess CLI transport for normal rendering. If a CLI adapter remains, it must call current read-only JSON commands; the removed `hadara write preflight ... --json` route is no longer public routing.

## Planned v1.0 JSON Surfaces

The following schemas are planned or partial and should not be treated as stable until their Task Capsules complete:

- `hadara.redaction.report.v1`

Detailed target schemas live in `docs/archive/retired-2026-07-26/V1_0_IMPLEMENTATION_SCHEMAS.md`.
