import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { redactSecrets } from '../core/redaction';
import { canonicalOperationalJson, OperationalDomainError } from '../storage/operational-domain';
import { inspectOperationalBackupSnapshot } from '../storage/sqlite-operational-recovery';
import { OperationalStoreError } from '../storage/sqlite-operational-runtime';
import { assertNoSymlinkComponents } from '../storage/legacy-import-capture';
import type { OperationalStoreIdentity } from '../storage/sqlite-operational-types';
import { sha256, syncOperationalDirectory } from '../storage/sqlite-runtime';
import { assertPrivateOperationalPathIgnored } from './operational-private-path';
import { createOperationalBackupReport } from './operational-recovery';
import { publishOperationalText } from './operational-document-files';
import { OperationalInputError, readOperationalRequest, readOperationalText } from './operational-store-input';
import { openSelectedOperationalStore, operationalStoreAuthority, resolveSelectedOperationalStore } from './operational-store-selection';

interface PolicyOptions { daily: boolean; postClose: boolean; retain: number; timeZone: string }
interface BackupEntry { key: string; kind: 'daily' | 'post-close'; path: string; manifestDigest: string; createdAt: string }
interface PolicyState extends PolicyOptions {
  schemaVersion: 'hadara.store.recovery.policy.v1';
  projectId: string; storeId: string; generation: string;
  includePrivate: true;
  backups: BackupEntry[];
}
export interface OperationalRecoveryObservation {
  phase: 'before-write' | 'after-close';
  ok: boolean;
  kind: 'daily' | 'post-close';
  backupPath?: string;
  manifestDigest?: string;
  created?: boolean;
  reused?: boolean;
  pruned: string[];
  issues: Array<{ severity: 'error' | 'warning'; code: string; message: string }>;
}
export interface OperationalRecoveryPolicyReport {
  schemaVersion: 'hadara.store.recovery_policy.v1';
  command: 'store.recovery-policy';
  ok: boolean;
  authority: 'development-only' | 'project';
  activationChanged: false;
  domainWrites: false;
  policyWrites: boolean;
  readEffects: 'none' | 'sqlite-wal-coordination';
  configured: boolean;
  store?: OperationalStoreIdentity;
  policy?: PolicyOptions & { digest: string; includePrivate: true; retainedBackups: number };
  issues: OperationalRecoveryObservation['issues'];
}

const DIRECTORY = '.hadara/store/recovery';
const IGNORE = '# Private durable HADARA recovery policy and ownership records; not cache.\n*\n';
const HASH = /^sha256:[a-f0-9]{64}$/;

class PolicyPublicationError extends OperationalInputError {
  constructor() { super('RECOVERY_POLICY_PUBLISHED_WITH_WARNING', 'The policy was published, but final synchronization or cleanup failed. Its current digest remains inspectable.'); }
}

