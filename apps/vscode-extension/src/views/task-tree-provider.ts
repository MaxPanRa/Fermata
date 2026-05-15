import * as vscode from 'vscode';
import type { Task, TaskStatus } from '@fermata/core';

export type TaskViewMode = 'current' | 'finished';

const CURRENT_STATUSES: ReadonlySet<TaskStatus> = new Set([
  'pending',
  'queued',
  'running',
  'blocked',
]);
const FINISHED_STATUSES: ReadonlySet<TaskStatus> = new Set(['completed', 'failed', 'cancelled']);

const STATUS_ICON: Record<TaskStatus, string> = {
  pending: 'circle-outline',
  queued: 'sync',
  running: 'loading~spin',
  completed: 'pass',
  failed: 'error',
  cancelled: 'stop-circle',
  blocked: 'warning',
};

const STATUS_LABEL: Record<TaskStatus, string> = {
  pending: 'Pending',
  queued: 'Queued',
  running: 'Running',
  completed: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
  blocked: 'Blocked',
};

interface RouteAttempt {
  agentId: string;
  agentName: string;
  role: 'leader' | 'worker';
  status: 'selected' | 'failed' | 'completed';
  reason: string;
  error?: string;
  at: number;
}

function getRouteAttempts(task: Task): RouteAttempt[] {
  const raw = task.metadata?.['routeAttempts'];
  if (!Array.isArray(raw)) return [];
  return raw as RouteAttempt[];
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function agentChainLabel(task: Task): string {
  const attempts = getRouteAttempts(task);
  if (attempts.length === 0) {
    return task.assignedAgentId ? truncate(task.assignedAgentId, 30) : '';
  }
  return attempts
    .map((a) => {
      const icon = a.status === 'completed' ? '✓' : a.status === 'failed' ? '✗' : '▶';
      return `${icon}${a.agentName}`;
    })
    .join(' → ');
}

// ─────────────────────────────────────────────
// Tree provider
// ─────────────────────────────────────────────

export class TaskTreeProvider implements vscode.TreeDataProvider<TaskTreeItem> {
  private _onDidChangeTreeData = new vscode.EventEmitter<TaskTreeItem | undefined | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private _tasks: Task[] = [];
  private _mode: TaskViewMode = 'current';

  get mode(): TaskViewMode {
    return this._mode;
  }

  toggleMode(): TaskViewMode {
    this._mode = this._mode === 'current' ? 'finished' : 'current';
    this._onDidChangeTreeData.fire();
    return this._mode;
  }

  setMode(mode: TaskViewMode): void {
    this._mode = mode;
    this._onDidChangeTreeData.fire();
  }

  update(tasks: Task[]): void {
    this._tasks = tasks;
    this._onDidChangeTreeData.fire();
  }

  updateTask(updatedTask: Task): void {
    const idx = this._tasks.findIndex((t) => t.id === updatedTask.id);
    if (idx !== -1) {
      this._tasks[idx] = updatedTask;
    } else {
      this._tasks.push(updatedTask);
    }
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element: TaskTreeItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: TaskTreeItem): TaskTreeItem[] {
    if (this._mode === 'finished') {
      return this._getFinishedChildren(element);
    }
    return this._getCurrentChildren(element);
  }

  // ── Finished view ─────────────────────────────
  private _getFinishedChildren(element?: TaskTreeItem): TaskTreeItem[] {
    if (element) return []; // flat list — no children

    return this._tasks
      .filter((t) => FINISHED_STATUSES.has(t.status))
      .sort((a, b) => (b.completedAt ?? b.createdAt) - (a.completedAt ?? a.createdAt))
      .map((t) => new FinishedTaskItem(t));
  }

  // ── Current view ──────────────────────────────
  private _getCurrentChildren(element?: TaskTreeItem): TaskTreeItem[] {
    const currentTasks = this._tasks.filter((t) => CURRENT_STATUSES.has(t.status));

    if (element instanceof CurrentTaskItem) {
      const task = element.task;
      const children: TaskTreeItem[] = [];

      // Sub-tasks
      const subTasks = currentTasks.filter((t) => t.parentId === task.id);
      children.push(
        ...subTasks.map(
          (t) => new CurrentTaskItem(t, this._hasCurrentChildren(t.id, currentTasks)),
        ),
      );

      // Route attempts as diagnostic sub-items
      const attempts = getRouteAttempts(task);
      if (attempts.length > 0) {
        children.push(...attempts.map((a, i) => new RouteAttemptItem(a, i)));
      }

      return children;
    }

    // Root tasks (no parentId)
    return currentTasks
      .filter((t) => !t.parentId)
      .map(
        (t) =>
          new CurrentTaskItem(
            t,
            this._hasCurrentChildren(t.id, currentTasks) || getRouteAttempts(t).length > 0,
          ),
      );
  }

  private _hasCurrentChildren(taskId: string, tasks: Task[]): boolean {
    return tasks.some((t) => t.parentId === taskId);
  }
}

// ─────────────────────────────────────────────
// Tree items (base)
// ─────────────────────────────────────────────

export abstract class TaskTreeItem extends vscode.TreeItem {
  abstract readonly task: Task;
}

// ─────────────────────────────────────────────
// Current task item — pretty, shows agent
// ─────────────────────────────────────────────

export class CurrentTaskItem extends TaskTreeItem {
  constructor(
    public readonly task: Task,
    hasChildren = false,
  ) {
    super(
      task.title,
      hasChildren ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None,
    );

    const agentName = task.assignedAgentId
      ? truncate(task.assignedAgentId.replace(/^(claude|codex|opencode|openai)-/, ''), 22)
      : null;

    const statusLabel = STATUS_LABEL[task.status];
    this.description = agentName
      ? `${statusLabel} · ${agentName} · ⚡${task.estimatedComplexity}`
      : `${statusLabel} · ⚡${task.estimatedComplexity}`;

    this.iconPath = new vscode.ThemeIcon(
      STATUS_ICON[task.status],
      task.status === 'running'
        ? new vscode.ThemeColor('charts.blue')
        : task.status === 'failed'
          ? new vscode.ThemeColor('charts.red')
          : task.status === 'completed'
            ? new vscode.ThemeColor('charts.green')
            : undefined,
    );

    this.contextValue = `fermata.task.${task.status}`;

    const attempts = getRouteAttempts(task);
    this.tooltip = new vscode.MarkdownString(
      [
        `**${task.title}**`,
        '',
        `- Status: \`${task.status}\``,
        `- Category: \`${task.category}\`  Priority: \`${task.priority}\``,
        `- Complexity: \`${task.estimatedComplexity}/100\``,
        task.assignedAgentId ? `- Agent: \`${task.assignedAgentId}\`` : '',
        task.error ? `\n⚠ **Error:** ${task.error}` : '',
        attempts.length > 0
          ? `\n**Route attempts:**\n${attempts.map((a) => `- ${a.status === 'completed' ? '✅' : a.status === 'failed' ? '❌' : '▶'} \`${a.agentName}\` (${a.role})${a.error ? ` — ${a.error}` : ''}`).join('\n')}`
          : '',
      ]
        .filter((line) => line !== '')
        .join('\n'),
      true,
    );
  }
}

// ─────────────────────────────────────────────
// Finished task item — compact one-liner
// ─────────────────────────────────────────────

export class FinishedTaskItem extends TaskTreeItem {
  constructor(public readonly task: Task) {
    super(truncate(task.title, 60), vscode.TreeItemCollapsibleState.None);

    const chain = agentChainLabel(task);
    this.description = chain
      ? `${STATUS_LABEL[task.status]} · ${chain}`
      : STATUS_LABEL[task.status];

    this.iconPath = new vscode.ThemeIcon(
      STATUS_ICON[task.status],
      task.status === 'completed'
        ? new vscode.ThemeColor('charts.green')
        : task.status === 'failed'
          ? new vscode.ThemeColor('charts.red')
          : new vscode.ThemeColor('disabledForeground'),
    );

    this.contextValue = `fermata.task.finished.${task.status}`;

    // Tooltip with full detail
    const attempts = getRouteAttempts(task);
    const lines = [
      `**${task.title}**`,
      '',
      `- Status: \`${task.status}\`  Category: \`${task.category}\``,
      `- Complexity: \`${task.estimatedComplexity}/100\`  Priority: \`${task.priority}\``,
    ];

    if (attempts.length > 0) {
      lines.push('', '**Agent chain:**');
      for (const a of attempts) {
        const icon = a.status === 'completed' ? '✅' : a.status === 'failed' ? '❌' : '▶';
        lines.push(`${icon} \`${a.agentName}\` *(${a.role})*${a.error ? ` — _${a.error}_` : ''}`);
      }
    } else if (task.assignedAgentId) {
      lines.push(`- Agent: \`${task.assignedAgentId}\``);
    }

    if (task.error) {
      lines.push('', `⚠ **Error:**`, `\`\`\``, task.error.slice(0, 500), '```');
    }

    if (task.result && task.status === 'completed') {
      lines.push('', `✅ **Result:**`, `\`\`\``, String(task.result).slice(0, 300), '```');
    }

    this.tooltip = new vscode.MarkdownString(lines.join('\n'), true);

    // Command: show error/result in a quick pick when clicked
    if (task.error || task.result) {
      this.command = {
        command: 'fermata.tasks.showDetail',
        title: 'Show task detail',
        arguments: [task],
      };
    }
  }
}

