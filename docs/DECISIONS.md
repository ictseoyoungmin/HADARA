# DECISIONS

## Current decision index

The detailed records below retain their original rationale and historical context.
This index routes the constraints relevant to current development; it does not
turn old release plans or removed interfaces into active work.

| ID | Decision | Status | Applicability | Evidence / source |
|---|---|---|---|---|
| D-0001 | TypeScript and Node.js core | Accepted | Current implementation | [Package](../package.json), [source](../src/) |
| D-0002 | Harness-first development | Accepted | Validation and future execution work | [Harness](../tests/harness/) |
| D-0003 | Portable/project ownership | Accepted | Current file mode; committed-handoff clause is gated by D-0018 for DB mode | [Path resolver](../src/core/paths.ts) |
| D-0004 | Public evidence artifact policy | Accepted | All storage backends | [Evidence implementation](../src/evidence/) |
| D-0005 | MCP evidence-attach gates | Accepted | Opt-in mutation only | [MCP contract](MCP_EVIDENCE_ATTACH_CONTRACT.md) |
| D-0015 | Task status ingress and terminal close | Accepted | Current and target workflow | [Workflow contract](TASK_WORKFLOW_COMMANDS.md) |
| D-0016 | Task-local Markdown authority | Accepted | Existing file mode, including S0; supersedes D-0014 | [Capsule implementation](../src/task/task-capsule.ts) |
| D-0017 | Static Init v1 authority | Accepted | Init v1 configuration and document ownership | [Init implementation](../src/init/) |
| D-0018 | Project capsule DB and on-demand views | Accepted, activation gated | S1-S7 target; no DB activation in S0 | [S0 capsule](../tasks/T-0799-establish-s0-baseline-and-reorganize-repository-documentation/TASK.md), [design](design/DB_CAPSULE_STORE.md) |

## D-0001: TypeScript + Node.js for bootstrap

Reason:
- Cross-platform CLI and local tool sharing.
- Easy packaging with portable Node runtime.
- Strong ecosystem for provider SDKs and test runners.

## D-0002: Harness-first development

Reason:
- LLM output is non-deterministic.
- Agent loop must be tested with MockProvider and ScriptedProvider before real model integration.

## D-0003: Separate portable store and project store

Reason:
- USB/portable state should not pollute project history.
- Project handoff state must be committed so external agents can continue.

