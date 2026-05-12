export { FermataCore } from './fermata-core.js';
export type { FermataCoreConfig } from './fermata-core.js';

// Re-export key types so consumers don't need to import from individual packages
export type {
  Task,
  TaskGraph,
  TaskGraphSerialized,
  TaskStatus,
  TaskCategory,
  AgentMetadata,
  AgentTier,
  AgentCapability,
  AgentTaskResult,
  AgentStreamChunk,
  FermataEventMap,
  FermataEventName,
  MemoryEntry,
  MemoryQuery,
} from '@fermata/shared';

export type { IAgent } from '@fermata/agents';
export { ClaudeAgent, OpenCodeAgent, AgentRegistry } from '@fermata/agents';
export { EventBus } from '@fermata/orchestrator';
