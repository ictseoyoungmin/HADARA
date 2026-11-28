# HERMES

HADARA provides context export and an implemented stdio MCP bridge for external agents, including Hermes-style integrations. The repository compatibility fixture verifies the HADARA side of that read-only flow; HADARA does not start or control an external agent runtime.

## Context Files

Run these commands from the governed project directory:

```bash
hadara hermes detect --json
hadara hermes export-context --json
```

`hermes detect` reports known agent context files. `hermes export-context` writes the generated `.hadara/context/HADARA_CONTEXT.md`; it is a context snapshot, and current task intent remains in the Task Board and selected Task Capsule. Start task work with `hadara task status --json` and follow the returned reads and actions.

## MCP Connection

Use the installed executable as the client's stdio command with arguments `mcp`, `serve`, and the project directory as its working directory:

```bash
hadara mcp serve
```

The default process exposes eight read-only tools: `hadara.task.list`, `hadara.task.read`, `hadara.policy.evaluate`, `hadara.evidence.list`, `hadara.context.export`, `hadara.tools.list`, `hadara.active.run.read`, and `hadara.active.run.resume`. MCP context export returns an in-memory payload and does not write the generated context file. Active-run resume returns guidance; it does not resume an agent process.

Only an explicit `hadara mcp serve --enable-evidence-attach` startup registers the additional `hadara.evidence.attach` write tool. Each attachment requires approval metadata and uses HADARA's evidence and private audit rules. Neither server mode exposes task creation/close, broad file writes, shell execution, provider calls, or release execution.

The MCP protocol method `tools/list` is the callable list for the current process. `hadara.tools.list` also describes opt-in and unavailable capabilities; those descriptions do not grant permission or enable tools. Each tool result contains a JSON text report whose `schemaVersion`, `ok`, and `issues` must be inspected.

See [MCP Bridge Contract](docs/MCP_BRIDGE_CONTRACT.md), [Evidence Attach Contract](docs/MCP_EVIDENCE_ATTACH_CONTRACT.md), and [Task Workflow Commands](docs/TASK_WORKFLOW_COMMANDS.md) for the implemented boundaries. The client-specific configuration in `examples/hermes-config-snippet.yaml` is an illustrative template and must be adapted to the external client's configuration format.
