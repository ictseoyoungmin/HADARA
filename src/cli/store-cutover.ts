import { assertKnownOptions, CliArgsError, getFlag, getRequiredStringOption, getStringOption } from './args';
import { cleanupLegacyTracking, executeProjectStoreCutover, inspectProjectStoreAuthority, planProjectStoreCutover,
  recoverProjectStore, rollbackProjectStore } from '../services/project-store-cutover';
import type { StoreCommandInput } from './store';

export function handleStoreCutoverCommand(input: StoreCommandInput): boolean {
  const sub = input.args[1];
  if (!['migrate', 'authority', 'recover', 'rollback', 'cleanup-legacy'].includes(sub)) return false;
  const flags = sub === 'authority' ? ['--json'] : ['--json', '--dry-run', '--execute', ...(sub === 'cleanup-legacy' ? [] : ['--known-writers-stopped'])];
  const options = ['--project', ...(sub === 'migrate' ? ['--project-id'] : []),
    ...(sub === 'authority' ? [] : ['--plan-hash']), ...(['migrate', 'recover', 'rollback'].includes(sub) ? ['--lock-digest', '--gate-lock-digest'] : []),
    ...(sub === 'recover' ? ['--backup'] : []), ...(sub === 'rollback' ? ['--recovery-point'] : [])];
  assertKnownOptions(input.args, { flags, options });
  const seen = new Set<string>();
  for (let index = 2; index < input.args.length; index++) {
    const token = input.args[index];
    if (!flags.includes(token) && !options.includes(token)) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', 'Storage transition commands accept only named options.');
    if (seen.has(token)) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', `Option ${token} may appear only once.`);
    seen.add(token); if (options.includes(token)) { getRequiredStringOption(input.args, token); index++; }
  }
  const execute = getFlag(input.args, '--execute');
  if (execute && getFlag(input.args, '--dry-run')) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', '--execute and --dry-run cannot be combined.');
  if (!execute && (getStringOption(input.args, '--plan-hash') || getStringOption(input.args, '--lock-digest') || getStringOption(input.args, '--gate-lock-digest') || getFlag(input.args, '--known-writers-stopped'))) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', 'Plan/lock hashes and stopped-writer acknowledgement are execute-only options.');
  const planHash = execute ? getRequiredStringOption(input.args, '--plan-hash') : undefined;
  const common = { execute, planHash, knownWritersStopped: getFlag(input.args, '--known-writers-stopped'), lockDigest: getStringOption(input.args, '--lock-digest'), gateLockDigest: getStringOption(input.args, '--gate-lock-digest') };
  const report = sub === 'authority' ? inspectProjectStoreAuthority(input.projectRoot)
    : sub === 'migrate' ? execute
      ? executeProjectStoreCutover(input.projectRoot, { ...common, planHash: planHash!, projectId: getStringOption(input.args, '--project-id') })
      : planProjectStoreCutover(input.projectRoot, { projectId: getStringOption(input.args, '--project-id') })
    : sub === 'recover' ? recoverProjectStore(input.projectRoot, { ...common, backup: getStringOption(input.args, '--backup') })
    : sub === 'rollback' ? rollbackProjectStore(input.projectRoot, { ...common, recoveryPoint: getStringOption(input.args, '--recovery-point') })
    : cleanupLegacyTracking(input.projectRoot, { execute, planHash });
  if (input.jsonOutput) console.log(JSON.stringify(report, null, 2));
  else { console.log(`[HADARA] ${report.command}: ${report.ok ? 'ok' : 'blocked'}`); console.log(JSON.stringify(report, null, 2)); }
  if (!report.ok) process.exitCode = 1;
  return true;
}
