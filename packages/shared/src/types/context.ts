export interface ContextChunk {
  readonly id: string;
  readonly source: string;
  content: string;
  tokenCount: number;
  priority: number; // higher = kept longer when truncating
}

export interface BuiltContext {
  readonly chunks: ContextChunk[];
  readonly totalTokens: number;
  readonly truncated: boolean;
  readonly prompt: string;
}

export interface ContextBuildOptions {
  /** Hard limit on total tokens */
  maxTokens: number;
  /** Include task result history */
  includeTaskHistory?: boolean;
  /** Include relevant memory entries */
  includeMemory?: boolean;
  /** Additional instructions to append */
  systemPrompt?: string;
}

export interface TokenUsage {
  readonly agentId: string;
  readonly taskId?: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly costUsd: number;
  readonly timestamp: number;
}

export interface TokenBudget {
  totalBudget: number;
  used: number;
  remaining: number;
  byAgent: Record<string, number>;
}
