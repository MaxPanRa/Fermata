import type { Task, TaskGraph } from './task.js';
import type {
  AgentMetadata,
  AgentTaskResult,
  AgentStatus,
  AgentVerificationResult,
} from './agent.js';
import type { MemoryEntry } from './memory.js';

/** Central event map — all typed events in the Fermata system. */
export interface FermataEventMap {
  // ── Task lifecycle ──────────────────────────────────────────────────────────
  'task:created': { task: Task };
  'task:queued': { task: Task };
  'task:started': { task: Task; agentId: string };
  'task:completed': { task: Task; result: AgentTaskResult };
  'task:failed': { task: Task; error: Error };
  'task:cancelled': { task: Task };
  'task:blocked': { task: Task; blockedByTaskId: string };
  'task:progress': { taskId: string; agentId: string; delta: string };

  // ── Task graph ──────────────────────────────────────────────────────────────
  'graph:submitted': { graph: TaskGraph };
  'graph:completed': { graphId: string; successCount: number; failureCount: number };
  'graph:failed': { graphId: string; error: Error };

  // ── Agent ───────────────────────────────────────────────────────────────────
  'agent:registered': { metadata: AgentMetadata };
  'agent:unregistered': { agentId: string };
  'agent:enabled': { agentId: string };
  'agent:disabled': { agentId: string; reason?: string };
  'agent:busy': { agentId: string; taskId: string };
  'agent:free': { agentId: string };
  'agent:status': { status: AgentStatus };
  'agent:error': { agentId: string; taskId: string; error: Error };
  'agent:verification': { result: AgentVerificationResult };

  // ── File locks ──────────────────────────────────────────────────────────────
  'file:locked': { filePath: string; agentId: string; taskId: string; expiresAt: number };
  'file:unlocked': { filePath: string; agentId: string };
  'file:lock-conflict': { filePath: string; requestingAgentId: string; ownerAgentId: string };

  // ── Memory ──────────────────────────────────────────────────────────────────
  'memory:updated': { entry: MemoryEntry };
  'memory:compressed': { layer: 'warm' | 'cold'; savedTokens: number };

  // ── Orchestrator ────────────────────────────────────────────────────────────
  'orchestrator:idle': Record<string, never>;
  'orchestrator:busy': { queueDepth: number; runningCount: number };
  'orchestrator:error': { error: Error };

  // ── System ──────────────────────────────────────────────────────────────────
  'system:ready': Record<string, never>;
  'system:shutdown': Record<string, never>;
}

export type FermataEventName = keyof FermataEventMap;
export type FermataEventPayload<K extends FermataEventName> = FermataEventMap[K];