Scope note: the committed-handoff requirement remains active for file-mode projects. [D-0018](#d-0018-project-owned-capsule-store-with-on-demand-document-views) replaces that requirement with explicit backup and exchange contracts only after a project completes the gated DB cutover; installation/project ownership remains separate.

## D-0004: Public evidence artifact baseline policy

Reason:
- Public Task Capsule artifacts are committed project state, so they must not copy secret-like content.
- Binary evidence needs a dedicated sanitized/private workflow; until then, public artifacts are limited to UTF-8 text.

## D-0005: MCP evidence attach operational gates

Reason:
- `hadara.evidence.attach` is the first narrow write-capable MCP tool and remains disabled by default.
- When enabled, each write requires per-call approval metadata and records success or failure in the private portable audit log.
- MCP initialize metadata must reflect whether the current server process is default read-only or evidence attach-enabled.

## D-0006: Historical dashboard visual baseline used the comfort dark mockup

Reason:
- Before T-0691 removed the browser dashboard on July 23, 2026, the comfort dark mockup was the strongest expression of the dashboard layout, visual hierarchy, palette, card grouping, and navigation feel.
- The mockup is a visual shell baseline only; it does not define data schema, live integration, write behavior, MCP behavior, or state persistence.
- This is historical context only; the current shipped UI boundary is the terminal TUI.

## D-0007: Separate v1.0 planning from capsule implementation details

Reason:
- `docs/specs/HADARA_Core_v1.0_Technical_Development_Plan.md` is the broad technical plan and may include target designs that are ahead of implementation.
- Future Task Capsules need smaller, concrete references so schema details, file candidates, and acceptance notes are not lost.
- `docs/archive/retired-2026-07-26/V1_0_CAPSULE_BACKLOG.md` tracks candidate slices and ordering.
- `docs/archive/retired-2026-07-26/V1_0_IMPLEMENTATION_SCHEMAS.md` tracks detailed schemas, file candidates, and implementation notes.
- Existing contract docs remain authoritative for implemented stable surfaces; v1.0 reference docs describe planned or partial surfaces until promoted.

## D-0008: Generic init preserves HADARA structure, not HADARA-dev assumptions

Reason:
- `hadara init` should generate profile-aware HADARA protocol structure for new projects, not copy HADARA-dev's current optional integration roadmap.
- Generated docs use stable headings and table frames where records will grow over time so future agents can update them deterministically.
- `basic`, `standard`, and `governed` profiles must not reference docs they do not generate.
- Optional surfaces such as Hermes, MCP, provider, release, installer, and deployment work require project-specific registration before agents rely on them.
- Generated `.gitignore` must ignore HADARA local/private state without hiding project-owned top-level paths such as `data/`.
- T-0149 locked this decision with init template changes, README entry-surface cleanup, focused init tests, built CLI profile smokes, full Docker validation, and done-level harness validation.

## D-0009: Init follow-up writes are explicit, dry-run-first maintenance surfaces

Reason:
- Projects need safe ways to inspect older scaffolds, upgrade profile docs, register local Required Reading, and enable optional integrations without re-running `hadara init` as a destructive migration.
- `hadara init doctor --json` is read-only and reports scaffold drift with stable issue codes.
- `hadara init upgrade`, `hadara init register-doc`, and `hadara init enable-integration` dry-run by default and require `--execute` for writes.
- Profile upgrades create only missing generated files; they do not overwrite user-edited docs.
- Profile upgrades create missing scaffold docs and merge known generated profile metadata in `PROJECT_STATE`, `IMPLEMENTATION_SOP`, `AGENTS`, and `ARCHITECTURE` when those files still have recognizable scaffold structure; they do not perform arbitrary user-content diff/merge.
- `hadara init register-doc --require-exists` is the strict mode for missing referenced docs; default registration keeps missing docs warning-only so planned specs can be registered deliberately.
- `hadara init enable-integration` registers guidance docs and SOP rows only; it does not enable Hermes/MCP runtime behavior or change capability gates. Multi-file integration writes use temp-file/rename commit with rollback and `INIT_ATOMIC_WRITE_FAILED` on failure.
- Runtime local/private stores should be created by the commands that need them, not eagerly by generic project initialization.
- T-0150 locked the initial decision with focused init tests, full Docker validation, built CLI follow-up smokes, and done-level harness validation. T-0151 hardened wording, validation, strict mode, and partial-write behavior after review.

## D-0010: Protocol consistency is a living-project layer, not an init extension

Reason:
- Phase 1 made initial `hadara init` scaffolds generic, profile-aware, and table-framed.
- Long-running HADARA projects drift after initialization: Task Board status can diverge from `TASK.md`, evidence Markdown can diverge from `evidence.jsonl`, handoff can point at stale work, and profile metadata can lag behind upgraded doc sets.
- Living-project consistency should use `hadara protocol ...` read-first surfaces rather than overloading `hadara init doctor`, so users understand the protocol applies throughout the project lifecycle.
- New Task Capsules should move to table-first v2 frames, while existing capsules remain valid until an explicit non-destructive upgrade/remediation command inserts missing frames.
- Any remediation must be dry-run by default, `--execute` gated, low-risk, bounded to exact table/row/file operations, and must not delete user-authored content.

## D-0011: Historical dashboard UI/UX reset (Phase 5.6) built a Preact single-asset bundle on the Phase 5.5 read models

Reason:
- Phase 5.5 (`T-0197`–`T-0206`) made the dashboard fast, cached, observable, and governed, but optimized backend latency/provenance rather than perceived product quality; the served surface still read as a read-model inspector. See `docs/archive/specs/dashboard/HADARA_Dashboard_Phase5_6_UIUX_Reset_Proposal.md`.
- Phase 5.6 is a visual/interaction layer only: it consumes the existing `hadara.dashboard.bootstrap.v1` and `hadara.dashboard.task_detail.v1` aggregates and adds no backend authority and no mutation.
- Decision (T-0208 spike): chose Option B — author the console in Preact + a CSS token system and build to a single self-contained static asset, over Option A (hand-refactored vanilla). Rationale: the "commercial-grade" bar needs a real component/token system; a single inlined bundle preserves the existing CSP (self-only, no CDN), the `dashboard serve` static route, and the read-only model.
- Build runs out of the workspace `node_modules` because NTFS-mounted workspaces cannot host an npm install (EPERM); `dashboard/build.mjs` resolves esbuild/preact via `DASH_DEPS`, and `scripts/dashboard-build.sh` runs it in `node:22-bookworm`. Output is the generated `docs/design/dashboard/index.html`.
- Boundaries carried forward and verified: read-only, copy-only commands, no localStorage/sessionStorage/indexedDB/cookies, no WebSocket/EventSource/interval-timer streaming, private-only remains an auditability warning, project root stays redacted/fingerprinted. A stalled read now degrades via an AbortController timeout instead of freezing the console.
- Validation: full Docker `npm ci && npm run build && vitest` passed (84 files / 562 tests) with the rewritten `dashboard-static.test.ts`; `scripts/dashboard-visual-check.sh` (Playwright + axe-core) passed home/detail/empty/degraded with no critical/serious a11y violations.
- Not yet locked: this is uncommitted reviewer work; capsules `T-0207`–`T-0214` are not closed and may be revised or rolled back after review.
- 2026-06-02 fix pass (post hands-on UX review, `docs/archive/specs/dashboard/HADARA_Dashboard_Phase5_6_UX_Diagnosis.md`): sidebar tabs now render distinct per-view content (no dead tabs); the data layer separates **live** reads (`loadLiveRuntime`: bootstrap→status) from **non-live fallback** (`loadFallbackRuntime`: fixture→inline) so a refresh that loses live retains the last good live view and raises the degraded banner instead of silently showing stale sample data; loading is optimized (per-source timeout 6s→2.5s, instant inline preview at 350 ms, `syncing` indicator); proof gains an evidence drill link; offline empty states are labelled "Unavailable offline"; mobile uses a compact horizontal nav strip. Re-validated: Docker 84 files / 562 tests, dashboard visual+a11y gate all pass.
- T-0691 removed this surface entirely on July 23, 2026. Keep this decision only as implementation history.

## D-0012: 0.3.0 surface refactor uses Phase 7.x internal implementation labels

Reason:
- The project already has Phase 6 and Phase 6.1 planning/history, so reusing rc4-rc9 as internal implementation phase labels would confuse implementation sequencing with external npm prerelease labels.
- Phase 7.x labels are internal Task Capsule implementation phases only; they do not authorize per-phase external publishing.
- The next external 0.3.0 release may be prepared only after all required Phase 7.x slices pass Phase 7.6 release hardening and installed-package recycle.
- Evidence: `docs/archive/specs/0.3.0/00_HADARA_0_3_0_Phase_7_Surface_Refactor_Program.md` and T-0290.

## D-0013: Work Item A/F form the 0.3.1 Phase 8 state governance line

Reason:
- Stable `hadara@0.3.0` publish and consumer recycle are complete, so follow-up status/document consistency work should not extend the 0.3.0 release-hardening line.
- Work Item A and Work Item F both address state coherence: canonical status tokens, document ownership/write boundaries, handoff close-state clarity, installed-package findings cleanup, state consistency projection, and advisory verification.
- The implementation order should lock vocabulary and write ownership before introducing projection or gate surfaces; otherwise projections will encode the same ambiguous status strings they are meant to detect.
- Evidence: `docs/archive/specs/0.3.1/00_HADARA_0_3_1_Phase_8_State_Governance_Program.md`, `docs/archive/specs/0.3.1/rc1/00_HADARA_0_3_1_rc1_Status_Governance_Implementation_Plan.md`, and T-0318.

## D-0014: 0.4.3 current continuity is structured and Markdown-projected

Reason:
- Release, latest/active task, next operator intent, current known problems, and validation baseline changed at different rates in duplicated prose and could point at different moments.
- `.hadara/state/current.json` is the portable project-owned canon for those six facts; PROJECT_STATE and AGENT_HANDOFF keep human context but render managed projections instead of owning duplicate prose.
- `session start`, status, and project/handoff reads prefer the structured canon, allowing a new session to resume without reconstructing the entire project history.
- Existing 0.4.2 projects retain Markdown fallback and migrate through reviewed `init upgrade`; unrelated project-authored prose is not overwritten.
- Task create and task finish synchronize active/latest task facts only when the canon is present, preserving compatibility and the four-command primary workflow budget.
- Evidence: T-0561.

## D-0015: 0.5 stable uses task status as the single lifecycle ingress

Reason:
- Default `hadara status` and no-task `hadara task status` had become independent evaluators over the same active-task, next-work, continuation, and selection inputs and could disagree on readiness.
- `task status` already has the required two modes: next-work selection when no capsule is selected and a task-local cockpit when a capsule is selected.
- Before 0.5 stable, default `task status` therefore opens the active capsule automatically or selects work when none is active; `--task` remains the explicit override.
- Top-level `status` is a deprecated 0.5.x alias to the same evaluator, not a second routing authority.
- Successful public `task close` already performs final audit and is terminal; it must not recommend a confirming status call.
- Structured current-state authority and generated profile scaffolds are migrated in subsequent substantial capsules under `docs/archive/retired-2026-07-26/specs/0.5/PRE_STABLE_LIFECYCLE_SIMPLIFICATION.md`.
- Evidence: T-0679.

## D-0016: Task-local Markdown owns inspectable intent

Reason:
- D-0014 made `.hadara/state/current.json` authoritative to eliminate duplicated prose, but that made an internal implementation file mandatory reading and let checkpoint corruption block otherwise inspectable work.
- Before 0.5 stable, Task Board rows, Task Capsules, and task-local HANDOFF prose regain authority for task and project intent.
- Default task selection reads those Markdown sources and command read models; removed global continuation checkpoints are historical inputs only.
- Task close no longer creates or maintains global Project State/Handoff projections.
- This decision supersedes D-0014 where it calls structured current state the portable canon. Evidence: T-0680 and T-0742.

Scope note: this is still the implemented file-backend authority, including during S0. [D-0018](#d-0018-project-owned-capsule-store-with-on-demand-document-views) accepts a replacement for successfully migrated DB-mode projects only. It preserves inspectability and recovery without reviving the removed global checkpoint.

## D-0017: Init v1 uses one lifecycle, init-time presets, and minimal explicit state

Reason:
- The frozen Init v1 design and acceptance contracts under `docs/archive/retired-2026-07-26/specs/0.5/redesign/` replace runtime-facing project profiles with `minimal`, `standard`, and `governed` init-time presets; `basic` remains only a deprecated alias for `minimal`.
- New projects store static configuration in `.hadara/project.json` and registered local-document routing in `.hadara/documents.json`; current task, release, validation, evidence, runtime locks, and stale verdicts do not belong in those files.
- JSON, non-interactive, agent, and CI init flows are plan/apply transactions. They must be non-destructive, hash-guarded, root-contained, serialized, recoverable, and explicit about dry-run/applied/no-op results.
- Optional preset documents are scaffold-once and user-owned; `AGENTS.md` is mixed managed-block content, `HADARA_WORKFLOW.md` is HADARA-managed, `TASK_BOARD.md` is command-managed, and `READ_MAP.md` is a generated projection.
- T-0698 characterizes the old profile/scaffold behavior and assigns all frozen acceptance areas to eight total capsules before production changes begin.

## D-0018: Project-owned capsule store with on-demand document views

Status: **Accepted for staged implementation; runtime activation is gated.** Accepted in T-0799 on 2026-11-28. S0 changes documentation and the implementation contract; the running file backend, existing capsules, evidence bytes, and package version remain unchanged.

Context:

- Mandatory capsule files and repeated Markdown parsing couple operational state to repository layout, grow routine diffs, and require several files to agree after each mutation.
- D-0016 also records a failure to avoid: an internal checkpoint became mandatory reading and its corruption blocked otherwise inspectable work. A DB cannot replace accessible read models or recovery material.

Decision:

- A migrated project has one logical SQLite capsule store. Typed capsule revisions, acceptance, handoff, evidence, close proofs, and execution scope own operational state; requested Markdown is a view or export, never a required physical capsule scaffold.
- Keep source code, human-authored design and policy, and D-0017 static project/document configuration in Git. Keep project store, objects, bindings, and backups durable but ignored; distinguish them from disposable local caches.
- All transports use shared typed services. Writes use revision checks, idempotency receipts, and applicable lease fencing; current state and its audit record commit together. Do not introduce full event sourcing or claim that a DB transaction covers source edits, Git, or external actions.
- Close binds the intended final capsule revision, qualifying evidence, immutable code/artifact subject, and policy/verifier identity. Generic content updates cannot write lifecycle completion or proof fields. D-0015's status ingress and terminal successful close remain unchanged.
- Use explicit export/edit/import contracts. Do not dual-write canonical Markdown, watch exports back into the DB, or fabricate physical paths for consumers that require files.
- DB-mode reads distinguish missing, corrupt, incompatible, and mismatched stores; they do not create, migrate, or repair a store. A last-valid snapshot can be inspected read-only, and restore is explicit.
- Require consistent backup, object closure, restored-session checks, and a documented exchange bundle before cutover. Redacted bundles without complete required references are report-only, not restorable. D-0004 public-artifact policy and D-0005 MCP permissions remain in force.
- New writers validate tracked configuration against durable store/worktree bindings and DB metadata, including after branch changes. Already published binaries cannot be assumed to honor new markers; a qualified compatibility writer and explicit cutover procedure are prerequisites.
- The first driver candidate is `node:sqlite`, subject to a qualified Node patch, OS, SQLite engine, backup, and locking matrix. Windows and WSL may exchange closed snapshots; simultaneous cross-environment live-file access, network-share databases, and multi-host automatic merge are outside the first DB release.

Activation:

- S1 establishes the typed domain, legacy backend, and API contracts. S2-S5 implement persistence, writes, views, recovery, exchange, and worktree attachment. S6 is the explicit project cutover; S7 validates external use and release readiness.
- D-0016's Markdown authority and D-0003's committed-handoff requirement are superseded only for projects that complete those cutover gates. File-mode projects retain both requirements; D-0017 static ownership remains unchanged.
- Do not delete or relocate existing capsule/evidence data in S0. A DB write after cutover cannot be undone by merely flipping a backend flag; rollback must preserve the newer records.

Implementation contract: [DB Capsule Store](design/DB_CAPSULE_STORE.md). Current source and release observations: [S0 baseline](development/BASELINE.md).
