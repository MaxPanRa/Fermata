import * as vscode from 'vscode';
import type { AgentMetadata } from '@fermata/core';

export class AgentTreeProvider implements vscode.TreeDataProvider<AgentTreeItem> {
  private _onDidChangeTreeData = new vscode.EventEmitter<AgentTreeItem | undefined | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private _agents: AgentMetadata[] = [];
  private _busyAgents = new Set<string>();

  update(agents: AgentMetadata[]): void {
    this._agents = agents;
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
    if (element) return [];

    return this._agents.map((agent) => {
      const busy = this._busyAgents.has(agent.id);
      const item = new AgentTreeItem(agent, busy);
      return item;
    });
  }
}

export class AgentTreeItem extends vscode.TreeItem {
  constructor(
    public readonly agent: AgentMetadata,
    public readonly busy: boolean,
  ) {
    super(agent.name, vscode.TreeItemCollapsibleState.None);

    this.tooltip = [
      `Provider: ${agent.provider}`,
      `Tier: ${agent.tier}`,
      `Cost: $${agent.tokenCostPer1k}/1k tokens`,
      `Context: ${(agent.contextWindow / 1000).toFixed(0)}k tokens`,
      `Complexity: ${agent.complexityRange[0]}–${agent.complexityRange[1]}/10`,
      `Capabilities: ${agent.capabilities.join(', ')}`,
    ].join('\n');

    this.description = busy ? '● busy' : '○ ready';
    this.iconPath = new vscode.ThemeIcon(busy ? 'loading~spin' : 'person');
    this.contextValue = 'fermata.agent';
  }
}
