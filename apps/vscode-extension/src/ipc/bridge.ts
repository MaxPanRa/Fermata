import type {
  AgentCatalogEntry,
  AgentPoolStatus,
  AgentVerificationResult,
  FermataCore,
  FermataEventMap,
  FermataEventName,
  McpServerDefinition,
  McpServerStatus,
  PromptAnalysisMode,
  TaskCategory,
} from '@fermata/core';
import type { FermataEventPayload } from '@fermata/shared';

/**
 * IPCBridge abstracts communication between the extension and FermataCore.
 * MVP uses InProcessBridge (same Node.js process).
 * Future: ChildProcessBridge (spawned process) or WebSocketBridge (remote).
 */
export interface IPCBridge {
  executeRequest(userRequest: string, conversationContext?: string): Promise<string>;
  cancelTask(taskId: string): Promise<boolean>;
  cancelAllTasks(): Promise<number>;
  registerAgent(agentId: string, config: Record<string, unknown>): Promise<void>;
  getAgents(): Promise<FermataEventMap['agent:registered']['metadata'][]>;
  getAgentPoolStatus(): Promise<AgentPoolStatus[]>;
  getAgentCatalog(): Promise<AgentCatalogEntry[]>;
  addAgentFromCatalog(catalogId: string): Promise<AgentVerificationResult>;
  setAgentEnabled(agentId: string, enabled: boolean, reason?: string): Promise<void>;
  removeAgentFromPool(agentId: string): Promise<void>;
  setAgentRole(agentId: string, role: 'leader' | 'worker'): Promise<void>;
  setMainLeader(agentId: string | undefined): Promise<void>;
  setAgentCategories(agentId: string, categories: string[]): Promise<void>;
  autoAssignAgentCategories(): Promise<Record<string, TaskCategory[]>>;
  getMcpServers(): Promise<McpServerStatus[]>;
  upsertMcpServer(server: McpServerDefinition): Promise<void>;
  removeMcpServer(serverId: string): Promise<void>;
  setAgentMcpServers(agentId: string, serverIds: string[]): Promise<void>;
  getPromptAnalysisMode(): Promise<PromptAnalysisMode>;
  setPromptAnalysisMode(mode: PromptAnalysisMode): Promise<void>;
  setPromptIntentMetaPrompt(prompt: string | undefined): Promise<void>;
  getSettings(): Promise<FermataRuntimeSettings>;
  setOpenCodeGoApiKey(apiKey: string | undefined): Promise<void>;
  setOpenCodeGoRuntimeConfig(config: {
    apiKey?: string;
    apiKeyEnvName?: string;
    binPath?: string;
  }): Promise<void>;
  verifyAgent(agentId: string): Promise<AgentVerificationResult>;
  clearMemory(): Promise<void>;
  on<K extends FermataEventName>(
    event: K,
    listener: (payload: FermataEventPayload<K>) => void,
  ): () => void;
  dispose(): void;
}

export interface FermataRuntimeSettings {
  readonly promptAnalysisMode: PromptAnalysisMode;
  readonly openCodeGoApiKeyConfigured: boolean;
  readonly openCodeGoBinPath: string;
  readonly openCodeGoApiKeyEnvName: string;
}

export interface FermataSecretStore {
  getOpenCodeGoApiKeyConfigured(): Promise<boolean>;
  setOpenCodeGoApiKey(apiKey: string | undefined): Promise<void>;
}

/**
 * In-process bridge — FermataCore runs directly in the extension host process.
 * Simple, zero-overhead, sufficient for MVP.
 */
export class InProcessBridge implements IPCBridge {
  constructor(
    private readonly _core: FermataCore,
    private readonly _secrets?: FermataSecretStore,
  ) {}

  async executeRequest(userRequest: string, conversationContext?: string): Promise<string> {
    return this._core.executeRequest(userRequest, conversationContext);
  }

  cancelTask(taskId: string): Promise<boolean> {
    return Promise.resolve(this._core.cancelTask(taskId));
  }

  cancelAllTasks(): Promise<number> {
    return Promise.resolve(this._core.cancelAllTasks());
  }

  async registerAgent(_agentId: string, _config: Record<string, unknown>): Promise<void> {
    // TODO: Dynamically create and register agent based on config
  }

  getAgents(): Promise<FermataEventMap['agent:registered']['metadata'][]> {
    return Promise.resolve(this._core.registry.list().map((a) => a.metadata));
  }

  getAgentPoolStatus(): Promise<AgentPoolStatus[]> {
    return Promise.resolve(this._core.getAgentPoolStatus());
  }

  getAgentCatalog(): Promise<AgentCatalogEntry[]> {
    return Promise.resolve(this._core.getAgentCatalog());
  }

  addAgentFromCatalog(catalogId: string): Promise<AgentVerificationResult> {
    return this._core.addAgentFromCatalog(catalogId);
  }

  setAgentEnabled(agentId: string, enabled: boolean, reason?: string): Promise<void> {
    this._core.setAgentEnabled(agentId, enabled, reason);
    return Promise.resolve();
  }

  removeAgentFromPool(agentId: string): Promise<void> {
    this._core.removeAgentFromPool(agentId);
    return Promise.resolve();
  }

