import type { OperationalStoreSelection } from '../services/operational-read-model';
import { CliArgsError, getRequiredStringOption } from './args';

/** Explicit selection never degrades into the legacy transport profile. */
export function getDevelopmentStoreSelection(args: string[]): OperationalStoreSelection | undefined {
  if (!args.some((arg) => arg === '--db' || arg === '--project-id' || arg.startsWith('--db=') || arg.startsWith('--project-id='))) return undefined;
  return { dbPath: getRequiredStringOption(args, '--db'), projectId: getRequiredStringOption(args, '--project-id') };
}

export function assertDevelopmentTransportOptions(args: string[], start: number, flags: string[], options: string[]): void {
  const seen = new Set<string>();
  for (let index = start; index < args.length; index += 1) {
    const token = args[index];
    if (!flags.includes(token) && !options.includes(token)) {
      throw new CliArgsError('CLI_UNKNOWN_OPTION', 'The selected development-store transport accepts only its documented named options.');
    }
    if (seen.has(token)) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', `Option ${token} may be specified only once.`);
    seen.add(token);
    if (options.includes(token)) { getRequiredStringOption(args, token); index += 1; }
  }
}
