import { assertKnownOptions, CliArgsError, getIntegerOption, getRequiredStringOption, getStringOption, optionsBeforeSeparator } from './args';
import type { StoreCommandInput } from './store';
import { applyOperationalEditReport, exportOperationalStoreReport, prepareOperationalEditReport, renderOperationalStoreReport } from '../services/operational-documents';
import { OPERATIONAL_DOCUMENT_VIEWS, type OperationalDocumentView } from '../services/operational-render';

export function handleStoreDocumentCommand(input: StoreCommandInput): boolean {
  const sub = input.args[1];
  if (!['render', 'export', 'edit', 'apply-edit'].includes(sub)) return false;
  const args = optionsBeforeSeparator(input.args);
  if (args.length !== input.args.length) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', 'Document commands do not accept a child command.');
  const options = ['--project', '--db', ...(sub === 'apply-edit' ? ['--request-file'] : ['--project-id', '--task']),
    ...(sub === 'render' || sub === 'export' ? ['--view', '--limit'] : []), ...(sub === 'export' || sub === 'edit' ? ['--output'] : [])];
  assertKnownOptions(args, { flags: ['--json'], options });
  const seen = new Set<string>();
  for (let index = 2; index < args.length; index += 1) {
    const token = args[index];
    if (token !== '--json' && !options.includes(token)) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', 'Document commands accept only named options.');
    if (seen.has(token)) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', `Option ${token} may be specified only once.`);
    seen.add(token);
    if (options.includes(token)) { getRequiredStringOption(args, token); index += 1; }
  }
  const dbPath = getRequiredStringOption(args, '--db');
  let report;
  if (sub === 'apply-edit') {
    report = applyOperationalEditReport(input.projectRoot, { dbPath, requestFile: getRequiredStringOption(args, '--request-file') });
  } else {
    const projectId = getRequiredStringOption(args, '--project-id');
    if (sub === 'edit') {
      report = prepareOperationalEditReport(input.projectRoot, { dbPath, projectId,
        taskId: getRequiredStringOption(args, '--task'), output: getRequiredStringOption(args, '--output') });
    } else {
      const view = getRequiredStringOption(args, '--view') as OperationalDocumentView;
      if (!OPERATIONAL_DOCUMENT_VIEWS.includes(view)) throw new CliArgsError('CLI_OPTION_INVALID_VALUE', '--view must be TASK, HANDOFF, EVIDENCE, or BOARD.');
      const selection = { dbPath, projectId, taskId: getStringOption(args, '--task'), view,
        limit: getIntegerOption(args, '--limit', { min: 1, max: 100, fallback: 20 }) };
      report = sub === 'export'
        ? exportOperationalStoreReport(input.projectRoot, { ...selection, output: getRequiredStringOption(args, '--output') })
        : renderOperationalStoreReport(input.projectRoot, selection);
    }
  }
  if (sub === 'render' && !input.jsonOutput && report.ok && report.document) process.stdout.write(report.document.content);
  else console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
  return true;
}
