import * as vscode from 'vscode';
import type { Task, TaskStatus } from '@fermata/core';

const STATUS_ICONS: Record<TaskStatus, string> = {
  pending: 'circle-outline',
  queued: 'sync',
  running: 'loading~spin',
  completed: 'pass',
  failed: 'error',
  cancelled: 'stop-circle',
  blocked: 'warning',
};

export class TaskTreeProvider implements vscode.TreeDataProvider<TaskTreeItem> {
  private _onDidChangeTreeData = new vscode.EventEmitter<TaskTreeItem | undefined | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private _tasks: Task[] = [];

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
    if (element) {
      // Show children (sub-tasks) if any
      return this._tasks
        .filter((t) => t.parentId === element.task.id)
        .map((t) => new TaskTreeItem(t));
    }

    // Root tasks (no parentId)
    return this._tasks
      .filter((t) => !t.parentId)
      .map((t) => new TaskTreeItem(t, this._hasChildren(t.id)));
  }

  private _hasChildren(taskId: string): boolean {
    return this._tasks.some((t) => t.parentId === taskId);
  }
}

export class TaskTreeItem extends vscode.TreeItem {
  constructor(
    public readonly task: Task,
    hasChildren = false,
  ) {
    super(
      task.title,
      hasChildren ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None,
    );

    this.description = `${task.status} · complexity ${task.estimatedComplexity}/10`;
    this.iconPath = new vscode.ThemeIcon(STATUS_ICONS[task.status]);
    this.contextValue = `fermata.task.${task.status}`;
    this.tooltip = [
      `ID: ${task.id}`,
      `Category: ${task.category}`,
      `Status: ${task.status}`,
      `Priority: ${task.priority}`,
      task.assignedAgentId ? `Agent: ${task.assignedAgentId}` : '',
      task.error ? `Error: ${task.error}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }
}
