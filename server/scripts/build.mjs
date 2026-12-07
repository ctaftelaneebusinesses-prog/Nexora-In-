// Bundles the API into server/dist/index.js. The shared package is TypeScript source, so it is
// compiled into the bundle; everything from npm stays external.
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { dependencies } = JSON.parse(readFileSync(`${root}/package.json`, 'utf8'));

await build({
  absWorkingDir: root,
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  external: Object.keys(dependencies)
    .filter((name) => name !== '@nexora/shared')
    .flatMap((name) => [name, `${name}/*`]),
});
console.log('Built server/dist/index.js');
