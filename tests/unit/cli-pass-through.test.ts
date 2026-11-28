import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main, normalizeGlobalArgs } from '../../src/cli/main';
import { createTaskCapsule } from '../../src/task/task-capsule';

const roots: string[] = [];
function project(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-cli-pass-through-'));
  roots.push(root);
  fs.mkdirSync(path.join(root, '.hadara'));
  fs.writeFileSync(path.join(root, '.hadara/scaffold.json'), JSON.stringify({ schemaVersion: 'hadara.projectScaffold.v1', hadaraProtocol: '0.4', profile: 'test' }));
  return root;
}
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = 0;
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('CLI child-command option ownership', () => {
  it('keeps leading global options before the pass-through boundary', () => {
    expect(normalizeGlobalArgs(['--project', '/parent', '--json', 'validation', 'run', '--task', 'T-0001', '--', 'child', '--project', '/child', '--json']))
      .toEqual(['validation', 'run', '--task', 'T-0001', '--project', '/parent', '--json', '--', 'child', '--project', '/child', '--json']);
  });

  it('executes child project/json/help flags literally in the selected parent project', async () => {
    const root = project();
    const task = createTaskCapsule(root, 'Verify argument ownership');
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    await main(['--project', root, '--json', 'validation', 'run', '--task', task.id, '--check', 'Literal child arguments', '--',
      process.execPath, '-e', 'console.log(JSON.stringify({cwd:process.cwd(),argv:process.argv.slice(1)}))', '--', '--project', '/not-the-hadara-project', '--json', '--help']);
    const report = JSON.parse(out.mock.calls.at(-1)![0] as string);
    expect(report).toMatchObject({ command: 'validation.run', ok: true, status: 'Passed', taskId: task.id });
    expect(JSON.parse(report.execution.capture.stdoutPreview)).toEqual({ cwd: root, argv: ['--project', '/not-the-hadara-project', '--json', '--help'] });
    expect(fs.existsSync(path.join(task.dir, 'evidence.jsonl'))).toBe(true);
  });

  it('does not let a child json flag change the parent output format', async () => {
    const root = project();
    const task = createTaskCapsule(root, 'Keep output ownership');
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    await main(['validation', 'run', '--project', root, '--task', task.id, '--check', 'Child output option', '--', process.execPath, '-e', 'console.log("child")', '--', '--json']);
    expect(out.mock.calls[0][0]).toBe(`[HADARA] validation run ${task.id}: Passed`);
  });
});
