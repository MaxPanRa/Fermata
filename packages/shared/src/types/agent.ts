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
  /** Complexity range [min, max] on a 1-100 scale this agent handles well */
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
  readonly enabled: boolean;
  readonly currentTaskId?: string;
  readonly lastActiveAt?: number;
}

export interface AgentPoolStatus {
  readonly metadata: AgentMetadata;
  readonly catalogId?: string;
  readonly enabled: boolean;
  readonly available: boolean;
  readonly role: 'leader' | 'worker';
  readonly isMainLeader: boolean;
  readonly categories: string[];
  readonly mcpServerIds: string[];
  readonly disabledReason?: string;
}

export interface AgentVerificationResult {
  readonly agentId: string;
  readonly ok: boolean;
  readonly status: 'ok' | 'failed';
  readonly message: string;
  readonly durationMs: number;
  readonly checkedAt: number;
  readonly details?: Record<string, unknown>;
}

export interface AgentCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly provider: string;
  readonly model: string;
  readonly label?: string;
  readonly tier: AgentTier;
  readonly description: string;
  readonly tokenCostPer1k: number;
  readonly complexityRange: readonly [number, number];
  readonly requiresApiKey: boolean;
  readonly auth: 'api-key' | 'cli-login' | 'opencode-go' | 'vscode';
}

export interface McpServerDefinition {
  readonly id: string;
  readonly name: string;
  readonly command: string;
  readonly args: string[];
  readonly env?: Record<string, string>;
}

export interface McpServerStatus {
  readonly id: string;
  readonly name: string;
  readonly command: string;
  readonly args: string[];
  readonly envKeys: string[];
  readonly connected: boolean;
}
