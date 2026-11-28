#!/usr/bin/env node
// Read-only preservation of the complete prior capsule trees and both retained candidates.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const hash = bytes => `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
const BASELINE = 'sha256:13e9483a0290aa73cd0f979635e1088452c8a50c97987ec402da2bbc2f786760';
const BASE = '7aceca81fcd07e99fa58f0ba81b5f5be1253c88f';
const TARBALL = 'sha256:131e5ef7c20bae6a9d2bc6ffb6cdfefb59a759dd013e538ecb45cb3d39c9c43f';
const CURRENT = 'tasks/T-0809-publish-qualified-alpha-2-and-verify-public-consumers';
const need = (condition, code) => { if (!condition) throw new Error(code); };
const report = { schemaVersion: 'hadara.t0809.preservation.v1', ok: false, baseCommit: BASE, baselineSha256: BASELINE };
try {
  const names = ['root', 'baseline', 'artifact', 'original-artifact', 'cli'];
  const args = process.argv.slice(2), options = new Map();
  need(args.length === names.length * 2, 'ARGUMENTS_REQUIRED');
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i].slice(2);
    need(args[i] === `--${name}` && names.includes(name) && !options.has(name) && args[i + 1], 'ARGUMENTS_INVALID');
    options.set(name, path.resolve(args[i + 1]));
  }
  const root = options.get('root');
  const read = filename => { need(fs.lstatSync(filename).isFile(), 'REGULAR_FILE_REQUIRED'); return fs.readFileSync(filename); };
  const baselineBytes = read(options.get('baseline'));
  need(hash(baselineBytes) === BASELINE, 'BASELINE_CHANGED');
  const baseline = JSON.parse(baselineBytes);
  need(baseline.baseCommit === BASE && baseline.capsules === 806 && baseline.files.length === 6905
    && baseline.inventoryScope === 'complete prior capsule trees, including ignored regular files', 'BASELINE_SCOPE');
  const directories = [...new Set(baseline.files.map(file => file.path.split('/').slice(0, 2).join('/'))) ].sort();
  need(directories.length === 806 && directories.every(value => /^tasks\/T-\d{4}-[a-z0-9-]+$/.test(value) && value !== CURRENT), 'BASELINE_DIRECTORIES');
  const actual = [];
  function scan(relative) {
    const absolute = path.join(root, relative), stat = fs.lstatSync(absolute);
    if (stat.isDirectory()) for (const name of fs.readdirSync(absolute).sort()) scan(`${relative}/${name}`);
    else { need(stat.isFile(), 'PRIOR_ENTRY_TYPE_CHANGED'); const bytes = read(absolute); actual.push({ path: relative, sha256: hash(bytes), byteLength: bytes.length }); }
  }
  for (const directory of directories) scan(directory);
  actual.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  need(JSON.stringify(actual) === JSON.stringify(baseline.files), 'PRIOR_CAPSULE_BYTES_CHANGED');
  report.priorCapsules = { capsules: 806, files: actual.length, fullTreesIncluded: true, inventorySha256: hash(JSON.stringify(actual)), matched: true };
  report.candidates = names.filter(name => name.includes('artifact')).map(name => {
    const bytes = read(options.get(name));
    need(bytes.length === 663838 && hash(bytes) === TARBALL, 'RETAINED_CANDIDATE_CHANGED');
    return { role: name, sha256: TARBALL, byteLength: bytes.length };
  });
  const cli = options.get('cli'), cliBytes = read(cli);
  const result = spawnSync(process.execPath, [cli, 'store', 'authority', '--project', root, '--json'],
    { encoding: 'utf8', timeout: 60000, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const authority = JSON.parse(result.stdout || '{}');
  need(!result.error && result.status === 0 && authority.ok === true && authority.command === 'store.authority'
    && authority.authority === 'legacy-files' && authority.activationChanged === false
    && authority.domainWrites === false && Array.isArray(authority.writes) && authority.writes.length === 0, 'AUTHORITY_CHANGED');
  report.authority = { backend: 'legacy-files', domainWrites: false, cliSha256: hash(cliBytes) };
  report.verifierSha256 = hash(read(__filename));
  report.nodeVersion = process.versions.node;
  report.ok = true;
} catch (error) {
  report.issues = [{ code: /^[A-Z][A-Z0-9_]+$/.test(error.message) ? error.message : 'PRESERVATION_READ_FAILED' }];
}
process.stdout.write(JSON.stringify(report) + '\n');
process.exitCode = report.ok ? 0 : 1;
