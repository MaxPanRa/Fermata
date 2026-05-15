import * as vscode from 'vscode';
import type { AgentPoolStatus } from '@fermata/core';
import type { FermataPanel } from '../panels/webview-panel.js';
import type { IPCBridge } from '../ipc/bridge.js';
import type { AgentTreeItem } from '../views/agent-tree-provider.js';
import type { CurrentTaskItem } from '../views/task-tree-provider.js';

interface AgentQuickPickItem extends vscode.QuickPickItem {
  readonly agent: AgentPoolStatus;
}

export function registerCommands(
  context: vscode.ExtensionContext,
  bridge: IPCBridge,
  getPanel: () => FermataPanel,
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('fermata.start', () => {
      getPanel();
      void vscode.window.showInformationMessage('Fermata is running');
    }),

    vscode.commands.registerCommand('fermata.openPanel', () => {
      getPanel();
    }),

    vscode.commands.registerCommand('fermata.executeRequest', async () => {
      const request = await vscode.window.showInputBox({
        prompt: 'What would you like Fermata to do?',
        placeHolder: 'e.g. Generate a dynamic Angular table with sorting and filtering',
      });

      if (!request) return;

      getPanel();

      try {
        await vscode.window.withProgress(
          {
            location: vscode.ProgressLocation.Notification,
            title: 'Fermata',
            cancellable: false,
          },
          async (progress) => {
            progress.report({ message: 'Decomposing task...' });
            const graphId = await bridge.executeRequest(request);
            progress.report({ message: `Graph ${graphId} submitted` });
          },
        );
      } catch (err) {
        void vscode.window.showErrorMessage(
          `Fermata error: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }),

    vscode.commands.registerCommand('fermata.showAgents', async () => {
      const agents = await bridge.getAgentPoolStatus();
      const items = agents.map((agent) => ({
        label: agent.metadata.name,
        description: `${agent.enabled ? 'enabled' : 'disabled'} - ${agent.metadata.tier} - $${agent.metadata.tokenCostPer1k}/1k`,
        detail: agent.metadata.capabilities.join(', '),
      }));

      await vscode.window.showQuickPick(items, {
        title: 'Registered Agents',
        placeHolder: 'Registered Fermata agents',
      });
    }),

    vscode.commands.registerCommand('fermata.disableAgent', async (item?: AgentTreeItem) => {
      const agent = item?.agent ?? (await pickAgent(bridge, true));
      if (!agent) return;

      const reason = await vscode.window.showInputBox({
        prompt: `Why disable ${agent.metadata.name}?`,
        placeHolder: 'e.g. Rate limit reached',
        value: 'Manually disabled',
      });

      if (reason === undefined) return;

      await bridge.setAgentEnabled(agent.metadata.id, false, reason || undefined);
      void vscode.window.showInformationMessage(`${agent.metadata.name} disabled`);
    }),

    vscode.commands.registerCommand('fermata.enableAgent', async (item?: AgentTreeItem) => {
      const agent = item?.agent ?? (await pickAgent(bridge, false));
      if (!agent) return;

      await bridge.setAgentEnabled(agent.metadata.id, true);
      void vscode.window.showInformationMessage(`${agent.metadata.name} enabled`);
    }),

    vscode.commands.registerCommand('fermata.stopTask', async (item?: CurrentTaskItem) => {
      const taskId = item?.task.id;
      if (!taskId) {
        const count = await bridge.cancelAllTasks();
        void vscode.window.showInformationMessage(
          count > 0
            ? `Stopped ${count} Fermata task${count === 1 ? '' : 's'}`
            : 'No Fermata tasks to stop',
        );
        return;
      }

      const stopped = await bridge.cancelTask(taskId);
      void vscode.window.showInformationMessage(
        stopped ? `Stopped ${item.task.title}` : 'Task could not be stopped',
      );
    }),

    vscode.commands.registerCommand('fermata.clearMemory', async () => {
      const confirm = await vscode.window.showWarningMessage(
        'Clear all Fermata shared memory?',
        { modal: true },
        'Clear',
      );

      if (confirm === 'Clear') {
        await bridge.clearMemory();
        void vscode.window.showInformationMessage('Fermata memory cleared');
      }
    }),
  );
}

async function pickAgent(bridge: IPCBridge, enabled: boolean) {
  const agents = (await bridge.getAgentPoolStatus()).filter((agent) => agent.enabled === enabled);
  const items: AgentQuickPickItem[] = agents.map((agent) => ({
    label: agent.metadata.name,
    description: agent.metadata.id,
    ...(agent.disabledReason !== undefined && { detail: agent.disabledReason }),
    agent,
  }));

  const picked = await vscode.window.showQuickPick(items, {
    title: enabled ? 'Disable Agent' : 'Enable Agent',
    placeHolder: enabled
      ? 'Choose an enabled agent to disable'
      : 'Choose a disabled agent to enable',
  });

  return picked?.agent;
}
