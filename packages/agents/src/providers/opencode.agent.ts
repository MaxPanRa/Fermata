import type {
  AgentExecutionOptions,
  AgentTaskResult,
  AgentStreamChunk,
  Task,
} from '@fermata/shared';
import { estimateTokens } from '@fermata/shared';
import { BaseAgent } from '../base-agent.js';

/**
 * OpenCode / local model provider.
 * Handles boilerplate, parsing, transforms, and other mechanical tasks.
 *
 * TODO: Integrate with OpenCode CLI or local Ollama endpoint.
 */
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
      complexityRange: [0, 4],
      contextWindow: 32_000,
      supportsStreaming: true,
      description: `Local model via OpenCode/Ollama (${_modelName}) — zero cost, handles mechanical tasks`,
    });
  }

  async executeTask(
    task: Task,
    _context: string,
    _options: AgentExecutionOptions = {},
  ): Promise<AgentTaskResult> {
    return this._wrapExecution(task.id, () => {
      const start = Date.now();

      // TODO: POST to Ollama-compatible endpoint
      // const response = await fetch(`${this._endpoint}/api/generate`, {
      //   method: 'POST',
      //   body: JSON.stringify({ model: this._modelName, prompt: buildPrompt(task, _context) }),
      //   signal: _options.signal,
      // });

      this.log.warn('OpenCode provider not yet connected to local API — returning stub', {
        taskId: task.id,
        endpoint: this._endpoint,
        model: this._modelName,
      });

      const output = `[TODO: Connect local model at ${this._endpoint}]\nTask: ${task.title}\n\n${task.description}`;

      return Promise.resolve({
        agentId: this.metadata.id,
        taskId: task.id,
        output,
        tokensUsed: estimateTokens(output),
        durationMs: Date.now() - start,
        success: true,
      });
    });
  }

  async *executeTaskStream(
    task: Task,
    context: string,
    options: AgentExecutionOptions = {},
  ): AsyncGenerator<AgentStreamChunk> {
    // TODO: Stream from Ollama /api/generate with stream: true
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
    // TODO: Use local model to summarize
    const charLimit = maxTokens * 4;
    const result =
      content.length <= charLimit
        ? content
        : content.slice(0, charLimit) + '\n\n[...truncated by OpenCodeAgent]';
    return Promise.resolve(result);
  }
}
