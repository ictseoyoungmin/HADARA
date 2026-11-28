# T-0809 Publish qualified alpha.2 and verify public consumers

## Identity

| Field | Value |
|---|---|
| ID | T-0809 |
| Title | Publish qualified alpha.2 and verify public consumers |
| Status | Draft |
| Created | 2026-11-28T20:25Z |
| Updated | 2026-11-28T20:25Z |

> Command-owned identity: do not hand-edit `ID`, `Title`, `Status`, `Created`, or `Updated`; use `task create` and `task close`.

Schema hint: use `hadara schema --json` or `hadara schema --domain <domain-id> --json` for controlled values before replacing scaffold tokens.

## Goal

| Goal | Notes |
|---|---|
| Publish the exact qualified `hadara@0.6.0-alpha.2` artifact to npm `next` and a public GitHub prerelease, then verify an independently downloaded public consumer and record the actual outcome. | The user explicitly authorized the imported-history follow-up and prerelease publication. T-0808 completed source and retained-candidate qualification; this separate capsule owns publication and public-consumer evidence. The existing authorization covers the exact selected prerelease targets. Stable `latest` promotion is outside this task. |

## Scope

| Boundary | Items |
|---|---|
| In | Repair the publication owner transport contract when actual execution exposes a blocker; verify the delivered main source and its successful S7 push qualification; retain and compare its immutable Actions artifact to the qualified alpha.2 bytes; finalize public release notes and one explicit committed request; perform the authorized npm `next` and GitHub prerelease publication through the existing Actions owner; reconcile exact remote state on retries; run actual public npm consumer lifecycle verification; bind all genuine success/failure/blocked/uncertain reports; refresh the managed public-state projection; preserve prior closed capsules and artifact identities; deliver the release evidence. |
| Out | Product/runtime changes; rebuilding or repacking a substitute package during publication; publishing alpha.1; stable-channel promotion; changing credential/trust/permission settings or bypassing authentication; replacing a conflicting published version, tag or asset; treating a draft as a public release; fabricating an operator receipt from a reconciliation-only retry; reopening T-0808 or historical capsules; additional platform or performance claims. |

## Plan

| Step | Action | Status |
|---|---|---|
| 1 | Qualify repaired main source and its fresh S7 artifact after the actual publication transport failure; compare exact runtime package bytes with T-0808. | Done |
| 2 | Preserve the original request and notes, then review a replacement request tied to the repaired successful main qualification and fresh dist-tags. | Done |
| 3 | Commit the reviewed request and observe the request-driven Actions publication. Keep npm and GitHub outcomes separate; preserve every attempt before considering a retry. | In Progress |
| 4 | Verify public npm bytes, unchanged stable latest, exact GitHub tag/assets and an independent registry installation with actual SQLite lifecycle execution. | Pending |
| 5 | Attach the original safe reports through evidence owners, run current publication/provenance checks, refresh the managed projection, complete acceptance and handoff, close and deliver the release capsule. | Pending |

## Acceptance

