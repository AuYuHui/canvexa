import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const limit = 1000;
const files = new Set(execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
  cwd: root, encoding: 'utf8',
}).split('\0').filter(Boolean));
const decoder = new TextDecoder('utf-8', { fatal: true });
const violations = [];

for (const file of files) {
  // The dependency lock and captured acceptance evidence are tool output.
  if (file === 'pnpm-lock.yaml' || file.split('/').includes('evidence')) continue;
  const path = root + file;
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) continue;
  const bytes = readFileSync(path);
  if (bytes.includes(0)) continue;
  let source;
  try {
    source = decoder.decode(bytes);
  } catch {
    continue;
  }
  const lines = source.split(/\r\n|\n|\r/).length - Number(source === '' || /[\r\n]$/.test(source));
  if (lines > limit) violations.push(`${file}: ${lines}`);
}

if (violations.length) {
  console.error(`Files exceeding ${limit} lines:\n${violations.sort().join('\n')}`);
  process.exitCode = 1;
}
