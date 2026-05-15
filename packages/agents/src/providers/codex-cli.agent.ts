import type {
  AgentExecutionOptions,
  AgentTaskResult,
  AgentStreamChunk,
  Task,
} from '@fermata/shared';
import { spawn } from 'node:child_process';
import { BaseAgent } from '../base-agent.js';
import { resolveBin, resolveBinArgs } from '../utils/spawn-bin.js';

/**
 * Runs tasks via the Codex CLI.
 * Uses the user's existing Codex/ChatGPT login when available, so no API key is required.
 * Requires: `codex` CLI installed and authenticated (`codex login`).
 */
export class CodexCliAgent extends BaseAgent {
  constructor(private readonly _model: string = process.env['CODEX_MODEL'] ?? 'gpt-5.3-codex') {
    super({
      id: `codex-cli-${_model}`,
      name: `Codex ${_model} (CLI)`,
      provider: 'openai',
      tier: 'premium',
      capabilities: [
        'architecture',
        'reasoning',
        'planning',
        'code-review',
        'refactoring',
        'optimization',
        'testing',
        'documentation',
        'boilerplate',
      ],
      tokenCostPer1k: 0,
      complexityRange: codexRange(_model),
      contextWindow: 192_000,
      supportsStreaming: false,
      description: `Codex CLI ${_model} - uses your Codex/ChatGPT login, no API key needed`,
    });
  }

  override isAvailable(): boolean {
    return super.isAvailable() && _isCodexFound();
  }

