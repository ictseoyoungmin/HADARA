import { CliArgsError, getFlag, getIntegerOption, getStringOption } from './args';
import { assertDevelopmentTransportOptions, getTransportStoreSelection } from './development-store-selection';
import { createTuiReadModel } from '../tui/read-model';
import { renderTuiSnapshot } from '../tui/snapshot';
import { createTuiTerminalSession, TuiTerminalInput, TuiTerminalOutput } from '../tui/terminal';
import { normalizeTuiThemeName } from '../tui/theme';
import { loadOperationalTuiModel, OperationalTuiSession, renderOperationalTuiSnapshot, type OperationalTuiView } from '../tui/operational';

export interface TuiCommandInput {
  args: string[];
  projectRoot: string;
  jsonOutput: boolean;
  input?: TuiTerminalInput;
  output?: TuiTerminalOutput;
}

export function handleTuiCommand(input: TuiCommandInput): boolean {
  if (input.args[0] !== 'tui') return false;
  const sub = input.args[1];
  if (sub && sub !== '--snapshot' && sub !== '--compact' && sub !== '--json' && sub !== '--cache' && sub !== '--no-cache' && !sub.startsWith('--')) return false;

  const developmentStore = getTransportStoreSelection(input.projectRoot, input.args);
  if (developmentStore) {
    assertDevelopmentTransportOptions(input.args, 1,
      ['--snapshot', '--compact', '--json', '--cache', '--no-cache', '--color', '--no-color'],
      ['--project', '--db', '--project-id', '--task', '--view', '--width', '--height', '--theme']);
    if (getFlag(input.args, '--cache') && !getFlag(input.args, '--no-cache')) {
      throw new CliArgsError('CLI_OPTION_INVALID_VALUE', 'SQLite TUI reads coherent live snapshots and does not use the legacy file cache.');
    }
  }

  const widthPolicy = getFlag(input.args, '--compact') ? 'compact' : undefined;
  const width = getIntegerOption(input.args, '--width', { min: 20, max: 300 });
  const height = getIntegerOption(input.args, '--height', { min: 10, max: 120 });
  const cacheEnabled = getFlag(input.args, '--cache') && !getFlag(input.args, '--no-cache');
  const theme = getFlag(input.args, '--no-color') ? 'none' : normalizeTuiThemeName(getStringOption(input.args, '--theme'), 'hadara');
  const output = input.output ?? (process.stdout as TuiTerminalOutput);
  const terminalInput = input.input ?? (process.stdin as TuiTerminalInput);

  if (developmentStore) {
    const taskId = getStringOption(input.args, '--task');
    const view = getStringOption(input.args, '--view', taskId ? 'TASK' : 'BOARD') as OperationalTuiView;
    if (!['TASK', 'HANDOFF', 'EVIDENCE', 'BOARD'].includes(view)) {
      throw new CliArgsError('CLI_OPTION_INVALID_VALUE', '--view must be TASK, HANDOFF, EVIDENCE, or BOARD.');
    }
    if (getFlag(input.args, '--snapshot')) {
      const snapshot = renderOperationalTuiSnapshot(loadOperationalTuiModel(input.projectRoot, developmentStore, taskId),
        { width, height, view, theme: getFlag(input.args, '--color') ? theme : 'none' });
      output.write(input.jsonOutput ? JSON.stringify(snapshot, null, 2) + '\n' : snapshot.text);
      if (!snapshot.ok) process.exitCode = 1;
      return true;
    }
    if (!terminalInput.isTTY) {
      const issue = createTuiCliError('TUI_REQUIRES_TTY', developmentStore.dbPath === '@project'
        ? 'TUI requires an interactive terminal. Use hadara tui --snapshot for the active project store.'
        : 'TUI requires an interactive terminal. Use the same --db and --project-id with --snapshot.');
      output.write(input.jsonOutput ? JSON.stringify(issue, null, 2) + '\n' : '[HADARA] ' + issue.issues[0].message + '\n');
      process.exitCode = 1;
      return true;
    }
    let cleanup = (): void => undefined;
    const session = new OperationalTuiSession({ projectRoot: input.projectRoot, selection: developmentStore, taskId,
      input: terminalInput, output, width, height, view, theme, onStop: () => cleanup() });
    cleanup = (): void => { process.off('SIGINT', cleanup); process.off('exit', cleanup); session.stop(); };
    process.once('SIGINT', cleanup); process.once('exit', cleanup);
    session.start();
    return true;
  }

  if (getFlag(input.args, '--snapshot')) {
    const snapshot = renderTuiSnapshot(createTuiReadModel(input.projectRoot, { profile: 'fast' }), {
      width,
      height,
      widthPolicy,
      theme: getFlag(input.args, '--color') ? theme : 'none'
    });
    if (input.jsonOutput) {
      output.write(`${JSON.stringify({ schemaVersion: 'hadara.tui.snapshot.cli.v1', command: 'tui.snapshot', ok: true, text: snapshot.text }, null, 2)}\n`);
    } else {
      output.write(snapshot.text);
    }
    return true;
  }

  if (!terminalInput.isTTY) {
    if (input.jsonOutput) {
      output.write(`${JSON.stringify(createTuiCliError('TUI_REQUIRES_TTY', 'TUI requires an interactive terminal. Use hadara tui --snapshot.'), null, 2)}\n`);
    } else {
      output.write('[HADARA] TUI requires an interactive terminal. Use hadara tui --snapshot for a read-only smoke render.\n');
    }
    process.exitCode = 1;
    return true;
  }

  let cleanup = (): void => undefined;
  const session = createTuiTerminalSession({
    projectRoot: input.projectRoot,
    input: terminalInput,
    output,
    width,
    height,
    widthPolicy,
    theme,
    cache: { enabled: cacheEnabled },
    asyncLoading: input.input ? false : true,
    onStop: () => cleanup()
  });
  cleanup = (): void => {
    process.off('SIGINT', cleanup);
    process.off('exit', cleanup);
    session.stop();
  };
  process.once('SIGINT', cleanup);
  process.once('exit', cleanup);
  session.start();
  return true;
}

function createTuiCliError(code: string, message: string): {
  schemaVersion: 'hadara.tui.cli.error.v1';
  command: 'tui';
  ok: false;
  issues: Array<{ severity: 'error'; code: string; message: string }>;
} {
  return {
    schemaVersion: 'hadara.tui.cli.error.v1',
    command: 'tui',
    ok: false,
    issues: [{ severity: 'error', code, message }]
  };
}
