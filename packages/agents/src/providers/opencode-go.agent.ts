import type {
  AgentExecutionOptions,
  AgentTaskResult,
  AgentStreamChunk,
  Task,
} from '@fermata/shared';
import { spawn, type ChildProcess } from 'node:child_process';
import { BaseAgent } from '../base-agent.js';
import { resolveBinArgs } from '../utils/spawn-bin.js';

interface OpenCodeHealthResponse {
  healthy: boolean;
  version: string;
}

interface OpenCodeGoRuntimeConfig {
  readonly binPath: string;
  readonly hostname: string;
  readonly port: number;
  readonly agentName: string | undefined;
  readonly model: string | undefined;
  readonly cwd: string | undefined;
}

export interface OpenCodeGoAgentConfig {
  readonly binPath?: string;
  readonly hostname?: string;
  readonly port?: number;
  readonly agentName?: string;
  readonly model?: string;
  readonly cwd?: string;
}

let serverProcess: ChildProcess | null = null;
let serverStartPromise: Promise<void> | null = null;

export function stopOpenCodeGoServer(): void {
  serverStartPromise = null;
  if (!serverProcess) return;

  serverProcess.kill('SIGTERM');
  serverProcess = null;
}

/**
 * Runs tasks through OpenCode GO by keeping an opencode server warm and attaching CLI runs to it.
 * Uses OPENCODE_BIN when set, falling back to `opencode` on PATH.
 */
export class OpenCodeGoAgent extends BaseAgent {
  private readonly _binPath: string;
  private readonly _hostname: string;
  private readonly _port: number;
  private readonly _agentName: string | undefined;
  private readonly _model: string | undefined;
  private readonly _cwd: string | undefined;

  constructor(config: OpenCodeGoAgentConfig = {}) {
    const agentName = config.agentName ?? process.env['OPENCODE_GO_AGENT'];
    const model = config.model ?? process.env['OPENCODE_MODEL'];
    const label = agentName ?? model;

    super({
      id: label ? `opencode-go-${toIdPart(label)}` : 'opencode-go',
      name: label ? `OpenCode GO (${label})` : 'OpenCode GO',
      provider: 'opencode',
      tier: 'premium',
      capabilities: [
        'architecture',
        'reasoning',
        'design',
        'ux',
        'planning',
        'code-review',
        'boilerplate',
        'refactoring',
        'transformation',
        'parsing',
        'documentation',
        'search',
        'indexing',
        'testing',
      ],
      tokenCostPer1k: 0,
      complexityRange: openCodeGoRange(model),
      contextWindow: 200_000,
      supportsStreaming: false,
      description:
        'OpenCode GO via opencode serve/run --attach, using OPENCODE_BIN when configured',
    });

    this._binPath = resolveOpenCodeBinPath(config.binPath ?? process.env['OPENCODE_BIN']);
    this._hostname = config.hostname ?? process.env['OPENCODE_HOSTNAME'] ?? '127.0.0.1';
    this._port = config.port ?? Number(process.env['OPENCODE_PORT'] ?? 4096);
    this._agentName = agentName;
    this._model = model;
    this._cwd = config.cwd;
  }

  override isAvailable(): boolean {
    return super.isAvailable() && isOpenCodeConfigured(this._binPath);
  }

  executeTask(
    task: Task,
    context: string,
    options: AgentExecutionOptions = {},
  ): Promise<AgentTaskResult> {
    return this._wrapExecution(task.id, () =>
      runOpenCodeGo(this.metadata.id, task, context, options, {
        binPath: this._binPath,
        hostname: this._hostname,
        port: this._port,
        agentName: this._agentName,
        model: this._model,
        cwd: this._cwd,
      }),
    );
  }

  async *executeTaskStream(
    task: Task,
    context: string,
    options: AgentExecutionOptions = {},
  ): AsyncGenerator<AgentStreamChunk> {
    const result = await this.executeTask(task, context, options);
    yield {
      taskId: task.id,
      agentId: this.metadata.id,
      delta: result.output,
      done: true,
      tokensUsed: result.tokensUsed,
    };
  }

  summarize(content: string, maxTokens: number): Promise<string> {
    return Promise.resolve(content.slice(0, maxTokens * 4));
  }
}

