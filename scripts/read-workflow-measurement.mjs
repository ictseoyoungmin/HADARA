#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { digest, hostIdentity, integer, options, packageIdentity, round, runJson, saveReport, summarizeReport, summarizeSamples } from './measurement-support.mjs';

// This harness never drops kernel caches or retains a database connection.
const args = options(process.argv.slice(2), ['--cli', '--artifact', '--manifest', '--samples', '--warmups', '--timeout-ms', '--output', '--label', '--worker', '--status-detail', '--targets', '--diagnostics']);
const cli = path.resolve(args.get('--cli') ?? 'dist/cli/main.js');
const sampleCount = integer(args.get('--samples'), 30);
const warmups = integer(args.get('--warmups'), 3, 0, 100);
const timeoutMs = integer(args.get('--timeout-ms'), 120_000, 100, 3_600_000);
const statusDetail = args.get('--status-detail') ?? 'full';
if (!['full', 'fast', 'default'].includes(statusDetail)) throw new Error('--status-detail must be full, fast or default.');
const diagnostics = args.get('--diagnostics') ?? 'include';
if (!['include', 'skip'].includes(diagnostics)) throw new Error('--diagnostics must be include or skip.');
const manifestPath = path.resolve(args.get('--manifest') ?? '');
const manifestBytes = fs.readFileSync(manifestPath);
const manifest = JSON.parse(manifestBytes);
if (manifest.schemaVersion !== 'hadara.readMeasurement.fixtures.v1' || !Array.isArray(manifest.targets) || !manifest.targets.length) throw new Error('A fixture manifest with targets is required.');
const names = new Set();
for (const target of manifest.targets) {
  if (!target.label || names.has(target.label) || !path.isAbsolute(target.projectRoot) || !target.taskId) throw new Error('Targets require distinct labels, absolute projectRoot and taskId.');
  names.add(target.label);
}
const selectedLabels = args.has('--targets') ? args.get('--targets').split(',') : [...names];
if (selectedLabels.some((label) => !names.has(label))) throw new Error('--targets contains an unknown fixture label.');
const scenarios = manifest.targets.filter((target) => selectedLabels.includes(target.label)).flatMap((target) => [
  { id: `${target.label}/status`, target, argv: ['task', 'status', '--task', target.taskId, ...(statusDetail === 'default' ? [] : ['--detail', statusDetail])] },
  { id: `${target.label}/list`, target, argv: ['task', 'list'] }
]);

if (args.get('--worker') === 'warm') await warmWorker();
else await benchmark();

