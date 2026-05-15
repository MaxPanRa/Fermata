import type {
  AgentMetadata,
  AgentExecutionOptions,
  AgentTaskResult,
  AgentStreamChunk,
  Task,
} from '@fermata/shared';
import { AgentExecutionError, estimateTokens } from '@fermata/shared';
import { Logger } from '@fermata/logging';

/** Contract that every AI provider must fulfill. */
export interface IAgent {
  readonly metadata: AgentMetadata;

  executeTask(
    task: Task,
    context: string,
    options?: AgentExecutionOptions,
  ): Promise<AgentTaskResult>;

  executeTaskStream(
    task: Task,
    context: string,
    options?: AgentExecutionOptions,
  ): AsyncGenerator<AgentStreamChunk>;

  /** Compress content to fit within maxTokens, preserving key information. */
  summarize(content: string, maxTokens: number): Promise<string>;

  /** Estimate task complexity 1-100 based on description. */
  estimateComplexity(description: string): Promise<number>;

  /** Fast local token count estimate (no API call). */
  estimateTokens(content: string): number;

  isAvailable(): boolean;
}

/** Base implementation with shared utilities. Extend this to create a provider. */
export abstract class BaseAgent implements IAgent {
  protected readonly log: Logger;
  private _busy = false;

  constructor(public readonly metadata: AgentMetadata) {
    this.log = Logger.create(`agent:${metadata.id}`);
  }

  abstract executeTask(
    task: Task,
    context: string,
    options?: AgentExecutionOptions,
  ): Promise<AgentTaskResult>;

  abstract executeTaskStream(
    task: Task,
    context: string,
    options?: AgentExecutionOptions,
  ): AsyncGenerator<AgentStreamChunk>;

  abstract summarize(content: string, maxTokens: number): Promise<string>;

  /** Default: heuristic based on description length + keyword detection. Override for LLM-based estimation. */
  estimateComplexity(description: string): Promise<number> {
    return Promise.resolve(estimateComplexityHeuristic(description, this.metadata.complexityRange));
  }

  estimateTokens(content: string): number {
    return estimateTokens(content);
  }

  isAvailable(): boolean {
    return !this._busy;
  }

  protected _markBusy(): void {
    this._busy = true;
  }

  protected _markFree(): void {
    this._busy = false;
  }

  /** Wraps an execution function with timing, error handling, and busy tracking. */
  protected async _wrapExecution(
    taskId: string,
    fn: () => Promise<AgentTaskResult>,
  ): Promise<AgentTaskResult> {
    this._markBusy();
    const start = Date.now();

    try {
      const result = await fn();
      if (result.success) {
        this.log.info('task completed', {
          taskId,
          durationMs: result.durationMs,
          metadata: result.metadata,
        });
      } else {
        this.log.warn('task reported failure', {
          taskId,
          durationMs: result.durationMs,
          error: result.error,
          metadata: result.metadata,
        });
      }
      return result;
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      this.log.error('task failed', error, { taskId });
      throw new AgentExecutionError(this.metadata.id, taskId, error);
    } finally {
      this._markFree();
      const durationMs = Date.now() - start;
      this.log.debug('execution finished', { taskId, durationMs });
    }
  }
}

/**
 * Heuristic complexity estimator — no API call needed.
 * Uses keyword matching and description length.
 */
function estimateComplexityHeuristic(
  description: string,
  [min, max]: readonly [number, number],
): number {
  const lower = description.toLowerCase();

  const HIGH_COMPLEXITY_KEYWORDS = [
    'architect',
    'design system',
    'refactor',
    'migrate',
    'distributed',
    'concurren',
    'async',
    'state machine',
    'algorithm',
    'optimize',
    'security',
    'authentication',
    'authorization',
    'database schema',
    'real-time',
  ];

  const LOW_COMPLEXITY_KEYWORDS = [
    'boilerplate',
    'scaffold',
    'template',
    'interface',
    'type',
    'enum',
    'constant',
    'rename',
    'move file',
    'format',
    'lint',
    'comment',
  ];

  let score = 50;

  for (const kw of HIGH_COMPLEXITY_KEYWORDS) {
    if (lower.includes(kw)) score += 15;
  }
  for (const kw of LOW_COMPLEXITY_KEYWORDS) {
    if (lower.includes(kw)) score -= 15;
  }

  // Length signal: longer descriptions usually mean more complex tasks
  score += Math.log10(Math.max(1, description.length / 50)) * 5;

  const clamped = Math.min(100, Math.max(1, score));
  return Math.min(max, Math.max(min, clamped));
}