async function runOpenCodeGo(
  agentId: string,
  task: Task,
  context: string,
  options: AgentExecutionOptions,
  config: OpenCodeGoRuntimeConfig,
): Promise<AgentTaskResult> {
  const start = Date.now();
  const endpoint = `http://${config.hostname}:${String(config.port)}`;
  const prompt = buildPrompt(task, context);
  const selectedAgent = getTaskAgentName(task) ?? config.agentName;
  const useAttachedServer = process.env['OPENCODE_GO_USE_SERVER'] === '1';

  if (useAttachedServer) {
    try {
      await ensureOpenCodeServer(config, endpoint);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      return {
        agentId,
        taskId: task.id,
        output: `Warning: could not start OpenCode GO server with ${config.binPath}. ${error}`,
        tokensUsed: 0,
        durationMs: Date.now() - start,
        success: false,
        error,
      };
    }
  }

  return new Promise((resolve) => {
    const chunks: string[] = [];
    const errors: string[] = [];
    const args = buildRunArgs(
      useAttachedServer ? endpoint : undefined,
      prompt,
      selectedAgent,
      config.model,
    );
    const [bin, finalArgs] = resolveBinArgs(config.binPath, args);
    const commandMetadata = {
      provider: 'opencode-go',
      bin,
      args: redactPromptArg(finalArgs),
      ...(useAttachedServer && { endpoint }),
      model: config.model ? normalizeOpenCodeGoModel(config.model) : undefined,
      agent: selectedAgent,
    };

    let proc: ChildProcess;
    const timeoutMs = Number(process.env['OPENCODE_RUN_TIMEOUT_MS'] ?? 120_000);
    let timedOut = false;
    try {
      proc = spawn(bin, finalArgs, {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        ...(config.cwd ? { cwd: config.cwd } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
      });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      resolve({
        agentId,
        taskId: task.id,
        output: `Warning: failed to launch OpenCode GO. ${error}. Command: ${formatCommand(bin, finalArgs)}`,
        tokensUsed: 0,
        durationMs: Date.now() - start,
        success: false,
        error,
        metadata: { ...commandMetadata, spawnError: error },
      });
      return;
    }

    const timeout = setTimeout(() => {
      timedOut = true;
      proc.kill('SIGTERM');
    }, timeoutMs);
    timeout.unref();

    proc.stdout?.on('data', (d: Buffer) => chunks.push(d.toString()));
    proc.stderr?.on('data', (d: Buffer) => errors.push(d.toString()));

    proc.on('close', (code, signal) => {
      clearTimeout(timeout);
      const rawOutput = chunks.join('').trim();
      const output = normalizeOpenCodeOutput(rawOutput);
      const stderr = errors.join('').trim();
      const durationMs = Date.now() - start;
      const metadata = {
        ...commandMetadata,
        exitCode: code,
        signal,
        stdoutChars: rawOutput.length,
        parsedOutputChars: output.length,
        stdoutPreview: trimDiagnostic(rawOutput),
        stderr: trimDiagnostic(stderr),
      };

      if (code !== 0 || !output) {
        const errMsg = timedOut
          ? `opencode GO run timed out after ${String(timeoutMs)}ms`
          : stderr ||
            `opencode GO run exited with code ${String(code)}${signal ? ` signal ${signal}` : ''}${!output ? ' and produced no output' : ''}`;
        resolve({
          agentId,
          taskId: task.id,
          output: `Warning: ${errMsg}`,
          tokensUsed: 0,
          durationMs,
          success: false,
          error: errMsg,
          metadata,
        });
        return;
      }

      resolve({
        agentId,
        taskId: task.id,
        output,
        tokensUsed: Math.floor(prompt.length / 4 + output.length / 4),
        durationMs,
        success: true,
        metadata,
      });
    });

    proc.on('error', (err) => {
      clearTimeout(timeout);
      const message =
        err.name === 'AbortError' ? 'OpenCode GO run timed out or was cancelled' : err.message;
      resolve({
        agentId,
        taskId: task.id,
        output: `Warning: ${message}. Binary: ${config.binPath}`,
        tokensUsed: 0,
        durationMs: Date.now() - start,
        success: false,
        error: message,
        metadata: { ...commandMetadata, spawnError: message },
      });
    });
  });
}

async function ensureOpenCodeServer(
  config: OpenCodeGoRuntimeConfig,
  endpoint: string,
): Promise<void> {
  if (await isHealthy(endpoint)) return;
  if (serverStartPromise) return serverStartPromise;

  serverStartPromise = startOpenCodeServer(config, endpoint).finally(() => {
    serverStartPromise = null;
  });

  return serverStartPromise;
}

async function startOpenCodeServer(
  config: OpenCodeGoRuntimeConfig,
  endpoint: string,
): Promise<void> {
  const [bin, args] = resolveBinArgs(config.binPath, [
    'serve',
    '--hostname',
    config.hostname,
    '--port',
    String(config.port),
  ]);
  try {
    serverProcess = spawn(bin, args, {
      shell: false,
      windowsHide: true,
      // Never use detached:true — on Windows it creates a new console group which overrides
      // windowsHide and causes a visible CMD/conhost window from within VS Code.
      detached: false,
      stdio: 'ignore',
      ...(config.cwd ? { cwd: config.cwd } : {}),
    });
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    throw new Error(`${error}. Command: ${formatCommand(bin, args)}`);
  }

  serverProcess.on('exit', () => {
    serverProcess = null;
  });
  serverProcess.unref();

  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (await isHealthy(endpoint)) return;
    await delay(250);
  }

  throw new Error(`Timed out waiting for hidden OpenCode server at ${endpoint}/global/health`);
}