async function benchmark() {
  const startedAt = new Date().toISOString();
  const host = hostIdentity();
  const cold = new Map(scenarios.map((scenario) => [scenario.id, []]));
  // Every recorded cold sample starts a fresh Node process, including import/startup/output.
  for (let roundIndex = 0; roundIndex < sampleCount; roundIndex++) {
    const ordered = roundIndex % 2 ? [...scenarios].reverse() : scenarios;
    for (const scenario of ordered) {
      const { sample } = runJson(cli, scenario.target.projectRoot, scenario.argv, timeoutMs);
      cold.get(scenario.id).push({ sample: roundIndex + 1, ...sample });
    }
    process.stderr.write(`process-cold round ${roundIndex + 1}/${sampleCount}\n`);
  }
  const worker = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--worker', 'warm', '--cli', cli,
    '--manifest', manifestPath, '--samples', String(sampleCount), '--warmups', String(warmups), '--timeout-ms', String(timeoutMs), '--status-detail', statusDetail, '--targets', selectedLabels.join(','), '--diagnostics', diagnostics], {
    encoding: 'utf8', timeout: timeoutMs * scenarios.length * (sampleCount + warmups + 1), maxBuffer: 64 * 1024 * 1024, killSignal: 'SIGKILL'
  });
  let warm;
  try { warm = JSON.parse(worker.stdout); } catch { warm = { error: worker.error?.code ?? `warm worker exit ${worker.status}`, results: [] }; }
  if (worker.stderr) process.stderr.write(worker.stderr);
  const results = scenarios.map((scenario) => {
    const row = warm.results?.find((item) => item.id === scenario.id);
    return { fixture: scenario.target.label, workload: scenario.id.split('/').at(-1),
      argv: [...scenario.argv, '--project', '<fixture>', '--json'], fixtureIdentity: scenario.target.identity ?? null,
      processCold: summarizeSamples(cold.get(scenario.id)), processWarm: summarizeSamples(row?.samples ?? []),
      excludedWarmups: row?.warmups ?? [], diagnosticReadPass: row?.reads ?? null, defaultStatusContext: row?.defaultStatusContext ?? null };
  });
  const ok = !warm.error && results.every((row) => row.processCold.successful === sampleCount && row.processWarm.successful === sampleCount
    && row.excludedWarmups.every((sample) => sample.exitCode === 0 && sample.outcome.ok && !sample.processError && !sample.parseError)
    && (!row.diagnosticReadPass || row.diagnosticReadPass.outcome.ok) && (!row.defaultStatusContext || row.defaultStatusContext.outcome.ok));
  const report = { schemaVersion: 'hadara.readWorkflow.measurement.v1', ok, label: args.get('--label') ?? 'local-observation',
    startedAt, completedAt: new Date().toISOString(), host, package: packageIdentity(cli, args.get('--artifact')),
    fixtureManifestSha256: digest(manifestBytes), samplesPerWorkloadAndMode: sampleCount, excludedWarmupsPerWorkload: warmups, statusDetail, diagnostics,
    definitions: {
      processCold: 'A fresh Node CLI process for every sample; wall time includes process startup, imports, JSON serialization and pipe output. OS cache is uncontrolled.',
      processWarm: 'The identical exported CLI main(args) in one retained Node process after per-workload warmups. Each invocation opens and closes its normal connections and rechecks authority.',
      functionalDifferences: 'Legacy list returns all tasks. Project DB list returns the public bounded Board (default 100) with total count and truncation. Selected native DB status evaluates current source/proof. Legacy fast status defers readiness, while legacy full status includes close-grade checks. An extra untimed default-status pass records the ordinary context payload independently of the selected benchmark detail.',
      diagnostics: 'One separate untimed instrumented warm invocation counts JavaScript filesystem API calls under the fixture root. Native SQLite I/O and kernel reads are not observable here; readFileSync and readSync byte counters must not be added together.',
      interpretation: 'Compare the same fixture, workload, mode and supported output semantics. Synthetic empty-native scale fixtures are not substitutes for executed external workflows. Failed samples are retained; no percentile substitutes for a functional gate.'
    }, results, workerError: warm.error ?? null };
  saveReport(report, args.get('--output'));
  if (!ok) process.exitCode = 1;
}

