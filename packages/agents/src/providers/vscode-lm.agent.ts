import type {
  AgentExecutionOptions,
  AgentTaskResult,
  AgentStreamChunk,
  Task,
} from '@fermata/shared';
import { BaseAgent } from '../base-agent.js';

/**
 * VS Code Language Model API agent.
 * Uses GitHub Copilot (or any LM provider registered in VS Code) — no API key needed.
 * Requires: GitHub Copilot extension installed and active.
 *
 * The `lm` object is injected from the extension host (vscode.lm is not available
 * in worker packages — it must be passed in from the VSCode extension context).
 */

export interface VsCodeLMProvider {
  selectChatModels(selector: { vendor?: string; family?: string }): PromiseLike<VsCodeLMModel[]>;
}

export interface VsCodeLMModel {
  id: string;
  name: string;
  vendor: string;
  family: string;
  sendRequest(
    messages: VsCodeLMMessage[],
    options: { justification?: string },
    token: { isCancellationRequested: boolean; onCancellationRequested: (cb: () => void) => void },
  ): PromiseLike<{ stream: AsyncIterable<VsCodeLMChunk> }>;
}

export interface VsCodeLMMessage {
  role: 'user' | 'assistant';
  content: string | VsCodeLMContentPart[];
}

export interface VsCodeLMContentPart {
  type: 'text';
  value: string;
}

export interface VsCodeLMChunk {
  value: string;
}

export class VsCodeLMAgent extends BaseAgent {
  private _lm: VsCodeLMProvider | null = null;

  constructor(
    private readonly _family: string = 'gpt-4o',
    private readonly _vendor: string = 'copilot',
  ) {
    super({
      id: `vscode-lm-${_vendor}-${_family}`,
      name: `Copilot ${_family}`,
      provider: 'openai',
      tier: _family.includes('mini') || _family.includes('3.5') ? 'standard' : 'premium',
      capabilities: [
        'architecture',
        'reasoning',
        'planning',
        'refactoring',
        'testing',
        'documentation',
        'boilerplate',
        'code-review',
      ],
      tokenCostPer1k: 0,
      complexityRange: [25, 85],
      contextWindow: 128_000,
      supportsStreaming: true,
      description: `GitHub Copilot (${_family}) via VS Code LM API — uses your Copilot subscription`,
    });
  }

  /** Call this from the extension host after activation. */
  setLMProvider(lm: VsCodeLMProvider): void {
    this._lm = lm;
  }

  override isAvailable(): boolean {
    return super.isAvailable() && this._lm !== null;
  }

  async executeTask(
    task: Task,
    context: string,
    options: AgentExecutionOptions = {},
  ): Promise<AgentTaskResult> {
    if (!this._lm) {
      return {
        agentId: this.metadata.id,
        taskId: task.id,
        output: '⚠️ VS Code LM not available. Is GitHub Copilot installed?',
        tokensUsed: 0,
        durationMs: 0,
        success: false,
        error: 'LM provider not set',
      };
    }

    return this._wrapExecution(task.id, async () => {
      const start = Date.now();
      const models = await this._lm!.selectChatModels({
        vendor: this._vendor,
        family: this._family,
      });

      if (models.length === 0) {
        const output = `⚠️ No ${this._vendor}/${this._family} model available. Check your Copilot subscription.`;
        return {
          agentId: this.metadata.id,
          taskId: task.id,
          output,
          tokensUsed: 0,
          durationMs: Date.now() - start,
          success: false,
          error: 'No model found',
        };
      }

      const model = models[0];
      const prompt = buildPrompt(task, context);
      const cancelToken = makeCancelToken(options.signal);

      const response = await model.sendRequest(
        [{ role: 'user', content: prompt }],
        { justification: `Fermata: ${task.title}` },
        cancelToken,
      );

      const parts: string[] = [];
      for await (const chunk of response.stream) {
        parts.push(chunk.value);
      }

      const output = parts.join('');
      return {
        agentId: this.metadata.id,
        taskId: task.id,
        output,
        tokensUsed: Math.floor(prompt.length / 4 + output.length / 4),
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
    if (!this._lm) {
      yield {
        taskId: task.id,
        agentId: this.metadata.id,
        delta: '⚠️ VS Code LM not available.',
        done: true,
        tokensUsed: 0,
      };
      return;
    }

    const models = await this._lm.selectChatModels({ vendor: this._vendor, family: this._family });
    if (models.length === 0) {
      yield {
        taskId: task.id,
        agentId: this.metadata.id,
        delta: `⚠️ No ${this._vendor}/${this._family} model found.`,
        done: true,
        tokensUsed: 0,
      };
      return;
    }

    const model = models[0];
    const prompt = buildPrompt(task, context);
    const cancelToken = makeCancelToken(options.signal);

    const response = await model.sendRequest(
      [{ role: 'user', content: prompt }],
      { justification: `Fermata: ${task.title}` },
      cancelToken,
    );

    let total = 0;
    for await (const chunk of response.stream) {
      total += chunk.value.length;
      yield { taskId: task.id, agentId: this.metadata.id, delta: chunk.value, done: false };
    }
    yield {
      taskId: task.id,
      agentId: this.metadata.id,
      delta: '',
      done: true,
      tokensUsed: Math.floor(total / 4),
    };
  }

  summarize(content: string, maxTokens: number): Promise<string> {
    return Promise.resolve(content.slice(0, maxTokens * 4));
  }
}

function buildPrompt(task: Task, context: string): string {
  return [`# ${task.title}`, task.description, context ? `\nContext:\n${context}` : '']
    .filter(Boolean)
    .join('\n\n');
}

function makeCancelToken(signal?: AbortSignal) {
  return {
    isCancellationRequested: signal?.aborted ?? false,
    onCancellationRequested: (cb: () => void) => {
      signal?.addEventListener('abort', cb);
    },
  };
}
