import { startMcpStdioServer } from '../mcp/server';
import { CliArgsError, getFlag } from './args';
import { assertDevelopmentTransportOptions, getTransportStoreSelection } from './development-store-selection';
import { resolveSelectedOperationalStore } from '../services/operational-store-selection';

export interface McpCommandInput {
  args: string[];
  projectRoot: string;
}

export function handleMcpCommand(input: McpCommandInput): boolean {
  const sub = input.args[1];
  if (sub !== 'serve') return false;

  const developmentStore = getTransportStoreSelection(input.projectRoot, input.args);
  if (developmentStore) {
    assertDevelopmentTransportOptions(input.args, 2, ['--json', '--enable-evidence-attach'], ['--project', '--db', '--project-id']);
    if (getFlag(input.args, '--enable-evidence-attach')) {
      throw new CliArgsError('CLI_OPTION_INVALID_VALUE', 'Development-store MCP is read-only and cannot enable evidence attach.');
    }
    resolveSelectedOperationalStore(input.projectRoot, developmentStore.dbPath,
      { expectedProjectId: developmentStore.projectId, readOnly: true });
  }

  startMcpStdioServer({
    projectRoot: input.projectRoot,
    enableEvidenceAttach: getFlag(input.args, '--enable-evidence-attach'),
    developmentStore
  });
  return true;
}
