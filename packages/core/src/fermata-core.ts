import { Logger } from '@fermata/logging';
import { AgentRegistry } from '@fermata/agents';
import type { IAgent } from '@fermata/agents';
import { MemoryStore } from '@fermata/memory';
import { FileLockManager } from '@fermata/locks';
import { TaskDecomposer } from '@fermata/tasks';
import { ContextManager } from '@fermata/context';
import { TokenTracker } from '@fermata/context';
import { EventBus, Orchestrator } from '@fermata/orchestrator';
import type { OrchestratorConfig } from '@fermata/orchestrator';
import type { FermataEventName, FermataEventPayload, Task, TaskGraph } from '@fermata/shared';

export interface FermataCoreConfig {
  orchestrator?: OrchestratorConfig;
  /** Enable event history for replay/debugging */
  debugMode?: boolean;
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

  constructor(config: FermataCoreConfig = {}) {
    this.eventBus = new EventBus();
    this.registry = new AgentRegistry();
    this.memory = new MemoryStore();
    this.context = new ContextManager();
    this.tokenTracker = new TokenTracker();
    this.locks = new FileLockManager();
    this.decomposer = new TaskDecomposer();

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
    const { ClaudeAgent, OpenCodeAgent } = require('@fermata/agents') as typeof import('@fermata/agents');
    this.registry.register(new ClaudeAgent('claude-sonnet-4-6'));
    this.registry.register(new ClaudeAgent('claude-haiku-4-5-20251001'));
    this.registry.register(new OpenCodeAgent());
    log.info('default agents registered', { count: this.registry.count() });
  }

  registerAgent(agent: IAgent): void {
    this.registry.register(agent);
    this.eventBus.emit('agent:registered', { metadata: agent.metadata });
  }

  async executeRequest(userRequest: string): Promise<string> {
    log.info('executing request', { length: userRequest.length });
    return this._orchestrator.submitRequest(userRequest);
  }

  async executeGraph(graph: TaskGraph): Promise<void> {
    return this._orchestrator.submitGraph(graph);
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
        const agent = this.registry.has(result.agentId)
          ? this.registry.get(result.agentId)
          : null;

        this.tokenTracker.record({
          agentId: result.agentId,
          taskId: result.taskId,
          inputTokens: Math.floor(result.tokensUsed * 0.6),
          outputTokens: Math.floor(result.tokensUsed * 0.4),
          totalTokens: result.tokensUsed,
          costUsd: agent
            ? (result.tokensUsed / 1000) * agent.metadata.tokenCostPer1k
            : 0,
        });
      }
    });

    this.eventBus.emit('system:ready', {});
  }
}
