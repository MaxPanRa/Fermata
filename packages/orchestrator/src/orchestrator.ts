import type { Task, TaskGraph, AgentTaskResult } from '@fermata/shared';
import { estimateCostUsd } from '@fermata/shared';
import { Logger } from '@fermata/logging';
import type { AgentRegistry } from '@fermata/agents';
import { AgentRouter } from '@fermata/routing';
import { TaskGraphManager } from '@fermata/tasks';
import { FileLockManager } from '@fermata/locks';
import type { EventBus } from './event-bus.js';

const log = Logger.create('orchestrator');

export interface OrchestratorConfig {
  maxConcurrentTasks?: number;
  taskTimeoutMs?: number;
  lockTtlMs?: number;
}

const DEFAULTS: Required<OrchestratorConfig> = {
  maxConcurrentTasks: 4,
  taskTimeoutMs: 10 * 60 * 1000, // 10 minutes
  lockTtlMs: 5 * 60 * 1000,       // 5 minutes
};

/**
 * The Orchestrator drives task graph execution.
 * It traverses the DAG, dispatches tasks to agents via the router,
 * manages file locks, and emits events for all state changes.
 */
export class Orchestrator {
  private readonly _graphManager = new TaskGraphManager();
  private readonly _router: AgentRouter;
  private readonly _locks: FileLockManager;
  private readonly _config: Required<OrchestratorConfig>;
  private _runningCount = 0;

  constructor(
    private readonly _registry: AgentRegistry,
    private readonly _eventBus: EventBus,
    private readonly _lockManager: FileLockManager,
    config: OrchestratorConfig = {},
  ) {
    this._router = new AgentRouter(_registry);
    this._locks = _lockManager;
    this._config = { ...DEFAULTS, ...config };
  }

  async submitGraph(graph: TaskGraph): Promise<void> {
    this._eventBus.emit('graph:submitted', { graph });
    log.info('graph submitted', { graphId: graph.id, taskCount: graph.tasks.size });
    await this._advance(graph.id);
  }

  async submitRequest(userRequest: string): Promise<string> {
    // TODO: Use TaskDecomposer here
    const { TaskDecomposer } = await import('@fermata/tasks');
    const decomposer = new TaskDecomposer();
    const serialized = decomposer.decompose({ userRequest });

    const tasks = new Map(Object.entries(serialized.tasks));
    const rootTask = tasks.get(serialized.rootTaskId)!;

    const graph = this._graphManager.create(rootTask, [
      ...tasks.values(),
    ].filter((t) => t.id !== rootTask.id));

    await this.submitGraph(graph);
    return graph.id;
  }

  private async _advance(graphId: string): Promise<void> {
    if (this._runningCount >= this._config.maxConcurrentTasks) return;

    const graph = this._graphManager.get(graphId);
    const ready = this._graphManager.getReadyTasks(graphId);

    if (ready.length === 0 && this._runningCount === 0) {
      const stats = this._graphManager.getStats(graphId);
      const succeeded = stats['completed'] ?? 0;
      const failed = (stats['failed'] ?? 0) + (stats['blocked'] ?? 0);

      this._eventBus.emit('graph:completed', { graphId, successCount: succeeded, failureCount: failed });
      this._eventBus.emit('orchestrator:idle', {});

      log.info('graph completed', { graphId, succeeded, failed });
      return;
    }

    const slots = this._config.maxConcurrentTasks - this._runningCount;
    const batch = ready.slice(0, slots);

    for (const task of batch) {
      void this._executeTask(graphId, task);
    }
  }

  private async _executeTask(graphId: string, task: Task): Promise<void> {
    this._runningCount++;
    this._graphManager.updateTaskStatus(graphId, task.id, 'running');
    this._eventBus.emit('task:started', { task, agentId: '' });

    let routing;
    try {
      routing = this._router.route(task);
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      this._graphManager.updateTaskStatus(graphId, task.id, 'failed', undefined, error.message);
      this._eventBus.emit('task:failed', { task, error });
      this._runningCount--;
      await this._advance(graphId);
      return;
    }

    const { agent } = routing;

    // Acquire file locks
    const locks = task.filePaths?.length
      ? this._locks.acquireAll(task.filePaths, agent.metadata.id, task.id, this._config.lockTtlMs)
      : [];

    if (task.filePaths?.length) {
      for (const fp of task.filePaths) {
        this._eventBus.emit('file:locked', {
          filePath: fp,
          agentId: agent.metadata.id,
          taskId: task.id,
          expiresAt: Date.now() + this._config.lockTtlMs,
        });
      }
    }

    this._eventBus.emit('agent:busy', { agentId: agent.metadata.id, taskId: task.id });
    this._eventBus.emit('task:started', { task: { ...task, assignedAgentId: agent.metadata.id }, agentId: agent.metadata.id });

    try {
      const timeout = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Task timeout after ${this._config.taskTimeoutMs}ms`)), this._config.taskTimeoutMs),
      );

      const result: AgentTaskResult = await Promise.race([
        agent.executeTask(task, task.context ?? ''),
        timeout,
      ]);

      this._graphManager.updateTaskStatus(graphId, task.id, 'completed', result.output);
      this._eventBus.emit('task:completed', { task, result });

      log.info('task completed', {
        taskId: task.id,
        agentId: agent.metadata.id,
        tokensUsed: result.tokensUsed,
        durationMs: result.durationMs,
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      this._graphManager.updateTaskStatus(graphId, task.id, 'failed', undefined, error.message);
      this._eventBus.emit('task:failed', { task, error });
      log.error('task failed', error, { taskId: task.id, agentId: agent.metadata.id });
    } finally {
      for (const lock of locks) {
        lock.release();
        this._eventBus.emit('file:unlocked', { filePath: lock.filePath, agentId: agent.metadata.id });
      }

      this._eventBus.emit('agent:free', { agentId: agent.metadata.id });
      this._runningCount--;
      await this._advance(graphId);
    }
  }
}
