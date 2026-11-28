# Handoff

## Identity

| Field | Value |
|---|---|
| ID | T-0809 |
| Title | Publish qualified alpha.2 and verify public consumers |
| Status | Draft |
| Created | 2026-11-28T20:25Z |
| Updated | 2026-11-28T20:25Z |

> Command-owned identity: do not hand-edit `ID`, `Title`, `Status`, `Created`, or `Updated`; use `task create` and `task close`.

## Last Completed

| Item | Evidence |
|---|---|
| T-0808 completed the development/retained-candidate scope and closed valid; alpha.2 publication is separately authorized. | tasks/T-0808-accelerate-imported-history-reads-and-qualify-the-sqlite-prerele/QUALIFICATION.md; ev:T-0808:b4af2186f8c642e8a2cdea72 |
| The T-0809 release scope is selected; publication and public consumer checks remain separate from candidate qualification. | TASK.md; publication and public consumer checks remain pending. |
| Original and repaired main request/candidate qualification passed with identical alpha.2 package bytes and unchanged reviewed release notes. | ev:T-0809:39053d92f82f4054bbe25c09; ev:T-0809:5248e4a69de44351a5f9a883 |

## Pre-Close Operator Action

| Step | Disposition | Create Task | Reason | Required Reading |
|---|---|---|---|---|
| Repaired main and its exact retained S7 artifact are qualified; preserve the original failed attempt. | terminal | no | All four main workflows and actual replacement-request verification passed. Candidate package bytes remain identical to T-0808; hosted HTTP415 requires the next real prepare outcome to resolve. | TASK.md; release-request.json; docs/RELEASE_READINESS.md |
| Commit the reviewed request to main using the intended tree and main lease; observe the existing Actions owner and retain every attempt. | actionable | no | This commit starts the explicitly authorized external mutation. No extra PR is required by the repository runbook for an operational release request. | .github/workflows/release-prerelease.yml; docs/RELEASE_READINESS.md |
| Verify real public npm/GitHub identities and actual installed consumer lifecycle; bind original reports, update the managed projection, finish prose and close. | actionable | no | Candidate and local package verification do not establish public registry acceptance. Partial/blocked/uncertain publication cannot satisfy all acceptance criteria. | TASK.md; tools/dev-surface/release-current-state.ts; docs/TASK_WORKFLOW_COMMANDS.md |

## Post-Close Continuation

| Step | Disposition | Create Task | Reason | Required Reading |
|---|---|---|---|---|
| Deliver the completed release evidence/projection commit and report the verified public version, exact assets, consumer result and support limits. | actionable | no | This is delivery of the already authorized release scope; keep the closed capsule frozen. | TASK.md; docs/RELEASE_READINESS.md |
| Stable promotion and another package version remain outside this capsule. | terminal | no | They require a separately selected scope; do not infer permission from this prerelease. | docs/ROADMAP.md |

## Carry Forward Warnings

| Warning | Impact | Mitigation |
|---|---|---|
| Main source and candidate-manifest identity differ from the pre-merge branch head even when package bytes match. | Reusing stale head/manifest fields causes a legitimate publication refusal. | Derive every request field from the actual successful main run; independently compare the tarball to T-0808. |
| Request and notes bytes are immutable approval inputs for retry. | Editing a draft body or changing the request can no longer reconcile the original approved release. | Preserve exact request/notes and every run attempt; stop on conflicting remote state. |
| The Actions run may create a GitHub draft after an npm authentication refusal. | That is a blocked npm result, not a public alpha.2 release. | Keep acceptance pending and attach the real blocked report; resolve actual access through the normal authorized account route without bypasses. |
| A retry that finds an already published exact package does not perform the original npm mutation. | A fabricated successful operator report would lose publication provenance. | Retain the original genuine operator receipt where one exists; preserve unconfirmed attempts explicitly and reconcile without duplicate mutation. |
| Reduced smoke summaries omit the full public package/lifecycle identity required by current-state. | A passed summary alone leaves public terminal lifecycle pending. | Attach the full safe public-recycle.json alongside the genuine operator-publication.json and public-verification.json. |
| Previous closed capsules and alpha.1/alpha.2 retained bytes are immutable supporting inputs. | Editing them changes historical meaning or package identity. | Write only T-0809 evidence and approved managed projections; keep raw recovery material ignored. |