| ID | Criterion | State | Evidence | Reference |
|---|---|---|---|---|
| AC-1 | The publication request binds one successful same-repository main S7 push run/attempt and immutable artifact ID, exact source commit/v2/release-input identities, package version, retained file hashes and lengths, approved notes, expected dist-tags and the explicitly authorized targets. Main retained tarball bytes equal the T-0808 qualified package. No package is rebuilt or substituted for publication. | Met | Actual repaired main verification ev:T-0809:5248e4a69de44351a5f9a883; original request/pass and failed attempt remain preserved. | release-request.json; docs/RELEASE_READINESS.md |
| AC-2 | Actual npm publication of `hadara@0.6.0-alpha.2` is supported by its genuine operator receipt and public registry byte verification. `next` selects alpha.2, SHA-512/SHA-1/SHA-256 identify the retained tarball, and stable `latest` remains equal to the reviewed pre-publication observation. A later reconciliation does not claim to have performed the original mutation. | Pending | Not yet executed. | scripts/release/publish-retained-prerelease.mjs |
| AC-3 | Public GitHub release `v0.6.0-alpha.2` is a non-draft prerelease at the qualified artifact source commit. The approved title/body and downloaded tarball/checksum/manifest match the committed request. Existing mismatching versions, tags or assets are preserved and block the operation. | Pending | Not yet executed. | .github/workflows/release-prerelease.yml |
| AC-4 | A fresh official npm registry consumer resolves the selected version, installs the exact tarball and matches every retained package file. Actual SQLite task validation executes once; retries preserve the receipt, revision and single current close proof; capsule Markdown is unnecessary. The full command-generated packageRecycle report retains registry origin and terminal lifecycle evidence. | Pending | Not yet executed. | docs/TASK_WORKFLOW_COMMANDS.md |
| AC-5 | Genuine success, blocked, failed and unconfirmed attempts remain byte-bound evidence with correct outcomes. The managed current-state projection uses the actual alpha.2 operator/public-verification/full public-recycle reports; stable promotion remains a separate decision. Prior closed capsules and retained artifacts remain unchanged, and all human-owned release prose is finished before close. | Pending | Not yet executed. | tools/dev-surface/release-current-state.ts |

## Validation

| Check | Gate | Status | Detail | Evidence |
|---|---|---|---|---|
| Publication transport | Yes | Passed | Actual regression reproduced Actions ZIP HTTP415; the same command now passes all 34 cases, preserving raw binary bytes and the distinct release-asset/JSON contracts. | ev:T-0809:7a7333eeec8d4d96a1b91d7e |
| Qualified main artifact | Yes | Passed | Repaired main536bc3 passed all four required workflows; actual read-only verification binds the replacement request to S7 run46188089574/attempt1/artifact15280875914, current source and all352 installed files. Tarball bytes equal T-0808. | ev:T-0809:5248e4a69de44351a5f9a883 |
| Published package and consumer verification | Yes | Failed | Bind the actual main Actions mutation and consumer steps to their exact downloaded reports. Verify genuine npm operator provenance, public npm integrity/dist-tags, unchanged latest, GitHub tag/prerelease/assets, and full registry-origin installation with actual validation, stale-plan fencing and revision/proof-preserving retries. Actual attempt 1 failed before publication with REMOTE_HTTP_415; actual successful publication and consumer verification remain required. | ev:T-0809:da57ca502ec840ff91eab47e |
| Publication provenance and current state | Yes | Not Run | Verify canonical artifact SHA256/byteLength and original execution identities; attach valid typed reports; inspect and apply the exact current-state beforeHash; verify the resulting facts. | Not yet executed. |
| Prior record preservation | Yes | Not Run | Preserve previous closed capsules, original candidate bytes and every publication attempt; verify exact previous-capsule and retained-artifact inventories before ordinary guarded close. | Not yet executed. |

## Inputs / Constraints

| Source | Role | State | Notes |
|---|---|---|---|
| tasks/T-0808-accelerate-imported-history-reads-and-qualify-the-sqlite-prerele/TASK.md | reference | active | Closed-valid development and qualification capsule; immutable supporting observations keep their original source subjects and timestamps. |
| docs/RELEASE_READINESS.md | constraint | active | Exact retained-artifact runbook, request-driven publisher, independent public consumer and command-owned current-state projection. |
| scripts/release/publish-retained-prerelease.mjs | implementation-source | active | Main/source/request/asset validation, conservative remote reconciliation, mutation checkpoints and public consumer binding. |
| .github/workflows/release-prerelease.yml | implementation-source | active | Normal repository Actions credentials; only the explicit main request or supported main dispatch can start publication. |
| docs/TASK_WORKFLOW_COMMANDS.md | constraint | active | Real execution provenance, evidence result/outcome consistency, append-only failure history and guarded close. |
| docs/SECURITY_MODEL.md | constraint | active | Secret/private-output boundaries, preserved historical evidence and explicit supported storage/platform limits. |