  async executeTask(
    task: Task,
    context: string,
    options: AgentExecutionOptions = {},
  ): Promise<AgentTaskResult> {
    return this._wrapExecution(task.id, () =>
      runCodex(this.metadata.id, task, context, this._model, options),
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

let _codexFound: boolean | undefined;
function _isCodexFound(): boolean {
  if (_codexFound === undefined) {
    const resolved = resolveBin('codex');
    _codexFound = resolved !== 'codex' || resolved.includes('/') || resolved.includes('\\');
  }
  return _codexFound;
}

function codexRange(model: string): readonly [number, number] {
  const ranges: Record<string, readonly [number, number]> = {
    'gpt-5.5': [70, 100],
    'gpt-5.4': [65, 98],
    'gpt-5.4-mini': [10, 78],
    'gpt-5.3-codex': [10, 95],
    'gpt-5.2': [10, 88],
  };
  return ranges[model] ?? [10, 85];
}

function runCodex(
  agentId: string,
  task: Task,
  context: string,
  model: string,
  options: AgentExecutionOptions,
): Promise<AgentTaskResult> {
  const start = Date.now();
  const prompt = buildPrompt(task, context);

  return runCodexAttempt(agentId, task.id, prompt, model, options, start, true);
}

function runCodexAttempt(
  agentId: string,
  taskId: string,
  prompt: string,
  model: string,
  options: AgentExecutionOptions,
  start: number,
  allowDefaultModelRetry: boolean,
): Promise<AgentTaskResult> {
  return new Promise((resolve) => {
    const chunks: string[] = [];
    const errors: string[] = [];

    const codexArgs = [
      'exec',
      ...(model ? ['--model', model] : []),
      '--disable',
      'plugins',
      '--disable',
      'shell_snapshot',
      '--json',
      '--color',
      'never',
      '--skip-git-repo-check',
      prompt,
    ];
    const [bin, args] = resolveBinArgs('codex', codexArgs);
    const commandMetadata = {
      provider: 'codex-cli',
      bin,
      args: redactPromptArg(args),
      model: model || 'default',
      retriedWithDefaultModel: !allowDefaultModelRetry,
    };

    let timedOut = false;
    const timeoutMs = 120_000;
    const proc = spawn(bin, args, {
      shell: false,
      windowsHide: true,
      ...windowsNoConsole(),
      detached: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      ...(options.signal ? { signal: options.signal } : {}),
    });

    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      proc.kill('SIGTERM');
    }, timeoutMs);
    timeoutHandle.unref();

    proc.stdout.on('data', (d: Buffer) => chunks.push(d.toString()));
    proc.stderr.on('data', (d: Buffer) => errors.push(d.toString()));

    proc.on('close', (code, signal) => {
      clearTimeout(timeoutHandle);
      const rawStdout = chunks.join('');
      const output = normalizeCodexOutput(rawStdout);
      const durationMs = Date.now() - start;
      const stderr = errors.join('').trim();
      const metadata = {
        ...commandMetadata,
        exitCode: code,
        signal,
        timedOut,
        stdoutChars: rawStdout.length,
        parsedOutputChars: output.length,
        stdoutPreview: trimDiagnostic(rawStdout),
        stderr: trimDiagnostic(stderr),
        parsedOutputPreview: output.length > 200 ? `${output.slice(0, 200)}…` : output,
      };

      if (timedOut) {
        const errMsg = `codex CLI timed out after ${String(timeoutMs)}ms`;
        resolve({
          agentId,
          taskId,
          output: `Warning: ${errMsg}`,
          tokensUsed: 0,
          durationMs,
          success: false,
          error: errMsg,
          metadata,
        });
        return;
      }

      if (code !== 0 || !output) {
        const errMsg =
          stderr ||
          `codex CLI exited with code ${String(code)}${signal ? ` signal ${signal}` : ''}${!output ? ' and produced no output' : ''}`;
        if (allowDefaultModelRetry && shouldRetryCodexWithDefaultModel(errMsg)) {
          void runCodexAttempt(agentId, taskId, prompt, '', options, start, false).then(resolve);
          return;
        }

        resolve({
          agentId,
          taskId,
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
        taskId,
        output,
        tokensUsed: Math.floor(prompt.length / 4 + output.length / 4),
        durationMs,
        success: true,
        metadata,
      });
    });

    proc.on('error', (err) => {
      clearTimeout(timeoutHandle);
      const message = err.name === 'AbortError' ? 'codex CLI was cancelled' : err.message;
      resolve({
        agentId,
        taskId,
        output: `Warning: codex CLI failed to launch. ${message}`,
        tokensUsed: 0,
        durationMs: Date.now() - start,
        success: false,
        error: message,
        metadata: { ...commandMetadata, spawnError: message },
      });
    });
  });
}

function shouldRetryCodexWithDefaultModel(error: string): boolean {
  return /(model|invalid|unknown|not found|unsupported)/i.test(error);
}

function buildPrompt(task: Task, context: string): string {
  return [`# ${task.title}`, task.description, context ? `\nContext:\n${context}` : '']
    .filter(Boolean)
    .join('\n\n');
}

function normalizeCodexOutput(raw: string): string {
  if (!raw.trim()) return '';

  const agentMessages: string[] = [];
  const fallbackText: string[] = [];

  for (const line of raw
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .filter(Boolean)) {
    try {
      const event = JSON.parse(line) as unknown;
      collectCodexText(event, agentMessages, fallbackText);
    } catch {
      if (!isCodexProcessMessage(line)) fallbackText.push(line);
    }
  }

  const preferred = agentMessages.map((part) => part.trim()).filter(Boolean);
  if (preferred.length > 0) return preferred.join('\n').trim();

  return fallbackText
    .map((part) => part.trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

function collectCodexText(value: unknown, agentMessages: string[], fallbackText: string[]): void {
  if (!value || typeof value !== 'object') return;

  if (Array.isArray(value)) {
    for (const item of value) collectCodexText(item, agentMessages, fallbackText);
    return;
  }

  const record = value as Record<string, unknown>;
  const item = record['item'];
  if (item && typeof item === 'object') {
    const itemRecord = item as Record<string, unknown>;
    const itemType = typeof itemRecord['type'] === 'string' ? itemRecord['type'] : '';
    const text = itemRecord['text'];
    if (itemType === 'agent_message' && typeof text === 'string' && text.trim()) {
      agentMessages.push(text);
      return;
    }
  }

  for (const key of ['text', 'content', 'message', 'output', 'result']) {
    const candidate = record[key];
    if (typeof candidate === 'string' && candidate.trim()) fallbackText.push(candidate);
  }
}

function isCodexProcessMessage(line: string): boolean {
  return (
    /^CORRECTO: el proceso con PID /i.test(line) ||
    /^SUCCESS: The process with PID /i.test(line) ||
    /^ha sido terminado\.$/i.test(line) ||
    /^has been terminated\.$/i.test(line)
  );
}

function redactPromptArg(args: string[]): string[] {
  return args.map((arg, index) =>
    index === args.length - 1 && arg.length > 120 ? '<prompt>' : arg,
  );
}

function trimDiagnostic(value: string): string {
  return value.length > 1200 ? `${value.slice(0, 1200)}...` : value;
}

// windowsHideConsole (Node.js ≥22.4) sets CREATE_NO_WINDOW, preventing native
// console-subsystem binaries from ever showing a console window.
// Spread into spawn options — TypeScript @types/node<22 doesn't know this option yet.
function windowsNoConsole(): Record<string, unknown> {
  return process.platform === 'win32' ? { windowsHideConsole: true } : {};
}
