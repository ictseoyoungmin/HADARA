#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileInventory, git, initializeGit, integer, options, packageIdentity, requireSuccess, runJson } from './measurement-support.mjs';

const args = options(process.argv.slice(2), ['--cli', '--artifact', '--output-root', '--native-counts', '--historical-source', '--historical-ref', '--historical-task']);
const cli = path.resolve(args.get('--cli') ?? 'dist/cli/main.js');
const output = path.resolve(args.get('--output-root') ?? '');
if (!args.get('--output-root') || fs.existsSync(output)) throw new Error('--output-root must name a new directory. Fixtures never overwrite an existing project.');
const counts = (args.get('--native-counts') ?? '1000,10000').split(',').filter(Boolean).map((value) => integer(value, 0, 1, 10000));
if (new Set(counts).size !== counts.length) throw new Error('Native fixture sizes must be distinct.');
fs.mkdirSync(output, { recursive: true });
const require = createRequire(import.meta.url);
const { openOperationalSqliteStore } = require(path.resolve(cli, '..', '..', 'storage/sqlite-operational-store.js'));
const targets = [];
for (const count of counts) {
  const root = path.join(output, `native-${count}`);
  fs.mkdirSync(root);
  const plan = requireSuccess(runJson(cli, root, ['init', '--preset', 'minimal']), 'init plan');
  requireSuccess(runJson(cli, root, ['init', '--preset', 'minimal', '--execute', '--plan-hash', plan.planHash]), 'init execute');
  fs.writeFileSync(path.join(root, 'fixture.cjs'), 'module.exports = "Synthetic read-scaling fixture; no completed work is asserted.";\n');
  initializeGit(root);
  const binding = JSON.parse(fs.readFileSync(path.join(root, '.hadara/store/binding.json'), 'utf8'));
  const store = openOperationalSqliteStore(path.join(root, binding.dbPath), { expectedProjectId: binding.store.projectId, readOnly: false });
  let last;
  try {
    // Legitimate domain writes in an isolated scale fixture. Seeding latency is not a user-workflow result.
    for (let index = 1; index <= count; index++) {
      last = store.mutate({ kind: 'capsule.create', ...(index === 10000 ? { alias: 'T-0000' } : {}), content: { title: `Synthetic native capsule ${index}`,
        goalMarkdown: 'Synthetic read scaling only; no real task completion is claimed.', scopeMarkdown: 'Fixed-size authored content.',
        planMarkdown: '', notesMarkdown: '', acceptance: [], validationChecks: [], risks: [], handoff: [] } }, {
        projectId: binding.store.projectId, storeId: binding.store.storeId, storeGeneration: binding.store.generation,
        actorId: 'measurement-fixture', workspaceId: binding.workspaceId, operationId: `seed:${index}`, requestKey: `seed:${index}` });
      if (index % 1000 === 0) process.stderr.write(`seeded ${index}/${count} native capsules\n`);
    }
  } finally { store.close(); }
  const dbBytes = fs.statSync(path.join(root, binding.dbPath)).size;
  targets.push({ label: `native-${count}`, projectRoot: root, taskId: count === 10000 ? 'T-9999' : last.receipt.alias,
    identity: { kind: 'synthetic-native-scale', nativeCapsules: count, historicalCapsules: 0, evidence: 0, proofs: 0,
      selectedRevision: 1, dbBytes, source: fileInventory(root, ['fixture.cjs']).digest, automaticAliases: Math.min(9999, count), explicitAliases: count === 10000 ? ['T-0000'] : [],
      preparation: 'Actual default Init v1, then one legal store capsule.create transaction per capsule. Automatic allocation stops at 9999; the 10000 fixture explicitly uses the supported remaining T-0000 alias. No completed-work or CLI creation-throughput claim.' } });
  fs.writeFileSync(path.join(output, 'fixtures.json'), JSON.stringify({ schemaVersion: 'hadara.readMeasurement.fixtures.v1', preparationPackage: packageIdentity(cli, args.get('--artifact')), targets }, null, 2) + '\n');
}

if (args.has('--historical-source')) {
  const source = path.resolve(args.get('--historical-source'));
  const ref = git(source, ['rev-parse', args.get('--historical-ref') ?? 'HEAD']).trim();
  const archive = path.join(output, 'historical-source.tar');
  git(source, ['archive', '--format=tar', '-o', archive, ref]);
  const originals = [];
  for (const label of ['historical-files', 'historical-migrated']) {
    const root = path.join(output, label);
    fs.mkdirSync(root);
    const extracted = spawnSync('tar', ['-xf', archive, '-C', root], { encoding: 'utf8', timeout: 120_000 });
    if (extracted.status !== 0 || extracted.error) throw new Error(`Archive extraction failed: ${extracted.stderr}`);
    initializeGit(root);
    const inventory = fileInventory(root, ['tasks', 'docs/TASK_BOARD.md']);
    const capsuleCount = fs.readdirSync(path.join(root, 'tasks')).filter((name) => /^T-\d+/.test(name) && fs.statSync(path.join(root, 'tasks', name)).isDirectory()).length;
    const identity = { kind: label, sourceCommit: ref, capsuleFiles: inventory.files.length, capsuleBytes: inventory.totalBytes,
      capsuleInventoryDigest: inventory.digest, historicalCapsules: capsuleCount, nativeCapsules: 0 };
    originals.push(identity.capsuleInventoryDigest);
    if (label === 'historical-migrated') {
      const projectId = 'project:s7-frozen-history-measurement';
      const plan = requireSuccess(runJson(cli, root, ['store', 'migrate', '--project-id', projectId], 600_000), 'migration plan');
      const result = requireSuccess(runJson(cli, root, ['store', 'migrate', '--project-id', projectId, '--execute', '--plan-hash', plan.planHash, '--known-writers-stopped'], 600_000), 'migration execute');
      identity.migration = { schemaVersion: result.store?.schemaVersion, summary: result.summary ?? null };
      const after = fileInventory(root, ['tasks', 'docs/TASK_BOARD.md']);
      if (after.digest !== inventory.digest) throw new Error('Migration modified retained historical capsule bytes.');
      git(root, ['add', '--all']);
      git(root, ['commit', '-qm', 'Freeze explicit schema-4 migration']);
    }
    targets.push({ label, projectRoot: root, taskId: args.get('--historical-task') ?? 'T-0806', identity });
  }
  if (originals[0] !== originals[1]) throw new Error('Historical file and migrated fixtures differ.');
}
const manifest = { schemaVersion: 'hadara.readMeasurement.fixtures.v1', preparationPackage: packageIdentity(cli, args.get('--artifact')), targets };
fs.writeFileSync(path.join(output, 'fixtures.json'), JSON.stringify(manifest, null, 2) + '\n');
process.stdout.write(JSON.stringify({ ok: true, manifest: path.join(output, 'fixtures.json'), targets: targets.map(({ projectRoot, ...target }) => target) }, null, 2) + '\n');
