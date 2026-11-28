# T-0802 Implement staged SQLite capsule import and inspection

## Identity

| Field | Value |
|---|---|
| ID | T-0802 |
| Title | Implement staged SQLite capsule import and inspection |
| Status | Done |
| Created | 2026-11-28T11:44Z |
| Updated | 2026-11-28T12:08Z |

> Command-owned identity: do not hand-edit `ID`, `Title`, `Status`, `Created`, or `Updated`; use `task create` and `task close`.

Schema hint: use `hadara schema --json` or `hadara schema --domain <domain-id> --json` for controlled values before replacing scaffold tokens.

## Goal

| Goal | Notes |
|---|---|
| Preserve the complete legacy capsule inventory in a separately staged SQLite store and inspect it through a typed read boundary. | S2 implements a reviewable import, immutable source provenance, stable identity, and explicit incompleteness without activating DB authority. |

## Scope

| Boundary | Items |
|---|---|
| In | Versioned SQLite schema/bootstrap; guarded staged import and retry; full raw-source retention; typed read parity; evidence, artifact, and unresolved-reference preservation; bounded CLI reports; root-cause handoff, private evidence binding, and public log tracking corrections. |
| Out | Default backend cutover, normal DB domain mutations/close, exported Markdown editing, backup/exchange/worktree services, package publication, and unqualified platform support. |

## Plan

| Step | Action | Status |
|---|---|---|
| 1 | Freeze S2 boundaries and inspect complete source inventory, parser precedence, identity, privacy, and handoff invariants. | Done |
| 2 | Implement SQLite schema/store reads and a bounded lossless staged importer, with versioned CLI reports. | Done |
| 3 | Repair handoff disposition/creation permission, public log tracking, and private evidence binding/publication at their owning modules. | Done |
| 4 | Verify failure/retry/privacy/parity cases and import the complete actual repository inventory; retain evidence. | Done |
| 5 | Finish design and task docs, run bound source/contract checks, and prepare guarded close with the authorized delivery continuation. | Done |

## Acceptance

| ID | Criterion | State | Evidence | Reference |
|---|---|---|---|---|
| AC-1 | A new staging store retains permanent task identity, aliases, immutable revision/evidence records, source bytes/hashes, and schema compatibility metadata. | Met | ev:T-0802:8ff749797e014f1e842ff343; ev:T-0802:85e2bc3e93f14bf186537001 | docs/design/DB_CAPSULE_STORE.md |
| AC-2 | Import freezes the complete current inventory, preserves legacy parser semantics and original IDs/ordinals, and reports missing/corrupt/ambiguous data without fabricated success. | Met | ev:T-0802:8ff749797e014f1e842ff343 | docs/design/DB_CAPSULE_STORE.md |
| AC-3 | Reviewed execution rejects changed plans, unsafe paths, incompatible/foreign stores, and conflicting retries; read-only inspection never creates or migrates. | Met | ev:T-0802:85e2bc3e93f14bf186537001; ev:T-0802:8ff749797e014f1e842ff343 | docs/SECURITY_MODEL.md |
| AC-4 | Full repository parity and raw-byte preservation hold; private material and unresolved references remain explicit and raw/private content is excluded from public inspection. | Met | ev:T-0802:8ff749797e014f1e842ff343; ev:T-0802:85e2bc3e93f14bf186537001 | docs/CLI_JSON_CONTRACT.md |
| AC-5 | Actionable non-creating post-close delivery is valid; all continuation rows retain independent creation permissions and unresolved pre-close work still blocks close. | Met | ev:T-0802:85e2bc3e93f14bf186537001 | docs/TASK_WORKFLOW_COMMANDS.md |
| AC-6 | Product, contract, and maintainer validation pass against stable declared source inputs; existing file authority and completed capsule bytes remain unchanged. | Met | ev:T-0802:85e2bc3e93f14bf186537001; ev:T-0802:8ff749797e014f1e842ff343 | docs/HADARA_WORKFLOW.md |

## Validation

| Check | Gate | Status | Detail | Evidence |
|---|---|---|---|---|
| Source and contracts | Yes | Passed | Build, tools typecheck, 1188 product/contract tests and 145 maintainer tests; stable 708-input source digest sha256:e7e3bc263cb07c8531795184cfd9b5b4a9876bbd20671f7085be33813c0b3331. | ev:T-0802:85e2bc3e93f14bf186537001 |
| SQLite import and parity | Yes | Passed | Actual Linux Node22.23.5/SQLite3.54.1 import: 800 tasks, 4318 raw evidence rows, 6761 source files, 355 resolved relations. All 4281 supported evidence projections and 800 capsule semantics match; readonly/retry bytes unchanged. | ev:T-0802:8ff749797e014f1e842ff343 |
| Source preservation | Yes | Passed | The same executed verifier compared all 6754 tracked capsule files against 0e086c21d09d95975565298acbbd06a8e7b8b571, before and after import, and checked the entire captured source inventory. | ev:T-0802:8ff749797e014f1e842ff343 |

## Inputs / Constraints

