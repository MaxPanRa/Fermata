import type {
  AgentExecutionOptions,
  AgentTaskResult,
  AgentStreamChunk,
  Task,
} from '@fermata/shared';
import { BaseAgent } from '../base-agent.js';

interface OllamaResponse {
  response: string;
  eval_count?: number;
  prompt_eval_count?: number;
}

/** Local model provider via Ollama REST API. */
export class OpenCodeAgent extends BaseAgent {
  constructor(
    private readonly _endpoint = 'http://localhost:11434',
    private readonly _modelName = 'codellama',
  ) {
    super({
      id: `opencode-${_modelName}`,
      name: `OpenCode (${_modelName})`,
      provider: 'opencode',
      tier: 'local',
      capabilities: [
        'boilerplate',
        'indexing',
        'summarization',
        'transformation',
        'search',
        'parsing',
        'documentation',
      ],
      tokenCostPer1k: 0,
      complexityRange: [10, 45],
      contextWindow: 32_000,
      supportsStreaming: true,
      description: `Local model via Ollama (${_modelName}) — zero cost`,
    });
  }

  async executeTask(
    task: Task,
    context: string,
    options: AgentExecutionOptions = {},
  ): Promise<AgentTaskResult> {
    return this._wrapExecution(task.id, async () => {
      const start = Date.now();
      const prompt = buildPrompt(task, context);

      let response: Response;
      try {
        response = await fetch(`${this._endpoint}/api/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: this._modelName, prompt, stream: false }),
          ...(options.signal ? { signal: options.signal } : {}),
        });
      } catch {
        const output = `⚠️ Could not reach Ollama at ${this._endpoint}. Is it running?`;
        return {
          agentId: this.metadata.id,
          taskId: task.id,
          output,
          tokensUsed: 0,
          durationMs: Date.now() - start,
          success: false,
          error: 'Ollama unreachable',
        };
      }

      if (!response.ok) {
        const output = `⚠️ Ollama returned HTTP ${response.status}. Is model "${this._modelName}" installed?`;
        return {
          agentId: this.metadata.id,
          taskId: task.id,
          output,
          tokensUsed: 0,
          durationMs: Date.now() - start,
          success: false,
          error: `Ollama HTTP ${response.status}`,
        };
      }

      const data = (await response.json()) as OllamaResponse;
      return {
        agentId: this.metadata.id,
        taskId: task.id,
        output: data.response,
        tokensUsed: (data.eval_count ?? 0) + (data.prompt_eval_count ?? 0),
        durationMs: Date.now() - start,
        success: true,
      };
    });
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

  async summarize(content: string, maxTokens: number): Promise<string> {
    const charLimit = maxTokens * 4;
    if (content.length <= charLimit) return content;

    let response: Response;
    try {
      response = await fetch(`${this._endpoint}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this._modelName,
          prompt: `Summarize: ${content.slice(0, charLimit)}`,
          stream: false,
        }),
      });
      if (!response.ok) throw new Error('failed');
      const data = (await response.json()) as OllamaResponse;
      return data.response;
    } catch {
      return content.slice(0, charLimit) + '\n\n[...truncated]';
    }
  }

  /** Expose endpoint so extension can update it dynamically. */
  get endpoint(): string {
    return this._endpoint;
  }
  get modelName(): string {
    return this._modelName;
  }
}

function buildPrompt(task: Task, context: string): string {
  return [`# ${task.title}`, task.description, context ? `\nContext:\n${context}` : '']
    .filter(Boolean)
    .join('\n\n');
}
