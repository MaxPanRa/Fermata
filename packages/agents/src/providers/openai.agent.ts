import type {
  AgentExecutionOptions,
  AgentTaskResult,
  AgentStreamChunk,
  Task,
} from '@fermata/shared';
import { BaseAgent } from '../base-agent.js';

export type OpenAIModelId =
  | 'gpt-5.5'
  | 'gpt-5.4'
  | 'gpt-5.4-mini'
  | 'gpt-5.3-codex'
  | 'gpt-5.2'
  | 'gpt-4o'
  | 'gpt-4o-mini';

const MODEL_CONFIGS: Record<
  OpenAIModelId,
  { tokenCostPer1k: number; complexityRange: readonly [number, number]; contextWindow: number }
> = {
  'gpt-5.5': { tokenCostPer1k: 0.015, complexityRange: [70, 100], contextWindow: 256_000 },
  'gpt-5.4': { tokenCostPer1k: 0.01, complexityRange: [65, 98], contextWindow: 256_000 },
  'gpt-5.4-mini': { tokenCostPer1k: 0.001, complexityRange: [20, 75], contextWindow: 256_000 },
  'gpt-5.3-codex': { tokenCostPer1k: 0.008, complexityRange: [55, 95], contextWindow: 256_000 },
  'gpt-5.2': { tokenCostPer1k: 0.006, complexityRange: [45, 88], contextWindow: 192_000 },
  'gpt-4o': { tokenCostPer1k: 0.005, complexityRange: [40, 82], contextWindow: 128_000 },
  'gpt-4o-mini': { tokenCostPer1k: 0.00015, complexityRange: [10, 55], contextWindow: 128_000 },
};

export class OpenAIAgent extends BaseAgent {
  private readonly _modelId: OpenAIModelId;

  constructor(modelId: OpenAIModelId = 'gpt-4o-mini') {
    const cfg = MODEL_CONFIGS[modelId];
    super({
      id: `openai-${modelId}`,
      name: `OpenAI ${modelId}`,
      provider: 'openai',
      tier: modelId.includes('mini') ? 'standard' : 'premium',
      capabilities: [
        'architecture',
        'reasoning',
        'design',
        'ux',
        'planning',
        'refactoring',
        'optimization',
        'testing',
        'documentation',
        'boilerplate',
      ],
      tokenCostPer1k: cfg.tokenCostPer1k,
      complexityRange: cfg.complexityRange,
      contextWindow: cfg.contextWindow,
      supportsStreaming: true,
      description: `OpenAI ${modelId}`,
    });
    this._modelId = modelId;
  }

  override isAvailable(): boolean {
    return super.isAvailable() && !!process.env['OPENAI_API_KEY'];
  }

  async executeTask(
    task: Task,
    context: string,
    _options: AgentExecutionOptions = {},
  ): Promise<AgentTaskResult> {
    const apiKey = process.env['OPENAI_API_KEY'];
    if (!apiKey) {
      return {
        agentId: this.metadata.id,
        taskId: task.id,
        output: '⚠️ OpenAI API key not configured.',
        tokensUsed: 0,
        durationMs: 0,
        success: false,
        error: 'OPENAI_API_KEY not set',
      };
    }

    return this._wrapExecution(task.id, async () => {
      const start = Date.now();
      const { default: OpenAI } = await import('openai');
      const client = new OpenAI({ apiKey });

      const response = await client.chat.completions.create({
        model: this._modelId,
        messages: [{ role: 'user', content: buildPrompt(task, context) }],
        max_tokens: 4096,
      });

      const output = response.choices[0]?.message.content ?? '';
      const usage = response.usage;

      return {
        agentId: this.metadata.id,
        taskId: task.id,
        output,
        tokensUsed: (usage?.prompt_tokens ?? 0) + (usage?.completion_tokens ?? 0),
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
    const apiKey = process.env['OPENAI_API_KEY'];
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

    const { default: OpenAI } = await import('openai');
    const client = new OpenAI({ apiKey });
    let totalTokens = 0;

    const stream = await client.chat.completions.create({
      model: this._modelId,
      messages: [{ role: 'user', content: buildPrompt(task, context) }],
      max_tokens: 4096,
      stream: true,
      stream_options: { include_usage: true },
    });

    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta.content ?? '';
      if (delta) {
        yield { taskId: task.id, agentId: this.metadata.id, delta, done: false };
      }
      if (chunk.usage) {
        totalTokens = chunk.usage.total_tokens;
      }
    }

    yield {
      taskId: task.id,
      agentId: this.metadata.id,
      delta: '',
      done: true,
      tokensUsed: totalTokens,
    };
  }

  async summarize(content: string, maxTokens: number): Promise<string> {
    const apiKey = process.env['OPENAI_API_KEY'];
    if (!apiKey) return content.slice(0, maxTokens * 4);

    const { default: OpenAI } = await import('openai');
    const client = new OpenAI({ apiKey });
    const response = await client.chat.completions.create({
      model: 'gpt-4o-mini',
      max_tokens: maxTokens,
      messages: [
        { role: 'user', content: `Summarize concisely, keep technical details:\n\n${content}` },
      ],
    });
    return response.choices[0]?.message.content ?? content.slice(0, maxTokens * 4);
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
    context ? `## Context\n${context}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