/** Configuration is explicit and digest-guarded; inspecting it never creates a policy. */
export function operationalRecoveryPolicyReport(projectRoot: string, input: {
  dbPath: string; projectId: string; requestFile?: string;
}): OperationalRecoveryPolicyReport {
  const report: OperationalRecoveryPolicyReport = { schemaVersion: 'hadara.store.recovery_policy.v1', command: 'store.recovery-policy',
    ok: false, authority: operationalStoreAuthority(input.dbPath), activationChanged: false, domainWrites: false, policyWrites: false,
    readEffects: 'none', configured: false, issues: [] };
  try {
    const selected = resolveSelectedOperationalStore(projectRoot, input.dbPath, { expectedProjectId: input.projectId, readOnly: true });
    report.readEffects = 'sqlite-wal-coordination';
    const store = openSelectedOperationalStore(projectRoot, input.dbPath, { expectedProjectId: input.projectId, readOnly: true });
    try { report.store = { ...store.identity }; } finally { store.close(); }
    const identity = report.store;
    const relative = policyPath(identity);
    if (input.requestFile === undefined) {
      const state = readPolicy(selected.ownerRoot, relative, identity);
      if (state) { report.configured = true; report.policy = publicPolicy(state); }
    } else {
      const value = readOperationalRequest(projectRoot, input.requestFile);
      if (!isObject(value) || !only(value, ['schemaVersion', 'projectId', 'storeId', 'generation', 'includePrivate', 'daily', 'postClose', 'retain', 'timeZone', 'expectedPolicyDigest'])
        || value.schemaVersion !== 'hadara.store.recovery.policy.request.v1' || value.projectId !== identity.projectId
        || value.storeId !== identity.storeId || value.generation !== identity.generation || value.includePrivate !== true
        || (value.expectedPolicyDigest !== undefined && (typeof value.expectedPolicyDigest !== 'string' || !HASH.test(value.expectedPolicyDigest)))) {
        fail('RECOVERY_POLICY_INVALID', 'A policy request must explicitly authorize private backups and bind the selected project, store and generation.');
      }
      assertOptions(value);
      preparePolicyDirectory(selected.ownerRoot);
      withPolicyLock(selected.ownerRoot, relative, () => {
        const prior = readPolicy(selected.ownerRoot, relative, identity);
        const state: PolicyState = { schemaVersion: 'hadara.store.recovery.policy.v1', projectId: identity.projectId,
          storeId: identity.storeId, generation: identity.generation, includePrivate: true,
          daily: value.daily, postClose: value.postClose, retain: value.retain, timeZone: value.timeZone, backups: prior?.value.backups ?? [] };
        const text = policyText(state);
        if (prior?.text === text) {
          report.policy = publicPolicy(prior); report.configured = true;
          // A prior publication warning must not become success merely because
          // the same bytes can now be read from the directory cache.
          try { syncOperationalDirectory(path.dirname(path.join(selected.ownerRoot, relative))); }
          catch { fail('RECOVERY_POLICY_DURABILITY_FAILED', 'The existing policy is readable, but its directory could not be synchronized. Retry after resolving the filesystem error.'); }
          return;
        }
        if ((prior && value.expectedPolicyDigest !== prior.digest) || (!prior && value.expectedPolicyDigest !== undefined)) {
          fail('RECOVERY_POLICY_CONFLICT', 'The policy changed or already exists. Inspect its current digest before explicitly replacing it.');
        }
        try { writePolicy(selected.ownerRoot, relative, text, prior?.digest); }
        catch (error) {
          if (error instanceof PolicyPublicationError) {
            report.policyWrites = true; report.configured = true;
            report.policy = publicPolicy({ value: state, digest: sha256(text) });
          }
          throw error;
        }
        report.policyWrites = true; report.configured = true;
        report.policy = publicPolicy({ value: state, digest: sha256(text) });
      });
    }
    report.ok = true;
  } catch (error) { report.issues.push(issue(error)); }
  return report;
}

