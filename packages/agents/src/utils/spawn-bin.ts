import { existsSync, readFileSync } from 'node:fs';
import { basename, delimiter, dirname, extname, join } from 'node:path';

export function resolveBin(command: string): string {
  if (existsSync(command)) return normalizeWindowsScript(command);

  const extensions = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', '.ps1', ''] : [''];

  const pathDirs = (process.env['PATH'] ?? '').split(delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    for (const extension of extensions) {
      const candidate = join(dir, command.endsWith(extension) ? command : `${command}${extension}`);
      if (existsSync(candidate)) return normalizeWindowsScript(candidate);
    }
  }

  return command;
}

function normalizeWindowsScript(candidate: string): string {
  if (process.platform !== 'win32') return candidate;

  const extension = extname(candidate).toLowerCase();
  if (extension !== '.ps1') return candidate;

  const base = candidate.slice(0, -extension.length);
  for (const alternative of [`${base}.cmd`, `${base}.exe`, `${base}.bat`]) {
    if (existsSync(alternative)) return alternative;
  }

  const npmBinName = base.split(/[\\/]/).pop();
  if (npmBinName) {
    const jsEntrypoint = join(dirname(candidate), 'node_modules', 'opencode-ai', 'bin', npmBinName);
    if (existsSync(jsEntrypoint)) return `${process.execPath}|${jsEntrypoint}`;
  }

  return candidate;
}

export function resolveBinArgs(command: string, args: string[]): readonly [string, string[]] {
  const resolved = resolveBin(command);
  const nativeCli = resolveNativeCliExe(resolved);
  if (nativeCli) return [nativeCli, args];

  const nodeScript = resolveNodeCliScript(resolved);
  if (nodeScript) return [process.execPath, [nodeScript, ...args]];

  const marker = '|';
  if (resolved.includes(marker)) {
    const [bin, script] = resolved.split(marker);
    if (bin && script) return [bin, [script, ...args]];
  }

  // For .cmd wrappers we can't otherwise resolve, read the file and extract the
  // underlying Node.js script path. This avoids spawning through cmd.exe which
  // can create a visible console window on Windows even with windowsHide:true.
  if (process.platform === 'win32' && extname(resolved).toLowerCase() === '.cmd') {
    const script = resolveFromCmdFileContent(resolved);
    if (script) return [process.execPath, [script, ...args]];
  }

  return [resolved, args];
}

function resolveNodeCliScript(resolved: string): string | undefined {
  if (process.platform !== 'win32') return undefined;

  const extension = extname(resolved).toLowerCase();
  const name = basename(resolved, extension).toLowerCase();
  if (extension === '.exe') return undefined;

  const root = dirname(resolved);
  const candidatesByName: Record<string, string[]> = {
    codex: [join(root, 'node_modules', '@openai', 'codex', 'bin', 'codex.js')],
    opencode: [join(root, 'node_modules', 'opencode-ai', 'bin', 'opencode')],
  };

  return candidatesByName[name]?.find((candidate) => existsSync(candidate));
}

function resolveNativeCliExe(resolved: string): string | undefined {
  if (process.platform !== 'win32') return undefined;

  const extension = extname(resolved).toLowerCase();
  const name = basename(resolved, extension).toLowerCase();
  if (extension === '.exe') return resolved;

  const root = dirname(resolved);
  const candidatesByName: Record<string, string[]> = {
    codex: codexNativeCandidates(root),
    claude: [join(root, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')],
    opencode: [
      join(
        root,
        'node_modules',
        'opencode-ai',
        'node_modules',
        'opencode-windows-x64',
        'bin',
        'opencode.exe',
      ),
      join(
        root,
        'node_modules',
        'opencode-ai',
        'node_modules',
        'opencode-windows-x64-baseline',
        'bin',
        'opencode.exe',
      ),
    ],
  };

  return candidatesByName[name]?.find((candidate) => existsSync(candidate));
}

/**
 * Reads a Windows .cmd npm wrapper and extracts the underlying Node.js script path.
 * Standard npm wrappers contain a line like:
 *   node "%~dp0\node_modules\@scope\pkg\bin\script" %*
 * or equivalently with a bare path when used in global installs.
 */
function resolveFromCmdFileContent(cmdPath: string): string | undefined {
  try {
    const content = readFileSync(cmdPath, 'utf8');
    // Match: node "path\to\script.js" or node %~dp0\path\to\script
    const match =
      content.match(/node(?:\.exe)?\s+"([^"]+)"/i) ??
      content.match(/node(?:\.exe)?\s+(%~dp0[\\/][^\s%]+)/i);

    if (!match?.[1]) return undefined;

    let scriptPath = match[1];
    // Resolve %~dp0 to the directory containing the .cmd file
    scriptPath = scriptPath.replace(/%~dp0[\\/]?/gi, dirname(cmdPath) + '/');
    scriptPath = scriptPath.replace(/\\/g, '/');

    return existsSync(scriptPath) ? scriptPath : undefined;
  } catch {
    return undefined;
  }
}

function codexNativeCandidates(root: string): string[] {
  const targetTriple =
    process.arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
  const packageName =
    process.arch === 'arm64' ? '@openai/codex-win32-arm64' : '@openai/codex-win32-x64';

  return [
    join(
      root,
      'node_modules',
      '@openai',
      'codex',
      'node_modules',
      packageName,
      'vendor',
      targetTriple,
      'codex',
      'codex.exe',
    ),
    join(root, 'node_modules', '@openai', 'codex', 'vendor', targetTriple, 'codex', 'codex.exe'),
  ];
}
