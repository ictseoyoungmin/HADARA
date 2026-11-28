# T-0803 Implement transactional SQLite capsule writes and close

## Identity

| Field | Value |
|---|---|
| ID | T-0803 |
| Title | Implement transactional SQLite capsule writes and close |
| Status | Done |
| Created | 2026-11-28T12:33Z |
| Updated | 2026-11-28T13:19Z |

> Command-owned identity: do not hand-edit `ID`, `Title`, `Status`, `Created`, or `Updated`; use `task create` and `task close`.

Schema hint: use `hadara schema --json` or `hadara schema --domain <domain-id> --json` for controlled values before replacing scaffold tokens.

## Goal

| Goal | Notes |
|---|---|
| Implement transactional SQLite capsule creation, authored updates, evidence, handoff and guarded close without physical capsule Markdown. | Complete S3 over the accepted storage boundary, preserve the active legacy backend and sealed S2 imports, and deliver through a verified PR and merge. |

## Scope

| Boundary | Items |
|---|---|
| In | Typed operational commands and shared domain policy; explicit development-store creation; immutable revisions; revision conflicts and request receipts; evidence identity/provenance; atomic close proof and applicability; bounded WAL writes and failure recovery; CLI/report contracts; independent adversarial validation; documentation. |
| Out | Default backend cutover; in-place upgrade of populated S2 stores; S4 renderer/editor and default transport routing; S5 backup/restore/exchange/worktree attachment; package publication; cross-platform or power-loss qualification. |

## Plan

| Step | Action | Status |
|---|---|---|
| 1 | Review current storage and proof owners, settle typed commands and explicit activation boundaries. | Done |
| 2 | Implement operational SQLite transactions and shared readiness/proof evaluation. | Done |
| 3 | Expose explicit development-store lifecycle through versioned CLI reports without changing ordinary file-mode commands. | Done |
| 4 | Exercise no-Markdown lifecycle, collisions, retries, interrupted writes, concurrent close changes and source applicability; correct root causes. | Done |
| 5 | Finish design and capsule documentation, complete the source gate, preserve evidence, and prepare the guarded close transaction. | Done |
| 6 | Prepare the authorized PR/merge delivery and exact-head/main CI handoff for execution after guarded close. | Done |

## Acceptance

| ID | Criterion | State | Evidence | Reference |
|---|---|---|---|---|
| AC-1 | A new explicitly selected SQLite store can create, author, validate, hand off and close a capsule without tasks/ or generated Markdown. | Met | ev:T-0803:0b3ade51aaf844e297477e54 | docs/design/DB_CAPSULE_STORE.md |
| AC-2 | Revisions, operation receipts and audit facts commit together; stale revisions, changed request payloads and store identities fail without partial domain writes. | Met | ev:T-0803:0d0983e3de5445c5b84d521f | docs/design/DB_CAPSULE_STORE.md |
| AC-3 | Shared typed readiness preserves required/deferrable acceptance, declared checks, execution provenance, evidence resolution and all handoff rows. | Met | ev:T-0803:0d0983e3de5445c5b84d521f | docs/design/DB_CAPSULE_STORE.md |
| AC-4 | Close atomically binds the intended final revision, qualifying evidence/frontier, source subject and policy/verifier; retries cannot duplicate proof or silently borrow stale results. | Met | ev:T-0803:0b3ade51aaf844e297477e54; ev:T-0803:0d0983e3de5445c5b84d521f | docs/design/DB_CAPSULE_STORE.md |
| AC-5 | Interrupted/uncommitted writes roll back, competing writers are bounded, and outcome reporting distinguishes committed state from later observation failures. | Met | ev:T-0803:0d0983e3de5445c5b84d521f | docs/design/DB_CAPSULE_STORE.md |
| AC-6 | Existing file-mode behavior, closed capsules, original evidence and S2 sealed-store contracts remain intact; no static backend activation or unsafe fallback occurs. | Met | ev:T-0803:6ee5bd750e084f5c8906b890; ev:T-0803:0d0983e3de5445c5b84d521f | docs/SECURITY_MODEL.md |
| AC-7 | Full source/contract/maintainer validation and an actual built-CLI lifecycle are recorded against stable inputs; public reports preserve privacy. | Met | ev:T-0803:0d0983e3de5445c5b84d521f; ev:T-0803:0b3ade51aaf844e297477e54 | docs/TASK_WORKFLOW_COMMANDS.md |

