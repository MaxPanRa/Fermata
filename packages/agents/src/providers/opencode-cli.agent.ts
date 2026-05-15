import type {
  AgentExecutionOptions,
  AgentTaskResult,
  AgentStreamChunk,
  Task,
} from '@fermata/shared';
import { spawn } from 'node:child_process';
import { BaseAgent } from '../base-agent.js';
import { resolveBinArgs } from '../utils/spawn-bin.js';

/**
 * Runs tasks via the OpenCode CLI (opencode.ai).
 * Uses the user's OpenCode login — no API key required.
 * Requires: `opencode` CLI installed and authenticated.
 */
export class OpenCodeCliAgent extends BaseAgent {
  constructor() {
    super({
      id: 'opencode-cli',
      name: 'OpenCode (CLI)',
      provider: 'opencode',
      tier: 'local',
      capabilities: [
        'boilerplate',
        'refactoring',
        'transformation',
        'parsing',
        'documentation',
        'search',
        'indexing',
      ],
      tokenCostPer1k: 0,
      complexityRange: [10, 65],
      contextWindow: 200_000,
      supportsStreaming: false,
      description: 'OpenCode CLI — uses your opencode.ai login, no API key needed',
    });
  }

  async executeTask(
    task: Task,
    context: string,
    options: AgentExecutionOptions = {},
  ): Promise<AgentTaskResult> {
    return this._wrapExecution(task.id, () =>
      runOpenCode(this.metadata.id, task, context, options),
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

function runOpenCode(
  agentId: string,
  task: Task,
  context: string,
  options: AgentExecutionOptions,
): Promise<AgentTaskResult> {
  const start = Date.now();
  const prompt = [task.title, task.description, context ? `Context: ${context}` : '']
    .filter(Boolean)
    .join('\n\n');

  return new Promise((resolve) => {
    const chunks: string[] = [];
    const errors: string[] = [];

    const [bin, binArgs] = resolveBinArgs('opencode', ['run', prompt]);
    const proc = spawn(bin, binArgs, {
      shell: false,
      windowsHide: true,
      detached: false,
      timeout: 120_000,
      ...(options.signal ? { signal: options.signal } : {}),
    });

    proc.stdout.on('data', (d: Buffer) => chunks.push(d.toString()));
    proc.stderr.on('data', (d: Buffer) => errors.push(d.toString()));

    proc.on('close', (code) => {
      const output = chunks.join('').trim();
      const durationMs = Date.now() - start;

      if (code !== 0 || !output) {
        const errMsg = errors.join('').trim() || `opencode CLI exited with code ${String(code)}`;
        resolve({
          agentId,
          taskId: task.id,
          output: `⚠️ ${errMsg}`,
          tokensUsed: 0,
          durationMs,
          success: false,
          error: errMsg,
        });
        return;
      }

      resolve({ agentId, taskId: task.id, output, tokensUsed: 0, durationMs, success: true });
    });

    proc.on('error', () => {
      resolve({
        agentId,
        taskId: task.id,
        output: '⚠️ opencode CLI not found. Install from opencode.ai',
        tokensUsed: 0,
        durationMs: Date.now() - start,
        success: false,
        error: 'opencode not found',
      });
    });
  });
}
