import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const file = new URL('../dist/ui-hit.js', import.meta.url);
const digest = createHash('sha256').update(await readFile(file)).digest('hex');
await Promise.all([
  writeFile(new URL('../dist/ui-hit-artifact.js', import.meta.url), `export const uiHitArtifactSha256 = '${digest}';\n`),
  writeFile(new URL('../dist/ui-hit-artifact.d.ts', import.meta.url), 'export declare const uiHitArtifactSha256: string;\n'),
]);
