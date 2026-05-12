import * as vscode from 'vscode';
import type { FermataPanel } from '../panels/webview-panel.js';
import type { IPCBridge } from '../ipc/bridge.js';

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
        void vscode.window.showErrorMessage(`Fermata error: ${err instanceof Error ? err.message : String(err)}`);
      }
    }),

    vscode.commands.registerCommand('fermata.showAgents', async () => {
      const agents = await bridge.getAgents();
      const items = agents.map((a) => ({
        label: a.name,
        description: `${a.tier} · $${a.tokenCostPer1k}/1k`,
        detail: a.capabilities.join(', '),
      }));

      await vscode.window.showQuickPick(items, {
        title: 'Registered Agents',
        placeHolder: 'Registered Fermata agents',
      });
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