async function warmWorker() {
  const require = createRequire(import.meta.url);
  const { main } = require(cli);
  if (typeof main !== 'function') throw new Error('The selected built CLI must export main(args).');
  const rows = new Map(scenarios.map((scenario) => [scenario.id, { id: scenario.id, samples: [], warmups: [] }]));
  const write = process.stdout.write;
  async function invoke(scenario) {
    let stdout = '';
    process.stdout.write = function (chunk, encoding, callback) {
      stdout += Buffer.isBuffer(chunk) ? chunk.toString(typeof encoding === 'string' ? encoding : 'utf8') : String(chunk);
      if (typeof encoding === 'function') encoding();
      else callback?.();
      return true;
    };
    process.exitCode = undefined;
    const previousCwd = process.cwd();
    process.chdir(scenario.target.projectRoot);
    const started = performance.now();
    let processError = null;
    try { await main([...scenario.argv, '--project', scenario.target.projectRoot, '--json']); }
    catch (error) { processError = error.code ?? error.name; }
    const durationMs = round(performance.now() - started);
    process.chdir(previousCwd);
    process.stdout.write = write;
    let report = null;
    let parseError = null;
    try { report = JSON.parse(stdout); } catch (error) { parseError = error.message; }
    return { durationMs, exitCode: process.exitCode ?? 0, processError, parseError,
      stdoutBytes: Buffer.byteLength(stdout), stdoutSha256: digest(stdout), outcome: summarizeReport(report) };
  }
  for (let roundIndex = 0; roundIndex < warmups + sampleCount; roundIndex++) {
    const ordered = roundIndex % 2 ? [...scenarios].reverse() : scenarios;
    for (const scenario of ordered) {
      const sample = await invoke(scenario);
      const row = rows.get(scenario.id);
      (roundIndex < warmups ? row.warmups : row.samples).push({ sample: roundIndex < warmups ? roundIndex + 1 : roundIndex - warmups + 1, ...sample });
    }
    process.stderr.write(`process-warm round ${roundIndex + 1}/${warmups + sampleCount}\n`);
  }
  for (const scenario of diagnostics === 'include' ? scenarios : []) {
    const counter = instrumentProjectReads(scenario.target.projectRoot);
    try { const sample = await invoke(scenario); rows.get(scenario.id).reads = { ...counter.result(), outcome: sample.outcome }; }
    finally { counter.restore(); }
    if (scenario.id.endsWith('/status')) {
      const sample = await invoke({ ...scenario, argv: ['task', 'status', '--task', scenario.target.taskId] });
      rows.get(scenario.id).defaultStatusContext = { stdoutBytes: sample.stdoutBytes, outcome: sample.outcome };
    }
  }
  process.exitCode = undefined;
  process.stdout.write(JSON.stringify({ results: [...rows.values()] }) + '\n');
}

function instrumentProjectReads(root) {
  const originals = Object.fromEntries(['readFileSync', 'readSync', 'openSync', 'closeSync', 'readdirSync', 'lstatSync', 'statSync', 'existsSync'].map((name) => [name, fs[name]]));
  const descriptors = new Map();
  const files = new Set();
  const counts = { readFileSyncCalls: 0, readFileSyncBytes: 0, readSyncCalls: 0, readSyncBytes: 0, readdirSyncCalls: 0, lstatSyncCalls: 0, statSyncCalls: 0, existsSyncCalls: 0 };
  const local = (target) => {
    if (typeof target === 'number') return descriptors.get(target);
    if (typeof target !== 'string' && !Buffer.isBuffer(target)) return undefined;
    const absolute = path.resolve(String(target));
    return absolute === root || absolute.startsWith(root + path.sep) ? absolute : undefined;
  };
  fs.openSync = function (target, ...rest) { const fd = originals.openSync.call(fs, target, ...rest); const file = local(target); if (file) descriptors.set(fd, file); return fd; };
  fs.closeSync = function (fd) { descriptors.delete(fd); return originals.closeSync.call(fs, fd); };
  fs.readFileSync = function (target, ...rest) { const value = originals.readFileSync.call(fs, target, ...rest); const file = local(target); if (file) { files.add(file); counts.readFileSyncCalls++; counts.readFileSyncBytes += Buffer.byteLength(value); } return value; };
  fs.readSync = function (fd, ...rest) { const bytes = originals.readSync.call(fs, fd, ...rest); const file = local(fd); if (file) { files.add(file); counts.readSyncCalls++; counts.readSyncBytes += bytes; } return bytes; };
  for (const name of ['readdirSync', 'lstatSync', 'statSync', 'existsSync']) fs[name] = function (target, ...rest) { if (local(target)) counts[`${name}Calls`]++; return originals[name].call(fs, target, ...rest); };
  return { result: () => ({ ...counts, uniqueProjectFilesRead: files.size }), restore: () => { for (const [name, fn] of Object.entries(originals)) fs[name] = fn; } };
}
