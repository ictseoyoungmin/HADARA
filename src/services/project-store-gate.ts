import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { redactSecrets } from '../core/redaction';
import { assertNoSymlinkComponents } from '../storage/legacy-import-capture';
import { canonicalOperationalJson } from '../storage/operational-domain';
import { sha256, syncOperationalDirectory } from '../storage/sqlite-runtime';
import { assertPrivateOperationalPathIgnored } from './operational-private-path';
import { OperationalInputError } from './operational-store-input';
import { projectStoreEnvironment, readStableProjectStoreFile } from './project-store-authority';

export const PROJECT_STORE_GATE_PATH = '.hadara/store/authority-gate.json';
const WAIT_SIGNAL = new Int32Array(new SharedArrayBuffer(4));
const HASH = /^sha256:[a-f0-9]{64}$/;

interface GateOwner {
  schemaVersion: 'hadara.project.store-gate.v1';
  operationId: string;
  nonce: string;
  pid: number;
  startedAt: string;
  environment: ReturnType<typeof projectStoreEnvironment>;
}
export interface ProjectStoreGateInspection {
  digest: string;
  active: boolean;
  sameEnvironment: boolean;
  recoverable: boolean;
  operationId?: string;
}
export interface ProjectStoreGateOptions {
  operationId: string;
  /** Explicit inactive-owner recovery, serialized by the transition owner. */
  expectedLockDigest?: string;
  waitMs?: number;
}

export class ProjectStoreGateReleaseError<T> extends OperationalInputError {
  constructor(readonly result: T) {
    super('STORE_AUTHORITY_GATE_RELEASE_FAILED', 'The protected operation completed, but authority gate cleanup failed. Preserve its returned result and explicitly inspect gate recovery.');
    this.name = 'ProjectStoreGateReleaseError';
  }
}

