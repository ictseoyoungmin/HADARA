# Getting started with the 0.5 CLI

The file-backed examples below describe the published 0.5 workflow. In the S6
source build, new Init v1 projects use SQLite and ordinary task commands return
logical capsule views. Follow [Selected SQLite Project Workflow](TASK_WORKFLOW_COMMANDS.md#selected-sqlite-project-workflow)
for revision-checked authoring, declared execution, document output and recovery.
Existing file projects keep the flow below until explicit migration.


This walkthrough targets `0.5.0-rc.6` and the current source command surface.
The stable 0.4 channel has its own historical initialization behavior; do not
assume a JSON init command applies changes in the 0.5 workflow.

## Install and identify the executable

Use Node.js 22 for the supported source/CI workflow:

```bash
npm install -g hadara@0.5.0-rc.6
hadara version --json
hadara help lifecycle
```

Check `packageVersion` and `cliEntry`. A different global installation can take
precedence over a project-local installation on PATH. The dated
[baseline](development/BASELINE.md) distinguishes source, stable, and RC identities.

## Plan and create a project

```bash
mkdir my-workspace
cd my-workspace
hadara init --preset standard --json
```

This prints a zero-write plan. Inspect the files, conflicts, and returned plan
hash, then execute the same plan with that exact hash:

```bash
hadara init --preset standard --execute --plan-hash sha256:... --json
hadara doctor --json
```

`sha256:...` is a placeholder, not a valid reusable hash. Existing projects may
require explicit adoption; use the plan's instructions and resolve conflicts
before applying. `minimal`, `standard`, and `governed` are init-time presets.
They share the same task lifecycle.

If saving init JSON before the scaffold exists, write it outside the target
directory, for example `hadara init --json > /tmp/hadara-init.json`.

## Create or resume a capsule

```bash
hadara task status --json
```

Continue a matching task when one exists. Otherwise create a focused capsule:

```bash
hadara task create "ship a verifiable change" --json
hadara task status --task T-0001 --json
```

Use the ID returned by create; `T-0001` is only an example. Fill the task's Goal,
Scope, Plan, Acceptance, and Validation sections. Current capsules keep those
sections in TASK.md, with HANDOFF.md for continuation. Old sidecar files are not
required for a new capsule.

## Validate the actual work

After implementing the scoped change, run a check appropriate to that change:

```bash
hadara validation run --task T-0001 --check "Smoke test" -- npm test
```

This executes the command and records its outcome. For a check already performed
elsewhere, record the real observed result with `evidence add-command`; it does not
execute the command. Retain failed attempts and record their resolution rather
than editing old evidence. Use `hadara evidence list --task T-0001 --json` to find
persisted evidence IDs for acceptance references.

Finish Acceptance, Validation, Changes, Risks, History, and post-close handoff
before closing. The full [workflow contract](TASK_WORKFLOW_COMMANDS.md) describes
required tokens and evidence relationships.

## Close and stop

```bash
hadara task close --task T-0001 --json
```

Use `task close --json` for ordinary clean work. A successful `closed-valid` result
is the final close audit; do not run status merely to confirm it. If it reports a
blocker, follow the returned recovery action, correct the actual issue, and retry.

Use a dry-run and a separate reviewed plan hash only when that review boundary is
needed:

```bash
hadara task close --task T-0001 --dry-run --json
hadara task close --task T-0001 --execute --plan-hash sha256:... --json
```

In the next session, start again with `hadara task status --json`. Read only the
selected capsule and routed references. The [DB storage redesign](design/DB_CAPSULE_STORE.md)
is accepted future work; this walkthrough uses the current file backend.
