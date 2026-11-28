# Handoff

## Identity

| Field | Value |
|---|---|
| ID | T-0806 |
| Title | Implement safe SQLite default cutover |
| Status | Draft |
| Created | 2026-11-28T15:14Z |
| Updated | 2026-11-28T15:14Z |

> Command-owned identity: do not hand-edit `ID`, `Title`, `Status`, `Created`, or `Updated`; use `task create` and `task close`.

## Last Completed

| Item | Evidence |
|---|---|
| Selected S6 after merged S5 and confirmed clean baseline 93da4ae. | Current session read-only Git and task selection observations. |
| Integrated lossless historical import, reviewed cutover/recovery/rollback, ordinary DB workflow and fresh SQLite Init. | TASK.md Changes; focused evidence ledger. |
| Qualified focused Init and authority boundaries; first 13 cutover transaction scenarios passed. | ev:T-0806:c23b0042667848f18453428f; ev:T-0806:5badebd54a6347928cac8862; ev:T-0806:45b218509bce48a282b1e36b |

## Pre-Close Operator Action

| Step | Disposition | Create Task | Reason | Required Reading |
|---|---|---|---|---|
| Complete integrated safe cutover and record actual final execution gates. | actionable | no | S6 is in progress; no completion claim yet. | TASK.md; docs/design/DB_CAPSULE_STORE.md |

## Post-Close Continuation

| Step | Disposition | Create Task | Reason | Required Reading |
|---|---|---|---|---|
| Deliver the closed capsule through PR/merge and verify exact final-head and main CI under current authorization. | actionable | no | Keep delivery observations in the PR after proof-last close. | docs/TASK_WORKFLOW_COMMANDS.md |

## Carry Forward Warnings

| Warning | Impact | Mitigation |
|---|---|---|
| Historical evidence is not native execution provenance. | Import must not manufacture current close success. | Preserve raw sources, historical proofs and unresolved blockers explicitly. |
| Legacy binaries may ignore new markers. | Metadata cannot stop arbitrary old processes. | Qualify entrypoint, require stopped-known-writer acknowledgement and detect shadow changes. |
| Default authority changes must be recoverable across process interruption. | Cross-file rename is not a database transaction. | Journal ownership, publish binding last and preserve committed outcomes. |
