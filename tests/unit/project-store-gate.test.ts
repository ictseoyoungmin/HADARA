import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { acquireProjectStoreGate, inspectProjectStoreGate, PROJECT_STORE_GATE_PATH } from '../../src/services/project-store-gate';
import { sha256 } from '../../src/storage/sqlite-runtime';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function fixture(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-authority-gate-')); roots.push(root);
  expect(spawnSync('git', ['init', '--quiet', root]).status).toBe(0);
  fs.mkdirSync(path.join(root, '.hadara/store'), { recursive: true });
  fs.writeFileSync(path.join(root, '.gitignore'), '.hadara/store/\n');
  return root;
}
function child(root: string, script: string) {
  return spawnSync(process.execPath, ['--import', 'tsx', '-e', script, root], { cwd: process.cwd(), encoding: 'utf8', timeout: 10000 });
}

describe('project authority commit and publication gate', () => {
  it('excludes another real process with bounded contention and preserves an active reviewed owner', () => {
    const root = fixture(); const release = acquireProjectStoreGate(root, { operationId: 'first' });
    const before = inspectProjectStoreGate(root)!;
    expect(before).toMatchObject({ active: true, sameEnvironment: true, recoverable: false, operationId: 'first' });
    expect(() => acquireProjectStoreGate(root, { operationId: 'review-is-not-ownership', expectedLockDigest: before.digest, waitMs: 0 }))
      .toThrow(expect.objectContaining({ code: 'STORE_AUTHORITY_GATE_LOCKED' }));
    const result = child(root, `const g=require('./src/services/project-store-gate.ts');try{g.acquireProjectStoreGate(process.argv[1],{operationId:'second',waitMs:25});process.exitCode=5}catch(e){process.stdout.write(JSON.stringify({code:e.code,gate:g.inspectProjectStoreGate(process.argv[1])}))}`);
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ code: 'STORE_AUTHORITY_GATE_LOCKED', gate: { digest: before.digest } });
    release(); release();
    expect(inspectProjectStoreGate(root)).toBeUndefined();
    expect(fs.readdirSync(path.join(root, '.hadara/store'))).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('retains complete crashed ownership and requires its exact reviewed inactive digest', () => {
    const root = fixture();
    const result = child(root, `require('./src/services/project-store-gate.ts').acquireProjectStoreGate(process.argv[1],{operationId:'crashed'});process.kill(process.pid,'SIGKILL')`);
    expect(result.signal, result.stderr).toBe('SIGKILL');
    const crashed = inspectProjectStoreGate(root)!;
    expect(crashed).toMatchObject({ active: false, sameEnvironment: true, recoverable: true, operationId: 'crashed' });
    expect(() => acquireProjectStoreGate(root, { operationId: 'unreviewed', waitMs: 0 })).toThrow(expect.objectContaining({ code: 'STORE_AUTHORITY_GATE_RECOVERY_REQUIRED' }));
    expect(() => acquireProjectStoreGate(root, { operationId: 'wrong-review', expectedLockDigest: sha256('wrong') })).toThrow(expect.objectContaining({ code: 'STORE_AUTHORITY_GATE_CONFLICT' }));
    expect(inspectProjectStoreGate(root)!.digest).toBe(crashed.digest);
    const release = acquireProjectStoreGate(root, { operationId: 'reviewed-transition-recovery', expectedLockDigest: crashed.digest });
    expect(inspectProjectStoreGate(root)).toMatchObject({ active: true, recoverable: false, operationId: 'reviewed-transition-recovery' });
    release();
  });

  it('preserves malformed uncertain ownership even when its bytes were reviewed', () => {
    const root = fixture(); fs.writeFileSync(path.join(root, PROJECT_STORE_GATE_PATH), '{partial');
    const uncertain = inspectProjectStoreGate(root)!;
    expect(uncertain).toMatchObject({ active: true, sameEnvironment: false, recoverable: false });
    expect(() => acquireProjectStoreGate(root, { operationId: 'cannot-steal', expectedLockDigest: uncertain.digest, waitMs: 0 })).toThrow(expect.objectContaining({ code: 'STORE_AUTHORITY_GATE_LOCKED' }));
    expect(fs.readFileSync(path.join(root, PROJECT_STORE_GATE_PATH), 'utf8')).toBe('{partial');
  });
});
