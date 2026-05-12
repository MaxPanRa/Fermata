export type AgentTier = 'premium' | 'standard' | 'local';

export type AgentCapability =
  | 'architecture'
  | 'reasoning'
  | 'design'
  | 'ux'
  | 'planning'
  | 'validation'
  | 'code-review'
  | 'boilerplate'
  | 'indexing'
  | 'summarization'
  | 'transformation'
  | 'search'
  | 'parsing'
  | 'refactoring'
  | 'optimization'
  | 'testing'
  | 'documentation';

export interface AgentMetadata {
  readonly id: string;
  readonly name: string;
  readonly provider: string;
  readonly tier: AgentTier;
  readonly capabilities: AgentCapability[];
  /** USD per 1k tokens (combined input/output estimate) */
  readonly tokenCostPer1k: number;
  /** Complexity range [min, max] on a 0–10 scale this agent handles well */
  readonly complexityRange: readonly [number, number];
  /** Maximum context window in tokens */
  readonly contextWindow: number;
  readonly supportsStreaming: boolean;
  readonly description?: string;
}

export interface AgentExecutionOptions {
  maxTokens?: number;
  temperature?: number;
  stream?: boolean;
  /** Abort signal for cancellation */
  signal?: AbortSignal;
  /** Max tokens to include as context (budget for context building) */
  contextBudget?: number;
}

export interface AgentTaskResult {
  readonly agentId: string;
  readonly taskId: string;
  readonly output: string;
  readonly tokensUsed: number;
  readonly durationMs: number;
  readonly success: boolean;
  readonly error?: string;
  readonly metadata?: Record<string, unknown>;
}

export interface AgentStreamChunk {
  readonly taskId: string;
  readonly agentId: string;
  readonly delta: string;
  readonly done: boolean;
  readonly tokensUsed?: number;
}

export interface AgentStatus {
  readonly agentId: string;
  readonly available: boolean;
  readonly currentTaskId?: string;
  readonly lastActiveAt?: number;
}
