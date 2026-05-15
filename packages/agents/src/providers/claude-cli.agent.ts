import type {
  AgentExecutionOptions,
  AgentTaskResult,
  AgentStreamChunk,
  Task,
} from '@fermata/shared';
import { spawn } from 'node:child_process';
import { BaseAgent } from '../base-agent.js';
import { resolveBin, resolveBinArgs } from '../utils/spawn-bin.js';

export type ClaudeCliModelId =
  | 'claude-sonnet-4-6'
  | 'claude-haiku-4-5-20251001'
  | 'claude-opus-4-6'
  | 'claude-opus-4-7';

/**
 * Runs Claude via the `claude` CLI subprocess.
 * Uses the user's existing Claude Code login, so no API key is required.
 */
export class ClaudeCliAgent extends BaseAgent {
  constructor(private readonly _model: ClaudeCliModelId = 'claude-sonnet-4-6') {
    super({
      id: `claude-cli-${_model}`,
      name: `Claude ${_model.includes('sonnet') ? 'Sonnet' : _model.includes('haiku') ? 'Haiku' : 'Opus'} (CLI)`,
      provider: 'anthropic',
      tier: _model === 'claude-haiku-4-5-20251001' ? 'standard' : 'premium',
      capabilities: [
        'architecture',
        'reasoning',
        'design',
        'planning',
        'code-review',
        'refactoring',
        'optimization',
        'testing',
        'documentation',
      ],
      tokenCostPer1k: 0,
      complexityRange: claudeRange(_model),
      contextWindow: 200_000,
      supportsStreaming: true,
      description: 'Claude via CLI, using your Claude Code subscription',
    });
  }

  override isAvailable(): boolean {
    return super.isAvailable() && _isClaudeFound();
  }

