import { assertKnownOptions, CliArgsError, getIntegerOption, getRequiredStringOption, getStringOption, optionsBeforeSeparator } from './args';
import type { StoreCommandInput } from './store';
import { createOperationalStoreReport, readOperationalStoreReport, writeOperationalStoreReport, validateOperationalStoreReport } from '../services/operational-store';

export function handleDevelopmentStoreCommand(input: StoreCommandInput): boolean {
  const sub = input.args[1];
  if (!['create', 'write', 'read', 'validate'].includes(sub)) return false;
  const args = optionsBeforeSeparator(input.args);
  if (args.length !== input.args.length && sub !== 'validate') {
    throw new CliArgsError('CLI_OPTION_INVALID_VALUE', 'Only store validate accepts a child command after --.');
  }
  const options = ['--project', '--db', ...(sub === 'create' || sub === 'read' ? ['--project-id'] : ['--request-file']),
    ...(sub === 'read' ? ['--task', '--limit'] : []), ...(sub === 'validate' ? ['--timeout-ms'] : [])];
  assertKnownOptions(args, { flags: ['--json'], options });
  const seen = new Set<string>();
  for (let index = 2; index < args.length; index += 1) {
    const token = args[index];
    if (token !== '--json' && !options.includes(token)) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', 'Store commands accept only named options.');
    if (seen.has(token)) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', `Option ${token} may be specified only once.`);
    seen.add(token);
    if (options.includes(token)) { getRequiredStringOption(args, token); index += 1; }
  }
  const dbPath = getRequiredStringOption(args, '--db');
  const report = sub === 'create'
    ? createOperationalStoreReport(input.projectRoot, { dbPath, projectId: getRequiredStringOption(args, '--project-id') })
    : sub === 'read'
      ? readOperationalStoreReport(input.projectRoot, { dbPath, projectId: getRequiredStringOption(args, '--project-id'), taskId: getStringOption(args, '--task'), limit: getIntegerOption(args, '--limit', { min: 1, max: 100, fallback: 20 }) })
      : sub === 'write'
        ? writeOperationalStoreReport(input.projectRoot, { dbPath, requestFile: getRequiredStringOption(args, '--request-file') })
        : validateOperationalStoreReport(input.projectRoot, {
          dbPath, requestFile: getRequiredStringOption(args, '--request-file'),
          argv: args.length < input.args.length ? input.args.slice(args.length + 1) : [],
          timeoutMs: getIntegerOption(args, '--timeout-ms', { min: 1, max: 3_600_000, fallback: 120_000 })
        });
  if (!input.jsonOutput) console.log(`[HADARA] ${report.command}: ok=${report.ok}`);
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = sub === 'validate' ? 6 : 1;
  return true;
}
