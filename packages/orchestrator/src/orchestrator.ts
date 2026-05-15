import type { Task, TaskGraph, AgentTaskResult } from '@fermata/shared';
import { Logger } from '@fermata/logging';
import type { AgentRegistry, IAgent } from '@fermata/agents';
import { AgentRouter } from '@fermata/routing';
import {
  buildPromptIntentMetaPrompt,
  parsePromptIntentAnalysis,
  TaskDecomposer,
  TaskGraphManager,
} from '@fermata/tasks';
import type { PromptAnalysisMode, PromptIntentAnalysis } from '@fermata/tasks';
import type { FileLockManager } from '@fermata/locks';
import type { EventBus } from './event-bus.js';

const log = Logger.create('orchestrator');

export interface OrchestratorConfig {
  maxConcurrentTasks?: number;
  taskTimeoutMs?: number;
  lockTtlMs?: number;
  promptAnalysisMode?: PromptAnalysisMode;
  promptIntentMetaPrompt?: string | undefined;
}

interface RouteAttemptMetadata {
  readonly agentId: string;
  readonly agentName: string;
  readonly role: 'leader' | 'worker';
  readonly status: 'selected' | 'failed' | 'completed';
  readonly reason: string;
  readonly error?: string;
  readonly at: number;
}

type RuntimeOrchestratorConfig = Required<Omit<OrchestratorConfig, 'promptIntentMetaPrompt'>> & {
  promptIntentMetaPrompt?: string | undefined;
};

