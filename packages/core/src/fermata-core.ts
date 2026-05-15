import { Logger } from '@fermata/logging';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  AgentRegistry,
  ClaudeAgent,
  ClaudeCliAgent,
  CodexCliAgent,
  OpenAIAgent,
  OpenCodeGoAgent,
  stopOpenCodeGoServer,
  VsCodeLMAgent,
} from '@fermata/agents';
import type { ClaudeModelId, IAgent, OpenAIModelId, VsCodeLMProvider } from '@fermata/agents';
import { MemoryStore } from '@fermata/memory';
import { FileLockManager } from '@fermata/locks';
import { TaskDecomposer } from '@fermata/tasks';
import { ContextManager } from '@fermata/context';
import { TokenTracker } from '@fermata/context';
import { EventBus, Orchestrator } from '@fermata/orchestrator';
import type { OrchestratorConfig } from '@fermata/orchestrator';
import { McpClient } from '@fermata/mcp';
import type { PromptAnalysisMode } from '@fermata/tasks';
import { generateGraphId, generateTaskId } from '@fermata/shared';
import type {
  AgentCatalogEntry,
  AgentPoolStatus,
  AgentTaskResult,
  AgentVerificationResult,
  FermataEventName,
  FermataEventPayload,
  McpServerDefinition,
  McpServerStatus,
  Task,
  TaskCategory,
  TaskGraph,
} from '@fermata/shared';

export interface FermataCoreConfig {
  orchestrator?: OrchestratorConfig;
  /** Enable event history for replay/debugging */
  debugMode?: boolean;
  /** Workspace root used for deterministic local file operations. */
  workspaceRoot?: string;
  openCodeGoApiKeyEnvName?: string;
}

const log = Logger.create('core');

/**
 * FermataCore — the single entry point for the backend.
 * The VSCode extension (and any other consumer) interacts only with this class.
 * No VSCode imports exist anywhere in this package or its dependencies.
 */
export class FermataCore {
  readonly eventBus: EventBus;
  readonly registry: AgentRegistry;
  readonly memory: MemoryStore;
  readonly context: ContextManager;
  readonly tokenTracker: TokenTracker;
  readonly locks: FileLockManager;
  readonly decomposer: TaskDecomposer;

  private readonly _orchestrator: Orchestrator;
  private readonly _mcpClient: McpClient;
  private readonly _mcpServers = new Map<string, McpServerDefinition>();
  private readonly _agentMcpServers = new Map<string, string[]>();
  private readonly _verifiedAgentFamilies = new Set<string>();
  private readonly _workspaceRoot: string | undefined;
  private _openCodeGoApiKeyEnvName: string;

  constructor(config: FermataCoreConfig = {}) {
    this.eventBus = new EventBus();
    this.registry = new AgentRegistry();
    this.memory = new MemoryStore();
    this.context = new ContextManager();
    this.tokenTracker = new TokenTracker();
    this.locks = new FileLockManager();
    this.decomposer = new TaskDecomposer();
    this._mcpClient = new McpClient();
    this._workspaceRoot = config.workspaceRoot;
    this._openCodeGoApiKeyEnvName = config.openCodeGoApiKeyEnvName?.trim() || 'OPENCODE_API_KEY';

    if (config.debugMode) {
      this.eventBus.enableHistory();
    }

    this._orchestrator = new Orchestrator(
      this.registry,
      this.eventBus,
      this.locks,
      config.orchestrator,
    );

    this._wireDefaultListeners();
    log.info('FermataCore initialized');
  }

  /** Register a default set of built-in agents. */
  registerDefaultAgents(): void {
    // CLI-based agents (no API key needed — use existing logins)
    this.registry.register(new CodexCliAgent());
    this.registry.register(new ClaudeCliAgent('claude-sonnet-4-6'));
    this.registry.register(new ClaudeCliAgent('claude-haiku-4-5-20251001'));

    // VsCodeLMAgent registered separately via registerVsCodeLM() after extension activates
    log.info('default agents registered', { count: this.registry.count() });
  }

  /** Register GitHub Copilot agent. Call this from the extension host after acquiring vscode.lm. */
  registerVsCodeLM(lm: VsCodeLMProvider): VsCodeLMAgent {
    const agent = new VsCodeLMAgent('gpt-4o', 'copilot');
    agent.setLMProvider(lm);
    this.registry.register(agent);
    this.eventBus.emit('agent:registered', { metadata: agent.metadata });
    log.info('VS Code LM agent registered', { id: agent.metadata.id });
    return agent;
  }

