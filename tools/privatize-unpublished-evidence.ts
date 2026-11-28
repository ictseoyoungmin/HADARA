#!/usr/bin/env node
import path from 'node:path';
import { planUnpublishedEvidencePrivacy, privatizeUnpublishedEvidence, UnpublishedEvidencePrivacyError } from '../src/evidence/unpublished-privacy';

/** Repo-local maintainer entry. Deliberately absent from the shipped CLI registry. */
try {
  const args = process.argv.slice(2);
  const values = new Map<string, string>();
  let execute = false;
  for (let index = 0; index < args.length; index++) {
    const name = args[index];
    if (name === '--execute' && !execute) { execute = true; continue; }
    if (!['--project', '--task', '--evidence', '--plan-hash'].includes(name) || values.has(name) || !args[index + 1] || args[index + 1].startsWith('--')) {
      throw new UnpublishedEvidencePrivacyError('PRIVACY_INPUT_INVALID', 'Use --project, --task, --evidence and an optional reviewed --plan-hash; only --execute performs the correction.');
    }
    values.set(name, args[++index]);
  }
  if (!values.has('--project') || !values.has('--task') || !values.has('--evidence')) {
    throw new UnpublishedEvidencePrivacyError('PRIVACY_INPUT_INVALID', 'An explicit project, task and evidence identity are required.');
  }
  const input = { taskId: values.get('--task')!, evidenceId: values.get('--evidence')!, planHash: values.get('--plan-hash') };
  const root = path.resolve(values.get('--project')!);
  const report = execute ? privatizeUnpublishedEvidence(root, input) : planUnpublishedEvidencePrivacy(root, input);
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} catch (error) {
  process.stdout.write(JSON.stringify({ schemaVersion: 'hadara.unpublishedEvidencePrivacy.v1', ok: false,
    issues: [{ code: error instanceof UnpublishedEvidencePrivacyError ? error.code : 'PRIVACY_CORRECTION_FAILED',
      message: error instanceof UnpublishedEvidencePrivacyError ? error.message : 'The unpublished correction could not finish. Preserve its private recovery journal and inspect locally before retrying.' }] }, null, 2) + '\n');
  process.exitCode = 1;
}
