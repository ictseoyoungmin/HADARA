'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../../..');
const baseline = 'f8f582a6fe1fdf8d596669b1b3ddada4a2174e19';
const digest = (bytes) => 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');
const git = (args) => execFileSync('git', ['-C', root, ...args], { maxBuffer: 64 * 1024 * 1024, timeout: 20000 });

const entries = git(['ls-tree', '-r', '-z', baseline, '--', 'tasks/']).toString('utf8').split('\0').filter(Boolean);
const preserved = [];
for (const entry of entries) {
  const match = /^(\d+) blob ([0-9a-f]+)\t(.+)$/.exec(entry);
  assert.ok(match, 'Every historical capsule entry must remain a regular blob');
  const [, mode, expected, relative] = match;
  const target = path.join(root, relative);
  const stat = fs.lstatSync(target);
  assert.ok(stat.isFile() && !stat.isSymbolicLink(), 'Historical capsule files retain their physical kind');
  assert.equal((stat.mode & 0o111) !== 0, mode === '100755', 'Historical executable mode remains unchanged');
  const bytes = fs.readFileSync(target);
  const actual = crypto.createHash('sha1').update(Buffer.from(`blob ${bytes.length}\0`)).update(bytes).digest('hex');
  assert.equal(actual, expected, `Historical capsule bytes changed: ${relative}`);
  preserved.push([relative, expected, bytes.length]);
}

for (const relative of ['package.json', 'package-lock.json', '.hadara/docs-registry.json']) {
  assert.deepEqual(fs.readFileSync(path.join(root, relative)), git(['show', `${baseline}:${relative}`]), `${relative} is unchanged`);
}

// The active worktree deliberately has no copied live store. Inspect the retained
// staging file owned by its common checkout, never a raw database copy.
const commonGit = path.resolve(root, git(['rev-parse', '--git-common-dir']).toString('utf8').trim());
const primaryRoot = path.dirname(commonGit);
const relativeDb = '.hadara/store/staging/s2-repository-20261128.sqlite3';
const sealedDb = path.join(primaryRoot, relativeDb);
const expectedSealedDigest = 'sha256:09fffee4eb754444ccd5c84be52d590894c713b3f5b1b31de8ffe3cf70b21965';
assert.equal(digest(fs.readFileSync(sealedDb)), expectedSealedDigest, 'Actual retained sealed S2 bytes match the pre-S5 checkpoint');
const beforeDirectory = fs.readdirSync(path.dirname(sealedDb)).sort();
const { createStoreInspectReport } = require(path.join(root, 'dist/services/store-inspect.js'));
const inspected = createStoreInspectReport(primaryRoot, { dbPath: relativeDb, limit: 1 });
assert.equal(inspected.ok, true, 'The retained staging DB remains inspectable');
assert.equal(digest(fs.readFileSync(sealedDb)), expectedSealedDigest, 'Sealed inspection does not mutate the retained bytes');
assert.deepEqual(fs.readdirSync(path.dirname(sealedDb)).sort(), beforeDirectory, 'Sealed inspection creates no sidecars');
for (const suffix of ['-wal', '-shm', '-journal']) assert.equal(fs.existsSync(sealedDb + suffix), false);

console.log(JSON.stringify({
  schemaVersion: 'hadara.s5.preservation-verification.v1', ok: true, baseline,
  unchangedTrackedCapsuleFiles: preserved.length, inventoryDigest: digest(JSON.stringify(preserved)),
  packageAndStaticRegistryPreserved: true, sealedS2BytesPreserved: true,
  sealedS2ReadNoSidecars: true, sealedS2Digest: expectedSealedDigest,
  nodeVersion: process.versions.node, platform: process.platform
}, null, 2));
