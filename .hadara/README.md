# .hadara

Project-owned HADARA metadata. This source repository still uses the legacy
scaffold and `.hadara/docs-registry.json`; S0 does not perform Init v1 adoption.

| Path | Role |
|---|---|
| `scaffold.json` | Current legacy scaffold identity |
| `docs-registry.json` | Static document routing, updated through guarded docs commands |
| `slot-registry.json` | Managed-slot contract; its bytes participate in existing close proofs |
| `context/READ_MAP.md` | Compact legacy routing fallback |
| `context/HADARA_CONTEXT.md` | Checked-in compatibility pointer; explicit Hermes export may replace it with a generated context snapshot, never canonical state |
| `local/portable/` | Default durable private/portable store unless portableRoot or HADARA_HOME overrides it; never cache cleanup |
| `local/`, `tmp/`, `cache/` | Ignored runtime/cache areas; only identified cache subtrees are disposable, and pending recovery journals/active edits must be preserved |

Commit stable project contracts and intentional context. Keep private data and
disposable caches out of Git. The accepted future DB store, object, backup, and
binding layout is described in [the storage design](../docs/design/DB_CAPSULE_STORE.md);
those durable paths are not created or activated in S0 and must never be treated
as disposable caches when implemented.