  registerAgent(agent: IAgent): void {
    this.registry.register(agent);
    this.eventBus.emit('agent:registered', { metadata: agent.metadata });
  }

  registerAgentFromCatalog(catalogId: string): IAgent {
    const agent = createAgentFromCatalog(catalogId);
    this.registerAgent(agent);
    return agent;
  }

  async addAgentFromCatalog(catalogId: string): Promise<AgentVerificationResult> {
    const agent = createAgentFromCatalog(catalogId);
    const family = verifiedFamilyForCatalogId(catalogId);

    if (this._verifiedAgentFamilies.has(family)) {
      this.registerAgent(agent);
      return {
        agentId: agent.metadata.id,
        ok: true,
        status: 'ok',
        message: `Skipped verification: ${family} was already verified.`,
        durationMs: 0,
        checkedAt: Date.now(),
        details: { skipped: true, family },
      };
    }

    const verification = await this._verifyAgentInstance(agent);

    if (!verification.ok) {
      log.warn('agent not added because verification failed', {
        catalogId,
        agentId: agent.metadata.id,
        message: verification.message,
      });
      return verification;
    }

    this._verifiedAgentFamilies.add(family);
    this.registerAgent(agent);
    return verification;
  }

  setAgentEnabled(agentId: string, enabled: boolean, reason?: string): void {
    this.registry.setEnabled(agentId, enabled, reason);
    if (enabled) {
      this.eventBus.emit('agent:enabled', { agentId });
      return;
    }

    this.eventBus.emit('agent:disabled', {
      agentId,
      ...(reason !== undefined && { reason }),
    });
  }

  removeAgentFromPool(agentId: string): void {
    this.registry.unregister(agentId);
    this._agentMcpServers.delete(agentId);
    this.eventBus.emit('agent:unregistered', { agentId });
  }

  setAgentRole(agentId: string, role: 'leader' | 'worker'): void {
    this.registry.setRole(agentId, role);
    this.eventBus.emit('agent:status', {
      status: {
        agentId,
        available: this.registry.get(agentId).isAvailable(),
        enabled: this.registry.isEnabled(agentId),
      },
    });
  }

  setMainLeader(agentId: string | undefined): void {
    this.registry.setMainLeader(agentId);
    this.eventBus.emit('agent:status', {
      status: {
        agentId: agentId ?? 'none',
        available: agentId !== undefined ? this.registry.get(agentId).isAvailable() : false,
        enabled: agentId !== undefined ? this.registry.isEnabled(agentId) : false,
      },
    });
  }

  setAgentCategories(agentId: string, categories: string[]): void {
    this.registry.setCategories(agentId, categories);
    this.eventBus.emit('agent:status', {
      status: {
        agentId,
        available: this.registry.get(agentId).isAvailable(),
        enabled: this.registry.isEnabled(agentId),
      },
    });
  }

  autoAssignAgentCategories(): Record<string, TaskCategory[]> {
    const assignments: Record<string, TaskCategory[]> = {};
    for (const { agent } of this.registry.listPoolState()) {
      const categories = inferAgentCategories(agent);
      this.registry.setCategories(agent.metadata.id, categories);
      assignments[agent.metadata.id] = categories;
      this.eventBus.emit('agent:status', {
        status: {
          agentId: agent.metadata.id,
          available: agent.isAvailable(),
          enabled: this.registry.isEnabled(agent.metadata.id),
        },
      });
    }

    this.eventBus.emit('system:ready', {});
    return assignments;
  }

  setAgentMcpServers(agentId: string, serverIds: string[]): void {
    this.registry.get(agentId);
    const uniqueIds = Array.from(
      new Set(serverIds.filter((serverId) => this._mcpServers.has(serverId))),
    );
    this._agentMcpServers.set(agentId, uniqueIds);
    this.eventBus.emit('agent:status', {
      status: {
        agentId,
        available: this.registry.get(agentId).isAvailable(),
        enabled: this.registry.isEnabled(agentId),
      },
    });
  }

  getMcpServers(): McpServerStatus[] {
    return [...this._mcpServers.values()].map((server) => ({
      id: server.id,
      name: server.name,
      command: server.command,
      args: server.args,
      envKeys: Object.keys(server.env ?? {}),
      connected: this._mcpClient.isConnected,
    }));
  }