## Validation

| Check | Gate | Status | Detail | Evidence |
|---|---|---|---|---|
| Full source gate | Yes | Passed | Executed npm run check: build, tools typecheck, 1305 product/contract/harness and 145 maintainer tests; Node 22.23.5/Linux, stable source. | ev:T-0803:0d0983e3de5445c5b84d521f |
| Transactional SQLite lifecycle | Yes | Passed | Built CLI completed revision 4 with one current proof and one actual execution across retry; no physical task Markdown; stale source and later delivery-note behavior verified. | ev:T-0803:0b3ade51aaf844e297477e54 |
| Legacy source preservation | Yes | Passed | All 6763 baseline capsule files, static identity/package, and actual sealed S2 DB preserved; sealed inspection creates no sidecars. | ev:T-0803:6ee5bd750e084f5c8906b890 |
| Published schema compatibility | Yes | Passed | Actual requests/stored snapshots and built internal validation agree with Draft202012Validator at 257, 65536 and rejected 65537 characters. | ev:T-0803:cd4933c81d834cb98b9aa8d1 |

## Inputs / Constraints

| Source | Role | State | Notes |
|---|---|---|---|
| docs/design/DB_CAPSULE_STORE.md | design | active | Accepted S1-S7 domain, persistence, proof and activation contract. |
| docs/DEVELOPMENT_SLICES.md | reference | active | S3 scope and S4/S5 prerequisites before S6. |
| docs/ARCHITECTURE.md | reference | active | Current legacy/S2 ownership and transport boundaries. |
| docs/SECURITY_MODEL.md | constraint | active | Project/private ownership, artifact handling, identity and mutation boundaries. |
| docs/TASK_WORKFLOW_COMMANDS.md | constraint | active | Evidence recording and proof-last task closure. |
| Current user instruction on 2026-11-28 | constraint | active | Continue the next development stage through PR/merge; fix structural defects at their owners instead of weakening checks. |

## Changes

| Area | Summary |
|---|---|
| Native store contract | Explicit schema-2 development stores, native typed authored state, CAS/idempotency, durable execution intents/results, and a guarded atomic final revision/proof; S2 sealed data and default file authority remain separate. |
| Shared validation owner | Command observation was separated from legacy evidence recording. Source policy v2 excludes declared durable operational outputs without reinterpreting v1 observations. Public diagnostic redaction and bounded head/tail summaries were repaired after reproduced failures. |
| CLI and public contracts | Explicit create/write/read/validate surfaces, strict versioned request/report schemas, identity-bound requests, private output filtering, and accurate WAL read effects. Global option normalization now preserves the child command boundary. |
| Reference and continuation policy | Native close checks actual decisions, risks and separate follow-up identities; shared evidence resolution and handoff semantics are applied to typed data without Markdown tables. |
| Published contract enforcement | Shared schema validation now enforces declared Unicode string lengths, array counts, and numeric bounds; required-reading text uses the actual bounded text contract in both request and report schemas. |
| Init schema diagnostics | Shared bound enforcement now preserves the exact failing field path through Init model errors; empty and missing appliesTo conditions remain distinct required guards. |
| Corruption and result reporting | Stored receipts are strictly decoded and matched to operation/audit/revision/reference facts. Post-commit result failures preserve both intent and result receipts; post-publication cleanup failures preserve the published store identity. |
| Adversarial validation | Actual competing writers/WAL reader, bounded busy lock, SIGKILL before and after COMMIT, proof/audit rollback, late results, private visibility and corruption cases are part of the passing full suite. Initial owner defects and fixture mismatches remain append-only evidence. |

