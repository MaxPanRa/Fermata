import * as esbuild from 'esbuild';
import { argv } from 'process';
import { resolve } from 'path';
import { fileURLToPath } from 'url';

const watch = argv.includes('--watch');

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const workspaceRoot = resolve(__dirname, '../../..');

/** Build configuration for the webview (browser, IIFE React app) */
const webviewConfig = {
  entryPoints: ['src/webview/index.tsx'],
  bundle: true,
  outfile: 'media/webview.js',
  platform: 'browser',
  target: 'es2020',
  format: 'iife',
  sourcemap: watch,
  minify: !watch,
  jsx: 'automatic',
  // Allow resolution of @fermata/* workspace packages
  nodePaths: [
    resolve(workspaceRoot, 'node_modules'),
    resolve(workspaceRoot, 'packages/ui/node_modules'),
    resolve(workspaceRoot, 'packages/shared/node_modules'),
  ],
  conditions: ['import', 'module', 'browser', 'default'],
  mainFields: ['module', 'browser', 'main'],
  define: {
    'process.env.NODE_ENV': watch ? '"development"' : '"production"',
  },
  loader: {
    '.svg': 'dataurl',
    '.png': 'dataurl',
  },
};

if (watch) {
  const ctx = await esbuild.context(webviewConfig);
  await ctx.watch();
  console.log('[esbuild] watching webview...');
} else {
  await esbuild.build(webviewConfig);
  console.log('[esbuild] webview built');
}