  upsertMcpServer(server: McpServerDefinition): void {
    const normalized = normalizeMcpServer(server);
    this._mcpServers.set(normalized.id, normalized);
    this._mcpClient.addServer({
      name: normalized.id,
      command: normalized.command,
      args: normalized.args,
      ...(normalized.env !== undefined && { env: normalized.env }),
    });
    this.eventBus.emit('system:ready', {});
  }

  removeMcpServer(serverId: string): void {
    this._mcpServers.delete(serverId);
    for (const [agentId, serverIds] of this._agentMcpServers.entries()) {
      this._agentMcpServers.set(
        agentId,
        serverIds.filter((id) => id !== serverId),
      );
    }
    this.eventBus.emit('system:ready', {});
  }

  getAgentPoolStatus(): AgentPoolStatus[] {
    return this.registry
      .listPoolState()
      .map(({ agent, enabled, available, role, isMainLeader, categories, disabledReason }) => {
        const catalogId = catalogIdForAgentId(agent.metadata.id);
        return {
          metadata: agent.metadata,
          ...(catalogId !== undefined && { catalogId }),
          enabled,
          available,
          role,
          isMainLeader,
          categories,
          mcpServerIds: this._agentMcpServers.get(agent.metadata.id) ?? [],
          ...(disabledReason !== undefined && { disabledReason }),
        };
      });
  }

  getAgentCatalog(): AgentCatalogEntry[] {
    const registeredIds = new Set(this.registry.list().map((agent) => agent.metadata.id));
    return AGENT_CATALOG.filter((entry) => !registeredIds.has(agentIdForCatalogEntry(entry)));
  }

  async executeRequest(userRequest: string, conversationContext?: string): Promise<string> {
    log.info('executing request', { length: userRequest.length });
    const localGraphId = await this._tryExecuteLocalFileRequest(userRequest);
    if (localGraphId) return localGraphId;

    return this._orchestrator.submitRequest(userRequest, conversationContext);
  }

  async executeGraph(graph: TaskGraph): Promise<void> {
    return this._orchestrator.submitGraph(graph);
  }

  cancelTask(taskId: string): boolean {
    return this._orchestrator.cancelTask(taskId);
  }

  cancelAllTasks(): number {
    return this._orchestrator.cancelAllTasks();
  }

  getPromptAnalysisMode(): PromptAnalysisMode {
    return this._orchestrator.getConfig().promptAnalysisMode;
  }

  setPromptAnalysisMode(mode: PromptAnalysisMode): void {
    this._orchestrator.updateConfig({ promptAnalysisMode: mode });
    this.eventBus.emit('system:ready', {});
  }

  updateOrchestratorConfig(config: OrchestratorConfig): void {
    this._orchestrator.updateConfig(config);
    this.eventBus.emit('system:ready', {});
  }

  setOpenCodeGoRuntimeConfig(config: {
    apiKey?: string;
    apiKeyEnvName?: string;
    binPath?: string;
  }): void {
    this._verifiedAgentFamilies.delete('opencode-go');
    const envName = sanitizeEnvName(config.apiKeyEnvName) ?? this._openCodeGoApiKeyEnvName;
    if (envName !== this._openCodeGoApiKeyEnvName) {
      delete process.env[this._openCodeGoApiKeyEnvName];
      this._openCodeGoApiKeyEnvName = envName;
    }

    if (Object.prototype.hasOwnProperty.call(config, 'binPath')) {
      const binPath = resolveOptionalBinPath(config.binPath);
      if (binPath) {
        process.env['OPENCODE_BIN'] = binPath;
      } else {
        delete process.env['OPENCODE_BIN'];
      }
    }

    if (Object.prototype.hasOwnProperty.call(config, 'apiKey')) {
      this.setOpenCodeGoApiKey(config.apiKey);
      return;
    }

    stopOpenCodeGoServer();
    this.eventBus.emit('system:ready', {});
  }