const DEFAULTS: RuntimeOrchestratorConfig = {
  maxConcurrentTasks: 4,
  taskTimeoutMs: 10 * 60 * 1000, // 10 minutes
  lockTtlMs: 5 * 60 * 1000, // 5 minutes
  promptAnalysisMode: 'heuristic',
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
  private _config: RuntimeOrchestratorConfig;
  private readonly _runningTasks = new Map<
    string,
    { graphId: string; controller: AbortController; agentId?: string }
  >();
  private _runningCount = 0;

  constructor(
    private readonly _registry: AgentRegistry,
    private readonly _eventBus: EventBus,
    lockManager: FileLockManager,
    config: OrchestratorConfig = {},
  ) {
    this._router = new AgentRouter(_registry);
    this._locks = lockManager;
    this._config = { ...DEFAULTS, ...config };
  }

  submitGraph(graph: TaskGraph): Promise<void> {
    this._eventBus.emit('graph:submitted', { graph });
    log.info('graph submitted', { graphId: graph.id, taskCount: graph.tasks.size });
    this._advance(graph.id);
    return Promise.resolve();
  }

  async submitRequest(userRequest: string, projectContext?: string): Promise<string> {
    const analysisResult = await this._analyzePrompt(userRequest, projectContext);
    const decomposer = new TaskDecomposer();
    const serialized = decomposer.decompose(
      {
        userRequest,
        ...(projectContext !== undefined && { projectContext }),
      },
      {
        ...(analysisResult?.analysis !== undefined && { analysis: analysisResult.analysis }),
        analysisSource: analysisResult?.analysis !== undefined ? 'meta-prompt' : 'heuristic',
        ...(analysisResult?.agent !== undefined && { coordinator: analysisResult.agent }),
      },
    );

    const tasks = new Map(Object.entries(serialized.tasks));
    const rootTask = tasks.get(serialized.rootTaskId)!;

    const graph = this._graphManager.create(
      rootTask,
      [...tasks.values()].filter((t) => t.id !== rootTask.id),
    );

    await this.submitGraph(graph);
    return graph.id;
  }

  updateConfig(config: OrchestratorConfig): void {
    this._config = { ...this._config, ...config };
  }

  getConfig(): RuntimeOrchestratorConfig {
    return this._config;
  }

  private async _analyzePrompt(
    userRequest: string,
    projectContext?: string,
  ): Promise<{ analysis: PromptIntentAnalysis; agent: { id: string; name: string } } | undefined> {
    if (this._config.promptAnalysisMode !== 'meta-prompt') return undefined;

    const analyzer = this._selectPromptAnalyzerAgent();
    if (!analyzer) {
      log.warn(
        'meta prompt analysis requested, but no available leader was found; falling back to heuristics',
      );
      return undefined;
    }

    const startedAt = Date.now();
    const task: Task = {
      id: `prompt_meta_${startedAt.toString(36)}`,
      graphId: `prompt_meta_graph_${startedAt.toString(36)}`,
      title: 'Analyze prompt intent',
      description:
        'Classify the user request for routing. Return JSON only. Do not answer or execute the user request.',
      category: 'analysis',
      priority: 'normal',
      status: 'running',
      dependencies: [],
      requiredCapabilities: ['reasoning', 'planning'],
      estimatedComplexity: 20,
      createdAt: startedAt,
      metadata: { internal: 'prompt-intent-analysis' },
    };

    const prompt = buildPromptIntentMetaPrompt(
      userRequest,
      projectContext,
      this._config.promptIntentMetaPrompt,
    );
    log.info('meta prompt analysis started', {
      agentId: analyzer.metadata.id,
      mode: this._config.promptAnalysisMode,
    });
    const result = await analyzer.executeTask(task, prompt, { maxTokens: 800, temperature: 0 });
    if (!result.success) {
      log.warn('meta prompt analysis failed; falling back to heuristics', {
        agentId: analyzer.metadata.id,
        error: result.error ?? result.output,
      });
      return undefined;
    }

    const analysis = parsePromptIntentAnalysis(result.output);
    if (!analysis) {
      log.warn('meta prompt analysis returned invalid JSON; falling back to heuristics', {
        agentId: analyzer.metadata.id,
        outputPreview: result.output.slice(0, 400),
      });
      return undefined;
    }

    log.info('meta prompt analysis complete', {
      agentId: analyzer.metadata.id,
      intent: analysis.intent,
      category: analysis.category,
      complexity: analysis.complexity,
      preferredRole: analysis.preferredRole,
      shouldDelegate: analysis.shouldDelegate,
      confidence: analysis.confidence,
    });
    return { analysis, agent: { id: analyzer.metadata.id, name: analyzer.metadata.name } };
  }

  private _selectPromptAnalyzerAgent(): IAgent | undefined {
    const pool = this._registry.listPoolState();
    const mainLeader = pool.find(
      (entry) => entry.isMainLeader && entry.role === 'leader' && entry.enabled && entry.available,
    );
    if (mainLeader) return mainLeader.agent;

    const leader = pool
      .filter((entry) => entry.role === 'leader' && entry.enabled && entry.available)
      .sort((a, b) => b.agent.metadata.complexityRange[1] - a.agent.metadata.complexityRange[1])[0];
    return leader?.agent;
  }

  cancelTask(taskId: string): boolean {
    const located = this._graphManager.findTask(taskId);
    if (!located) return false;

    const { graphId, task } = located;
    if (isTerminal(task.status)) return false;

    const running = this._runningTasks.get(taskId);
    running?.controller.abort();
    this._graphManager.updateTaskStatus(
      graphId,
      taskId,
      'cancelled',
      undefined,
      'Cancelled by user',
    );

    const updated = this._graphManager.findTask(taskId)?.task ?? task;
    this._eventBus.emit('task:cancelled', { task: updated });
    log.info('task cancelled', { taskId, graphId, agentId: running?.agentId });

    if (!running) this._advance(graphId);
    return true;
  }

  cancelAllTasks(): number {
    let count = 0;

    for (const { task } of this._graphManager.listTasks()) {
      if (!isTerminal(task.status) && this.cancelTask(task.id)) count++;
    }

    return count;
  }

  private _advance(graphId: string): void {
    if (this._runningCount >= this._config.maxConcurrentTasks) return;

    const ready = this._graphManager.getReadyTasks(graphId);

    if (ready.length === 0 && this._runningCount === 0) {
      const stats = this._graphManager.getStats(graphId);
      const succeeded = stats['completed'] ?? 0;
      const failed = (stats['failed'] ?? 0) + (stats['blocked'] ?? 0);

      this._eventBus.emit('graph:completed', {
        graphId,
        successCount: succeeded,
        failureCount: failed,
      });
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

    const excludedAgentIds = new Set<string>();
    const attemptErrors: string[] = [];
    const routeAttempts: RouteAttemptMetadata[] = [];
    let workerAttempted = false;

    try {
      const shouldRetry = true;
      while (shouldRetry) {
        const current = this._graphManager.findTask(task.id)?.task ?? task;
        if (current.status === 'cancelled') return;

        let agent: IAgent;
        let routeReason = '';
        let attemptIndex = -1;
        try {
          // Simple direct tasks may go to workers; subtasks exclude their upstream
          // agent so a leader does not silently assign work back to itself.
          const isRootTask = current.parentId === undefined;
          const preferWorkerForRoot = isRootTask && shouldPreferWorkerForDirectTask(current);
          const routeExclusions = new Set(excludedAgentIds);
          const upstreamAgentIds = isRootTask ? [] : this._upstreamAgentIds(graphId, current);
          for (const agentId of upstreamAgentIds) routeExclusions.add(agentId);

          const decision = this._router.route(current, routeExclusions, {
            disallowWorkers: (isRootTask && !preferWorkerForRoot) || workerAttempted,
            preferLeaders: isRootTask && !preferWorkerForRoot,
            preferWorkers: !isRootTask || preferWorkerForRoot,
          });
          agent = decision.agent;
          routeReason = decision.reason;
          attemptIndex =
            routeAttempts.push({
              agentId: agent.metadata.id,
              agentName: agent.metadata.name,
              role: this._registry.getRole(agent.metadata.id),
              status: 'selected',
              reason: routeReason,
              at: Date.now(),
            }) - 1;
        } catch (err) {
          const routingError = err instanceof Error ? err : new Error(String(err));
          const latest = this._graphManager.findTask(task.id)?.task ?? task;
          const upstreamAgentIds =
            latest.parentId === undefined ? [] : this._upstreamAgentIds(graphId, latest);
          if (upstreamAgentIds.length > 0) {
            const message =
              'Needs decision before self-routing: no eligible worker or alternate agent was available, and the next option would be to let the same upstream agent continue this subtask.';
            this._graphManager.updateTaskStatus(graphId, task.id, 'blocked', undefined, message);
            const updated = withRouteMetadata(
              this._graphManager.findTask(task.id)?.task ?? {
                ...latest,
                status: 'blocked' as const,
                error: message,
              },
              routeAttempts,
            );
            const error = new Error(message);
            this._eventBus.emit('task:failed', { task: updated, error });
            log.warn('task blocked before self-routing', {
              taskId: task.id,
              upstreamAgentIds,
              routingError: routingError.message,
            });
            return;
          }

          const details =
            attemptErrors.length > 0
              ? `${routingError.message}. Previous attempts: ${attemptErrors.join(' | ')}`
              : routingError.message;
          const error = new Error(details);
          this._graphManager.updateTaskStatus(graphId, task.id, 'failed', undefined, error.message);
          const updated = withRouteMetadata(
            this._graphManager.findTask(task.id)?.task ?? {
              ...current,
              status: 'failed' as const,
              error: error.message,
            },
            routeAttempts,
          );
          this._eventBus.emit('task:failed', { task: updated, error });
          log.error('task failed after routing fallback exhausted', error, {
            taskId: task.id,
            attempts: attemptErrors,
          });
          return;
        }

        const routedTask = withRouteMetadata(
          { ...current, assignedAgentId: agent.metadata.id },
          routeAttempts,
          routeReason,
        );
        const result = await this._executeTaskAttempt(graphId, routedTask, agent);
        if (result.cancelled) return;

        if (result.output.success) {
          routeAttempts[attemptIndex] = { ...routeAttempts[attemptIndex], status: 'completed' };
          this._graphManager.updateTaskStatus(graphId, task.id, 'completed', result.output.output);
          const completed = withRouteMetadata(
            {
              ...current,
              assignedAgentId: agent.metadata.id,
              status: 'completed',
              result: result.output.output,
            },
            routeAttempts,
            routeReason,
          );
          this._eventBus.emit('task:completed', {
            task: completed,
            result: result.output,
          });

          log.info('task completed', {
            taskId: task.id,
            agentId: agent.metadata.id,
            tokensUsed: result.output.tokensUsed,
            durationMs: result.output.durationMs,
            attempts: attemptErrors.length + 1,
          });
          return;
        }

        const message = result.output.error ?? result.output.output;
        routeAttempts[attemptIndex] = {
          ...routeAttempts[attemptIndex],
          status: 'failed',
          error: message,
        };
        attemptErrors.push(`${agent.metadata.name}: ${message}`);
        excludedAgentIds.add(agent.metadata.id);
        if (this._registry.getRole(agent.metadata.id) === 'worker') {
          workerAttempted = true;
        }
        log.warn('agent attempt failed, trying another available agent', {
          taskId: task.id,
          agentId: agent.metadata.id,
          role: this._registry.getRole(agent.metadata.id),
          nextFallbackCanUseWorkers: !workerAttempted,
          error: message,
          attempts: attemptErrors.length,
        });
      }
    } finally {
      this._runningCount--;
      this._advance(graphId);
    }
  }

  private async _executeTaskAttempt(
    graphId: string,
    task: Task,
    agent: IAgent,
  ): Promise<{ cancelled: true } | { cancelled: false; output: AgentTaskResult }> {
    const controller = new AbortController();
    this._runningTasks.set(task.id, { graphId, controller, agentId: agent.metadata.id });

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
    this._eventBus.emit('task:started', {
      task: { ...task, assignedAgentId: agent.metadata.id },
      agentId: agent.metadata.id,
    });

    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    let didTimeout = false;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => {
          didTimeout = true;
          controller.abort();
          reject(new Error(`Task timeout after ${this._config.taskTimeoutMs}ms`));
        }, this._config.taskTimeoutMs);
      });

      const output = await Promise.race([
        agent.executeTask(task, task.context ?? '', { signal: controller.signal }),
        timeout,
      ]);

      if (timeoutHandle) clearTimeout(timeoutHandle);
      const current = this._graphManager.findTask(task.id)?.task;
      if (current?.status === 'cancelled') return { cancelled: true };

      return { cancelled: false, output };
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      const current = this._graphManager.findTask(task.id)?.task;
      if (current?.status === 'cancelled' || (controller.signal.aborted && !didTimeout)) {
        if (current?.status !== 'cancelled') {
          this._graphManager.updateTaskStatus(
            graphId,
            task.id,
            'cancelled',
            undefined,
            'Cancelled by user',
          );
          const updated = this._graphManager.findTask(task.id)?.task ?? task;
          this._eventBus.emit('task:cancelled', { task: updated });
        }
        log.info('task cancelled', { taskId: task.id, agentId: agent.metadata.id });
        return { cancelled: true };
      }

      return {
        cancelled: false,
        output: {
          agentId: agent.metadata.id,
          taskId: task.id,
          output: `Warning: ${error.message}`,
          tokensUsed: 0,
          durationMs: 0,
          success: false,
          error: error.message,
        },
      };
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      this._runningTasks.delete(task.id);
      for (const lock of locks) {
        lock.release();
        this._eventBus.emit('file:unlocked', {
          filePath: lock.filePath,
          agentId: agent.metadata.id,
        });
      }

      this._eventBus.emit('agent:free', { agentId: agent.metadata.id });
    }
  }

  private _upstreamAgentIds(graphId: string, task: Task): string[] {
    const graph = this._graphManager.get(graphId);
    const ids = new Set<string>();
    for (const upstreamId of [task.parentId, ...task.dependencies].filter(
      (id): id is string => typeof id === 'string',
    )) {
      const upstream = graph.tasks.get(upstreamId);
      if (upstream?.assignedAgentId) ids.add(upstream.assignedAgentId);

      const attempts = upstream?.metadata?.['routeAttempts'];
      if (!Array.isArray(attempts)) continue;
      for (const attempt of attempts) {
        if (isCompletedRouteAttempt(attempt)) ids.add(attempt.agentId);
      }
    }
    return [...ids];
  }
}

function isTerminal(status: Task['status']): boolean {
  return (
    status === 'completed' || status === 'failed' || status === 'cancelled' || status === 'blocked'
  );
}

function shouldPreferWorkerForDirectTask(task: Task): boolean {
  if (task.estimatedComplexity >= 55) return false;
  return task.category !== 'architecture' && task.category !== 'planning';
}

function isCompletedRouteAttempt(
  value: unknown,
): value is { agentId: string; status: 'completed' } {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return typeof record['agentId'] === 'string' && record['status'] === 'completed';
}

function withRouteMetadata(
  task: Task,
  attempts: RouteAttemptMetadata[],
  routeReason?: string,
): Task {
  return {
    ...task,
    metadata: {
      ...task.metadata,
      routeAttempts: attempts.map((attempt) => ({ ...attempt })),
      ...(routeReason !== undefined && { routeReason }),
    },
  };
}
