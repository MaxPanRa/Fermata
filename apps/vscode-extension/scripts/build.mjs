import * as esbuild from 'esbuild';
import { argv } from 'process';
import { resolve } from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const watch = argv.includes('--watch');

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const workspaceRoot = resolve(__dirname, '../../..');

const workspacePackages = [
  'shared',
  'logging',
  'locks',
  'memory',
  'agents',
  'routing',
  'tasks',
  'context',
  'mcp',
  'orchestrator',
  'core',
  'ui',
];

function buildWorkspacePackages() {
  for (const packageName of workspacePackages) {
    const packageDir = resolve(workspaceRoot, 'packages', packageName);

    execSync(`pnpm --dir "${packageDir}" build`, {
      cwd: workspaceRoot,
      stdio: 'inherit',
    });
  }
}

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
  // Allow esbuild to resolve transitive @fermata/* workspace packages
  // pnpm isolates them under packages/*/node_modules, not the workspace root
  nodePaths: [
    resolve(workspaceRoot, 'node_modules'),
    resolve(workspaceRoot, 'packages/core/node_modules'),
    resolve(workspaceRoot, 'packages/agents/node_modules'),
    resolve(workspaceRoot, 'packages/orchestrator/node_modules'),
    resolve(workspaceRoot, 'packages/tasks/node_modules'),
    resolve(workspaceRoot, 'packages/context/node_modules'),
    resolve(workspaceRoot, 'packages/routing/node_modules'),
    resolve(workspaceRoot, 'packages/memory/node_modules'),
    resolve(workspaceRoot, 'packages/locks/node_modules'),
    resolve(workspaceRoot, 'packages/logging/node_modules'),
    resolve(workspaceRoot, 'packages/shared/node_modules'),
    resolve(workspaceRoot, 'packages/mcp/node_modules'),
  ],
  // Resolve ESM-only workspace packages when bundling into CJS
  conditions: ['import', 'module', 'node', 'default'],
  mainFields: ['module', 'main'],
};

if (watch) {
  const ctx = await esbuild.context(extensionConfig);
  await ctx.watch();
  console.log('[esbuild] watching extension...');
} else {
  buildWorkspacePackages();
  await esbuild.build(extensionConfig);
  console.log('[esbuild] extension built');
}