  setOpenCodeGoApiKey(apiKey: string | undefined): void {
    this._verifiedAgentFamilies.delete('opencode-go');
    const trimmed = apiKey?.trim();
    if (trimmed) {
      process.env[this._openCodeGoApiKeyEnvName] = trimmed;
      process.env['OPENCODE_API_KEY'] = trimmed;
      process.env['OPENCODE_GO_API_KEY'] = trimmed;
    } else {
      delete process.env[this._openCodeGoApiKeyEnvName];
      delete process.env['OPENCODE_API_KEY'];
      delete process.env['OPENCODE_GO_API_KEY'];
    }

    stopOpenCodeGoServer();
    this.eventBus.emit('system:ready', {});
  }

  async verifyAgent(agentId: string): Promise<AgentVerificationResult> {
    const agent = this.registry.get(agentId);
    return this._verifyAgentInstance(agent);
  }

  private async _verifyAgentInstance(agent: IAgent): Promise<AgentVerificationResult> {
    const agentId = agent.metadata.id;
    const startedAt = Date.now();
    const controller = new AbortController();
    const verifyTimeoutMs = 30_000;
    const timeout = setTimeout(() => controller.abort(), verifyTimeoutMs);
    const [minC, maxC] = agent.metadata.complexityRange;
    // Use midpoint of agent's own range so the task fits inside its complexity window.
    // estimatedComplexity=10 is below every premium/standard agent's minC-10 threshold and
    // would score 0, sending verifyAgent through an unnecessary fallback chain.
    const verifyComplexity = Math.round((minC + maxC) / 2);

    log.info('agent verification started', {
      agentId,
      name: agent.metadata.name,
      provider: agent.metadata.provider,
      binary: agentId,
      available: agent.isAvailable(),
      verifyComplexity,
    });

    const task: Task = {
      id: `verify_${Date.now().toString(36)}`,
      graphId: 'verification',
      title: 'Agent verification',
      description: 'Reply with exactly: OK',
      category: 'analysis',
      priority: 'low',
      status: 'running',
      dependencies: [],
      requiredCapabilities: ['reasoning'],
      estimatedComplexity: verifyComplexity,
      createdAt: startedAt,
    };

    try {
      const result = await agent.executeTask(task, '', {
        signal: controller.signal,
        maxTokens: 32,
      });

      // Treat log-only output (success=false because output empty) differently from
      // genuine execution failure — both fail, but the message should be diagnostic.
      const isLogOnly =
        !result.success &&
        result.output.startsWith('Warning:') &&
        result.output.includes('produced no parseable text');

      const ok = result.success && result.output.trim().length > 0;
      let message: string;
      if (ok) {
        message = `Verified: ${trimVerificationOutput(result.output)}`;
      } else if (isLogOnly) {
        message =
          `Agent ran but produced no parseable text output. ` +
          `Check that the CLI version supports --output-format stream-json. ` +
          `stderr: ${(result.metadata?.['stderr'] as string | undefined) ?? '(empty)'}`;
      } else {
        message = result.error ?? result.output;
      }

      const verification: AgentVerificationResult = {
        agentId,
        ok,
        status: ok ? 'ok' : 'failed',
        message,
        durationMs: Date.now() - startedAt,
        checkedAt: Date.now(),
        ...(result.metadata !== undefined && { details: result.metadata }),
      };

      const logContext = {
        agentId,
        ok,
        durationMs: verification.durationMs,
        message,
        parsedOutput: trimVerificationOutput(result.output),
        exitCode: result.metadata?.['exitCode'],
        stderr: result.metadata?.['stderr'],
        stdoutPreview: result.metadata?.['stdoutPreview'],
        timedOut: result.metadata?.['timedOut'],
        spawnError: result.metadata?.['spawnError'],
      };
      if (ok) {
        log.info('agent verification finished', logContext);
      } else {
        log.warn('agent verification finished', logContext);
      }
      if (verification.ok) {
        const catalogId = catalogIdForAgentId(agentId);
        if (catalogId) this._verifiedAgentFamilies.add(verifiedFamilyForCatalogId(catalogId));
      }
      this.eventBus.emit('agent:verification', { result: verification });
      return verification;
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      const verification: AgentVerificationResult = {
        agentId,
        ok: false,
        status: 'failed',
        message: controller.signal.aborted
          ? `Verification timed out after ${String(verifyTimeoutMs)}ms`
          : error,
        durationMs: Date.now() - startedAt,
        checkedAt: Date.now(),
        details: {
          error,
          aborted: controller.signal.aborted,
        },
      };
      log.error('agent verification crashed', err instanceof Error ? err : new Error(String(err)), {
        agentId,
        durationMs: verification.durationMs,
        aborted: controller.signal.aborted,
      });
      this.eventBus.emit('agent:verification', { result: verification });
      return verification;
    } finally {
      clearTimeout(timeout);
    }
  }

