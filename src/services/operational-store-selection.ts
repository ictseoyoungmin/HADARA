import path from 'node:path';
import { OperationalDomainError } from '../storage/operational-domain';
import { openOperationalSqliteStore } from '../storage/sqlite-operational-store';
import type { OperationalCapsuleStore, OperationalOpenOptions } from '../storage/sqlite-operational-types';
import { assertOperationalProjectIdentity, resolveOperationalTarget } from './operational-store-input';
import { resolveAttachedOperationalTarget } from './operational-workspace';

export interface SelectedOperationalStore {
  dbPath: string;
  options: OperationalOpenOptions;
  /** Private owner coordinates for shared recovery policy, never a public report field. */
  ownerRoot: string;
  ownerDbPath: string;
}

/** Resolve only an explicit local selection or the explicit @attached selector. */
export function resolveSelectedOperationalStore(projectRoot: string, selector: string,
  options: OperationalOpenOptions & { workspaceId?: string }): SelectedOperationalStore {
  assertOperationalProjectIdentity(projectRoot, options.expectedProjectId);
  const { workspaceId, ...openOptions } = options;
  if (selector !== '@attached') return { dbPath: resolveOperationalTarget(projectRoot, selector), options: openOptions,
    ownerRoot: path.resolve(projectRoot), ownerDbPath: selector };
  const attached = resolveAttachedOperationalTarget(projectRoot, options.expectedProjectId);
  if (options.expectedStoreId !== undefined && options.expectedStoreId !== attached.expectedStoreId) {
    throw new OperationalDomainError('STORE_IDENTITY_MISMATCH', 'The mutation store identity differs from the explicit attachment.');
  }
  if (options.expectedGeneration !== undefined && options.expectedGeneration !== attached.expectedGeneration) {
    throw new OperationalDomainError('STORE_GENERATION_MISMATCH', 'The mutation generation differs from the explicit attachment.');
  }
  if (options.readOnly === false && workspaceId !== attached.workspaceId) {
    throw new OperationalDomainError('STORE_WORKSPACE_MISMATCH', 'An attached mutation must name the workspace identity returned by attachment inspection.');
  }
  return { dbPath: attached.absolutePath, options: { ...openOptions, expectedProjectId: attached.expectedProjectId,
    expectedStoreId: attached.expectedStoreId, expectedGeneration: attached.expectedGeneration },
    ownerRoot: attached.ownerRoot, ownerDbPath: attached.ownerDbPath };
}

export function openSelectedOperationalStore(projectRoot: string, selector: string,
  options: OperationalOpenOptions & { workspaceId?: string }): OperationalCapsuleStore {
  const selected = resolveSelectedOperationalStore(projectRoot, selector, options);
  return openOperationalSqliteStore(selected.dbPath, selected.options);
}
