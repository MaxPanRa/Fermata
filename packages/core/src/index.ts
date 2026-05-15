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
  AgentPoolStatus,
  AgentVerificationResult,
  AgentCatalogEntry,
  McpServerDefinition,
  McpServerStatus,
  FermataEventMap,
  FermataEventName,
  MemoryEntry,
  MemoryQuery,
} from '@fermata/shared';

export type { IAgent, VsCodeLMProvider } from '@fermata/agents';
export { ClaudeAgent, OpenCodeAgent, OpenCodeGoAgent, AgentRegistry } from '@fermata/agents';
export { EventBus } from '@fermata/orchestrator';
export { PROMPT_INTENT_META_PROMPT } from '@fermata/tasks';
export type { PromptAnalysisMode } from '@fermata/tasks';