  setAgentRole(agentId: string, role: 'leader' | 'worker'): Promise<void> {
    this._core.setAgentRole(agentId, role);
    return Promise.resolve();
  }

  setMainLeader(agentId: string | undefined): Promise<void> {
    this._core.setMainLeader(agentId);
    return Promise.resolve();
  }

  setAgentCategories(agentId: string, categories: string[]): Promise<void> {
    this._core.setAgentCategories(agentId, categories);
    return Promise.resolve();
  }

  autoAssignAgentCategories(): Promise<Record<string, TaskCategory[]>> {
    return Promise.resolve(this._core.autoAssignAgentCategories());
  }

  getMcpServers(): Promise<McpServerStatus[]> {
    return Promise.resolve(this._core.getMcpServers());
  }

  upsertMcpServer(server: McpServerDefinition): Promise<void> {
    this._core.upsertMcpServer(server);
    return Promise.resolve();
  }

  removeMcpServer(serverId: string): Promise<void> {
    this._core.removeMcpServer(serverId);
    return Promise.resolve();
  }

  setAgentMcpServers(agentId: string, serverIds: string[]): Promise<void> {
    this._core.setAgentMcpServers(agentId, serverIds);
    return Promise.resolve();
  }

  getPromptAnalysisMode(): Promise<PromptAnalysisMode> {
    return Promise.resolve(this._core.getPromptAnalysisMode());
  }

  setPromptAnalysisMode(mode: PromptAnalysisMode): Promise<void> {
    this._core.setPromptAnalysisMode(mode);
    return Promise.resolve();
  }

  setPromptIntentMetaPrompt(prompt: string | undefined): Promise<void> {
    this._core.updateOrchestratorConfig({ promptIntentMetaPrompt: prompt });
    return Promise.resolve();
  }

  async getSettings(): Promise<FermataRuntimeSettings> {
    return {
      promptAnalysisMode: this._core.getPromptAnalysisMode(),
      openCodeGoApiKeyConfigured: (await this._secrets?.getOpenCodeGoApiKeyConfigured()) ?? false,
      openCodeGoBinPath: cleanBinPath(process.env['OPENCODE_BIN']),
      openCodeGoApiKeyEnvName:
        process.env['FERMATA_OPENCODE_GO_API_KEY_ENV_NAME'] ?? 'OPENCODE_API_KEY',
    };
  }

  async setOpenCodeGoApiKey(apiKey: string | undefined): Promise<void> {
    await this._secrets?.setOpenCodeGoApiKey(apiKey);
    this._core.setOpenCodeGoApiKey(apiKey);
  }

  async setOpenCodeGoRuntimeConfig(config: {
    apiKey?: string;
    apiKeyEnvName?: string;
    binPath?: string;
  }): Promise<void> {
    const normalized = normalizeOpenCodeGoRuntimeConfig(config);
    if (Object.prototype.hasOwnProperty.call(normalized, 'apiKey')) {
      await this._secrets?.setOpenCodeGoApiKey(normalized.apiKey);
    }
    if (normalized.apiKeyEnvName?.trim()) {
      process.env['FERMATA_OPENCODE_GO_API_KEY_ENV_NAME'] = normalized.apiKeyEnvName.trim();
    }
    this._core.setOpenCodeGoRuntimeConfig(normalized);
  }

  async verifyAgent(agentId: string): Promise<AgentVerificationResult> {
    return this._core.verifyAgent(agentId);
  }

  async clearMemory(): Promise<void> {
    // TODO: expose clearMemory on FermataCore
  }

  on<K extends FermataEventName>(
    event: K,
    listener: (payload: FermataEventPayload<K>) => void,
  ): () => void {
    return this._core.on(event, listener);
  }

  dispose(): void {
    this._core.dispose();
  }
}

function normalizeOpenCodeGoRuntimeConfig(config: {
  apiKey?: string;
  apiKeyEnvName?: string;
  binPath?: string;
}): { apiKey?: string; apiKeyEnvName?: string; binPath?: string } {
  const normalized: { apiKey?: string; apiKeyEnvName?: string; binPath?: string } = {};
  if (config.apiKeyEnvName !== undefined) normalized.apiKeyEnvName = config.apiKeyEnvName;

  const binPath = config.binPath?.trim();
  const apiKey = config.apiKey?.trim();
  if (apiKey) normalized.apiKey = apiKey;

  if (binPath !== undefined) {
    if (looksLikeApiKey(binPath)) {
      normalized.apiKey = normalized.apiKey ?? binPath;
      normalized.binPath = '';
    } else {
      normalized.binPath = binPath;
    }
  }

  return normalized;
}

function cleanBinPath(value: string | undefined): string {
  const trimmed = value?.trim() ?? '';
  if (looksLikeApiKey(trimmed)) return '';
  if (/^[A-Z_][A-Z0-9_]*$/.test(trimmed)) {
    const envValue = process.env[trimmed]?.trim() ?? '';
    return looksLikeApiKey(envValue) ? '' : envValue;
  }
  return trimmed;
}

function looksLikeApiKey(value: string): boolean {
  return /^sk-[A-Za-z0-9_-]{20,}$/.test(value.trim());
}
