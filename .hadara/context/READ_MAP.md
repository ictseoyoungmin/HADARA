# HADARA legacy routing fallback

This repository predates Init v1 adoption. Its static routing authority is
`.hadara/docs-registry.json`, rendered by `hadara docs render` into
[DOC_REGISTRY.md](../../docs/DOC_REGISTRY.md). There is no local documents.json
authority to regenerate this file from. This small compatibility pointer carries
no independent document registry or operational state.

1. Start with `hadara task status --json` and read the returned capsule paths.
2. Follow [AGENTS](../../AGENTS.md) and the [workflow](../../docs/HADARA_WORKFLOW.md).
3. Use [task command semantics](../../docs/TASK_WORKFLOW_COMMANDS.md) for lifecycle work.
4. Use [the documentation index](../../docs/README.md) to select conditional references.
5. Use [development slices](../../docs/DEVELOPMENT_SLICES.md) when selecting or completing
   a program stage; its links route the dated baseline and accepted DB design.

`hadara docs required-reading --json` exposes effective registry reading policy.
Historical and superseded docs are never default required reading. An Init v1
project uses its generated READ_MAP instead; S0 does not migrate this repository's
static manifests or operational file backend.
