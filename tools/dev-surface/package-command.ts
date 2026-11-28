import fs from 'node:fs';
import path from 'node:path';

export interface PackageCommandLaunch {
  command: string;
  args: string[];
}

/** Resolve only the two known npm wrappers; never interpret arguments with a shell. */
export function preparePackageCommand(command: string, args: string[], options: {
  platform?: NodeJS.Platform;
  nodeExecutable?: string;
  env?: NodeJS.ProcessEnv;
  isFile?: (candidate: string) => boolean;
} = {}): PackageCommandLaunch {
  if ((options.platform ?? process.platform) !== 'win32') return { command, args };
  const windows = path.win32;
  const name = windows.basename(command).toLowerCase();
  if (name !== 'npm.cmd' && name !== 'hadara.cmd') return { command, args };
  const node = options.nodeExecutable ?? process.execPath;
  const env = options.env ?? process.env;
  const isFile = options.isFile ?? ((candidate: string) => {
    try { return fs.statSync(candidate).isFile(); } catch { return false; }
  });
  let entry: string | undefined;
  if (name === 'hadara.cmd') {
    if (!windows.isAbsolute(command)) throw new Error('Installed HADARA must be selected by its absolute isolated prefix.');
    entry = windows.join(windows.dirname(command), 'node_modules', 'hadara', 'dist', 'cli', 'main.js');
  } else {
    const searchPath = env.PATH ?? Object.entries(env).find(([key]) => key.toLowerCase() === 'path')?.[1] ?? '';
    const shim = windows.isAbsolute(command) ? command
      : searchPath.split(';').filter(Boolean).map(directory => windows.join(directory.replace(/^"(.*)"$/, '$1'), 'npm.cmd')).find(isFile);
    if (shim) entry = windows.join(windows.dirname(shim), 'node_modules', 'npm', 'bin', 'npm-cli.js');
    else if (env.npm_execpath && windows.isAbsolute(env.npm_execpath) && windows.basename(env.npm_execpath).toLowerCase() === 'npm-cli.js') entry = env.npm_execpath;
    else entry = windows.join(windows.dirname(node), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  }
  if (!isFile(entry)) throw new Error('The selected Windows package wrapper has no corresponding JavaScript entrypoint.');
  return { command: node, args: [entry, ...args] };
}
