import * as vscode from 'vscode';
import type { AgentPoolStatus, Task } from '@fermata/core';

export class AgentTreeProvider implements vscode.TreeDataProvider<AgentTreeItem> {
  private _onDidChangeTreeData = new vscode.EventEmitter<AgentTreeItem | undefined | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private _agents: AgentPoolStatus[] = [];
  private _tasks: Task[] = [];
  private _busyAgents = new Set<string>();

  update(agents: AgentPoolStatus[]): void {
    this._agents = agents;
    this._onDidChangeTreeData.fire();
  }

  updateTask(task: Task): void {
    const idx = this._tasks.findIndex((item) => item.id === task.id);
    if (idx === -1) this._tasks.push(task);
    else this._tasks[idx] = task;
    this._onDidChangeTreeData.fire();
  }

  setAgentBusy(agentId: string, busy: boolean): void {
    if (busy) this._busyAgents.add(agentId);
    else this._busyAgents.delete(agentId);
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element: AgentTreeItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: AgentTreeItem): AgentTreeItem[] {
    const leaders = this._agents.filter((agent) => agent.role === 'leader');

    if (element) {
      return this._workersForLeader(element.agent).map(
        (agent) =>
          new AgentTreeItem(
            agent,
            this._busyAgents.has(agent.metadata.id),
            this._currentTask(agent.metadata.id),
            false,
          ),
      );
    }

    const nestedWorkerIds = new Set(
      leaders.flatMap((leader) =>
        this._workersForLeader(leader).map((worker) => worker.metadata.id),
      ),
    );
    const roots = [
      ...leaders,
      ...this._agents.filter(
        (agent) => agent.role === 'worker' && !nestedWorkerIds.has(agent.metadata.id),
      ),
    ];

    return roots.map((agent) => {
      const hasChildren = agent.role === 'leader' && this._workersForLeader(agent).length > 0;
      return new AgentTreeItem(
        agent,
        this._busyAgents.has(agent.metadata.id),
        this._currentTask(agent.metadata.id),
        hasChildren,
      );
    });
  }

  private _workersForLeader(leader: AgentPoolStatus): AgentPoolStatus[] {
    if (leader.role !== 'leader') return [];
    const leaderCategories = leader.categories;

    return this._agents.filter((agent) => {
      if (agent.role !== 'worker') return false;
      if (leaderCategories.length === 0) return false;
      return agent.categories.some((category) => leaderCategories.includes(category));
    });
  }

  private _currentTask(agentId: string): Task | undefined {
    return this._tasks.find(
      (task) => task.assignedAgentId === agentId && task.status === 'running',
    );
  }
}

export class AgentTreeItem extends vscode.TreeItem {
  constructor(
    public readonly agent: AgentPoolStatus,
    public readonly busy: boolean,
    public readonly currentTask: Task | undefined,
    hasChildren = false,
  ) {
    super(
      agent.metadata.name,
      hasChildren ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None,
    );

    this.tooltip = [
      `Provider: ${agent.metadata.provider}`,
      `Tier: ${agent.metadata.tier}`,
      `Role: ${agent.isMainLeader ? 'main leader' : agent.role}`,
      `Status: ${agent.enabled ? 'enabled' : 'disabled'}`,
      ...(agent.disabledReason ? [`Reason: ${agent.disabledReason}`] : []),
      currentTask ? `Working: ${currentTask.title}` : '',
      agent.categories.length ? `Task types: ${agent.categories.join(', ')}` : 'Task types: any',
      `Cost: $${agent.metadata.tokenCostPer1k}/1k tokens`,
      `Context: ${(agent.metadata.contextWindow / 1000).toFixed(0)}k tokens`,
      `Complexity: ${agent.metadata.complexityRange[0]}-${agent.metadata.complexityRange[1]}/100`,
      `Capabilities: ${agent.metadata.capabilities.join(', ')}`,
    ]
      .filter(Boolean)
      .join('\n');

    const status = agent.enabled
      ? busy
        ? 'working'
        : agent.available
          ? 'ready'
          : 'unavailable'
      : 'disabled';
    const task = currentTask ? ` - ${currentTask.title}` : '';
    this.description = `${agent.isMainLeader ? 'main leader' : agent.role} - ${status}${task}`;
    this.iconPath = new vscode.ThemeIcon(
      agent.enabled
        ? roleIcon(agent.role, busy, agent.available, agent.isMainLeader)
        : 'circle-slash',
    );
    this.contextValue = agent.enabled ? 'fermata.agent.enabled' : 'fermata.agent.disabled';
  }
}

function roleIcon(
  role: AgentPoolStatus['role'],
  busy: boolean,
  available: boolean,
  isMainLeader: boolean,
): string {
  if (busy) return 'loading~spin';
  if (!available) return 'warning';
  if (isMainLeader) return 'star-full';
  return role === 'leader' ? 'symbol-class' : 'tools';
}