/** Read-only inspection. Unknown ownership is never classified as recoverable. */
export function inspectProjectStoreGate(ownerRoot: string): ProjectStoreGateInspection | undefined {
  const absolute = path.join(ownerRoot, PROJECT_STORE_GATE_PATH);
  assertSafe(absolute);
  let bytes: Buffer;
  try { bytes = readStableProjectStoreFile(absolute, 32 * 1024); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  const inspection: ProjectStoreGateInspection = { digest: sha256(bytes), active: true, sameEnvironment: false, recoverable: false };
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { return inspection; }
  if (!validOwner(value) || bytes.toString('utf8') !== canonicalOperationalJson(value) + '\n') return inspection;
  inspection.operationId = value.operationId;
  inspection.sameEnvironment = canonicalOperationalJson(value.environment) === canonicalOperationalJson(projectStoreEnvironment());
  if (!inspection.sameEnvironment) return inspection;
  try { process.kill(value.pid, 0); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') { inspection.active = false; inspection.recoverable = true; }
  }
  return inspection;
}

/**
 * One short, cross-process gate joins a native transaction and authority publication.
 * Complete owner bytes are linked atomically; child execution never holds this gate.
 * Reviewed stale-owner recovery is called only under the transition owner's lock.
 */
export function acquireProjectStoreGate(ownerRoot: string, options: ProjectStoreGateOptions): () => void {
  const waitMs = options.waitMs ?? 2000;
  if (typeof options.operationId !== 'string' || !options.operationId || options.operationId.length > 512
    || /[\x00-\x1f\x7f]/.test(options.operationId) || redactSecrets(options.operationId) !== options.operationId
    || !Number.isSafeInteger(waitMs) || waitMs < 0 || waitMs > 5000
    || (options.expectedLockDigest !== undefined && !HASH.test(options.expectedLockDigest))) {
    fail('STORE_AUTHORITY_GATE_INPUT_INVALID', 'The authority gate requires a bounded operation identity, wait and optional reviewed lock digest.');
  }
  const absolute = path.join(ownerRoot, PROJECT_STORE_GATE_PATH);
  const directory = path.dirname(absolute);
  assertSafe(absolute);
  if (!fs.statSync(directory).isDirectory()) fail('STORE_AUTHORITY_GATE_PATH_INVALID', 'The durable project store directory is unavailable.');
  const nonce = crypto.randomUUID();
  const temporaryRelative = `.hadara/store/.authority-gate-${nonce}.tmp`;
  const temporary = path.join(ownerRoot, temporaryRelative);
  assertPrivateOperationalPathIgnored(ownerRoot, [PROJECT_STORE_GATE_PATH, temporaryRelative]);
  const owner: GateOwner = { schemaVersion: 'hadara.project.store-gate.v1', operationId: options.operationId,
    nonce, pid: process.pid, startedAt: new Date().toISOString(), environment: projectStoreEnvironment() };
  const bytes = Buffer.from(canonicalOperationalJson(owner) + '\n', 'utf8');
  const expectedDigest = sha256(bytes);
  let linked = false;
  let recoveryDigest = options.expectedLockDigest;
  const deadline = performance.now() + waitMs;
  const fd = fs.openSync(temporary, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | (fs.constants.O_NOFOLLOW ?? 0), 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  try {
    while (true) {
      if (recoveryDigest !== undefined) {
        const prior = inspectProjectStoreGate(ownerRoot);
        if (!prior || prior.digest !== recoveryDigest) fail('STORE_AUTHORITY_GATE_CONFLICT', 'The authority gate changed after review; its current owner was preserved.');
        if (!prior.recoverable) fail('STORE_AUTHORITY_GATE_LOCKED', `Authority gate ${prior.digest} has an active or uncertain owner and cannot be reclaimed.`);
        // Only the serialized transition recovery path supplies this digest.
        const checked = inspectProjectStoreGate(ownerRoot);
        if (!checked?.recoverable || checked.digest !== recoveryDigest) fail('STORE_AUTHORITY_GATE_CONFLICT', 'The authority gate changed during reviewed inactive-owner recovery.');
        fs.unlinkSync(absolute); syncOperationalDirectory(directory); recoveryDigest = undefined;
      }
      try { fs.linkSync(temporary, absolute); linked = true; break; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      const current = inspectProjectStoreGate(ownerRoot);
      if (!current) continue;
      if (current.recoverable) fail('STORE_AUTHORITY_GATE_RECOVERY_REQUIRED', `Inactive authority gate ${current.digest} was preserved. Inspect it and explicitly recover with its exact digest.`);
      if (!current.sameEnvironment || performance.now() >= deadline) fail('STORE_AUTHORITY_GATE_LOCKED', `Authority gate ${current.digest} is active or uncertain. No write or authority switch was performed.`);
      Atomics.wait(WAIT_SIGNAL, 0, 0, Math.min(25, Math.max(0, deadline - performance.now())));
    }
    syncOperationalDirectory(directory);
  } catch (error) {
    if (linked) {
      try { if (sha256(readStableProjectStoreFile(absolute, 32 * 1024)) === expectedDigest) { fs.unlinkSync(absolute); syncOperationalDirectory(directory); } }
      catch { /* A retained complete owner remains explicitly inspectable. */ }
    }
    throw error;
  } finally { try { fs.unlinkSync(temporary); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; } }
  const owned = fs.lstatSync(absolute, { bigint: true });
  let released = false;
  return (): void => {
    if (released) return;
    assertSafe(absolute);
    const current = fs.lstatSync(absolute, { bigint: true });
    if (current.dev !== owned.dev || current.ino !== owned.ino || sha256(readStableProjectStoreFile(absolute, 32 * 1024)) !== expectedDigest) {
      fail('STORE_AUTHORITY_GATE_OWNERSHIP_CHANGED', 'The authority gate no longer matches this operation. Its current owner was preserved.');
    }
    fs.unlinkSync(absolute); released = true; syncOperationalDirectory(directory);
  };
}

export function withProjectStoreGate<T>(ownerRoot: string, options: ProjectStoreGateOptions, callback: () => T): T {
  const release = acquireProjectStoreGate(ownerRoot, options);
  let result: T;
  try { result = callback(); }
  catch (error) { try { release(); } catch { /* Preserve the operation failure and inspect any retained gate explicitly. */ } throw error; }
  try { release(); } catch { throw new ProjectStoreGateReleaseError(result); }
  return result;
}

function validOwner(value: unknown): value is GateOwner {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const owner = value as GateOwner;
  const keys = ['schemaVersion', 'operationId', 'nonce', 'pid', 'startedAt', 'environment'];
  return Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
    && owner.schemaVersion === 'hadara.project.store-gate.v1' && typeof owner.operationId === 'string' && owner.operationId.length > 0 && owner.operationId.length <= 512
    && !/[\x00-\x1f\x7f]/.test(owner.operationId) && redactSecrets(owner.operationId) === owner.operationId
    && typeof owner.nonce === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(owner.nonce)
    && Number.isSafeInteger(owner.pid) && owner.pid > 0 && owner.pid <= 2147483647 && typeof owner.startedAt === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(owner.startedAt) && Number.isFinite(Date.parse(owner.startedAt))
    && !!owner.environment && typeof owner.environment === 'object' && Object.keys(owner.environment).length === 3
    && ['linux', 'win32'].includes(owner.environment.platform) && HASH.test(owner.environment.host) && typeof owner.environment.wsl === 'boolean';
}
function assertSafe(absolute: string): void {
  try { assertNoSymlinkComponents(absolute); } catch { fail('STORE_AUTHORITY_GATE_PATH_INVALID', 'Authority gate paths must not traverse symbolic links.'); }
}
function fail(code: string, message: string): never { throw new OperationalInputError(code, message); }
