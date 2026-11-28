# HADARA

<p align="center">
  <img src="https://raw.githubusercontent.com/ictseoyoungmin/HADARA/main/docs/assets/hadara_sub_right_name.png" alt="HADARA" width="720">
</p>

<p align="center">
  <img alt="Source version" src="https://img.shields.io/github/package-json/v/ictseoyoungmin/HADARA/main">
  <img alt="Published npm release" src="https://img.shields.io/npm/v/hadara">
  <img alt="Node.js" src="https://img.shields.io/badge/node-22-brightgreen">
  <img alt="License" src="https://img.shields.io/badge/license-MIT-lightgrey">
</p>

**HADARA** is a local-first evidence control plane for resumable human and agent
software development. Task Capsules keep intent, acceptance, validation evidence,
and handoff together. A guarded close records what actually passed.

> Unbroken Context, Verified Development.

[Documentation](docs/README.md) · [Getting started](docs/GETTING_STARTED.md) ·
[Current baseline](docs/development/BASELINE.md) · [Roadmap](docs/ROADMAP.md)

## Install

Use Node.js 22 for the supported source/CI workflow. Install the stable channel:

```bash
npm install -g hadara@latest
hadara version --json
hadara help
```

The SQLite workflow below requires a **0.6 prerelease**; the selected source
version is `0.6.0-alpha.2`. Published prereleases use `hadara@next`. Inspect
`hadara version --json` and the release readiness record before assuming a
channel contains a particular candidate. The retained file-backed walkthrough
targets **0.5 RC6**, which can be selected explicitly:

```bash
npm install -g hadara@0.5.0-rc.6
hadara version --json
```

Check `packageVersion` and `cliEntry` when multiple installations are present.
See the dated [baseline](docs/development/BASELINE.md) and evidence-derived
[release readiness](docs/RELEASE_READINESS.md) for source, npm, and GitHub identity.
A source checkout and a published package with the same version can contain
changes from different commits.

## SQLite workflow in 0.6

The S3–S7 source implementation provides ordinary capsule work without physical
capsule Markdown. New Init v1 projects select SQLite; existing projects retain
file mode until a reviewed migration. Use a published 0.6 prerelease, its retained
candidate tarball, or the built entrypoint from this checkout. Inspect
`hadara version --json` for the selected version, `storageProtocol:1` and its
actual `cliEntry`; source qualification and public registry verification are
recorded separately in release readiness.

`task status` and `task create` remain the normal ingress. Status returns a compact
summary from the same verified snapshot; `task read` and `--detail full` expose the
complete content and evidence. An empty project offers a creation action. Author with `task edit`
and revision-checked `task apply-edit`, or typed `task update`. Declare validation
checks explicitly, run them through `validation run`, link evidence to acceptance,
then use `task close`. TASK/HANDOFF/EVIDENCE/BOARD are requested views; deleting
exports changes neither revision nor proof. MCP and TUI use the same selected
public snapshot.

