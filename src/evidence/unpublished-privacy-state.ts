import fs from 'node:fs';
import path from 'node:path';

/** A pending unpublished correction is durable state, never disposable cache. */
export function unpublishedPrivacyPendingPath(taskId: string): string {
  if (!/^T-\d{4}$/.test(taskId)) throw new Error('A canonical task alias is required.');
  return `.hadara/local/evidence-privacy/pending/${taskId}.json`;
}

export class UnpublishedPrivacyPendingError extends Error {
  readonly code = 'UNPUBLISHED_EVIDENCE_PRIVACY_PENDING';
  constructor() {
    super('An unpublished evidence privacy correction requires explicit recovery before evidence writes or task close. Preserve its private recovery journal.');
    this.name = 'UnpublishedPrivacyPendingError';
  }
}

export function assertNoPendingUnpublishedPrivacy(projectRoot: string, taskId: string): void {
  try { fs.lstatSync(path.join(projectRoot, unpublishedPrivacyPendingPath(taskId))); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw new UnpublishedPrivacyPendingError(); }
  throw new UnpublishedPrivacyPendingError();
}
