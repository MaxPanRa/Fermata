import * as esbuild from 'esbuild';
import { argv } from 'process';

const watch = argv.includes('--watch');

/** Build configuration for the webview (browser, ESM React app) */
const webviewConfig = {
  entryPoints: ['src/webview/index.tsx'],
  bundle: true,
  outfile: 'media/webview.js',
  platform: 'browser',
  target: 'es2020',
  format: 'iife',
  sourcemap: watch,
  minify: !watch,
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