Existing history is preserved by `store migrate` with a reviewed plan and stopped
known writers. Original bytes, failed evidence and unresolved conditions remain
inspectable historical records. `store recover` restores verified backups into
new generations; reviewed rollback saves newer DB work before restoring the
pre-cutover file point. A Git clone without the ignored DB must explicitly attach
or restore it. See the [workflow](docs/TASK_WORKFLOW_COMMANDS.md#selected-sqlite-project-workflow),
[command contract](docs/CLI_JSON_CONTRACT.md#s6-project-authority-and-ordinary-workflow)
and [storage design](docs/design/DB_CAPSULE_STORE.md#implemented-s6-authority-transition)
for the candidate commands and operating limits. The
[candidate walkthrough](docs/GETTING_STARTED.md#06-sqlite-candidate) covers first
authoring, actual validation, optional views and recovery. Native Linux/Windows
qualification uses Node 22.23.5; other environments keep their explicit support
limits. Human aliases remain four digits: automatic allocation provides
T-0001–T-9999; the scale fixture also uses the explicitly selected T-0000 slot.

## Start a 0.5 project

```bash
mkdir my-workspace
cd my-workspace
hadara init --preset standard --json
```

JSON init is a **zero-write plan**. Review it, then apply with the returned hash:

```bash
hadara init --preset standard --execute --plan-hash sha256:... --json
hadara doctor --json
```

Replace `sha256:...` with the exact reviewed plan hash. Non-interactive and agent
flows keep planning and applying separate. Existing projects may require explicit
adoption; follow the plan's diagnostics. The presets are `minimal`, `standard`,
and `governed`; they select initial static documents, not separate lifecycles.

If saving the plan before the scaffold exists, write it outside the target
project, for example `hadara init --json > /tmp/hadara-init.json`.

## Work and resume

Start a session with the read-only lifecycle ingress:

```bash
hadara task status --json
hadara task status --task T-XXXX --json
```

When no suitable capsule exists, create one and fill its goal, scope, plan,
acceptance, validation, and handoff:

```bash
hadara task create "ship a verifiable change" --json
```

Use the returned task ID for real validation. `validation run` executes the
command and appends its result as evidence:

```bash
hadara validation run --task T-XXXX --check "Focused tests" -- npm test
```

For a check that already ran, record an accurate reduced report instead:

```bash
hadara evidence add-command --task T-XXXX --summary "..." --result passed --category validation --artifact-file artifacts/reduced-report.json --idempotency-key "command:T-XXXX:check" --json

# Finalize Task Capsule docs and Task Board state before closing.
hadara task close --task T-XXXX --json
```

Use `task close --task T-XXXX --json` for the default proof-last close transaction.
It guards the write set and reports success only after the final audit. Successful
`closed-valid` is terminal for that capsule; a confirming status call is unnecessary.
Task Board command-owned cells are projected by close; finish human-owned prose
before closing. `task status` itself is read-only, and `ok:true` means a report was
generated, not that the work passed validation.

A separate reviewer can inspect and execute an exact plan when needed:

```bash
hadara task close --task T-XXXX --dry-run --json
hadara task close --task T-XXXX --execute --plan-hash sha256:... --json
```

The full command semantics live in `docs/TASK_WORKFLOW_COMMANDS.md`.
See [that contract](docs/TASK_WORKFLOW_COMMANDS.md) for diagnostics, vocabulary,
evidence resolution, and recovery. New capsules use TASK.md, HANDOFF.md,
EVIDENCE.md, and evidence.jsonl; legacy sidecars are compatibility inputs.

## Current product and accepted storage direction

| Surface | Responsibility |
|---|---|
| CLI and shared services | Task workflow, guarded writes, evidence, and bounded context |
| Terminal TUI | Read-only observation of the same services |
| MCP | Read tools by default; evidence attach is separately enabled, approval-recorded, and audited |
| Document registry | Static routing, ownership, and current/reference/history classification |
| Repo-local tools | Maintainer release, package, and debt workflows |

The running 0.5 implementation is file-backed. Task Board, capsule Markdown,
append-only JSONL evidence, and task-local handoff remain its operational sources.
EVIDENCE.md is a human view of the canonical evidence index.

[D-0018](docs/DECISIONS.md) accepts **one project-owned SQLite store with Markdown
rendered on demand**. Static configuration, code, policy, and human design docs
remain in Git. S1 supplies the typed storage boundary; S2 adds explicit staged
SQLite import and read-only inspection. S3 adds explicit development-store
creation, typed updates, evidence, validation execution, handoff, and transactional
close without a physical capsule folder. S4 connects explicitly selected CLI,
MCP, and TUI reads to one consistent snapshot, renders TASK/HANDOFF/EVIDENCE/Board
on demand, and adds revision-guarded edit drafts. S5 adds consistent private
backup, restore into a new generation, bounded capsule bundles, compatible-history
import, explicit worktree attachment and fixed-input CI proof verification.
Optional recovery policies create daily previous-state and post-close snapshots.
Use `hadara help command store.create`, `hadara help command store.backup`, and
the [development-store contract](docs/CLI_JSON_CONTRACT.md) for these experimental
surfaces. The normal task lifecycle still uses the file backend. New stores use
schema 3; existing schema-2 stores stay readable/writable and upgrade only through
verified restore into a new location. S6 owns default cutover and old-writer
operational transition. See the [design](docs/design/DB_CAPSULE_STORE.md)
and [S0–S7 execution plan](docs/DEVELOPMENT_SLICES.md).

The browser dashboard was removed. A full autonomous controller, default real
provider runtime, cloud queue, and broad MCP mutation remain outside this program.
Public evidence keeps the existing text, secret-scanning, and privacy boundaries.

## Find the right interface

```bash
hadara help lifecycle
hadara help command task.close
hadara commands --json
hadara docs required-reading --json
```

Use the [documentation index](docs/README.md) for conditional contracts. Historical
records are not session-start reading. [Hermes/MCP](HERMES.md) and
[release tooling](docs/RELEASE_READINESS.md) have their own guides.

## Develop from source

This repository is both the CLI source and the protocol workspace used to develop
it. Follow [AGENTS.md](AGENTS.md), [the workflow](docs/HADARA_WORKFLOW.md), and the
[repository layout](docs/development/REPOSITORY_LAYOUT.md).

```bash
npm ci
npm run build
node dist/cli/main.js task status --json
npm run check
```

The documentation website is an independent app under [apps/docs](apps/docs/README.md):

```bash
npm --prefix apps/docs ci
npm --prefix apps/docs test
npm --prefix apps/docs run build
```

Source code belongs in src/, maintainer services in tools/, application code in
apps/, and human contracts in docs/. Existing tasks/ evidence remains in place
until the verified storage migration. Archived plans are indexed under
[docs/archive](docs/archive/README.md).

## License

[MIT](LICENSE).
