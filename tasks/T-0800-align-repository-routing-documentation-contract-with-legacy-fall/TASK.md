# T-0800 Align repository routing documentation contract with legacy fallback

## Identity

| Field | Value |
|---|---|
| ID | T-0800 |
| Title | Align repository routing documentation contract with legacy fallback |
| Status | Done |
| Created | 2026-11-28T10:46Z |
| Updated | 2026-11-28T10:49Z |

> Command-owned identity: do not hand-edit `ID`, `Title`, `Status`, `Created`, or `Updated`; use `task create` and `task close`.

## Goal

| Goal | Notes |
|---|---|
| Make the repository documentation contract reflect its compact legacy READ_MAP fallback and restore the S0 branch test gate. | The hosted S0 CI caught a literal expectation that was stale after final AGENTS wording. |

## Scope

| Boundary | Items |
|---|---|
| In | Correct the one repository-doc expectation; preserve the initial CI failure observation; run the final source/contract suite and close this follow-up. |
| Out | Runtime changes; Init v1 template changes; the evidence-identity and routing-design improvements identified in review; editing the closed T-0799 capsule. |

## Plan

| Step | Action | Status |
|---|---|---|
| 1 | Confirm the hosted failure and its relationship to final S0 document edits. | Done |
| 2 | Align the one repository-only test expectation. | Done |
| 3 | Run the final source/contract gate, record evidence, and finish close sources. | Done |

## Acceptance

| ID | Criterion | State | Evidence | Reference |
|---|---|---|---|---|
| AC-1 | The repository-doc test expects the actual compact legacy routing statement while Init v1 generation semantics remain unchanged. | Met | ev:T-0800:c3233f4a8aec48b38e6b097e; ev:T-0800:5af60a72bd5c4df48bf3f820 | tests/unit/task-workflow-docs.test.ts; AGENTS.md |
| AC-2 | The final source/contract gate passes after the expectation correction, with the hosted failure preserved. | Met | ev:T-0800:c3233f4a8aec48b38e6b097e; ev:T-0800:cc90a98b12024113aedd4739 | .github/workflows/ci.yml |
| AC-3 | The original S0 capsule and all its evidence stay unchanged. | Met | ev:T-0800:5af60a72bd5c4df48bf3f820 | T-0799 |

## Validation

| Check | Gate | Status | Detail | Evidence |
|---|---|---|---|---|
| Source and contracts | Yes | Passed | exit 0 in 47053ms | ev:T-0800:c3233f4a8aec48b38e6b097e |
| Preservation and diff | Yes | Passed | Six original S0 files match ffde329; whitespace check passed; runtime source and Init v1 templates unchanged. | ev:T-0800:5af60a72bd5c4df48bf3f820 |

## Inputs / Constraints

| Source | Role | State | Notes |
|---|---|---|---|
| User approval, 2026-11-28 | constraint | active | Publish S0 to its branch and Draft PR; complete the necessary CI correction. |
| GitHub Actions run 46136565434 | reference | active | 1,071 product tests passed; one repository-doc literal failed. |
| AGENTS.md; .hadara/context/READ_MAP.md | reference | active | This repository uses a compact legacy fallback, not a generated Init v1 READ_MAP. |
| T-0799 | background | active | Original completed S0 capsule is preserved. |

## Changes

| Area | Summary |
|---|---|
| Documentation contract | Align the existing literal assertion with the correct repository routing statement. |

## Risks / Follow-ups

| ID | Type | Summary | State | Link |
|---|---|---|---|---|
| RF-1 | Follow-up | Evidence attempt identity, exact validation-subject binding, task-scoped routing, and authored/derived fields require bounded S1 contracts and separate implementation work. | Open | docs/design/DB_CAPSULE_STORE.md |

## Close Summary

Corrected the repository-specific routing-doc expectation to match the compact legacy fallback. The final Node 22.23.5 source/contract gate passed with 1,072 product tests and 145 maintainer tests. Preserved the hosted failure observation and all T-0799 bytes; hosted verification of the delivered follow-up commit remains a separate observation.


## History

| Date | State | Note |
|---|---|---|
| 2026-11-28 | Draft | Hosted S0 CI exposed a stale repository-doc expectation after final prose editing. |
| 2026-11-28 | In Progress | Preserve the S0 closure and correct the test in this bounded follow-up capsule. |
| 2026-11-28 | Done | Corrected the one-line assertion, passed the full local gate, and preserved original S0 evidence before guarded close. |
