import { assertKnownOptions, CliArgsError, getFlag, getIntegerOption, getRequiredStringOption, getStringOption, optionsBeforeSeparator } from './args';
import type { StoreCommandInput } from './store';
import { exportOperationalBundleReport, importOperationalBundleReport, inspectOperationalBundleReport, verifyOperationalBundleReport } from '../services/operational-exchange';
import { createOperationalBackupReport, inspectOperationalBackupReport, restoreOperationalBackupReport } from '../services/operational-recovery';
import { operationalRecoveryPolicyReport } from '../services/operational-recovery-policy';
import { attachOperationalWorkspaceReport, detachOperationalWorkspaceReport, inspectOperationalWorkspaceReport } from '../services/operational-workspace';

const OPTIONS: Record<string, string[]> = {
  backup: ['--db', '--project-id', '--output'],
  'backup-inspect': ['--backup', '--project-id'],
  restore: ['--backup', '--project-id', '--db', '--actor-id', '--workspace-id'],
  bundle: ['--db', '--project-id', '--task', '--output'],
  'bundle-inspect': ['--bundle', '--project-id', '--bundle-digest'],
  import: ['--db', '--request-file'],
  'verify-bundle': ['--bundle', '--project-id', '--task', '--revision', '--bundle-digest', '--source-hash', '--head-commit'],
  attach: ['--primary-root', '--db', '--project-id', '--attachment-digest'],
  attachment: [],
  detach: ['--attachment-digest'],
  'recovery-policy': ['--db', '--project-id', '--request-file']
};

/** Explicit development-only recovery and transfer; no default backend routing. */
export function handleStoreTransferCommand(input: StoreCommandInput): boolean {
  const sub = input.args[1];
  if (!Object.hasOwn(OPTIONS, sub)) return false;
  const args = optionsBeforeSeparator(input.args);
  if (args.length !== input.args.length) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', 'Recovery and transfer commands do not accept a child command.');
  const options = ['--project', ...OPTIONS[sub]];
  const flags = ['--json', ...(['backup', 'bundle'].includes(sub) ? ['--include-private'] : [])];
  assertKnownOptions(args, { options, flags });
  const seen = new Set<string>();
  const tasks: string[] = [];
  for (let index = 2; index < args.length; index++) {
    const token = args[index];
    if (!options.includes(token) && !flags.includes(token)) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', 'Recovery and transfer commands accept only named options.');
    if (seen.has(token) && !(sub === 'bundle' && token === '--task')) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', `Option ${token} may be specified only once.`);
    seen.add(token);
    if (options.includes(token)) {
      const value = args[index + 1];
      if (!value || value.startsWith('--')) throw new CliArgsError('CLI_OPTION_REQUIRED', `Option ${token} requires a value.`);
      if (sub === 'bundle' && token === '--task') tasks.push(value);
      index++;
    }
  }
  const required = (option: string) => getRequiredStringOption(args, option);
  let report: { ok: boolean };
  switch (sub) {
    case 'backup': report = createOperationalBackupReport(input.projectRoot, { dbPath: required('--db'), projectId: required('--project-id'), output: required('--output'), includePrivate: getFlag(args, '--include-private') }); break;
    case 'backup-inspect': report = inspectOperationalBackupReport(input.projectRoot, { backup: required('--backup'), projectId: required('--project-id') }); break;
    case 'restore': report = restoreOperationalBackupReport(input.projectRoot, { backup: required('--backup'), projectId: required('--project-id'), dbPath: required('--db'), actorId: required('--actor-id'), workspaceId: required('--workspace-id') }); break;
    case 'bundle':
      required('--task');
      report = exportOperationalBundleReport(input.projectRoot, { dbPath: required('--db'), projectId: required('--project-id'), taskIds: tasks, output: required('--output'), includePrivate: getFlag(args, '--include-private') }); break;
    case 'bundle-inspect': report = inspectOperationalBundleReport(input.projectRoot, { bundlePath: required('--bundle'), projectId: required('--project-id'), expectedBundleDigest: getStringOption(args, '--bundle-digest') }); break;
    case 'import': report = importOperationalBundleReport(input.projectRoot, { dbPath: required('--db'), requestFile: required('--request-file') }); break;
    case 'verify-bundle':
      required('--revision');
      report = verifyOperationalBundleReport(input.projectRoot, { bundlePath: required('--bundle'), projectId: required('--project-id'), taskId: required('--task'),
        expectedRevision: getIntegerOption(args, '--revision', { min: 1, max: Number.MAX_SAFE_INTEGER })!, expectedBundleDigest: required('--bundle-digest'),
        expectedSourceManifestHash: required('--source-hash'), expectedHeadCommit: getStringOption(args, '--head-commit') }); break;
    case 'attach': report = attachOperationalWorkspaceReport(input.projectRoot, { primaryRoot: required('--primary-root'), dbPath: required('--db'), projectId: required('--project-id'), expectedAttachmentDigest: getStringOption(args, '--attachment-digest') }); break;
    case 'attachment': report = inspectOperationalWorkspaceReport(input.projectRoot); break;
    case 'detach': report = detachOperationalWorkspaceReport(input.projectRoot, { expectedAttachmentDigest: required('--attachment-digest') }); break;
    case 'recovery-policy': report = operationalRecoveryPolicyReport(input.projectRoot, { dbPath: required('--db'), projectId: required('--project-id'), requestFile: getStringOption(args, '--request-file') }); break;
    default: return false;
  }
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
  return true;
}