| Source | Role | State | Notes |
|---|---|---|---|
| docs/design/DB_CAPSULE_STORE.md | design | active | Accepted S1-S7 contract; S2 staging gate only. |
| docs/ARCHITECTURE.md | reference | active | Storage/domain and current runtime boundaries. |
| docs/SECURITY_MODEL.md | constraint | active | Ownership, private data, no read-time mutation, and writer compatibility. |
| docs/DEVELOPMENT_SLICES.md | reference | active | S2 follows completed S1; S6 owns cutover. |
| docs/ROADMAP.md | reference | active | Release and deferred implementation scope. |
| docs/DECISIONS.md | decision | active | D-0018 accepted storage architecture. |
| docs/CLI_JSON_CONTRACT.md | design | active | Versioned public reports and capability negotiation. |
| docs/TASK_WORKFLOW_COMMANDS.md | constraint | active | Independent handoff semantics and guarded close. |
| User development instruction | constraint | active | Implement the next scope, fix underlying module defects, and proceed through PR and merge. |

## Changes

| Area | Summary |
|---|---|
| Storage and importer | Versioned sealed SQLite store, immutable raw BLOB/inventory/revisions/evidence/relationships, independent permanent identities and aliases, complete source capture, reviewed plan/retry, and typed reads without physical capsule paths. |
| Handoff | Correct the existing coupling between actionable disposition and task creation; maintain phase-specific close gates. |
| Public artifact tracking | Add a narrow Git ignore exception for scanner-approved capsule log artifacts in the repository and new Init scaffolds. |
| Private evidence ownership | Prepare complete private blob/manifest pairs before canonical append and persist an opaque identity-bound reference; import only verified explicit links. |
| Availability and failure facts | Validate source/revision/row/artifact coherence on read; refuse live WAL sidecars; preserve actual receipt and published target when a post-publication completion step fails. |
| Public reports | Experimental store.import-legacy and store.inspect registry entries, strict CLI options, runtime JSON schemas, and redacted bounded metadata; ordinary file reports remain intact. |
| Historical source observations | Preserve 4 missing evidence indexes, 37 timestamp-only legacy v1 rows unsupported by the existing parser, and 72 unresolved evidence references as 113 needs-resolution conditions. No old record was rewritten or promoted into a fresh close result. |
| Retained review material | Executed verification result, exact ignored verifier script, focused failures/repairs, and full gate transcript are public artifacts in this capsule. The private staging DB is not a public export or restorable bundle. |

## Risks / Follow-ups

| ID | Type | Summary | State | Link |
|---|---|---|---|---|
| RF-1 | Follow-up | DB writes/close and normal view/edit flows remain S3/S4; S2 does not select SQLite for existing commands. | Deferred | docs/DEVELOPMENT_SLICES.md |
| RF-2 | Follow-up | S2 is qualified on observed local Linux Node22.23.5/SQLite3.54.1. Docker is unavailable in this environment; the isolated supported Node runtime ran the gates. Broader locking/crash/platform qualification and recovery remain S5/S7. | Deferred | docs/design/DB_CAPSULE_STORE.md |
| RF-3 | Risk | Source rechecks are bounded observations, not a filesystem-wide lock. Source drift/retry conflicts are explicit; same-user filesystem races and device/power-loss guarantees are outside this slice. | Accepted | docs/design/DB_CAPSULE_STORE.md |
| RF-4 | Follow-up | Historical unbound private sources and the 113 observed incomplete conditions require explicit resolution before any qualified cutover; migration must not fabricate successful records. | Deferred | docs/design/DB_CAPSULE_STORE.md |
| RF-5 | Risk | The staged repository observation precedes the verifier's own result recording and final close. Later task evidence naturally changes the source inventory; the retained report labels that snapshot and requires a new target for a later import. | Accepted | ev:T-0802:604cd45f413e493c913c560b |

## Close Summary

S2 preserves the actual repository in a sealed SQLite staging store with typed reads, immutable source/identity/evidence records, explicit incomplete references, and verified retry/inspection behavior. Fundamental fixes align handoff permissions, private evidence publication and replay, and public artifact Git tracking. All 1333 tests and full repository parity/preservation checks pass; file authority remains active.

## History

| Date | State | Note |
|---|---|---|
| 2026-11-28 | Draft | Initial task scaffold. |
| 2026-11-28 | In Progress | Selected S2 under the current user instruction; latest main is S1 merge 0e086c2. Initial discovery counted 799 pre-existing capsules and 4315 evidence rows before this capsule. |
| 2026-11-28 | In Progress | Retained failed handoff and CLI contract reproductions; extended the owner-level repair to private evidence because unlinked manifests and post-append preparation could lose artifact ownership during migration. |
| 2026-11-28 | Done | Completed S2, retained failures and repair evidence, verified real repository import/parity/preservation and all 1333 tests against stable source inputs. Guarded close owns lifecycle projection/proof; current user authorization covers subsequent PR/merge delivery. |
| 2026-11-28 | Done | Initial close refused unsupported source-role tokens before writes. Corrected only those capsule tokens to the existing design/reference/constraint vocabulary and retained the blocked report; source code and validation gates are unchanged. |
