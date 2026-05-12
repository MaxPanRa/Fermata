import type {
  AgentExecutionOptions,
  AgentTaskResult,
  AgentStreamChunk,
  Task,
} from '@fermata/shared';
import { estimateTokens } from '@fermata/shared';
import { BaseAgent } from '../base-agent.js';

/**
 * Anthropic Claude provider.
 *
 * Requires: ANTHROPIC_API_KEY environment variable.
 * TODO: Install @anthropic-ai/sdk and wire up actual API calls.
 */
export class ClaudeAgent extends BaseAgent {
  constructor(
    modelId:
      | 'claude-opus-4-7'
      | 'claude-sonnet-4-6'
      | 'claude-haiku-4-5-20251001' = 'claude-sonnet-4-6',
  ) {
    const configs = {
      'claude-opus-4-7': {
        tokenCostPer1k: 0.015,
        complexityRange: [6, 10] as const,
        contextWindow: 200_000,
      },
      'claude-sonnet-4-6': {
        tokenCostPer1k: 0.003,
        complexityRange: [3, 9] as const,
        contextWindow: 200_000,
      },
      'claude-haiku-4-5-20251001': {
        tokenCostPer1k: 0.00025,
        complexityRange: [0, 6] as const,
        contextWindow: 200_000,
      },
    };

    const cfg = configs[modelId];

    super({
      id: modelId,
      name: `Claude (${modelId})`,
      provider: 'anthropic',
      tier:
        modelId === 'claude-opus-4-7'
          ? 'premium'
          : modelId === 'claude-sonnet-4-6'
            ? 'premium'
            : 'standard',
      capabilities: [
        'architecture',
        'reasoning',
        'design',
        'ux',
        'planning',
        'validation',
        'code-review',
        'refactoring',
        'optimization',
        'testing',
        'documentation',
      ],
      tokenCostPer1k: cfg.tokenCostPer1k,
      complexityRange: cfg.complexityRange,
      contextWindow: cfg.contextWindow,
      supportsStreaming: true,
      description: `Anthropic ${modelId} — high-capability reasoning model`,
    });
  }

  async executeTask(
    task: Task,
    context: string,
    _options: AgentExecutionOptions = {},
  ): Promise<AgentTaskResult> {
    return this._wrapExecution(task.id, () => {
      const start = Date.now();

      // TODO: Replace with actual @anthropic-ai/sdk call
      // const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
      // const response = await client.messages.create({ ... });
      const prompt = buildPrompt(task, context);
      const tokensUsed = estimateTokens(prompt) + estimateTokens('[placeholder response]');

      this.log.warn('Claude provider not yet connected to API — returning stub', {
        taskId: task.id,
      });

      return Promise.resolve({
        agentId: this.metadata.id,
        taskId: task.id,
        output: `[TODO: Connect Claude API] Task: ${task.title}\n\nThis would be Claude's response to:\n${task.description}`,
        tokensUsed,
        durationMs: Date.now() - start,
        success: true,
      });
    });
  }

  async *executeTaskStream(
    task: Task,
    context: string,
    _options: AgentExecutionOptions = {},
  ): AsyncGenerator<AgentStreamChunk> {
    // TODO: Wire up streaming with @anthropic-ai/sdk client.messages.stream()
    const result = await this.executeTask(task, context);
    const words = result.output.split(' ');

    for (let i = 0; i < words.length; i++) {
      const isLast = i === words.length - 1;
      yield {
        taskId: task.id,
        agentId: this.metadata.id,
        delta: (i === 0 ? '' : ' ') + words[i],
        done: isLast,
        ...(isLast && { tokensUsed: result.tokensUsed }),
      };
    }
  }

  summarize(content: string, maxTokens: number): Promise<string> {
    // TODO: Call Claude API with a summarization prompt
    const truncated = content.slice(0, maxTokens * 4);
    return Promise.resolve(
      `[Summary of ${estimateTokens(content)} tokens → ${maxTokens} tokens]\n${truncated}`,
    );
  }
}

function buildPrompt(task: Task, context: string): string {
  return [
    `# Task: ${task.title}`,
    `Category: ${task.category} | Priority: ${task.priority} | Complexity: ${task.estimatedComplexity}/10`,
    '',
    '## Description',
    task.description,
    '',
    context ? '## Context\n' + context : '',
  ]
    .filter(Boolean)
    .join('\n');
}
