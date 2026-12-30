import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const outDir = path.resolve('dist-electron');
fs.mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: ['server.ts'],
  outfile: path.join(outDir, 'server.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  packages: 'external',
  external: ['vite'],
});

await build({
  entryPoints: ['electron/main.ts'],
  outfile: path.join(outDir, 'main.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron', './server.mjs'],
});

await build({
  entryPoints: ['electron/preload.ts'],
  outfile: path.join(outDir, 'preload.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
});

fs.copyFileSync(path.resolve('electron/worker.html'), path.join(outDir, 'worker.html'));
if (fs.existsSync(path.resolve('build/icon.ico'))) {
  fs.copyFileSync(path.resolve('build/icon.ico'), path.join(outDir, 'icon.ico'));
}
if (fs.existsSync(path.resolve('public/lemon-mark.svg'))) {
  fs.copyFileSync(path.resolve('public/lemon-mark.svg'), path.join(outDir, 'lemon-mark.svg'));
}
console.log('Electron build complete -> dist-electron/');