async function isHealthy(endpoint: string): Promise<boolean> {
  try {
    const response = await fetch(`${endpoint}/global/health`);
    if (!response.ok) return false;

    const data = (await response.json()) as OpenCodeHealthResponse;
    return data.healthy === true;
  } catch {
    return false;
  }
}

function buildRunArgs(
  endpoint: string | undefined,
  prompt: string,
  agentName?: string,
  model?: string,
): string[] {
  const args = ['run', '--format', 'json'];

  if (endpoint) args.push('--attach', endpoint);

  if (process.env['OPENCODE_PRINT_LOGS'] === '1') {
    args.push('--print-logs', '--log-level', process.env['OPENCODE_LOG_LEVEL'] ?? 'INFO');
  }

  if (agentName) args.push('--agent', agentName);
  if (model) args.push('--model', normalizeOpenCodeGoModel(model));

  args.push(prompt);
  return args;
}

function normalizeOpenCodeGoModel(model: string): string {
  if (model.includes('/')) return model;
  if (model === 'big-pickle') return 'opencode/big-pickle';
  return `opencode-go/${model}`;
}

function getTaskAgentName(task: Task): string | undefined {
  const value = task.metadata?.['opencodeAgent'];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function buildPrompt(task: Task, context: string): string {
  return [`# ${task.title}`, task.description, context ? `\nContext:\n${context}` : '']
    .filter(Boolean)
    .join('\n\n');
}

function normalizeOpenCodeOutput(raw: string): string {
  if (!raw) return '';

  const parts: string[] = [];
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  for (const line of lines) {
    try {
      collectOpenCodeText(JSON.parse(line) as unknown, parts);
    } catch {
      if (!/^INFO\s+\d{4}-\d{2}-\d{2}T/.test(line)) parts.push(line);
    }
  }

  const parsed = parts
    .map((part) => part.trim())
    .filter(Boolean)
    .join('\n')
    .trim();
  return parsed || raw;
}

function collectOpenCodeText(value: unknown, parts: string[]): void {
  if (typeof value === 'string') return;
  if (!value || typeof value !== 'object') return;

  if (Array.isArray(value)) {
    for (const item of value) collectOpenCodeText(item, parts);
    return;
  }

  const record = value as Record<string, unknown>;
  for (const key of ['text', 'content', 'output', 'result']) {
    const candidate = record[key];
    if (typeof candidate === 'string' && candidate.trim()) {
      parts.push(candidate);
    }
  }

  for (const nested of Object.values(record)) {
    if (nested && typeof nested === 'object') collectOpenCodeText(nested, parts);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function toIdPart(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function openCodeGoRange(model: string | undefined): readonly [number, number] {
  const ranges: Record<string, readonly [number, number]> = {
    'big-pickle': [5, 35],
    'glm-5.1': [65, 95],
    'glm-5': [55, 88],
    'kimi-k2.6': [65, 95],
    'kimi-k2.5': [55, 88],
    'deepseek-v4-pro': [70, 98],
    'deepseek-v4-flash': [35, 78],
    'mimo-v2.5-pro': [55, 90],
    'mimo-v2.5': [30, 75],
    'minimax-m2.7': [45, 85],
    'minimax-m2.5': [25, 70],
    'qwen3.6-plus': [65, 96],
    'qwen3.5-plus': [50, 86],
  };
  return model ? (ranges[model] ?? [30, 80]) : [30, 80];
}

function formatCommand(bin: string, args: string[]): string {
  return [
    redactSecretLike(bin),
    ...args.map((arg) => (arg.length > 80 ? `${arg.slice(0, 77)}...` : arg)),
  ].join(' ');
}

function redactPromptArg(args: string[]): string[] {
  return args.map((arg, index) =>
    index === args.length - 1 && arg.length > 120 ? '<prompt>' : arg,
  );
}

function trimDiagnostic(value: string): string {
  return value.length > 1200 ? `${value.slice(0, 1200)}...` : value;
}

function isOpenCodeConfigured(binPath: string): boolean {
  if (looksLikeApiKey(binPath)) return false;
  try {
    const [bin] = resolveBinArgs(binPath, ['--version']);
    return bin !== binPath || binPath.includes('\\') || binPath.includes('/');
  } catch {
    return false;
  }
}

function resolveOpenCodeBinPath(value: string | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed || looksLikeApiKey(trimmed)) return 'opencode';
  if (/^[A-Z_][A-Z0-9_]*$/.test(trimmed)) {
    const envValue = process.env[trimmed]?.trim();
    return envValue && !looksLikeApiKey(envValue) ? envValue : 'opencode';
  }
  return trimmed;
}

function looksLikeApiKey(value: string): boolean {
  return /^sk-[A-Za-z0-9_-]{20,}$/.test(value.trim());
}

function redactSecretLike(value: string): string {
  return looksLikeApiKey(value) ? '<redacted-secret>' : value;
}
