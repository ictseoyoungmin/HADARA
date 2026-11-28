import path from 'node:path';
import { isProjectStorePath, resolveProjectStoreAuthority } from './project-store-authority';
import { OperationalDomainError } from '../storage/operational-domain';
import { openOperationalSqliteStore } from '../storage/sqlite-operational-store';
import type { OperationalCapsuleStore, OperationalOpenOptions } from '../storage/sqlite-operational-types';
import { assertOperationalProjectIdentity, resolveOperationalTarget } from './operational-store-input';
import { resolveAttachedOperationalTarget } from './operational-workspace';
import { acquireProjectStoreGate } from './project-store-gate';

export interface SelectedOperationalStore {
  dbPath: string;
  options: OperationalOpenOptions;
  /** Private owner coordinates for shared recovery policy, never a public report field. */
  ownerRoot: string;
  ownerDbPath: string;
}

export function operationalStoreAuthority(selector: string | undefined): 'project' | 'development-only' {
  return selector === '@project' || isProjectStorePath(selector) ? 'project' : 'development-only';
}

/** Project paths require the same verified authority as @project; other selections stay explicit. */
export function resolveSelectedOperationalStore(projectRoot: string, selector: string,
  options: OperationalOpenOptions & { workspaceId?: string }): SelectedOperationalStore {
  assertOperationalProjectIdentity(projectRoot, options.expectedProjectId);
  const { workspaceId, ...openOptions } = options;
  if (operationalStoreAuthority(selector) === 'project') {
    const authority = resolveProjectStoreAuthority(projectRoot, { forWrite: options.readOnly === false });
    if (authority.backend !== 'sqlite') throw new OperationalDomainError('PROJECT_STORE_NOT_ACTIVE', 'This project has no active SQLite authority. Explicit cutover is required.');
    if (selector !== '@project' && (path.resolve(authority.ownerRoot) !== path.resolve(projectRoot) || selector !== authority.ownerDbPath)) {
      throw new OperationalDomainError('STORE_PATH_INVALID', 'An exact project DB path must be the active primary owner path. Use @project in an attached workspace or after a new-path recovery.');
    }
    if (authority.projectId !== options.expectedProjectId || (options.expectedStoreId !== undefined && options.expectedStoreId !== authority.identity.storeId)) {
      throw new OperationalDomainError('STORE_IDENTITY_MISMATCH', 'The selected project binding does not match the requested store identity.');
    }
    if (options.expectedGeneration !== undefined && options.expectedGeneration !== authority.identity.generation) {
      throw new OperationalDomainError('STORE_GENERATION_MISMATCH', 'The selected project binding does not match the requested generation.');
    }
    if (options.readOnly === false && workspaceId !== authority.workspaceId) {
      throw new OperationalDomainError('STORE_WORKSPACE_MISMATCH', 'Project mutations must use the workspace identity from the active binding.');
    }
    return guardSelectedWriter(projectRoot, selector, workspaceId, { dbPath: authority.dbPath, options: { ...openOptions, expectedProjectId: authority.projectId,
      expectedStoreId: authority.identity.storeId, expectedGeneration: authority.identity.generation },
      ownerRoot: authority.ownerRoot, ownerDbPath: authority.ownerDbPath });
  }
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
  return guardSelectedWriter(projectRoot, selector, workspaceId, { dbPath: attached.absolutePath, options: { ...openOptions, expectedProjectId: attached.expectedProjectId,
    expectedStoreId: attached.expectedStoreId, expectedGeneration: attached.expectedGeneration },
    ownerRoot: attached.ownerRoot, ownerDbPath: attached.ownerDbPath });
}

function guardSelectedWriter(projectRoot: string, selector: string, workspaceId: string | undefined, selected: SelectedOperationalStore): SelectedOperationalStore {
  if (selected.options.readOnly !== false) return selected;
  const inherited = selected.options.assertWriteAuthority;
  const inheritedAcquire = selected.options.acquireWriteAuthority;
  const guard = (): void => {
    const current = resolveSelectedOperationalStore(projectRoot, selector, { ...selected.options, assertWriteAuthority: undefined, acquireWriteAuthority: undefined, workspaceId });
    if (current.dbPath !== selected.dbPath || current.ownerRoot !== selected.ownerRoot || current.ownerDbPath !== selected.ownerDbPath) {
      throw new OperationalDomainError('STORE_BINDING_CONFLICT', 'The selected writer no longer owns the active store path. Reopen through current authority before new work.');
    }
    inherited?.();
  };
  const acquire = operationalStoreAuthority(selected.ownerDbPath) === 'project'
    ? (): (() => void) => {
      const release = acquireProjectStoreGate(selected.ownerRoot, { operationId: `writer:${workspaceId ?? 'selected'}` });
      let inheritedRelease: (() => void) | undefined;
      try { guard(); inheritedRelease = inheritedAcquire?.(); }
      catch (error) { try { release(); } catch { /* Original authority failure remains primary. */ } throw error; }
      return () => { try { inheritedRelease?.(); } finally { release(); } };
    } : inheritedAcquire;
  return { ...selected, options: { ...selected.options, assertWriteAuthority: guard, ...(acquire ? { acquireWriteAuthority: acquire } : {}) } };
}

export function openSelectedOperationalStore(projectRoot: string, selector: string,
  options: OperationalOpenOptions & { workspaceId?: string }): OperationalCapsuleStore {
  const selected = resolveSelectedOperationalStore(projectRoot, selector, options);
  return openOperationalSqliteStore(selected.dbPath, selected.options);
}
