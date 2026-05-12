import type { AgentCapability } from './agent.js';

export type TaskStatus =
  | 'pending'    // created, not yet queued
  | 'queued'     // in the orchestrator queue
  | 'running'    // agent is executing
  | 'completed'  // finished successfully
  | 'failed'     // finished with error
  | 'cancelled'  // manually cancelled
  | 'blocked';   // upstream dependency failed

export type TaskPriority = 'critical' | 'high' | 'normal' | 'low';

export type TaskCategory =
  | 'architecture'
  | 'implementation'
  | 'refactoring'
  | 'testing'
  | 'documentation'
  | 'analysis'
  | 'boilerplate'
  | 'review'
  | 'design'
  | 'planning';

export interface Task {
  readonly id: string;
  readonly parentId?: string;
  readonly graphId: string;
  title: string;
  description: string;
  category: TaskCategory;
  priority: TaskPriority;
  status: TaskStatus;
  /** Task IDs that must complete before this task can start */
  dependencies: string[];
  /** File paths this task will read or write */
  filePaths?: string[];
  /** Required capabilities — router uses this to filter agents */
  requiredCapabilities?: AgentCapability[];
  /** 0–10; set by ComplexityEstimator */
  estimatedComplexity: number;
  estimatedTokens?: number;
  assignedAgentId?: string;
  /** Compressed context string sent to the agent */
  context?: string;
  result?: string;
  error?: string;
  readonly createdAt: number;
  startedAt?: number;
  completedAt?: number;
  metadata?: Record<string, unknown>;
}

export interface TaskGraph {
  readonly id: string;
  readonly rootTaskId: string;
  /** All tasks keyed by id */
  readonly tasks: Map<string, Task>;
  readonly createdAt: number;
  metadata?: Record<string, unknown>;
}

export interface TaskGraphSerialized {
  readonly id: string;
  readonly rootTaskId: string;
  readonly tasks: Record<string, Task>;
  readonly createdAt: number;
  metadata?: Record<string, unknown>;
}

export interface TaskDecompositionRequest {
  readonly userRequest: string;
  readonly projectContext?: string;
  readonly maxDepth?: number;
  readonly maxTasks?: number;
}

export interface TaskDecompositionResult {
  readonly graph: TaskGraphSerialized;
  readonly estimatedTotalTokens: number;
  readonly estimatedCostUsd: number;
}
