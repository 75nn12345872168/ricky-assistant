import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const rootDir = resolve(process.cwd());
const outDir = resolve(rootDir, 'dist-electron');

export async function buildElectron() {
  mkdirSync(outDir, { recursive: true });

  await Promise.all([
    build({
      entryPoints: [resolve(rootDir, 'electron/main.ts')],
      outfile: resolve(outDir, 'main.mjs'),
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      sourcemap: true,
      external: ['electron', 'dotenv', '@google/genai', 'ws', 'sql.js'],
    }),
    build({
      entryPoints: [resolve(rootDir, 'electron/preload.ts')],
      outfile: resolve(outDir, 'preload.cjs'),
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      sourcemap: true,
      external: ['electron'],
    }),
  ]);
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename);

if (isDirectRun) {
  buildElectron()
    .then(() => {
      console.log('[build-electron] Compiled main.mjs and preload.cjs');
    })
    .catch((err) => {
      console.error('[build-electron] Failed:', err);
      process.exit(1);
    });
}