  on<K extends FermataEventName>(
    event: K,
    listener: (payload: FermataEventPayload<K>) => void,
  ): () => void {
    return this.eventBus.on(event, listener);
  }

  dispose(): void {
    this.eventBus.emit('system:shutdown', {});
    this.eventBus.removeAllListeners();
    this.locks.releaseAllByAgent('*');
    log.info('FermataCore disposed');
  }

  private _wireDefaultListeners(): void {
    // Track token usage from completed tasks
    this.eventBus.on('task:completed', ({ result }) => {
      if (result.tokensUsed > 0) {
        const agent = this.registry.has(result.agentId) ? this.registry.get(result.agentId) : null;

        this.tokenTracker.record({
          agentId: result.agentId,
          taskId: result.taskId,
          inputTokens: Math.floor(result.tokensUsed * 0.6),
          outputTokens: Math.floor(result.tokensUsed * 0.4),
          totalTokens: result.tokensUsed,
          costUsd: agent ? (result.tokensUsed / 1000) * agent.metadata.tokenCostPer1k : 0,
        });
      }
    });

    this.eventBus.emit('system:ready', {});
  }

  private async _tryExecuteLocalFileRequest(userRequest: string): Promise<string | undefined> {
    const operation = parseCreateEmptyTextFileRequest(userRequest);
    if (!operation) return undefined;

    if (!this._workspaceRoot) {
      throw new Error('Cannot create files because no VS Code workspace folder is open.');
    }

    const graphId = generateGraphId();
    const taskId = generateTaskId();
    const startedAt = Date.now();
    const targetPath = resolveWorkspacePath(this._workspaceRoot, operation.relativePath);
    const displayPath = toDisplayPath(this._workspaceRoot, targetPath);

    const task: Task = {
      id: taskId,
      graphId,
      title: `Create ${displayPath}`,
      description: userRequest,
      category: 'implementation',
      priority: 'normal',
      status: 'running',
      dependencies: [],
      filePaths: [targetPath],
      requiredCapabilities: ['transformation'],
      estimatedComplexity: 5,
      createdAt: startedAt,
      startedAt,
      metadata: { localOperation: 'create-empty-text-file' },
    };

    this.eventBus.emit('graph:submitted', {
      graph: {
        id: graphId,
        rootTaskId: taskId,
        tasks: new Map([[taskId, task]]),
        createdAt: startedAt,
      },
    });
    this.eventBus.emit('task:started', { task, agentId: 'fermata-local-files' });

    try {
      await mkdir(path.dirname(targetPath), { recursive: true });
      await writeFile(targetPath, '', 'utf8');
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      const failedTask: Task = {
        ...task,
        status: 'failed',
        error: error.message,
        completedAt: Date.now(),
      };

      this.eventBus.emit('task:failed', { task: failedTask, error });
      this.eventBus.emit('graph:completed', { graphId, successCount: 0, failureCount: 1 });
      this.eventBus.emit('orchestrator:idle', {});
      log.error('local file request failed', error, { graphId, taskId, path: targetPath });
      return graphId;
    }

    const completedAt = Date.now();
    const output = `Created empty file: ${displayPath}`;
    const completedTask: Task = {
      ...task,
      status: 'completed',
      result: output,
      assignedAgentId: 'fermata-local-files',
      completedAt,
    };
    const result: AgentTaskResult = {
      agentId: 'fermata-local-files',
      taskId,
      output,
      tokensUsed: 0,
      durationMs: completedAt - startedAt,
      success: true,
      metadata: { path: targetPath },
    };

    this.eventBus.emit('task:completed', { task: completedTask, result });
    this.eventBus.emit('graph:completed', { graphId, successCount: 1, failureCount: 0 });
    this.eventBus.emit('orchestrator:idle', {});
    log.info('local file request completed', { graphId, taskId, path: targetPath });

    return graphId;
  }
}

function sanitizeEnvName(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed)) return undefined;
  return trimmed;
}

function looksLikeApiKey(value: string): boolean {
  return /^sk-[A-Za-z0-9_-]{20,}$/.test(value.trim());
}

