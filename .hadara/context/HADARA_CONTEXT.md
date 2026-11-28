# Legacy context route

The checked-in compatibility entry contains no operational state. It exists for
legacy document-registry and context consumers that still reference this path.
An explicit `hermes export-context` may replace it with a generated context
snapshot; that snapshot is still derived content, not a state authority.

Start with `hadara task status --json`, then [READ_MAP](READ_MAP.md) and the
[documentation index](../../docs/README.md) when more context is needed.
The [legacy JSON registry](../docs-registry.json) owns document routing;
[DOC_REGISTRY.md](../../docs/DOC_REGISTRY.md) is its generated projection.
The accepted DB design does not activate a new store in this repository.
