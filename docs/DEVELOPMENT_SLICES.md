# DEVELOPMENT_SLICES

This is the active implementation sequence for the DB capsule-store program accepted by [D-0018](DECISIONS.md). Read the [current baseline](development/BASELINE.md) for observed capabilities and the [DB capsule-store design](design/DB_CAPSULE_STORE.md) for the complete contract. [ROADMAP](ROADMAP.md) owns product direction and release boundaries.

Each started slice belongs to a Task Capsule. Record real validation and evidence through HADARA commands, finish human-owned task prose, and use the normal guarded close. Do not mark a stage complete because its design is written or because another stage passed tests.

| Order | Slice | Capsule | Purpose | Done Evidence |
|---|---|---|---|---|
| 0 | S0 Current Baseline and Storage Decision | T-0799 | Establish the verified current baseline, D-0018, support boundaries, old-writer strategy, and a compact current documentation map. | Done: dated baseline and accepted D-0018; current documentation and apps/docs routing verified; exact archives and existing capsule bytes preserved. T-0799 records source/contract validation (ev:T-0799:011abda0e4424cc399ea505a), organization verification (ev:T-0799:79f7653bbd9443b1a87fafc1), and the guarded close proof. |
| 1 | S1 Typed Domain and Storage Boundary | T-0801 | Define CapsuleStore, the legacy file backend, typed domain validation, and versioned CLI/MCP/TUI reports. | Final implementation validation: used typed legacy reader/writer and shared acceptance policy; distinct attempts/strict result recording; bounded source currentness; exact task-linked routing. ev:T-0801:493200947498493c9dae8731 records 1108 product/contract and 145 maintainer tests with stable inputs; preservation is ev:T-0801:62c8f37f8b6747be817476b2. Completion is governed by T-0801's guarded close. File authority remains active. |
| 2 | S2 SQLite Store and Legacy Importer | T-0802 | Implement schema bootstrap and staged import with durable identity, raw provenance, artifact references, and explicit incomplete records. | Final validation: ev:T-0802:8ff749797e014f1e842ff343 preserves 800 capsules/4318 raw evidence rows with full DB/file parity and 6754 prior capsule files unchanged; 113 incomplete conditions remain explicit. ev:T-0802:85e2bc3e93f14bf186537001 records 1188 product/contract +145 maintainer tests with stable inputs. Completion is governed by T-0802 guarded close; no live backend switch. |
| 3 | S3 Transactional Writes and Close | T-0803 | Implement DB create/update/evidence/handoff/close with revision checks, idempotency, and atomic proof commit. | Final validation: ev:T-0803:0d0983e3de5445c5b84d521f records 1305 product/contract/harness +145 maintainer tests; ev:T-0803:0b3ade51aaf844e297477e54 demonstrates the no-Markdown native lifecycle and retry/proof semantics; ev:T-0803:6ee5bd750e084f5c8906b890 preserves 6763 prior capsule files and sealed S2 data; ev:T-0803:cd4933c81d834cb98b9aa8d1 verifies standard schema compatibility. Completion is governed by T-0803 guarded close; default file authority remains active. |
| 4 | S4 Shared Reads and Document Experience | T-0804 | Connect CLI/MCP/TUI to snapshots and provide deterministic Markdown rendering and revision-guarded editing/import. | Final validation: ev:T-0804:10f443a2a3c14278b0858b78 records 1409 product/contract/harness +145 maintainer tests; ev:T-0804:455fea801eb848f4b12d6091 verifies 50 actual CLI invocations, shared MCP/TUI reads, deterministic document re-export and guarded edits; ev:T-0804:4debf3ee849a4bf6a2b1c296 preserves 6778 prior capsule files and sealed S2 data; ev:T-0804:1c7f4f16f4674f8f92002220 verifies 52 standard-schema samples. Completion is governed by T-0804 guarded close; development-store selection remains explicit. |
| 5 | S5 Transfer, Recovery, Worktrees, and CI | T-0805 | Provide consistent backup/restore, filtered exchange bundles, workspace binding, and explicit proof input for CI. | Final validation: ev:T-0805:efee71da91cc4478858a20ae records 1532 product/contract/harness +145 maintainer tests; ev:T-0805:723b7b56970c4a609b4ba2f7 verifies 45 actual CLI calls and 70 standard-schema samples; ev:T-0805:d27efb0cf8dc4c7da2248e35 preserves 6786 prior capsule files and sealed S2 bytes; ev:T-0805:66e12da8a5494183b71e0e96 records native Linux/Windows and both real closed-snapshot transfer directions. Four final gates share one source hash (ev:T-0805:969dc30b170243268616d246). Completion is governed by T-0805 guarded close; default file authority, WSL/unexecuted platform cases and S6 cutover remain separate gates. |
| 6 | S6 Safe Cutover | T-0806 | Migrate legacy and fresh Init v1 projects through one writer authority, old-writer checks, retained originals, and optional reviewed Git cleanup. | Final validation: ev:T-0806:c396f8283e064eae97feeb96 records 1614 product/contract/harness +145 maintainer checks; ev:T-0806:9d9485834f3a465689eb2a5f verifies 52 actual CLI calls and 100 standard-schema cases; ev:T-0806:03528eb178e34848bd32a3aa preserves 6798 prior files and sealed S2 bytes while migrating/restoring 804 capsules with 4434 evidence rows and 115 unresolved references; ev:T-0806:33e43165e89c4c568fcf6277 records native Linux/Windows and both schema-4 closed-backup transfer directions. Four final gates share one source hash (ev:T-0806:e5b0d30d88a447959c980a66). Completion is governed by T-0806 guarded close; this repository retains file authority, and S7 owns external dogfood, measured cost, outstanding platform qualification and promotion. |
| 7 | S7 External Dogfood and Release Candidate | T-0807 | Run real work in external projects, measure workflow cost, and validate the selected OS/runtime matrix before promotion. | Final validation: ev:T-0807:f2d46977aa7043b08b19f061 records 1651 product/contract/harness +189 maintainer checks. ev:T-0807:4f59c8d08ccd4790a78a5e3a verifies all constituent source/package/clean-checkout/native Linux-Windows/external/schema/release gates, 744 read samples and four primary workflows, complete installed identities, exact non-runtime source correction and byte-identical candidate rebuild. ev:T-0807:073c02c5ef1e4d48b0e58460 preserves 6827 prior capsule files and sealed S2 bytes. Completion is governed by T-0807 guarded close. Imported-history latency and unpublished-candidate disposition remain explicit. |

