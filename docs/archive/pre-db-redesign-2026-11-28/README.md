# Pre-DB Redesign Documentation Snapshot

These files preserve the exact tracked bytes of HADARA's planning and release documents before T-0799 reorganized the active documentation. They are historical evidence, not instructions for current work.

- Source commit: `4dc8d630477825dcddd107e3023c3e1c602be71b`.
- Snapshot date: 2026-11-28 KST.
- Source directory: `docs/`.
- Preservation: byte-for-byte copies from Git; no timestamps, links, headings, or historical claims inside the snapshots were rewritten.
- Routing: historical / never-default. Resolve present-day scope and state through the current documents below.

## Integrity

| Snapshot | Bytes | SHA-256 |
|---|---:|---|
| [ROADMAP.md](ROADMAP.md) | 19014 | `854ee40443c2ab98cf7c3e704795ca6fec5b904e313040a04b6ad6a430674401` |
| [DEVELOPMENT_SLICES.md](DEVELOPMENT_SLICES.md) | 231591 | `5d7d5e7f7df837a23c5b00f33af0c9524a32ddba2b778ac360adf567a8bbe69a` |
| [RELEASE_READINESS.md](RELEASE_READINESS.md) | 70281 | `c4f20d60847aa5c947cbeb544560e27087b64083bc1abf88a828b5d81d8e4f7f` |
| [RELEASE_NOTES.md](RELEASE_NOTES.md) | 73303 | `2b81490941f3dbd760607fb5c581a20183fb60a05050651a0fe1b85dc95167fd` |

## Current Sources

| Question | Current document |
|---|---|
| Verified capability and deployment baseline | [Development baseline](../../development/BASELINE.md) |
| Product direction and scope | [Roadmap](../../ROADMAP.md) |
| S0-S7 implementation sequence | [Development slices](../../DEVELOPMENT_SLICES.md) |
| Current release projection and maintainer runbook | [Release readiness](../../RELEASE_READINESS.md) |
| Release notes and earlier version history | [Release notes](../../RELEASE_NOTES.md) |
| Accepted DB capsule-store design | [DB capsule store](../../design/DB_CAPSULE_STORE.md) |

The archived release and roadmap text contains conflicting old version statements and completed work expressed as future work. Those inconsistencies are retained as part of the source snapshot. Do not use them to infer the current release, select new work, or reclassify closed Task Capsules.

Earlier capsule history remains under `tasks/`; this reorganization does not rewrite capsule evidence or close proofs. The pre-existing `docs/archive/` trees keep their original locations.

## Additional relocated record

`RC2_CONTRACT_FREEZE.md` is the exact pre-S0 `docs/RC2_CONTRACT_FREEZE.md` record,
relocated here in T-0799. Historical capsule source paths remain unchanged; use
[this copy](RC2_CONTRACT_FREEZE.md) or the pinned source commit to inspect it.

SHA-256: `4e9d87bd245967d11f2360f6d66e5140282609da458e634c760c801592b81d97`.