function resolveOptionalBinPath(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed || looksLikeApiKey(trimmed)) return undefined;
  if (/^[A-Z_][A-Z0-9_]*$/.test(trimmed)) {
    const envValue = process.env[trimmed]?.trim();
    return envValue && !looksLikeApiKey(envValue) ? envValue : undefined;
  }
  return trimmed;
}

function normalizeMcpServer(server: McpServerDefinition): McpServerDefinition {
  const id = sanitizeMcpId(server.id || server.name);
  const name = server.name.trim() || id;
  const command = server.command.trim();
  if (!command) throw new Error('MCP command is required.');
  return {
    id,
    name,
    command,
    args: server.args.map((arg) => arg.trim()).filter(Boolean),
    ...(server.env !== undefined && { env: server.env }),
  };
}

function sanitizeMcpId(value: string): string {
  const id = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-|-$/g, '');
  if (!id) throw new Error('MCP server id is required.');
  return id;
}

interface LocalFileOperation {
  readonly relativePath: string;
}

function parseCreateEmptyTextFileRequest(request: string): LocalFileOperation | undefined {
  const lower = request.toLowerCase();
  const wantsCreate =
    /\b(crea|crear|genera|generar|agrega|agregar|haz|make|create|generate|add)\b/i.test(request);
  const mentionsFile = /\b(archivo|file)\b/i.test(request);
  const mentionsText = /\b(txt|texto|text|\.txt)\b/i.test(request);
  const wantsEmpty = /\b(vacio|vacío|empty|blank)\b/i.test(request);

  if (!wantsCreate || !mentionsFile || !mentionsText || !wantsEmpty) return undefined;

  const nameMatch =
    request.match(
      /\b(?:se\s+llame|llamado|llamada|nombre|named|called)\s+["'`]?([A-Za-z0-9_-]+(?:\.txt)?)/i,
    ) ?? request.match(/\b([A-Za-z0-9_-]+)\.txt\b/i);
  const rawName = nameMatch?.[1];
  if (!rawName) return undefined;

  const fileName = sanitizeFileName(rawName.endsWith('.txt') ? rawName : `${rawName}.txt`);
  const relativeDir = /\bassets\b/i.test(lower) ? 'Assets' : '';
  return { relativePath: path.join(relativeDir, fileName) };
}

function sanitizeFileName(fileName: string): string {
  const clean = fileName.replace(/[^A-Za-z0-9_.-]/g, '');
  if (!clean || clean === '.' || clean === '..') {
    throw new Error('Could not determine a safe file name for the requested file.');
  }
  return clean;
}

function resolveWorkspacePath(workspaceRoot: string, relativePath: string): string {
  const root = path.resolve(workspaceRoot);
  const target = path.resolve(root, relativePath);
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
    throw new Error(`Refusing to write outside workspace: ${relativePath}`);
  }
  return target;
}

function toDisplayPath(workspaceRoot: string, targetPath: string): string {
  return path.relative(workspaceRoot, targetPath).replace(/\\/g, '/');
}

function trimVerificationOutput(output: string): string {
  const trimmed = output.replace(/\s+/g, ' ').trim();
  return trimmed.length > 80 ? `${trimmed.slice(0, 77)}...` : trimmed;
}

function inferAgentCategories(agent: IAgent): TaskCategory[] {
  const text =
    `${agent.metadata.id} ${agent.metadata.name} ${agent.metadata.provider} ${agent.metadata.description ?? ''}`.toLowerCase();
  const categories = new Set<TaskCategory>();

  const add = (...items: TaskCategory[]) => {
    for (const item of items) categories.add(item);
  };

  if (text.includes('kimi-k2.6') || text.includes('kimi k2.6')) {
    add('documentation', 'analysis', 'planning', 'review');
  } else if (text.includes('kimi')) {
    add('analysis', 'planning', 'documentation');
  } else if (text.includes('minimax')) {
    add('implementation', 'boilerplate', 'testing');
  } else if (text.includes('big-pickle')) {
    add('boilerplate', 'implementation');
  } else if (text.includes('glm')) {
    add('implementation', 'refactoring', 'testing');
  } else if (text.includes('deepseek')) {
    add('implementation', 'refactoring', 'testing');
  } else if (text.includes('qwen')) {
    add('implementation', 'analysis', 'documentation');
  } else if (text.includes('mimo')) {
    add('implementation', 'boilerplate');
  } else if (text.includes('codex')) {
    add('implementation', 'refactoring', 'testing', 'review');
  } else if (text.includes('opus')) {
    add('architecture', 'planning', 'analysis', 'review');
  } else if (text.includes('sonnet')) {
    add('implementation', 'refactoring', 'analysis', 'review');
  } else if (text.includes('haiku')) {
    add('boilerplate', 'documentation', 'testing');
  }

  if (categories.size === 0) {
    const [minComplexity, maxComplexity] = agent.metadata.complexityRange;
    if (maxComplexity >= 90 || minComplexity >= 60) add('architecture', 'planning', 'analysis');
    else if (maxComplexity <= 45) add('boilerplate', 'documentation');
    else add('implementation', 'analysis');
  }

  return [...categories];
}

