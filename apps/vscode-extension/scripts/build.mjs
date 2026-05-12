import * as esbuild from 'esbuild';
import { argv } from 'process';

const watch = argv.includes('--watch');

/** Build configuration for the extension host (Node.js, CommonJS) */
const extensionConfig = {
  entryPoints: ['src/extension.ts'],
  bundle: true,
  outfile: 'dist/extension.js',
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  external: ['vscode'],
  sourcemap: true,
  minify: !watch,
};

if (watch) {
  const ctx = await esbuild.context(extensionConfig);
  await ctx.watch();
  console.log('[esbuild] watching extension...');
} else {
  await esbuild.build(extensionConfig);
  console.log('[esbuild] extension built');
}
