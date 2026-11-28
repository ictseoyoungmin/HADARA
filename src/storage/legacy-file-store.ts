import { assertLegacyProjectAuthority } from '../services/project-store-authority';
import { appendEvidenceWithResult } from '../evidence/evidence';
import { createTaskCapsule } from '../task/task-capsule';
import { createTaskCloseTransactionReport } from '../task/close/execute';
import { createLegacyFileReader } from './legacy-file-reader';
import { CapsuleStoreCapabilityError, type CapsuleStore, type LegacyCapsuleCommand } from './capsule-store';

/** Delegation keeps locking, validation, privacy, and close policy with their owners. */
export function createLegacyFileStore(projectRoot: string): CapsuleStore {
  const reader = createLegacyFileReader(projectRoot);
  const mutate = ((command: LegacyCapsuleCommand) => {
    assertLegacyProjectAuthority(projectRoot);
    switch (command.kind) {
      case 'legacy.create':
        return createTaskCapsule(projectRoot, command.title, command.options);
      case 'legacy.evidence.append':
        return appendEvidenceWithResult(projectRoot, command.record);
      case 'legacy.close':
        return createTaskCloseTransactionReport(projectRoot, command.taskId, command.options);
      default:
        throw new CapsuleStoreCapabilityError(String((command as { kind?: unknown }).kind ?? 'unknown mutation'));
    }
  }) as CapsuleStore['mutate'];
  return { capabilities: reader.capabilities, readSnapshot: reader.readSnapshot.bind(reader), mutate };
}