## Risks / Follow-ups

| ID | Type | Summary | State | Link |
|---|---|---|---|---|
| RF-1 | Follow-up | S4 shared reads/render/edit and S5 recovery/exchange are prerequisites to S6 activation. | Open | docs/DEVELOPMENT_SLICES.md |
| RF-2 | Risk | The observed Linux runtime does not qualify other operating systems, storage devices or power-loss durability. | Open | docs/design/DB_CAPSULE_STORE.md |
| RF-3 | Risk | Source manifests are bounded observations, not filesystem locks or hermetic retained execution inputs. | Open | docs/SECURITY_MODEL.md |
| RF-4 | Risk | Live WAL reads can create SQLite coordination sidecars. | Mitigated | Reports distinguish domain read-only state from filesystem coordination; sealed S2 inspection remains zero-write. |
| RF-5 | Follow-up | S3 supports bounded inline UTF-8 objects and explicit development-store lifecycle; large external objects, operational attachment and default transport routing remain later stages. | Open | docs/design/DB_CAPSULE_STORE.md |

## Close Summary

Implemented S3 explicit transactional SQLite development stores with native typed creation, authoring, validation, evidence, handoff, and atomic close without capsule Markdown. The final executed source gate passed 1450 tests; actual built-CLI lifecycle and preservation of 6763 prior capsule files passed against the same stable source manifest; standard schema compatibility also passed. File-mode authority and S2 sealed stores remain intact. Authorized PR publication, exact-head CI, merge, and main CI continue after this guarded close and will be recorded in the PR delivery record.

## History

| Date | State | Note |
|---|---|---|
| 2026-11-28 | Draft | Created through task create after routed task status and current user authorization selected S3. Initial contract records the intended validation and preserved boundaries. |
| 2026-11-28 | In Progress | Shared-executor privacy and summary-boundary failures were retained and repaired; 50 focused tests passed. Explicit resolution evidence ev:T-0803:920b6056dbc141ab980766e4 links the original failures while preserving the earlier malformed combined tag. Native store implementation and independent review continue. |
| 2026-11-28 | In Progress | Native core/policy/S2 focus passed 79 checks. The fresh built CLI completed revision 4 with one current proof and one actual command execution across retry; 6763 prior capsule files and retained S2 sealed bytes were preserved. Full source gate is running. |
| 2026-11-28 | Ready for Close | Full source gate ev:T-0803:b80774e3dfd545b3b7e0218f passed 1290 + 145 tests and explicitly resolves retained development failures ev:T-0803:cddacc2467bf4435a9f72c34. All three executed gates share stable source manifest sha256:ae323c9eb023e841a98c9e4d4d1dbe11381f8c4f17f403b4c175471a53b410a8. Independent review reports no remaining S3 blocker. |
| 2026-11-28 | In Progress | Final public-contract audit reproduced a requiredReading text-bound mismatch and found the shared schema validator omitted declared maximum/string/array/numeric bounds. Correcting the published field contract and its validation owner before re-running the three final gates; the earlier 1435-pass observation is preserved but will not be presented as the final changed-source gate. |
| 2026-11-28 | Ready for Close | Final source gate ev:T-0803:0d0983e3de5445c5b84d521f passed 1305 + 145 tests and resolves the recorded integration failure. Four executed gates share stable manifest sha256:d553243022c23bccc7c25d509731b81cc8f7b6c773a3dae5b63f7f0de2bb44ab. Published schema compatibility ev:T-0803:cd4933c81d834cb98b9aa8d1 confirms actual stored snapshots and oversized-input rejection. Final source, capsule prose and delivery handoff are complete. |
| 2026-11-28 | Done | S3 implementation and four final executed gates are complete. The first close preflight made zero writes because the legacy file contract requires the human-owned History to end with Done; this entry completes that contract without altering command-owned lifecycle identity. Authorized PR/merge delivery follows guarded close. |