/** These observations are filesystem recovery facts, separate from a domain receipt or close proof. */
export function observeOperationalRecovery(projectRoot: string, selector: string, identity: OperationalStoreIdentity,
  phase: 'before-write' | 'after-close', proofId?: string): OperationalRecoveryObservation[] {
  const observation: OperationalRecoveryObservation = { phase, ok: false, kind: phase === 'before-write' ? 'daily' : 'post-close', pruned: [], issues: [] };
  try {
    const selected = resolveSelectedOperationalStore(projectRoot, selector, { expectedProjectId: identity.projectId,
      expectedStoreId: identity.storeId, expectedGeneration: identity.generation, readOnly: true });
    const relative = policyPath(identity);
    const initial = readPolicy(selected.ownerRoot, relative, identity);
    if (!initial || !(phase === 'before-write' ? initial.value.daily : initial.value.postClose)) return [];
    if (phase === 'after-close' && !proofId) fail('RECOVERY_PROOF_REQUIRED', 'A post-close backup must bind the actual committed proof identity.');
    withPolicyLock(selected.ownerRoot, relative, () => {
      const current = readPolicy(selected.ownerRoot, relative, identity);
      if (!current) fail('RECOVERY_POLICY_CONFLICT', 'The enabled policy disappeared before the recovery guard completed.');
      const state = current.value;
      if (!(phase === 'before-write' ? state.daily : state.postClose)) { observation.ok = true; return; }
      const day = operatingDay(new Date(), state.timeZone);
      const key = phase === 'before-write' ? `daily:${state.timeZone}:${day}` : `proof:${proofId}`;
      const output = `.hadara/backups/auto-${policyId(identity)}-${sha256(key).slice(7, 31)}`;
      observation.backupPath = output;
      const prior = state.backups.find(entry => entry.key === key);
      let manifestDigest: string;
      let createdAt: string;
      if (prior && prior.path !== output) fail('RECOVERY_POLICY_INVALID', 'An automatic backup ownership record names an unexpected path.');
      if (!fs.existsSync(path.join(selected.ownerRoot, output))) {
        if (prior) fail('RECOVERY_BACKUP_MISSING', 'A recorded automatic recovery point is missing. Restore or explicitly repair the policy before a new write.');
        const backed = createOperationalBackupReport(selected.ownerRoot, { dbPath: selected.ownerDbPath, projectId: identity.projectId,
          output, includePrivate: true });
        if (!backed.backup?.complete) {
          observation.issues.push(...backed.issues);
          fail('RECOVERY_BACKUP_FAILED', 'The required recovery snapshot was not completed. No subsequent guarded write is authorized.');
        }
        observation.created = true; observation.reused = false;
        observation.manifestDigest = backed.backup.manifestDigest;
        if (backed.backup.directorySync === 'failed') {
          fail('RECOVERY_BACKUP_DURABILITY_FAILED', 'The complete recovery snapshot was published and its manifest identity is retained, but final directory synchronization failed. No subsequent guarded write is authorized.');
        }
        if (!backed.ok) observation.issues.push(...backed.issues.map(item => ({ ...item, severity: 'warning' as const })));
      } else { observation.created = false; observation.reused = true; }
      const verified = inspectOperationalBackupSnapshot(path.join(selected.ownerRoot, output), {
        expectedProjectId: identity.projectId, expectedStoreId: identity.storeId, expectedGeneration: identity.generation });
      manifestDigest = verified.manifestDigest; createdAt = verified.manifest.createdAt;
      if (prior && prior.manifestDigest !== manifestDigest) fail('RECOVERY_BACKUP_CHANGED', 'A recorded automatic recovery snapshot changed. It was not reused.');
      if (phase === 'before-write' && operatingDay(new Date(createdAt), state.timeZone) !== day) {
        fail('RECOVERY_BACKUP_DATE_MISMATCH', 'The recovery snapshot is not from the configured operating day.');
      }
      if (phase === 'after-close' && !verified.snapshot.tables.close_proofs.some(row => row.proof_id === proofId)) {
        fail('RECOVERY_PROOF_MISSING', 'The completed snapshot does not contain the committed close proof.');
      }
      observation.manifestDigest = manifestDigest;
      // Reusing a completed output, including one left by a crashed publisher,
      // must finish directory durability before it can authorize a new write.
      try {
        syncOperationalDirectory(path.join(selected.ownerRoot, output));
        syncOperationalDirectory(path.join(selected.ownerRoot, '.hadara/backups'));
      } catch { fail('RECOVERY_BACKUP_DURABILITY_FAILED', 'The verified recovery snapshot is readable, but its directory could not be synchronized. Its manifest identity is retained and no subsequent guarded write is authorized.'); }
      if (!prior) state.backups.push({ key, kind: observation.kind, path: output, manifestDigest, createdAt });
      if (state.backups.length > 256) fail('RECOVERY_RETENTION_BLOCKED', 'The recovery ownership journal is full. Resolve retained cleanup failures before continuing.');
      // Register completed output before pruning anything. A crash can retain extra
      // verified snapshots, never erase the last registered recovery point.
      writePolicy(selected.ownerRoot, relative, policyText(state), current.digest);
      let registered = sha256(policyText(state));
      const candidates = state.backups.filter(entry => entry.kind === observation.kind)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.key.localeCompare(b.key));
      for (const entry of candidates) {
        if (state.backups.filter(item => item.kind === observation.kind).length <= state.retain) break;
        if (entry.key === key) continue;
        try {
          if (entry.path !== `.hadara/backups/auto-${policyId(identity)}-${sha256(entry.key).slice(7, 31)}`) fail('RECOVERY_RETENTION_CONFLICT', 'A retained path is not owned by this recovery policy.');
          const old = inspectOperationalBackupSnapshot(path.join(selected.ownerRoot, entry.path), {
            expectedProjectId: identity.projectId, expectedStoreId: identity.storeId, expectedGeneration: identity.generation });
          if (old.manifestDigest !== entry.manifestDigest) fail('RECOVERY_RETENTION_CONFLICT', 'A retained snapshot changed; it was preserved.');
          // Only the two verified, owned files are removed. A concurrently added
          // user file prevents rmdir and is never recursively deleted.
          for (const name of ['manifest.json', 'store.sqlite3']) fs.unlinkSync(path.join(selected.ownerRoot, entry.path, name));
          fs.rmdirSync(path.join(selected.ownerRoot, entry.path));
          syncOperationalDirectory(path.join(selected.ownerRoot, '.hadara/backups'));
          state.backups = state.backups.filter(item => item.key !== entry.key);
          observation.pruned.push(entry.path);
          writePolicy(selected.ownerRoot, relative, policyText(state), registered);
          registered = sha256(policyText(state));
        } catch (error) { observation.issues.push({ ...issue(error), severity: 'warning' }); }
      }
      observation.ok = true;
    });
  } catch (error) { observation.ok = false; observation.issues.push(issue(error)); }
  return [observation];
}

