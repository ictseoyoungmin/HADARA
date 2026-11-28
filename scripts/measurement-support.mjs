import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

export const digest = (bytes) => `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
export const round = (value) => Math.round(value * 1000) / 1000;

export function options(argv, allowed) {
  const result = new Map();
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index];
    if (!allowed.includes(name) || result.has(name) || argv[index + 1] === undefined) throw new Error(`Invalid or repeated option: ${name}`);
    result.set(name, argv[index + 1]);
  }
  return result;
}

export function integer(value, fallback, minimum = 1, maximum = 1000) {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) throw new Error(`Expected an integer from ${minimum} to ${maximum}.`);
  return parsed;
}

export function hostIdentity() {
  const cpu = os.cpus();
  return { node: process.version, executableSha256: digest(fs.readFileSync(process.execPath)),
    platform: process.platform, architecture: process.arch, osRelease: os.release(), cpuModel: cpu[0]?.model ?? null,
    logicalCpus: cpu.length, availableParallelism: os.availableParallelism(), totalMemoryBytes: os.totalmem(),
    hostFingerprint: digest(os.hostname()), loadAverage: os.loadavg(),
    note: 'One shared host; scheduler load and OS page cache are uncontrolled. No OS-cache-cold or hardware-general speed claim.' };
}

export function packageIdentity(cliPath, artifactPath) {
  const root = path.resolve(cliPath, '..', '..', '..');
  const packagePath = path.join(root, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
  const files = fileInventory(path.join(root, 'dist'));
  return { name: pkg.name, version: pkg.version, cliEntry: path.relative(root, cliPath),
    cliSha256: digest(fs.readFileSync(cliPath)), distDigest: files.digest, distFiles: files.files.length,
    packageJsonSha256: digest(fs.readFileSync(packagePath)),
    artifact: artifactPath ? { filename: path.basename(artifactPath), sha256: digest(fs.readFileSync(artifactPath)), byteLength: fs.statSync(artifactPath).size } : null,
    publication: 'No registry publication is inferred from a package version or local tarball.' };
}

export function runJson(cliPath, projectRoot, argv, timeoutMs = 120_000) {
  const fullArgv = [...argv];
  const separator = fullArgv.indexOf('--');
  fullArgv.splice(separator < 0 ? fullArgv.length : separator, 0, '--project', projectRoot, '--json');
  const started = performance.now();
  const child = spawnSync(process.execPath, [cliPath, ...fullArgv], {
    cwd: projectRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs, killSignal: 'SIGKILL', windowsHide: true
  });
  const durationMs = round(performance.now() - started);
  const stdout = child.stdout ?? '';
  let report = null;
  let parseError = null;
  try { report = JSON.parse(stdout); } catch (error) { parseError = error.message; }
  return { report, sample: { durationMs, exitCode: child.status, signal: child.signal, processError: child.error?.code ?? null,
    parseError, stdoutBytes: Buffer.byteLength(stdout), stdoutSha256: digest(stdout), stderrBytes: Buffer.byteLength(child.stderr ?? ''),
    outcome: summarizeReport(report) } };
}

export function summarizeReport(report) {
  if (!report) return { ok: false, issueCodes: ['MEASUREMENT_JSON_INVALID'] };
  const inspection = report.readModel?.inspection;
  const snapshot = report.readModel?.snapshot;
  const selectedSummary = report.summary?.selection === 'task' ? report.summary.tasks?.[0] : undefined;
  return { ok: report.ok === true, schemaVersion: report.schemaVersion, command: report.command,
    phase: report.phase ?? report.cockpit?.phase ?? null,
    totalTasks: inspection?.taskCount ?? report.summary?.taskCount ?? report.count ?? null,
    returnedTasks: inspection?.tasks?.length ?? report.summary?.tasks?.length ?? report.tasks?.length ?? null,
    truncated: inspection?.truncated ?? report.summary?.truncated ?? false, commitSequence: inspection?.commitSequence ?? null,
    selectedAlias: snapshot?.identity?.alias ?? report.readModel?.historical?.identity?.alias ?? selectedSummary?.alias ?? report.task?.id ?? null,
    selectedRevision: snapshot?.contentRevision?.revision ?? report.readModel?.historical?.contentRevision?.revision ?? selectedSummary?.revision ?? null,
    proofApplicability: snapshot?.proofApplicability ?? selectedSummary?.proofApplicability ?? null,
    counts: inspection?.counts ?? null,
    issueCodes: (report.issues ?? report.blockingIssues ?? []).map((issue) => issue.code).filter(Boolean) };
}

export function requireSuccess(result, label) {
  if (result.sample.exitCode !== 0 || result.report?.ok !== true) {
    throw new Error(`${label}: ${JSON.stringify(result.sample)}`);
  }
  return result.report;
}

export function summarizeSamples(samples) {
  const successful = samples.filter((sample) => sample.exitCode === 0 && sample.outcome?.ok && !sample.processError && !sample.parseError);
  const values = successful.map((sample) => sample.durationMs).sort((a, b) => a - b);
  const percentile = (p) => values.length ? values[Math.ceil(values.length * p) - 1] : null;
  return { count: samples.length, successful: values.length, failed: samples.length - values.length,
    p50Ms: percentile(0.5), p95Ms: values.length >= 30 ? percentile(0.95) : null, minMs: values[0] ?? null, maxMs: values.at(-1) ?? null,
    meanMs: values.length ? round(values.reduce((sum, value) => sum + value, 0) / values.length) : null,
    percentileMethod: 'nearest-rank over successful samples; failures remain in rawSamples and fail the report',
    sufficientForP95: values.length >= 30, rawSamples: samples };
}

export function fileInventory(root, files) {
  const rows = [];
  const visit = (relative) => {
    const absolute = path.join(root, relative);
    const stat = fs.lstatSync(absolute);
    if (stat.isDirectory()) for (const entry of fs.readdirSync(absolute).sort()) visit(path.join(relative, entry));
    else if (stat.isFile()) rows.push({ path: relative.split(path.sep).join('/'), bytes: stat.size, sha256: digest(fs.readFileSync(absolute)) });
    else throw new Error(`Measurement inventory does not follow symlinks or special files: ${relative}`);
  };
  if (files) for (const file of files) { if (fs.existsSync(path.join(root, file))) visit(file); }
  else visit('');
  rows.sort((a, b) => a.path.localeCompare(b.path));
  return { digest: digest(JSON.stringify(rows)), totalBytes: rows.reduce((sum, row) => sum + row.bytes, 0), files: rows };
}

export function git(root, argv) {
  const result = spawnSync('git', ['-C', root, ...argv], { encoding: 'utf8', timeout: 30_000, maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (result.error || result.status !== 0) throw new Error(`Git ${argv[0]} failed: ${result.error?.code ?? result.stderr}`);
  return result.stdout;
}

export function initializeGit(root) {
  git(root, ['init', '-q']);
  git(root, ['config', 'user.name', 'HADARA measurement fixture']);
  git(root, ['config', 'user.email', 'measurement@example.invalid']);
  git(root, ['add', '--all']);
  git(root, ['commit', '-qm', 'Freeze measurement fixture']);
}

export function trackedMarkdownSnapshot(root) {
  const files = git(root, ['ls-files', '-z']).split('\0').filter((name) => name.toLowerCase().endsWith('.md'));
  return new Map(files.map((name) => [name, fs.existsSync(path.join(root, name)) ? digest(fs.readFileSync(path.join(root, name))) : null]));
}

export function markdownChurn(root, before) {
  const after = trackedMarkdownSnapshot(root);
  const added = [...after.keys()].filter((name) => !before.has(name));
  const deleted = [...before.keys()].filter((name) => !after.has(name) || after.get(name) === null);
  const modified = [...after.keys()].filter((name) => before.has(name) && before.get(name) !== after.get(name) && after.get(name) !== null);
  const untracked = git(root, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter((name) => name.toLowerCase().endsWith('.md'));
  return { baseline: 'After init and source fixture creation; before capsule lifecycle.', trackedAdded: added, trackedModified: modified,
    trackedDeleted: deleted, trackedChangedCount: new Set([...added, ...modified, ...deleted]).size,
    untrackedMarkdownCreated: untracked,
    operationalMarkdownChangedOrCreated: [...new Set([...added, ...modified, ...deleted, ...untracked])].filter((name) => name.startsWith('tasks/') || name === 'docs/TASK_BOARD.md') };
}

export function saveReport(report, output) {
  const text = JSON.stringify(report, null, 2) + '\n';
  if (output) { fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true }); fs.writeFileSync(output, text); }
  process.stdout.write(text);
}