// ─────────────────────────────────────────────
// Route attempt child item (for current tasks)
// ─────────────────────────────────────────────

export class RouteAttemptItem extends TaskTreeItem {
  // RouteAttemptItem is used as a child of CurrentTaskItem; it doesn't represent a Task directly.
  // We expose a minimal task-like object to satisfy the abstract property.
  get task(): Task {
    throw new Error('RouteAttemptItem does not represent a Task');
  }

  constructor(
    attempt: RouteAttempt,
    private readonly index: number,
  ) {
    const statusIcon =
      attempt.status === 'completed'
        ? '$(pass)'
        : attempt.status === 'failed'
          ? '$(error)'
          : '$(loading~spin)';

    super(`${statusIcon} ${attempt.agentName}`, vscode.TreeItemCollapsibleState.None);

    this.description = attempt.role === 'leader' ? 'leader' : 'worker';
    this.iconPath = new vscode.ThemeIcon(
      attempt.status === 'completed'
        ? 'pass'
        : attempt.status === 'failed'
          ? 'error'
          : 'loading~spin',
      attempt.status === 'completed'
        ? new vscode.ThemeColor('charts.green')
        : attempt.status === 'failed'
          ? new vscode.ThemeColor('charts.red')
          : new vscode.ThemeColor('charts.blue'),
    );

    this.tooltip = new vscode.MarkdownString(
      [
        `**Attempt ${String(this.index + 1)}: ${attempt.agentName}**`,
        `- Role: \`${attempt.role}\``,
        `- Status: \`${attempt.status}\``,
        attempt.error ? `- ⚠ Error: _${attempt.error}_` : '',
        `- Reason: ${attempt.reason}`,
      ]
        .filter(Boolean)
        .join('\n'),
      true,
    );

    this.contextValue = `fermata.routeAttempt.${attempt.status}`;
  }
}