const OPENAI_MODELS: OpenAIModelId[] = [
  'gpt-5.5',
  'gpt-5.4',
  'gpt-5.4-mini',
  'gpt-5.3-codex',
  'gpt-5.2',
  'gpt-4o',
  'gpt-4o-mini',
];
const CODEX_MODELS = ['gpt-5.5', 'gpt-5.4', 'gpt-5.4-mini', 'gpt-5.3-codex', 'gpt-5.2'];
const CLAUDE_MODELS: ClaudeModelId[] = [
  'claude-opus-4-7',
  'claude-opus-4-6',
  'claude-sonnet-4-6',
  'claude-haiku-4-5-20251001',
];
const OPENCODE_GO_MODELS = [
  ['big-pickle', 'Big Pickle'],
  ['glm-5', 'GLM-5'],
  ['glm-5.1', 'GLM-5.1'],
  ['kimi-k2.5', 'Kimi K2.5'],
  ['kimi-k2.6', 'Kimi K2.6'],
  ['deepseek-v4-pro', 'DeepSeek V4 Pro'],
  ['deepseek-v4-flash', 'DeepSeek V4 Flash'],
  ['mimo-v2.5-pro', 'MiMo-V2.5-Pro'],
  ['mimo-v2.5', 'MiMo-V2.5'],
  ['minimax-m2.7', 'MiniMax M2.7'],
  ['minimax-m2.5', 'MiniMax M2.5'],
  ['qwen3.6-plus', 'Qwen3.6 Plus'],
  ['qwen3.5-plus', 'Qwen3.5 Plus'],
];

const AGENT_CATALOG: AgentCatalogEntry[] = [
  ...CODEX_MODELS.map((model) =>
    catalogEntry(
      `codex-cli:${model}`,
      `Codex ${model} (CLI)`,
      'openai',
      model,
      undefined,
      'premium',
      'cli-login',
      false,
      0,
      codexRange(model),
    ),
  ),
  ...CLAUDE_MODELS.map((model) =>
    catalogEntry(
      `claude-cli:${model}`,
      `Claude ${model.replace(/^claude-/, '')} (CLI)`,
      'anthropic',
      model,
      undefined,
      model.includes('haiku') ? 'standard' : 'premium',
      'cli-login',
      false,
      0,
      claudeRange(model),
    ),
  ),
  ...OPENCODE_GO_MODELS.map(([model, label]) =>
    catalogEntry(
      `opencode-go:${model}`,
      `OpenCode GO ${label}`,
      'opencode',
      model,
      label,
      model === 'big-pickle' ? 'standard' : 'premium',
      'opencode-go',
      false,
      0,
      openCodeGoRange(model),
    ),
  ),
];

const API_AGENT_CATALOG: AgentCatalogEntry[] = [
  ...OPENAI_MODELS.map((model) =>
    catalogEntry(
      `openai:${model}`,
      `OpenAI ${model}`,
      'openai',
      model,
      undefined,
      model.includes('mini') ? 'standard' : 'premium',
      'api-key',
      true,
      model.includes('mini') ? 0.001 : 0.01,
      openAiRange(model),
    ),
  ),
  ...CLAUDE_MODELS.map((model) =>
    catalogEntry(
      `claude-api:${model}`,
      `Claude ${model.replace(/^claude-/, '')}`,
      'anthropic',
      model,
      undefined,
      model.includes('haiku') ? 'standard' : 'premium',
      'api-key',
      true,
      model.includes('haiku') ? 0.00025 : 0.003,
      claudeRange(model),
    ),
  ),
];

