const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');

/** HADARA artifacts contain ordinary files only. Inspect tar bytes without extracting paths or links. */
function verifyInstalledPackageContents(bytes, installed) {
  const archive = gunzipSync(bytes, { maxOutputLength: 64 * 1024 * 1024 });
  const expected = new Map();
  for (let offset = 0; offset + 512 <= archive.length;) {
    const header = archive.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) break;
    const field = (start, length) => header.subarray(start, start + length).toString('utf8').replace(/\0.*$/, '').trim();
    const sizeText = field(124, 12);
    const checksumText = field(148, 8);
    const checksum = header.reduce((sum, byte, index) => sum + (index >= 148 && index < 156 ? 32 : byte), 0);
    if (!/^[0-7]+$/.test(sizeText) || !/^[0-7]+$/.test(checksumText) || checksum !== Number.parseInt(checksumText, 8)) throw new Error('Invalid tar header.');
    const size = Number.parseInt(sizeText, 8);
    const name = [field(345, 155), field(0, 100)].filter(Boolean).join('/');
    const type = header[156];
    offset += 512;
    if (!Number.isSafeInteger(size) || offset + size > archive.length) throw new Error('Truncated tar entry.');
    if (type !== 0 && type !== 48 && type !== 53) throw new Error('Package artifact must contain ordinary files and directories only.');
    if (type !== 53) {
      const relative = name.startsWith('package/') ? name.slice('package/'.length) : '';
      if (!relative || relative.includes('\\') || relative.split('/').some(part => !part || part === '.' || part === '..') || expected.has(relative)) throw new Error('Invalid or duplicate package path.');
      expected.set(relative, crypto.createHash('sha256').update(archive.subarray(offset, offset + size)).digest('hex'));
    }
    offset += Math.ceil(size / 512) * 512;
  }
  if (!expected.has('package.json') || !expected.has('dist/cli/main.js')) throw new Error('Package entrypoints are missing.');
  const actual = new Set();
  const visit = (directory, relative = '') => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const relativeFile = relative ? `${relative}/${entry.name}` : entry.name;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(absolute, relativeFile);
      else if (entry.isFile()) {
        if (crypto.createHash('sha256').update(fs.readFileSync(absolute)).digest('hex') !== expected.get(relativeFile)) throw new Error('Installed bytes differ.');
        actual.add(relativeFile);
      } else throw new Error('Installed links are outside the package content profile.');
    }
  };
  visit(installed);
  if (actual.size !== expected.size) throw new Error('Installed package inventory differs.');
  const digest = crypto.createHash('sha256');
  for (const [file, hash] of [...expected].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) digest.update(file).update('\0').update(hash).update('\0');
  return { digest: `sha256:${digest.digest('hex')}`, files: actual.size };
}

module.exports = { verifyInstalledPackageContents };