## Dependencies and Activation

S0 precedes S1; S1 precedes S2. After S2, S3, S4, and S5 may run in parallel only where their shared contracts are stable. S6 requires all three, and S7 validates the complete migrated product.

A `TBD` capsule is an unassigned plan, not a reserved task ID or permission to create every future capsule now. The current file-backed selection parser routes concrete capsule IDs; the responsible agent creates and links a future capsule after selecting that work under the current user instruction. A stage is complete only when its linked capsule has final evidence and a valid guarded close.

Do not change the default backend when only DB writes are implemented. Export/edit, transfer/restore, old-writer protection, and migration recovery are first-release requirements. Static project configuration and user-authored design documents remain Git files.

## Validation and Measurement

Use the acceptance scenarios in the [DB capsule-store design](design/DB_CAPSULE_STORE.md), including the lifecycle without `tasks/`, export deletion invariance, concurrent expected-revision conflicts, idempotency-key collisions, interrupted commits, artifact availability, legacy reference preservation, and restore in another environment.

The baseline inventory is a migration fixture, not a permanent expected total: new capsules created after the baseline must be counted explicitly in later imports. Measure status/list cold and warm p50/p95 on fixed hardware; tracked Markdown churn and manual bookkeeping should reach zero in the ordinary DB lifecycle. Do not claim a speedup before measuring it.

S7 retains clean-checkout smoke as a separate gate: copy identified committed
source into a disposable directory, install dependencies, build, run the source
checks, and inspect the built CLI. Package smoke then qualifies the separately
retained tarball. Neither gate authorizes publication; the complete sequence and
artifact boundaries are owned by [Release Readiness](RELEASE_READINESS.md).

Generated-output boundaries also remain release requirements. Retained
file-project MCP context export returns `contextPath: null` and content in memory,
without writing generated context files. The separately requested Hermes export
is an explicit writer. TUI cache remains machine-local and ignored, as specified
in [Architecture](ARCHITECTURE.md) and the [TUI design](design/TUI_DESIGN_NOTES.md).
Requested DB document views remain projections and cannot change revision or proof.

## Separate Release Follow-up

S7's native synthetic scale gains do not establish performance for migrated
historical corpora. Its representative 804-capsule/4443-evidence distribution has
30 candidate samples per workload/mode: fresh-process full status p50/p95 is
17.267/20.688 seconds and list is 17.344/18.846 seconds. The bounded S6 migrated
baseline has only three samples per group and no p95. T-0807 retains the full raw
observations, historical unresolved issues and shared-host measurement limits.
The user selected this follow-up and authorized release. T-0808 implements the
owner-level history read changes while retaining full-corpus integrity and
per-transaction currentness checks. Its 120 installed alpha.2 observations pass
the declared p95 budget: full status cold/warm 5.943/4.947 seconds and list
cold/warm 5.349/4.520 seconds, with 30 samples per group and exact full output
parity. The actual measurement is `ev:T-0808:b877c10ac7274a5681bf028d`; final
source/package/execution/preservation verification is
`ev:T-0808:b4af2186f8c642e8a2cdea72`. The full source suite passes 1,892 checks
and the selected native Linux/Windows runs pass. Completion is governed by the
T-0808 guarded close and its [qualification record](../tasks/T-0808-accelerate-imported-history-reads-and-qualify-the-sqlite-prerele/QUALIFICATION.md).
After source delivery, a separate release capsule records authorized publication
and public consumer verification; the retained S7 alpha.1 bytes and historical
evidence remain unchanged.

T-0807 resolves the published RC6 consumer recycle through an actual official
registry install, exact tarball/installed-file comparison and terminal lifecycle
acceptance (`ev:T-0807:eb7845ca6c2a4800a6aaf10b`). Hosted CI and documentation-site
deployment observations remain separate; they do not substitute for consumer
lifecycle acceptance or UI inspection. The 0.6 candidate's public consumer gate
requires its own future publication and matching observations.

## Completed Development History

The former 448-item table is preserved exactly in the [pre-redesign Development Slices snapshot](archive/pre-db-redesign-2026-11-28/DEVELOPMENT_SLICES.md). The [snapshot manifest](archive/pre-db-redesign-2026-11-28/README.md) records its source and hash. Closed Task Capsules and the Task Board retain their own evidence and history; this active sequence does not rewrite them or translate their Done count into a product-completion percentage.
