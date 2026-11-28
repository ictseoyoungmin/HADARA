import { canonicalOperationalJson, operationalDigest } from './operational-domain';
import { OperationalStoreError } from './sqlite-operational-runtime';
import type { OperationalStoreIdentity } from './sqlite-operational-types';
import { identityText } from './sqlite-operational-validation';

export interface OperationalImportReceipt {
  schemaVersion: 'hadara.store.import.operation.v1';
  importId: string;
  requestKey: string;
  requestDigest: string;
  projectId: string;
  storeId: string;
  destinationGeneration: string;
  originGeneration: string;
  bundleDigest: string;
  sourceLogicalDigest: string;
  importedAt: string;
  tasks: Array<{ taskId: string; alias: string; revision: number; revisionDigest: string; evidenceFrontier: number }>;
  addedRows: number;
  advancedTasks: number;
}

/** Requests can be retried in their generation; restored history is only provenance. */
export function operationalImportRequestKey(generation: string, requestKey: string): string {
  return operationalDigest({ generation, requestKey });
}

export function assertOperationalImportReceipt(value: unknown): asserts value is OperationalImportReceipt {
  const hash = (item: unknown) => typeof item === 'string' && /^sha256:[a-f0-9]{64}$/.test(item);
  const natural = (item: unknown) => Number.isSafeInteger(item) && Number(item) >= 0;
  const obj = (item: unknown): item is Record<string, unknown> => item !== null && typeof item === 'object' && !Array.isArray(item);
  const fields = ['schemaVersion', 'importId', 'requestKey', 'requestDigest', 'projectId', 'storeId', 'destinationGeneration', 'originGeneration', 'bundleDigest', 'sourceLogicalDigest', 'importedAt', 'tasks', 'addedRows', 'advancedTasks'];
  if (!obj(value) || Object.keys(value).length !== fields.length || fields.some((key) => !Object.hasOwn(value, key))
    || value.schemaVersion !== 'hadara.store.import.operation.v1'
    || !['importId', 'requestKey', 'projectId', 'storeId', 'destinationGeneration', 'originGeneration'].every((key) => identityText(value[key]))
    || !['requestDigest', 'bundleDigest', 'sourceLogicalDigest'].every((key) => hash(value[key]))
    || typeof value.importedAt !== 'string' || value.importedAt.length > 64 || !Number.isFinite(Date.parse(value.importedAt))
    || !natural(value.addedRows) || !natural(value.advancedTasks) || !Array.isArray(value.tasks) || value.tasks.length < 1 || value.tasks.length > 1000
    || value.tasks.some((item) => !obj(item) || Object.keys(item).sort().join(',') !== 'alias,evidenceFrontier,revision,revisionDigest,taskId'
      || !identityText(item.taskId) || typeof item.alias !== 'string' || !/^T-\d{4}$/.test(item.alias)
      || !natural(item.revision) || item.revision === 0 || !hash(item.revisionDigest) || !natural(item.evidenceFrontier))
    || new Set(value.tasks.map((item) => item.taskId)).size !== value.tasks.length) {
    throw new OperationalStoreError('STORE_IMPORT_RECEIPT_INVALID', 'A destination import receipt has invalid fields, task scope or identity.');
  }
}

export function validateOperationalImportRow(row: Record<string, string | number | null>, identity: OperationalStoreIdentity): OperationalImportReceipt {
  let receipt: unknown;
  try { receipt = JSON.parse(String(row.receipt_json)); } catch { invalid(); }
  assertOperationalImportReceipt(receipt);
  if (canonicalOperationalJson(receipt) !== row.receipt_json || operationalDigest(receipt) !== row.receipt_digest
    || receipt.importId !== row.import_id || receipt.destinationGeneration !== row.destination_generation || receipt.bundleDigest !== row.bundle_digest
    || receipt.requestDigest !== row.request_digest || receipt.importedAt !== row.imported_at
    || receipt.projectId !== identity.projectId || receipt.storeId !== identity.storeId
    || operationalImportRequestKey(receipt.destinationGeneration, receipt.requestKey) !== row.request_key
    || !identityText(row.actor_id) || !identityText(row.workspace_id)) invalid();
  return receipt;
}

function invalid(): never { throw new OperationalStoreError('STORE_IMPORT_RECEIPT_INVALID', 'The destination import receipt differs from its recorded identity, scope or digest.'); }
