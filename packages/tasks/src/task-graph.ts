import type { Task, TaskGraph, TaskStatus } from '@fermata/shared';
import { TaskGraphCycleError, TaskNotFoundError, generateGraphId } from '@fermata/shared';
import { Logger } from '@fermata/logging';

const log = Logger.create('task-graph');

export class TaskGraphManager {
  private readonly _graphs = new Map<string, TaskGraph>();

  create(rootTask: Task, childTasks: Task[] = []): TaskGraph {
    const id = generateGraphId();
    const tasks = new Map<string, Task>();

    const allTasks = [rootTask, ...childTasks];
    for (const task of allTasks) {
      tasks.set(task.id, { ...task, graphId: id });
    }

    const graph: TaskGraph = {
      id,
      rootTaskId: rootTask.id,
      tasks,
      createdAt: Date.now(),
    };

    validateNoCycles(graph);
    this._graphs.set(id, graph);

    log.info('task graph created', { graphId: id, taskCount: tasks.size });
    return graph;
  }

  get(graphId: string): TaskGraph {
    const graph = this._graphs.get(graphId);
    if (!graph) throw new TaskNotFoundError(graphId);
    return graph;
  }

  findTask(taskId: string): { graphId: string; task: Task } | undefined {
    for (const graph of this._graphs.values()) {
      const task = graph.tasks.get(taskId);
      if (task) return { graphId: graph.id, task };
    }

    return undefined;
  }

  listTasks(): Array<{ graphId: string; task: Task }> {
    return [...this._graphs.values()].flatMap((graph) =>
      [...graph.tasks.values()].map((task) => ({ graphId: graph.id, task })),
    );
  }

  updateTaskStatus(
    graphId: string,
    taskId: string,
    status: TaskStatus,
    result?: string,
    error?: string,
  ): void {
    const graph = this.get(graphId);
    const task = graph.tasks.get(taskId);
    if (!task) throw new TaskNotFoundError(taskId);

    task.status = status;
    if (result !== undefined) task.result = result;
    if (error !== undefined) task.error = error;
    if (status === 'running') task.startedAt = Date.now();
    if (status === 'completed' || status === 'failed' || status === 'cancelled') {
      task.completedAt = Date.now();
    }

    // Propagate blocked status to downstream tasks when a dependency fails
    if (status === 'failed' || status === 'cancelled') {
      this._blockDownstream(graph, taskId);
    }
  }

  /**
   * Returns tasks that are ready to execute:
   * - status is 'pending' or 'queued'
   * - all dependencies are 'completed'
   */
  getReadyTasks(graphId: string): Task[] {
    const graph = this.get(graphId);
    const ready: Task[] = [];

    for (const task of graph.tasks.values()) {
      if (task.status !== 'pending' && task.status !== 'queued') continue;

      const allDepsComplete = task.dependencies.every((depId) => {
        const dep = graph.tasks.get(depId);
        return dep?.status === 'completed';
      });

      if (allDepsComplete) ready.push(task);
    }

    return ready;
  }

  /** Returns tasks sorted in topological execution order. */
  getTopologicalOrder(graphId: string): Task[] {
    const graph = this.get(graphId);
    return topologicalSort(graph);
  }

  isComplete(graphId: string): boolean {
    const graph = this.get(graphId);
    return [...graph.tasks.values()].every(
      (t) =>
        t.status === 'completed' ||
        t.status === 'failed' ||
        t.status === 'cancelled' ||
        t.status === 'blocked',
    );
  }

  getStats(graphId: string): Record<TaskStatus, number> {
    const graph = this.get(graphId);
    const stats = {} as Record<TaskStatus, number>;
    for (const task of graph.tasks.values()) {
      stats[task.status] = (stats[task.status] ?? 0) + 1;
    }
    return stats;
  }

  private _blockDownstream(graph: TaskGraph, failedTaskId: string): void {
    for (const task of graph.tasks.values()) {
      if (task.dependencies.includes(failedTaskId) && task.status === 'pending') {
        task.status = 'blocked';
        log.debug('task blocked', { taskId: task.id, blockedBy: failedTaskId });
        this._blockDownstream(graph, task.id);
      }
    }
  }
}

function validateNoCycles(graph: TaskGraph): void {
  const visited = new Set<string>();
  const inStack = new Set<string>();

  function dfs(taskId: string, path: string[]): void {
    if (inStack.has(taskId)) {
      const cycleStart = path.indexOf(taskId);
      throw new TaskGraphCycleError([...path.slice(cycleStart), taskId]);
    }
    if (visited.has(taskId)) return;

    visited.add(taskId);
    inStack.add(taskId);

    const task = graph.tasks.get(taskId);
    if (task) {
      for (const depId of task.dependencies) {
        dfs(depId, [...path, taskId]);
      }
    }

    inStack.delete(taskId);
  }

  for (const taskId of graph.tasks.keys()) {
    dfs(taskId, []);
  }
}

function topologicalSort(graph: TaskGraph): Task[] {
  const visited = new Set<string>();
  const result: Task[] = [];

  function visit(taskId: string): void {
    if (visited.has(taskId)) return;
    visited.add(taskId);

    const task = graph.tasks.get(taskId);
    if (!task) return;

    for (const depId of task.dependencies) {
      visit(depId);
    }

    result.push(task);
  }

  for (const taskId of graph.tasks.keys()) {
    visit(taskId);
  }

  return result;
}