## Changes

| Area | Summary |
|---|---|
| Selected release | `hadara@0.6.0-alpha.2`, npm `next`, GitHub prerelease `v0.6.0-alpha.2`. No publication result has yet been recorded for this capsule. |
| Frozen package reference | T-0808 retained tarball SHA256 `131e5ef7c20bae6a9d2bc6ffb6cdfefb59a759dd013e538ecb45cb3d39c9c43f`, 663838 bytes, 352 installed files. The actual main qualification and all 352 installed files independently match these bytes. |
| Concrete request | Replacement SHA256 0ddc156f3b15bd0d0935dfaa4433ae31c60e82b50e9aa5028c84cbdaec9390a3 binds repaired main S7 run46188089574/attempt1/artifact15280875914 and unchanged notes SHA256 f14cc3cb3aa446b3d7ae1b1fee958817513c030392a702752c26dd6bfc956237. Original request047fc68e remains at64f85940 with actual failed attempt46187464617. |

## Risks / Follow-ups

| ID | Type | Summary | State | Link |
|---|---|---|---|---|
| RF-1 | Risk | Server-side npm token/trusted-publisher availability and direct-publish permission are not yet observed. Authentication refusal must remain blocked; an exact-asset GitHub draft does not satisfy publication acceptance. No authentication settings may be changed or bypassed by this task. | Open | docs/RELEASE_READINESS.md |
| RF-2 | Risk | A successful npm command followed by a failed registry observation can leave an unconfirmed mutation. Preserve process exit/output hashes and all attempts; stop secondary mutation and reconcile exact remote bytes before further action. Never republish or infer a successful operator receipt from the retry alone. | Open | scripts/release/publish-retained-prerelease.mjs |
| RF-3 | Risk | Main merge/request commits have different head identities. Use the successful main run's source commit and fresh candidate-manifest bytes; preserve the artifact build release-input hash separately from native helper checkout hashes. | Open | docs/RELEASE_READINESS.md |
| RF-4 | Risk | Public channels or release assets may change between observation and mutation. Bind fresh expected tags, use a lease-checked exact request commit, and stop on any version/tag/asset/approved-note mismatch without overwriting it. | Open | scripts/release/publish-retained-prerelease.mjs |
| RF-5 | Risk | Evidence summaries can omit package origin or lifecycle data, and raw logs can contain private information. Preserve full safe owner reports through the public evidence writer; retain private material only in ignored recovery state. | Open | tools/dev-surface/release-current-state.ts |

## Close Summary


## History

| Date | State | Note |
|---|---|---|
| 2026-11-28 | Draft | Prepared the separate release scope under the user's existing authorization after T-0808 closed valid. Actual main delivery/qualification, request publication, npm/GitHub mutation and public consumer verification remain unexecuted checks for this capsule. |
| 2026-11-29 | In Progress | Created T-0809 under existing release authorization; PR #12 merged to main 7aceca81 after all eight final-head workflows passed. The publication branch is advanced to that main commit; main qualification is running. |
| 2026-11-29 | In Progress | All five main workflows passed. Retained main candidate, exact request, notes and current source were verified with real execution; independently reviewed publication is ready to trigger under the existing authorization. |
| 2026-11-29 | In Progress | Actual publication request passed source/main approval checks but failed on the Actions artifact ZIP download with HTTP415. No publication step ran. Preserve the failure and repair the owner transport before qualifying a replacement request. |
| 2026-11-29 | In Progress | Fixed only the publication transport owner and added three endpoint/response regressions. Actual same-command rerun passed all 34 cases and resolved its red test; hosted failure remains pending real repaired preparation. |
| 2026-11-29 | In Progress | Repaired main536bc3 passed CI/S5/S6/S7 and all12 jobs. A fresh retained candidate matches the original tarball, checksum, manifest and all352 installed files. Actual replacement-request verification passed; npm still has noalpha.2, latest0.4.6 and nextRC6. The second publication attempt remains to be observed. |
