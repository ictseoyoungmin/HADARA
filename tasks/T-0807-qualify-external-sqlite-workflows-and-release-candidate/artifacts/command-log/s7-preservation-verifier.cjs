const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = process.cwd();
const baseline = 'daf144a69692235e5f422d1b39af2751f9307b16';
const sha256 = bytes => `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
const blob = bytes => crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
const entries = execFileSync('git', ['ls-tree', '-rz', baseline, '--', 'tasks'], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
  .split('\0').filter(Boolean).map(line => {
    const [header, name] = line.split('\t'); const [mode, type, oid] = header.split(' ');
    assert.equal(type, 'blob'); return { path: name, mode, oid };
  });
const failures = [];
const namespaces = new Set(entries.map(entry => entry.path.split('/').slice(0, 2).join('/')));
const expected = new Set(entries.map(entry => entry.path));
for (const entry of entries) {
  const filename = path.join(root, entry.path);
  if (!fs.existsSync(filename) || !fs.lstatSync(filename).isFile()) { failures.push({ path: entry.path, reason: 'missing-or-nonregular' }); continue; }
  if (blob(fs.readFileSync(filename)) !== entry.oid) failures.push({ path: entry.path, reason: 'changed-bytes' });
}
function walk(relative) {
  for (const name of fs.readdirSync(path.join(root, relative))) {
    const child = `${relative}/${name}`, stat = fs.lstatSync(path.join(root, child));
    if (stat.isDirectory()) walk(child);
    else if (!expected.has(child)) failures.push({ path: child, reason: 'added-to-prior-capsule' });
  }
}
for (const namespace of namespaces) if (fs.existsSync(path.join(root, namespace)) && fs.statSync(path.join(root, namespace)).isDirectory()) walk(namespace);
assert.deepEqual(failures, [], 'Prior capsule bytes or namespace changed.');
const sealedPath = process.env.HADARA_S7_SEALED_S2;
assert.ok(sealedPath, 'Select the retained S2 DB with HADARA_S7_SEALED_S2.');
const bytes = fs.readFileSync(sealedPath);
assert.equal(sha256(bytes), 'sha256:09fffee4eb754444ccd5c84be52d590894c713b3f5b1b31de8ffe3cf70b21965');
assert.equal(bytes.length, 46690304);
for (const suffix of ['-wal', '-shm', '-journal']) assert.equal(fs.existsSync(sealedPath + suffix), false, `Unexpected sealed DB ${suffix} sidecar.`);
const { resolveProjectStoreAuthority } = require(path.join(root, 'dist/services/project-store-authority.js'));
assert.equal(resolveProjectStoreAuthority(root).backend, 'legacy-files');
const { captureValidationSubject } = require(path.join(root, 'dist/services/validation-subject.js'));
const { VALIDATION_OPERATIONAL_SOURCE_POLICY } = require(path.join(root, 'dist/evidence/validation-attempt.js'));
const subject = captureValidationSubject(root, { policy: VALIDATION_OPERATIONAL_SOURCE_POLICY });
assert.equal(subject.state, 'available');
process.stdout.write(JSON.stringify({ schemaVersion: 'hadara.s7.preservation.v1', ok: true, baseline,
  priorCapsuleFiles: entries.length, priorCapsules: [...namespaces].filter(name => /\/T-\d{4}-/.test(name)).length,
  gitInventoryDigest: sha256(JSON.stringify(entries)), failures,
  sealedS2: { byteLength: bytes.length, sha256: sha256(bytes), sidecars: [] },
  repositoryAuthority: 'legacy-files', sourceSubject: subject, verifierDigest: sha256(fs.readFileSync(__filename)) }, null, 2) + '\n');
