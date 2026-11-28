import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

describe('read workflow measurement ownership', () => {
  it('uses the same CLI entry in fresh and retained processes and preserves unsuccessful samples', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-read-measurement-test-'));
    try {
      const cli = path.join(root, 'package/dist/cli/main.js');
      const project = path.join(root, 'fixture');
      fs.mkdirSync(path.dirname(cli), { recursive: true });
      fs.mkdirSync(project);
      fs.writeFileSync(path.join(root, 'package/package.json'), JSON.stringify({ name: 'measurement-fixture', version: '1.0.0' }));
      fs.writeFileSync(cli, `let calls=0;
async function main(args=process.argv.slice(2)) {
  calls++;
  const ok=!args.includes('missing');
  console.log(JSON.stringify({ok,command:'task.'+args[1],schemaVersion:'fixture.v1',
    readModel:{inspection:{taskCount:1,tasks:[{identity:{alias:'T-0001'}}],counts:{calls},truncated:false}},
    issues:ok?[]:[{code:'TASK_NOT_FOUND'}]}));
  if(!ok)process.exitCode=1;
}
exports.main=main;
if(require.main===module)main();\n`);
      const manifest = path.join(root, 'fixtures.json');
      fs.writeFileSync(manifest, JSON.stringify({ schemaVersion: 'hadara.readMeasurement.fixtures.v1', targets: [
        { label: 'present', projectRoot: project, taskId: 'T-0001' },
        { label: 'absent', projectRoot: project, taskId: 'missing' }
      ] }));
      const result = spawnSync(process.execPath, ['scripts/read-workflow-measurement.mjs', '--cli', cli, '--manifest', manifest,
        '--samples', '3', '--warmups', '1'], { cwd: process.cwd(), encoding: 'utf8', timeout: 20_000, maxBuffer: 4 * 1024 * 1024 });
      const report = JSON.parse(result.stdout);
      expect(result.status).toBe(1);
      expect(report.ok).toBe(false);
      const present = report.results.find((row: any) => row.fixture === 'present' && row.workload === 'status');
      const absent = report.results.find((row: any) => row.fixture === 'absent' && row.workload === 'status');
      expect(present.processCold.rawSamples.map((sample: any) => sample.outcome.counts.calls)).toEqual([1, 1, 1]);
      expect(present.processWarm.rawSamples.every((sample: any) => sample.outcome.counts.calls > 1)).toBe(true);
      expect(present.excludedWarmups).toHaveLength(1);
      expect(present.processCold).toMatchObject({ successful: 3, sufficientForP95: false, p95Ms: null });
      expect(present.processWarm).toMatchObject({ successful: 3, sufficientForP95: false, p95Ms: null });
      expect(absent.processCold).toMatchObject({ failed: 3, successful: 0, p50Ms: null, p95Ms: null });
      expect(absent.processWarm.rawSamples.every((sample: any) => sample.outcome.issueCodes.includes('TASK_NOT_FOUND'))).toBe(true);
      expect(report.definitions.processCold).toContain('OS cache is uncontrolled');
      expect(present.defaultStatusContext.stdoutBytes).toBeGreaterThan(0);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  }, 25_000);
});
