import { assertKnownOptions, CliArgsError, getFlag, getIntegerOption, getRequiredStringOption, getStringOption, optionsBeforeSeparator } from './args';
import { renderCommandHelp } from './help';
import { executeLegacyImport, planLegacyImport } from '../storage/legacy-import';
import { createStoreInspectReport } from '../services/store-inspect';
import { handleDevelopmentStoreCommand } from './store-development';
import { handleStoreDocumentCommand } from './store-documents';
import { handleStoreTransferCommand } from './store-transfer';
import { handleStoreCutoverCommand } from './store-cutover';

export interface StoreCommandInput {
  args: string[];
  projectRoot: string;
  jsonOutput: boolean;
}

/** Staging is an explicit advanced surface; ordinary task commands stay file-backed. */
export function handleStoreCommand(input: StoreCommandInput): boolean {
  const sub = input.args[1];
  if (getFlag(optionsBeforeSeparator(input.args), '--help') || getFlag(optionsBeforeSeparator(input.args), '-h')) {
    console.log(renderCommandHelp(sub ? `store.${sub}` : 'store.import-legacy'));
    return true;
  }
  if (['create', 'write', 'read', 'validate'].includes(sub)) {
    return handleDevelopmentStoreCommand(input);
  }
  if (handleStoreCutoverCommand(input)) return true;
  if (handleStoreDocumentCommand(input)) return true;
  if (handleStoreTransferCommand(input)) return true;
  if (sub !== 'import-legacy' && sub !== 'inspect') return false;
  const flags = sub === 'import-legacy' ? ['--json', '--dry-run', '--execute'] : ['--json'];
  const options = sub === 'import-legacy'
    ? ['--project', '--project-id', '--db', '--plan-hash']
    : ['--project', '--project-id', '--db', '--task', '--limit'];
  validateOptions(input.args, flags, options);
  const dbPath = getRequiredStringOption(input.args, '--db');
  if (sub === 'inspect') {
    printReport(createStoreInspectReport(input.projectRoot, {
      dbPath,
      projectId: getStringOption(input.args, '--project-id'),
      taskId: getStringOption(input.args, '--task'),
      limit: getIntegerOption(input.args, '--limit', { min: 1, max: 100, fallback: 20 })
    }), input.jsonOutput);
    return true;
  }
  const projectId = getRequiredStringOption(input.args, '--project-id');
  const execute = getFlag(input.args, '--execute');
  if (execute && getFlag(input.args, '--dry-run')) {
    throw new CliArgsError('CLI_OPTION_INVALID_VALUE', '--execute and --dry-run cannot be combined.');
  }
  if (!execute && getStringOption(input.args, '--plan-hash') !== undefined) {
    throw new CliArgsError('CLI_OPTION_INVALID_VALUE', '--plan-hash requires --execute.');
  }
  const report = execute
    ? executeLegacyImport(input.projectRoot, { projectId, dbPath, planHash: getRequiredStringOption(input.args, '--plan-hash') })
    : planLegacyImport(input.projectRoot, { projectId, dbPath });
  printReport(report, input.jsonOutput);
  return true;
}

function validateOptions(args: string[], flags: string[], options: string[]): void {
  assertKnownOptions(args, { flags, options });
  const seen = new Set<string>();
  for (let index = 2; index < args.length; index += 1) {
    const token = args[index];
    if (!flags.includes(token) && !options.includes(token)) {
      throw new CliArgsError('CLI_OPTION_INVALID_VALUE', 'Store commands accept only named options.');
    }
    if (seen.has(token)) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', `Option ${token} may be specified only once.`);
    seen.add(token);
    if (options.includes(token)) {
      getRequiredStringOption(args, token);
      index += 1;
    }
  }
}

function printReport(report: { ok: boolean; command: string; issues: Array<{ code: string; message: string }> }, jsonOutput: boolean): void {
  if (jsonOutput) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(`[HADARA] ${report.command}: ok=${report.ok}`);
    console.log(JSON.stringify(report, null, 2));
  }
  if (!report.ok) process.exitCode = 1;
}