const ALL_AGENT_CATALOG: AgentCatalogEntry[] = [...AGENT_CATALOG, ...API_AGENT_CATALOG];

function catalogEntry(
  id: string,
  name: string,
  provider: string,
  model: string,
  label: string | undefined,
  tier: AgentCatalogEntry['tier'],
  auth: AgentCatalogEntry['auth'],
  requiresApiKey: boolean,
  tokenCostPer1k: number,
  complexityRange: readonly [number, number],
): AgentCatalogEntry {
  return {
    id,
    name,
    provider,
    model,
    ...(label !== undefined && { label }),
    tier,
    auth,
    requiresApiKey,
    tokenCostPer1k,
    complexityRange,
    description: `${provider} ${model}`,
  };
}

function openAiRange(model: string): readonly [number, number] {
  const ranges: Record<string, readonly [number, number]> = {
    'gpt-5.5': [70, 100],
    'gpt-5.4': [65, 98],
    'gpt-5.4-mini': [20, 75],
    'gpt-5.3-codex': [55, 95],
    'gpt-5.2': [45, 88],
    'gpt-4o': [40, 82],
    'gpt-4o-mini': [10, 55],
  };
  return ranges[model] ?? [30, 80];
}

function codexRange(model: string): readonly [number, number] {
  const ranges: Record<string, readonly [number, number]> = {
    'gpt-5.5': [70, 100],
    'gpt-5.4': [65, 98],
    'gpt-5.4-mini': [10, 78],
    'gpt-5.3-codex': [10, 95],
    'gpt-5.2': [10, 88],
  };
  return ranges[model] ?? [10, 85];
}

function claudeRange(model: string): readonly [number, number] {
  if (model.includes('opus-4-7')) return [75, 100];
  if (model.includes('opus-4-6')) return [70, 98];
  if (model.includes('sonnet-4-6')) return [35, 88];
  return [10, 55];
}

function openCodeGoRange(model: string): readonly [number, number] {
  const ranges: Record<string, readonly [number, number]> = {
    'big-pickle': [5, 35],
    'glm-5.1': [65, 95],
    'glm-5': [55, 88],
    'kimi-k2.6': [65, 95],
    'kimi-k2.5': [55, 88],
    'deepseek-v4-pro': [70, 98],
    'deepseek-v4-flash': [35, 78],
    'mimo-v2.5-pro': [55, 90],
    'mimo-v2.5': [30, 75],
    'minimax-m2.7': [45, 85],
    'minimax-m2.5': [25, 70],
    'qwen3.6-plus': [65, 96],
    'qwen3.5-plus': [50, 86],
  };
  return ranges[model] ?? [30, 80];
}

function createAgentFromCatalog(catalogId: string): IAgent {
  const [kind, model] = splitCatalogId(catalogId);

  switch (kind) {
    case 'codex-cli':
      return new CodexCliAgent(model);
    case 'openai':
      return new OpenAIAgent(model as OpenAIModelId);
    case 'claude-cli':
      return new ClaudeCliAgent(model as ClaudeModelId);
    case 'claude-api':
      return new ClaudeAgent(model as ClaudeModelId);
    case 'opencode-go':
      return new OpenCodeGoAgent({ model });
    default:
      throw new Error(`Unknown agent catalog id: ${catalogId}`);
  }
}

function splitCatalogId(catalogId: string): readonly [string, string] {
  const separator = catalogId.indexOf(':');
  if (separator === -1) throw new Error(`Invalid agent catalog id: ${catalogId}`);
  return [catalogId.slice(0, separator), catalogId.slice(separator + 1)];
}

function agentIdForCatalogEntry(entry: AgentCatalogEntry): string {
  const [kind, model] = splitCatalogId(entry.id);
  switch (kind) {
    case 'codex-cli':
      return `codex-cli-${model}`;
    case 'openai':
      return `openai-${model}`;
    case 'claude-cli':
      return `claude-cli-${model}`;
    case 'claude-api':
      return model;
    case 'opencode-go':
      return `opencode-go-${model
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')}`;
    default:
      return entry.id;
  }
}

function catalogIdForAgentId(agentId: string): string | undefined {
  const entry = ALL_AGENT_CATALOG.find((item) => agentIdForCatalogEntry(item) === agentId);
  return entry?.id;
}

function verifiedFamilyForCatalogId(catalogId: string): string {
  const [kind] = splitCatalogId(catalogId);
  return kind;
}
