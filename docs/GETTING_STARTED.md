# Getting started

## 0.6 SQLite candidate

The selected source version is `0.6.0-alpha.2`. Use a published 0.6 prerelease or
install the selected retained tarball into an isolated prefix, then inspect
`hadara version --json`; verify `packageVersion`, `cliEntry` and
`storageProtocol:1`. The [release readiness record](RELEASE_READINESS.md) separates
local candidate qualification from public registry verification. A channel name
alone does not identify the installed artifact.
The qualified runtime is Node 22.23.5 on native Linux and Windows; follow the
[storage support boundaries](design/DB_CAPSULE_STORE.md#12-runtime-and-platform-qualification)
for other environments.

Plan Init in the target project, review its conflicts and exact hash, then apply:

```bash
hadara init --preset standard --json
hadara init --preset standard --execute --plan-hash sha256:... --json
hadara doctor --json
hadara task status --json
hadara task create "ship a verifiable change" --json
```

`sha256:...` is replaced with the returned hash. An existing external project
may require the explicit adoption choices reported by Init. Keep redirected Init
output outside the target project before its scaffold exists.

Use the returned task alias and edit action to author the work:

```bash
hadara task edit --task T-0001 --output .hadara/local/edits/T-0001.md --json
# Author goal, scope, acceptance, validation checks, risks and handoff in the draft.
hadara task apply-edit --edit-file .hadara/local/edits/T-0001.md --json
hadara validation run --task T-0001 --check VC-1 --json -- npm test
```

The draft is optional private authoring material. Its binding and base revision
stay unchanged; edit the authored sections and structured JSON arrays. Typed
automation may instead use `task update --expected-revision <n> --content-file
<json>`. The installed `dist/schemas/store-request.schema.json` `$defs.content`
defines that authored object. `hadara schema --domain task.acceptance.state
--json` exposes controlled vocabulary; it is not a JSON Schema download command.

Checks declare the exact command hash before execution. If a command is not yet
declared, `validation run` returns an edit action and the proposed check definition
without executing it. Review and apply that definition, then run again. Keep
failed attempts. A passing execution provides an evidence ID; explicitly author
the matching acceptance criterion as Met and link its evidence. A manually
asserted pass cannot stand in for an executed-only check. Finish the post-close
handoff and apply the last draft before normal guarded close:

```bash
hadara task close --task T-0001 --json
```

After `closed-valid`, report the result and stop the completed work. In a later
session, `task status --task T-0001 --json` returns compact current state and proof
applicability; `task read --task T-0001 --json` returns authored content, public
evidence and handoff. Source changes can make an earlier proof stale. New work on
a completed task requires explicit `task reopen` and new applicable validation.

TASK, HANDOFF, EVIDENCE and BOARD are optional views from the DB. `task render`
returns a view in memory; `task export --view TASK --task T-0001 --output
.hadara/exports/T-0001.md` publishes one explicitly. Deleting an export changes
neither capsule revision nor proof. Ordinary lifecycle writes no tracked capsule
Markdown.

The ignored DB is the project's work history. Preserve a complete private
`store backup --db @project --project-id <id> --output .hadara/backups/<name>
--include-private --json` and the matching source checkout separately. Use
`store recover --backup <path> --json`, review the plan, then apply it with the
returned hash and stopped-writer acknowledgement. Recovery creates a new store
generation; it never silently treats a missing store as an empty project.
See the [SQLite workflow contract](TASK_WORKFLOW_COMMANDS.md#selected-sqlite-project-workflow)
for exact retry, recovery and authoring rules.

## Published 0.5 file workflow

The file-backed examples below describe the published 0.5 workflow. In the S6
source build, new Init v1 projects use SQLite and ordinary task commands return
logical capsule views. Follow [Selected SQLite Project Workflow](TASK_WORKFLOW_COMMANDS.md#selected-sqlite-project-workflow)
for revision-checked authoring, declared execution, document output and recovery.
Existing file projects keep the flow below until explicit migration.


This remaining walkthrough targets the published `0.5.0-rc.6` command surface.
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
selected capsule and routed references. The [DB storage implementation](design/DB_CAPSULE_STORE.md)
is available in the separately qualified 0.6 source candidate; this walkthrough
uses the published 0.5 file backend.