  async executeTask(
    task: Task,
    context: string,
    options: AgentExecutionOptions = {},
  ): Promise<AgentTaskResult> {
    return this._wrapExecution(task.id, () =>
      runClaude(this.metadata.id, task, context, this._model, options),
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

// Lazily resolved once — the binary location doesn't change during a session.
let _claudeFound: boolean | undefined;
function _isClaudeFound(): boolean {
  if (_claudeFound === undefined) {
    const resolved = resolveBin('claude');
    _claudeFound = resolved !== 'claude' || resolved.includes('/') || resolved.includes('\\');
  }
  return _claudeFound;
}

function claudeRange(model: string): readonly [number, number] {
  if (model.includes('opus-4-7')) return [75, 100];
  if (model.includes('opus-4-6')) return [70, 98];
  if (model.includes('sonnet-4-6')) return [35, 88];
  return [10, 55];
}

function runClaude(
  agentId: string,
  task: Task,
  context: string,
  model: string,
  options: AgentExecutionOptions,
): Promise<AgentTaskResult> {
  const start = Date.now();
  const prompt = buildPrompt(task, context);

  return new Promise((resolve) => {
    const chunks: string[] = [];
    let finalResult = '';
    const rawLines: string[] = [];
    const errors: string[] = [];

    // --verbose must precede --output-format so the CLI accepts stream-json before stdin times out.
    const [bin, args] = resolveBinArgs('claude', [
      '-p',
      prompt,
      '--model',
      model,
      '--verbose',
      '--output-format',
      'stream-json',
    ]);
    const commandMetadata = {
      provider: 'claude-cli',
      bin,
      args: redactPromptArg(args),
      model,
    };

    let timedOut = false;
    const timeoutMs = 120_000;
    const proc = spawn(bin, args, {
      shell: false,
      windowsHide: true,
      // 'pipe' (not 'ignore') so we can immediately close stdin and avoid the
      // "no stdin data received in 3s" timeout that causes the CLI to mis-parse flags.
      stdio: ['pipe', 'pipe', 'pipe'],
      ...(options.signal ? { signal: options.signal } : {}),
    });
    proc.stdin?.end(); // EOF immediately — no stdin data expected

    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      proc.kill('SIGTERM');
    }, timeoutMs);
    timeoutHandle.unref();

    let pending = '';
    proc.stdout.on('data', (d: Buffer) => {
      pending += d.toString();
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? '';

      for (const line of lines) {
        rawLines.push(line);
        const parsed = parseClaudeStreamLine(line);
        if (parsed.kind === 'final') {
          finalResult = parsed.text;
        } else if (parsed.text) {
          chunks.push(parsed.text);
        }
      }
    });
    proc.stderr.on('data', (d: Buffer) => errors.push(d.toString()));

    proc.on('close', (code, signal) => {
      clearTimeout(timeoutHandle);
      if (pending.trim()) {
        rawLines.push(pending);
        const trailing = parseClaudeStreamLine(pending);
        if (trailing.kind === 'final') {
          finalResult = trailing.text;
        } else if (trailing.text) {
          chunks.push(trailing.text);
        }
      }

      const output = (finalResult || chunks.join('')).trim();
      const rawStdout = rawLines.join('\n');
      const stderr = errors.join('').trim();
      const durationMs = Date.now() - start;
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
        const errMsg = `claude CLI timed out after ${String(timeoutMs)}ms`;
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

      if (code !== 0 || !output) {
        // code=0 + empty output means the CLI ran but produced only log events — likely a version
        // that doesn't emit the expected stream-json fields, or auth/model issue surfaced in stderr.
        const reason =
          !output && code === 0
            ? `claude CLI exited cleanly (code 0) but produced no parseable text — check stderr below`
            : `claude CLI exited with code ${String(code)}${signal ? ` signal ${signal}` : ''}`;
        const errMsg = stderr ? `${reason}: ${stderr}` : reason;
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
      clearTimeout(timeoutHandle);
      const message = err.name === 'AbortError' ? 'claude CLI was cancelled' : err.message;
      resolve({
        agentId,
        taskId: task.id,
        output: `Warning: claude CLI failed to launch. ${message}`,
        tokensUsed: 0,
        durationMs: Date.now() - start,
        success: false,
        error: message,
        metadata: { ...commandMetadata, spawnError: message },
      });
    });
  });
}

function buildPrompt(task: Task, context: string): string {
  return [`# ${task.title}`, task.description, context ? `\nContext:\n${context}` : '']
    .filter(Boolean)
    .join('\n\n');
}

function parseClaudeStreamLine(line: string): { kind: 'delta' | 'final'; text: string } {
  const trimmed = line.trim();
  if (!trimmed) return { kind: 'delta', text: '' };

  try {
    const event = JSON.parse(trimmed) as Record<string, unknown>;

    // stream-json incremental delta (sdk streaming format)
    const delta = event['delta'];
    if (delta && typeof delta === 'object') {
      const text = (delta as Record<string, unknown>)['text'];
      if (typeof text === 'string') return { kind: 'delta', text };
    }

    // top-level result field (claude CLI --output-format stream-json final event)
    if (typeof event['result'] === 'string') return { kind: 'final', text: event['result'] };

    // content block at top level
    const content = event['content'];
    if (Array.isArray(content)) return { kind: 'delta', text: extractContentText(content) };

    // assistant/user message event: {type:"assistant", message:{content:[...]}}
    const message = event['message'];
    if (message && typeof message === 'object') {
      const msgContent = (message as Record<string, unknown>)['content'];
      if (Array.isArray(msgContent)) return { kind: 'delta', text: extractContentText(msgContent) };
    }

    // Silently ignore known non-text event types
    const type = event['type'];
    if (
      type === 'system' ||
      type === 'user' ||
      type === 'tool_use' ||
      type === 'tool_result' ||
      type === 'ping'
    )
      return { kind: 'delta', text: '' };

    return { kind: 'delta', text: '' };
  } catch {
    // Non-JSON line → return as-is (plain-text CLI output)
    return { kind: 'delta', text: trimmed };
  }
}

function extractContentText(content: unknown[]): string {
  return content
    .map((part) => {
      if (!part || typeof part !== 'object') return '';
      const p = part as Record<string, unknown>;
      return p['type'] === 'text' && typeof p['text'] === 'string' ? p['text'] : '';
    })
    .join('');
}

function redactPromptArg(args: string[]): string[] {
  return args.map((arg, index) => (index === 1 && arg.length > 120 ? '<prompt>' : arg));
}

function trimDiagnostic(value: string): string {
  return value.length > 1200 ? `${value.slice(0, 1200)}...` : value;
}