function policyId(identity: OperationalStoreIdentity): string { return sha256(`${identity.storeId}\0${identity.generation}`).slice(7, 39); }
function policyPath(identity: OperationalStoreIdentity): string { return `${DIRECTORY}/${policyId(identity)}.json`; }
function policyText(value: PolicyState): string { return canonicalOperationalJson(value) + '\n'; }
function publicPolicy(state: { value: PolicyState; digest: string }): NonNullable<OperationalRecoveryPolicyReport['policy']> {
  return { daily: state.value.daily, postClose: state.value.postClose, retain: state.value.retain, timeZone: state.value.timeZone,
    digest: state.digest, includePrivate: true, retainedBackups: state.value.backups.length };
}
function readPolicy(root: string, relative: string, identity: OperationalStoreIdentity): { value: PolicyState; text: string; digest: string } | undefined {
  assertSafe(root, relative);
  let exists = true;
  try { fs.lstatSync(path.join(root, relative)); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') exists = false; else throw error; }
  if (!exists) return undefined;
  assertPrivateOperationalPathIgnored(root, [relative, relative + '.lock']);
  const text = readOperationalText(root, relative, 256 * 1024);
  let value: unknown;
  try { value = JSON.parse(text); } catch { fail('RECOVERY_POLICY_INVALID', 'The recovery policy is not complete JSON.'); }
  if (!isObject(value) || !only(value, ['schemaVersion', 'projectId', 'storeId', 'generation', 'includePrivate', 'daily', 'postClose', 'retain', 'timeZone', 'backups'])
    || value.schemaVersion !== 'hadara.store.recovery.policy.v1' || value.includePrivate !== true || value.projectId !== identity.projectId
    || value.storeId !== identity.storeId || value.generation !== identity.generation || !Array.isArray(value.backups) || value.backups.length > 256) {
    fail('RECOVERY_POLICY_INVALID', 'The recovery policy has invalid ownership, fields or backup inventory.');
  }
  assertOptions(value);
  const keys = new Set<string>();
  for (const entry of value.backups) {
    if (!isObject(entry) || !only(entry, ['key', 'kind', 'path', 'manifestDigest', 'createdAt']) || typeof entry.key !== 'string'
      || entry.key.length > 512 || keys.has(entry.key) || !['daily', 'post-close'].includes(String(entry.kind))
      || typeof entry.path !== 'string' || !HASH.test(String(entry.manifestDigest))
      || typeof entry.createdAt !== 'string' || !Number.isFinite(Date.parse(entry.createdAt))
      || entry.path !== `.hadara/backups/auto-${policyId(identity)}-${sha256(entry.key).slice(7, 31)}`) fail('RECOVERY_POLICY_INVALID', 'The recovery ownership inventory is invalid.');
    keys.add(entry.key);
  }
  if (text !== policyText(value as unknown as PolicyState)) fail('RECOVERY_POLICY_INVALID', 'The recovery policy is not in its canonical representation.');
  return { value: value as unknown as PolicyState, text, digest: sha256(text) };
}
function assertOptions(value: Record<string, unknown>): asserts value is Record<string, unknown> & PolicyOptions {
  if (typeof value.daily !== 'boolean' || typeof value.postClose !== 'boolean' || !Number.isSafeInteger(value.retain)
    || Number(value.retain) < 1 || Number(value.retain) > 30 || typeof value.timeZone !== 'string'
    || value.timeZone.length < 1 || value.timeZone.length > 100 || redactSecrets(value.timeZone) !== value.timeZone) fail('RECOVERY_POLICY_INVALID', 'Select daily/postClose booleans, retention from 1 to 30 and an IANA time zone.');
  try { operatingDay(new Date(), value.timeZone); } catch { fail('RECOVERY_POLICY_INVALID', 'The operating-day time zone is unsupported.'); }
}
function operatingDay(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type)!.value).join('-');
}
function preparePolicyDirectory(root: string): void {
  publishOperationalText(root, `${DIRECTORY}/.gitignore`, IGNORE);
  assertPrivateOperationalPathIgnored(root, [`${DIRECTORY}/policy.json`, `${DIRECTORY}/policy.json.lock`]);
}
function withPolicyLock<T>(root: string, relative: string, action: () => T): T {
  assertSafe(root, relative);
  const lock = path.join(root, relative + '.lock');
  assertPrivateOperationalPathIgnored(root, [relative, relative + '.lock']);
  let fd: number;
  try { fd = fs.openSync(lock, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), 0o600); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') fail('RECOVERY_POLICY_BUSY', 'Another recovery operation owns this policy lock. Retry; an interrupted lock requires explicit inspection before removal.'); throw error; }
  const token = crypto.randomUUID();
  try { fs.writeFileSync(fd, token); fs.fsyncSync(fd); return action(); }
  finally {
    fs.closeSync(fd);
    if (fs.readFileSync(lock, 'utf8') === token) fs.unlinkSync(lock);
  }
}
function writePolicy(root: string, relative: string, text: string, expected?: string): void {
  assertSafe(root, relative);
  const target = path.join(root, relative);
  if (expected !== undefined && sha256(readOperationalText(root, relative, 256 * 1024)) !== expected) fail('RECOVERY_POLICY_CONFLICT', 'Recovery ownership changed during the operation.');
  const temporary = `${target}.tmp-${crypto.randomUUID()}`;
  let published = false;
  let failure: unknown;
  try {
    const fd = fs.openSync(temporary, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), 0o600);
    try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    assertSafe(root, relative);
    if (expected === undefined) fs.linkSync(temporary, target); else fs.renameSync(temporary, target);
    published = true;
    syncOperationalDirectory(path.dirname(target));
  } catch (error) { failure = error; }
  try { fs.unlinkSync(temporary); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') failure ??= error; }
  if (failure) { if (published) throw new PolicyPublicationError(); throw failure; }
}
function assertSafe(root: string, relative: string): void {
  try { assertNoSymlinkComponents(path.resolve(root, relative)); }
  catch { fail('RECOVERY_POLICY_PATH_UNSAFE', 'Recovery policy paths cannot traverse symbolic links.'); }
}
function issue(error: unknown): OperationalRecoveryObservation['issues'][number] {
  const known = error instanceof OperationalDomainError || error instanceof OperationalStoreError || error instanceof OperationalInputError;
  return { severity: 'error', code: known ? error.code : 'RECOVERY_POLICY_FAILED',
    message: known ? redactSecrets(error.message).slice(0, 2048) : 'The recovery policy could not complete. A committed domain receipt remains valid; no domain mutation was rolled back.' };
}
function isObject(value: unknown): value is Record<string, any> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function only(value: Record<string, unknown>, fields: string[]): boolean { return Object.keys(value).every(key => fields.includes(key)); }
function fail(code: string, message: string): never { throw new OperationalDomainError(code, message); }
