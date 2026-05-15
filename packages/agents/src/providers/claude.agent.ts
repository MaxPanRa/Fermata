import type {
  AgentExecutionOptions,
  AgentTaskResult,
  AgentStreamChunk,
  Task,
} from '@fermata/shared';
import { BaseAgent } from '../base-agent.js';

export type ClaudeModelId =
  | 'claude-opus-4-7'
  | 'claude-opus-4-6'
  | 'claude-sonnet-4-6'
  | 'claude-haiku-4-5-20251001';

const MODEL_CONFIGS: Record<
  ClaudeModelId,
  { tokenCostPer1k: number; complexityRange: readonly [number, number]; contextWindow: number }
> = {
  'claude-opus-4-7': { tokenCostPer1k: 0.015, complexityRange: [75, 100], contextWindow: 200_000 },
  'claude-opus-4-6': { tokenCostPer1k: 0.015, complexityRange: [70, 98], contextWindow: 200_000 },
  'claude-sonnet-4-6': { tokenCostPer1k: 0.003, complexityRange: [35, 88], contextWindow: 200_000 },
  'claude-haiku-4-5-20251001': {
    tokenCostPer1k: 0.00025,
    complexityRange: [10, 55],
    contextWindow: 200_000,
  },
};

export class ClaudeAgent extends BaseAgent {
  private readonly _modelId: ClaudeModelId;

  constructor(modelId: ClaudeModelId = 'claude-sonnet-4-6') {
    const cfg = MODEL_CONFIGS[modelId];
    super({
      id: modelId,
      name: `Claude ${modelId.includes('opus') ? 'Opus' : modelId.includes('sonnet') ? 'Sonnet' : 'Haiku'}`,
      provider: 'anthropic',
      tier: modelId === 'claude-haiku-4-5-20251001' ? 'standard' : 'premium',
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
      description: `Anthropic ${modelId}`,
    });
    this._modelId = modelId;
  }

  override isAvailable(): boolean {
    return super.isAvailable() && !!process.env['ANTHROPIC_API_KEY'];
  }

  async executeTask(
    task: Task,
    context: string,
    _options: AgentExecutionOptions = {},
  ): Promise<AgentTaskResult> {
    const apiKey = process.env['ANTHROPIC_API_KEY'];
    if (!apiKey) {
      return {
        agentId: this.metadata.id,
        taskId: task.id,
        output: '⚠️ Anthropic API key not configured.',
        tokensUsed: 0,
        durationMs: 0,
        success: false,
        error: 'ANTHROPIC_API_KEY not set',
      };
    }

    return this._wrapExecution(task.id, async () => {
      const start = Date.now();
      const { default: Anthropic } = await import('@anthropic-ai/sdk');
      const client = new Anthropic({ apiKey });

      const response = await client.messages.create({
        model: this._modelId,
        max_tokens: 4096,
        messages: [{ role: 'user', content: buildPrompt(task, context) }],
      });

      const output = response.content
        .filter((c): c is { type: 'text'; text: string } => c.type === 'text')
        .map((c) => c.text)
        .join('');

      return {
        agentId: this.metadata.id,
        taskId: task.id,
        output,
        tokensUsed: response.usage.input_tokens + response.usage.output_tokens,
        durationMs: Date.now() - start,
        success: true,
      };
    });
  }

  async *executeTaskStream(
    task: Task,
    context: string,
    _options: AgentExecutionOptions = {},
  ): AsyncGenerator<AgentStreamChunk> {
    const apiKey = process.env['ANTHROPIC_API_KEY'];
    if (!apiKey) {
      yield {
        taskId: task.id,
        agentId: this.metadata.id,
        delta: '⚠️ API key not configured.',
        done: true,
        tokensUsed: 0,
      };
      return;
    }

    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    const client = new Anthropic({ apiKey });
    let inputTokens = 0;
    let outputTokens = 0;

    const stream = client.messages.stream({
      model: this._modelId,
      max_tokens: 4096,
      messages: [{ role: 'user', content: buildPrompt(task, context) }],
    });

    for await (const event of stream) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        yield { taskId: task.id, agentId: this.metadata.id, delta: event.delta.text, done: false };
      }
      if (event.type === 'message_delta' && event.usage) {
        outputTokens = event.usage.output_tokens;
      }
      if (event.type === 'message_start' && event.message.usage) {
        inputTokens = event.message.usage.input_tokens;
      }
    }

    yield {
      taskId: task.id,
      agentId: this.metadata.id,
      delta: '',
      done: true,
      tokensUsed: inputTokens + outputTokens,
    };
  }

  async summarize(content: string, maxTokens: number): Promise<string> {
    const apiKey = process.env['ANTHROPIC_API_KEY'];
    if (!apiKey) return content.slice(0, maxTokens * 4);

    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    const client = new Anthropic({ apiKey });
    const response = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: maxTokens,
      messages: [
        { role: 'user', content: `Summarize concisely, keep technical details:\n\n${content}` },
      ],
    });
    return response.content
      .filter((c): c is { type: 'text'; text: string } => c.type === 'text')
      .map((c) => c.text)
      .join('');
  }
}

function buildPrompt(task: Task, context: string): string {
  return [
    `# Task: ${task.title}`,
    `Category: ${task.category} | Priority: ${task.priority} | Complexity: ${task.estimatedComplexity}/100`,
    '',
    '## Description',
    task.description,
    '',
    context ? '## Context\n' + context : '',
  ]
    .filter(Boolean)
    .join('\n');
}
