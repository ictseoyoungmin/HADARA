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
| 5 | S5 Transfer, Recovery, Worktrees, and CI | T-0805 | Provide consistent backup/restore, filtered exchange bundles, workspace binding, and explicit proof input for CI. | In progress: consistent private backup/new-location restore, bounded compatible-history exchange, explicit worktree attachment and exact source/bundle proof verification; platform support requires actual execution evidence. |
| 6 | S6 Safe Cutover | TBD | Migrate legacy and fresh Init v1 projects through one writer authority, old-writer checks, retained originals, and optional reviewed Git cleanup. | Planned: missing/corrupt/newer stores fail visibly; new writers refuse legacy fallback and read-time migration; old-binary shadow writes are detected and never auto-merged; rollback preserves recoverable originals. |
| 7 | S7 External Dogfood and Release Candidate | TBD | Run real work in external projects, measure workflow cost, and validate the selected OS/runtime matrix before promotion. | Planned: file/read/manual-repair burden is reduced while evidence, resume, and recovery guarantees hold; package smoke, clean-checkout smoke, exact-artifact checks, and public consumer verification match the candidate. |

## Dependencies and Activation

S0 precedes S1; S1 precedes S2. After S2, S3, S4, and S5 may run in parallel only where their shared contracts are stable. S6 requires all three, and S7 validates the complete migrated product.

A `TBD` capsule is an unassigned plan, not a reserved task ID or permission to create every future capsule now. The current file-backed selection parser routes concrete capsule IDs; the responsible agent creates and links a future capsule after selecting that work under the current user instruction. A stage is complete only when its linked capsule has final evidence and a valid guarded close.

Do not change the default backend when only DB writes are implemented. Export/edit, transfer/restore, old-writer protection, and migration recovery are first-release requirements. Static project configuration and user-authored design documents remain Git files.

## Validation and Measurement

Use the acceptance scenarios in the [DB capsule-store design](design/DB_CAPSULE_STORE.md), including the lifecycle without `tasks/`, export deletion invariance, concurrent expected-revision conflicts, idempotency-key collisions, interrupted commits, artifact availability, legacy reference preservation, and restore in another environment.

The baseline inventory is a migration fixture, not a permanent expected total: new capsules created after the baseline must be counted explicitly in later imports. Measure status/list cold and warm p50/p95 on fixed hardware; tracked Markdown churn and manual bookkeeping should reach zero in the ordinary DB lifecycle. Do not claim a speedup before measuring it.

## Separate Release Follow-up

The published RC6 consumer recycle remains unresolved until a real installed-package run verifies it. Hosted CI and documentation-site deployment already have successful observations in the baseline; they do not substitute for consumer lifecycle acceptance or UI inspection. These follow-ups must not silently reopen closed capsules or replace the current user-selected storage program.

## Completed Development History

The former 448-item table is preserved exactly in the [pre-redesign Development Slices snapshot](archive/pre-db-redesign-2026-11-28/DEVELOPMENT_SLICES.md). The [snapshot manifest](archive/pre-db-redesign-2026-11-28/README.md) records its source and hash. Closed Task Capsules and the Task Board retain their own evidence and history; this active sequence does not rewrite them or translate their Done count into a product-completion percentage.
