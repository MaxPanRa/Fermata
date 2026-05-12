import type { BuiltContext, ContextBuildOptions, ContextChunk } from '@fermata/shared';
import { estimateTokens } from '@fermata/shared';
import { Logger } from '@fermata/logging';

const log = Logger.create('context-manager');

export class ContextManager {
  private readonly _chunks = new Map<string, ContextChunk>();

  addChunk(chunk: ContextChunk): void {
    this._chunks.set(chunk.id, chunk);
  }

  removeChunk(id: string): void {
    this._chunks.delete(id);
  }

  /**
   * Builds a context string within the token budget.
   * Prioritizes chunks by their priority field (higher = kept first).
   * Truncates lower-priority chunks when budget is exceeded.
   */
  build(options: ContextBuildOptions): BuiltContext {
    const chunks = [...this._chunks.values()].sort((a, b) => b.priority - a.priority);

    let totalTokens = 0;
    const included: ContextChunk[] = [];
    let truncated = false;

    // Reserve tokens for system prompt
    const systemTokens = options.systemPrompt ? estimateTokens(options.systemPrompt) : 0;
    const available = options.maxTokens - systemTokens;

    for (const chunk of chunks) {
      if (totalTokens + chunk.tokenCount <= available) {
        included.push(chunk);
        totalTokens += chunk.tokenCount;
      } else {
        truncated = true;
        log.debug('chunk excluded from context (budget)', { chunkId: chunk.id, source: chunk.source });
      }
    }

    const parts: string[] = [];
    if (options.systemPrompt) parts.push(options.systemPrompt);
    for (const chunk of included) parts.push(chunk.content);

    const prompt = parts.join('\n\n---\n\n');

    log.debug('context built', {
      chunkCount: included.length,
      totalTokens,
      truncated,
    });

    return { chunks: included, totalTokens, truncated, prompt };
  }

  clear(): void {
    this._chunks.clear();
  }
}
