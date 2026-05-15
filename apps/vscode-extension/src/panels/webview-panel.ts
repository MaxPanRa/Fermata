import * as vscode from 'vscode';
import type { IPCBridge } from '../ipc/bridge.js';
import {
  openMetaPromptFile,
  readMetaPromptFile,
  resetMetaPromptFile,
} from '../meta-prompt-file.js';

type WebviewMessage =
  | { type: 'executeRequest'; payload: { userRequest: string; conversationContext?: string } }
  | { type: 'cancelTask'; payload: { taskId: string } }
  | { type: 'cancelAllTasks' }
  | { type: 'clearMemory' }
  | { type: 'getAgents' }
  | { type: 'getAgentCatalog' }
  | { type: 'addAgentFromCatalog'; payload: { catalogId: string } }
  | { type: 'removeAgentFromPool'; payload: { agentId: string } }
  | { type: 'setAgentEnabled'; payload: { agentId: string; enabled: boolean; reason?: string } }
  | { type: 'setAgentRole'; payload: { agentId: string; role: 'leader' | 'worker' } }
  | { type: 'setMainLeader'; payload: { agentId?: string } }
  | { type: 'setAgentCategories'; payload: { agentId: string; categories: string[] } }
  | { type: 'autoAssignAgentCategories' }
  | { type: 'getMcpServers' }
  | {
      type: 'upsertMcpServer';
      payload: {
        id: string;
        name: string;
        command: string;
        args: string[];
        env?: Record<string, string>;
      };
    }
  | { type: 'removeMcpServer'; payload: { serverId: string } }
  | { type: 'setAgentMcpServers'; payload: { agentId: string; serverIds: string[] } }
  | { type: 'getPromptAnalysisMode' }
  | { type: 'openMetaPromptFile' }
  | { type: 'resetMetaPromptFile' }
  | { type: 'setPromptAnalysisMode'; payload: { mode: 'heuristic' | 'meta-prompt' } }
  | { type: 'getSettings' }
  | { type: 'setOpenCodeGoApiKey'; payload: { apiKey?: string } }
  | {
      type: 'setOpenCodeGoRuntimeConfig';
      payload: { apiKey?: string; apiKeyEnvName?: string; binPath?: string };
    }
  | { type: 'verifyAgent'; payload: { agentId: string } }
  | { type: 'ready' };

/**
 * Manages the main Fermata webview panel.
 * Communicates with the React app via message passing (vscode.postMessage / window.acquireVsCodeApi).
 */
export class FermataPanel {
  static readonly VIEW_TYPE = 'fermata.mainPanel';
  static _instance: FermataPanel | undefined;

  private readonly _panel: vscode.WebviewPanel;
  private readonly _disposables: vscode.Disposable[] = [];

  private constructor(
    panel: vscode.WebviewPanel,
    private readonly _extensionUri: vscode.Uri,
    private readonly _bridge: IPCBridge,
  ) {
    this._panel = panel;
    this._panel.onDidDispose(() => this.dispose(), null, this._disposables);
    this._panel.webview.html = this._getHtml();
    this._panel.webview.onDidReceiveMessage(
      (msg: WebviewMessage) => this._handleMessage(msg),
      null,
      this._disposables,
    );

    // Forward core events to the webview
    this._disposables.push(
      { dispose: _bridge.on('task:started', (p) => this._post('task:started', p)) },
      { dispose: _bridge.on('task:completed', (p) => this._post('task:completed', p)) },
      { dispose: _bridge.on('task:failed', (p) => this._post('task:failed', p)) },
      { dispose: _bridge.on('task:cancelled', (p) => this._post('task:cancelled', p)) },
      { dispose: _bridge.on('agent:busy', (p) => this._post('agent:busy', p)) },
      { dispose: _bridge.on('agent:free', (p) => this._post('agent:free', p)) },
      { dispose: _bridge.on('agent:enabled', (p) => this._post('agent:enabled', p)) },
      { dispose: _bridge.on('agent:disabled', (p) => this._post('agent:disabled', p)) },
      { dispose: _bridge.on('agent:unregistered', (p) => this._post('agent:unregistered', p)) },
      { dispose: _bridge.on('agent:status', (p) => this._post('agent:status', p)) },
      { dispose: _bridge.on('agent:verification', (p) => this._post('agent:verification', p)) },
      { dispose: _bridge.on('task:progress', (p) => this._post('task:progress', p)) },
      { dispose: _bridge.on('orchestrator:idle', (p) => this._post('orchestrator:idle', p)) },
    );
  }

  static createOrShow(extensionUri: vscode.Uri, bridge: IPCBridge): FermataPanel {
    const column = vscode.window.activeTextEditor
      ? vscode.window.activeTextEditor.viewColumn
      : undefined;

    if (FermataPanel._instance) {
      FermataPanel._instance._panel.reveal(column);
      return FermataPanel._instance;
    }

    const panel = vscode.window.createWebviewPanel(
      FermataPanel.VIEW_TYPE,
      'Fermata',
      column ?? vscode.ViewColumn.Beside,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'media')],
      },
    );

    FermataPanel._instance = new FermataPanel(panel, extensionUri, bridge);
    return FermataPanel._instance;
  }

  private async _handleMessage(msg: WebviewMessage): Promise<void> {
    switch (msg.type) {
      case 'ready': {
        const agents = await this._bridge.getAgentPoolStatus();
        this._post('agents:list', agents);
        const catalog = await this._bridge.getAgentCatalog();
        this._post('agents:catalog', catalog);
        this._post('mcp:servers', await this._bridge.getMcpServers());
        this._post('settings', await this._bridge.getSettings());
        break;
      }
      case 'executeRequest': {
        try {
          this._post('graph:submitted', {});
          await this._bridge.executeRequest(
            msg.payload.userRequest,
            msg.payload.conversationContext,
          );
        } catch (err) {
          const error = err instanceof Error ? err : new Error(String(err));
          this._post('error', { message: error.message });
        }
        break;
      }
      case 'cancelTask': {
        const cancelled = await this._bridge.cancelTask(msg.payload.taskId);
        if (!cancelled) this._post('error', { message: 'Task could not be stopped' });
        break;
      }
      case 'cancelAllTasks': {
        const count = await this._bridge.cancelAllTasks();
        this._post('tasks:stopped', { count });
        break;
      }
      case 'clearMemory': {
        await this._bridge.clearMemory();
        this._post('memory:cleared', {});
        break;
      }
      case 'getAgents': {
        const agents = await this._bridge.getAgentPoolStatus();
        this._post('agents:list', agents);
        break;
      }
      case 'getAgentCatalog': {
        const catalog = await this._bridge.getAgentCatalog();
        this._post('agents:catalog', catalog);
        break;
      }
      case 'addAgentFromCatalog': {
        const result = await this._bridge.addAgentFromCatalog(msg.payload.catalogId);
        this._post('agent:verification', { result });
        if (!result.ok) {
          this._post('error', { message: `Agent was not added: ${result.message}` });
        }
        await this._postAgentState();
        break;
      }
      case 'removeAgentFromPool': {
        await this._bridge.removeAgentFromPool(msg.payload.agentId);
        await this._postAgentState();
        break;
      }
      case 'setAgentRole': {
        await this._bridge.setAgentRole(msg.payload.agentId, msg.payload.role);
        await this._postAgentState();
        break;
      }
      case 'setMainLeader': {
        await this._bridge.setMainLeader(msg.payload.agentId);
        await this._postAgentState();
        break;
      }
      case 'setAgentCategories': {
        await this._bridge.setAgentCategories(msg.payload.agentId, msg.payload.categories);
        await this._postAgentState();
        break;
      }
      case 'autoAssignAgentCategories': {
        const assignments = await this._bridge.autoAssignAgentCategories();
        this._post('system:notice', {
          message: `Auto-assigned task types for ${String(Object.keys(assignments).length)} agents.`,
        });
        await this._postAgentState();
        break;
      }
      case 'getMcpServers': {
        this._post('mcp:servers', await this._bridge.getMcpServers());
        break;
      }
      case 'upsertMcpServer': {
        await this._bridge.upsertMcpServer(msg.payload);
        await persistMcpServerSetting(msg.payload);
        this._post('mcp:servers', await this._bridge.getMcpServers());
        await this._postAgentState();
        break;
      }
      case 'removeMcpServer': {
        await this._bridge.removeMcpServer(msg.payload.serverId);
        await removeMcpServerSetting(msg.payload.serverId);
        this._post('mcp:servers', await this._bridge.getMcpServers());
        await this._postAgentState();
        break;
      }
      case 'setAgentMcpServers': {
        await this._bridge.setAgentMcpServers(msg.payload.agentId, msg.payload.serverIds);
        await persistAgentMcpSetting(msg.payload.agentId, msg.payload.serverIds);
        await this._postAgentState();
        break;
      }
      case 'getPromptAnalysisMode': {
        this._post('promptAnalysisMode', { mode: await this._bridge.getPromptAnalysisMode() });
        break;
      }
      case 'getSettings': {
        this._post('settings', await this._bridge.getSettings());
        break;
      }
      case 'setPromptAnalysisMode': {
        await this._bridge.setPromptAnalysisMode(msg.payload.mode);
        const config = vscode.workspace.getConfiguration('fermata');
        await config.update(
          'promptAnalysisMode',
          msg.payload.mode,
          vscode.ConfigurationTarget.Workspace,
        );
        this._post('settings', await this._bridge.getSettings());
        break;
      }
      case 'openMetaPromptFile': {
        try {
          await openMetaPromptFile();
          const prompt = await readMetaPromptFile();
          await this._bridge.setPromptIntentMetaPrompt(prompt);
        } catch (err) {
          const error = err instanceof Error ? err : new Error(String(err));
          this._post('error', { message: error.message });
        }
        break;
      }
      case 'resetMetaPromptFile': {
        try {
          const prompt = await resetMetaPromptFile();
          await this._bridge.setPromptIntentMetaPrompt(prompt);
          this._post('system:notice', { message: 'Meta prompt reverted to default.' });
        } catch (err) {
          const error = err instanceof Error ? err : new Error(String(err));
          this._post('error', { message: error.message });
        }
        break;
      }
      case 'setOpenCodeGoApiKey': {
        await this._bridge.setOpenCodeGoApiKey(msg.payload.apiKey);
        this._post('settings', await this._bridge.getSettings());
        await this._postAgentState();
        break;
      }
      case 'setOpenCodeGoRuntimeConfig': {
        await this._bridge.setOpenCodeGoRuntimeConfig(msg.payload);
        const config = vscode.workspace.getConfiguration('fermata');
        if (msg.payload.binPath !== undefined) {
          await config.update(
            'openCodeGoBinPath',
            cleanBinPathSetting(msg.payload.binPath),
            vscode.ConfigurationTarget.Workspace,
          );
        }
        if (msg.payload.apiKeyEnvName !== undefined) {
          await config.update(
            'openCodeGoApiKeyEnvName',
            msg.payload.apiKeyEnvName,
            vscode.ConfigurationTarget.Workspace,
          );
        }
        this._post('settings', await this._bridge.getSettings());
        await this._postAgentState();
        break;
      }
      case 'setAgentEnabled': {
        await this._bridge.setAgentEnabled(
          msg.payload.agentId,
          msg.payload.enabled,
          msg.payload.reason,
        );
        await this._postAgentState();
        break;
      }
      case 'verifyAgent': {
        const result = await this._bridge.verifyAgent(msg.payload.agentId);
        this._post('agent:verification', { result });
        break;
      }
    }
  }

  private async _postAgentState(): Promise<void> {
    const agents = await this._bridge.getAgentPoolStatus();
    const catalog = await this._bridge.getAgentCatalog();
    this._post('agents:list', agents);
    this._post('agents:catalog', catalog);
  }

  private _post(type: string, payload: unknown): void {
    void this._panel.webview.postMessage({ type, payload });
  }

  private _getHtml(): string {
    const webview = this._panel.webview;
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this._extensionUri, 'media', 'webview.js'),
    );

    const nonce = generateNonce();

    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy"
    content="default-src 'none';
             script-src 'nonce-${nonce}' https://cdn.tailwindcss.com;
             style-src ${webview.cspSource} 'unsafe-inline';
             font-src ${webview.cspSource};
             img-src ${webview.cspSource} data:;" />
  <title>Fermata</title>
  <script nonce="${nonce}">
    tailwind.config = {
      theme: {
        extend: {
          colors: {
            zinc: {
              50: 'var(--fm-text)',
              100: 'var(--fm-text)',
              200: 'var(--fm-text)',
              300: 'var(--fm-text)',
              400: 'var(--fm-muted)',
              500: 'var(--fm-muted)',
              600: 'var(--fm-muted)',
              700: 'var(--fm-border-strong)',
              800: 'var(--fm-border)',
              900: 'var(--fm-surface)',
              950: 'var(--fm-bg)'
            }
          }
        }
      }
    }
  </script>
  <script nonce="${nonce}" src="https://cdn.tailwindcss.com"></script>
  <style>
    :root {
      --fm-bg: var(--vscode-editor-background);
      --fm-surface: var(--vscode-editorWidget-background, var(--vscode-sideBar-background, var(--vscode-editor-background)));
      --fm-surface-muted: var(--vscode-list-hoverBackground, var(--fm-surface));
      --fm-border: var(--vscode-panel-border, var(--vscode-sideBar-border, var(--vscode-editorGroup-border)));
      --fm-border-strong: var(--vscode-input-border, var(--fm-border));
      --fm-text: var(--vscode-foreground);
      --fm-muted: var(--vscode-descriptionForeground);
      --fm-disabled: var(--vscode-disabledForeground, var(--vscode-descriptionForeground));
      --fm-input: var(--vscode-input-background);
      --fm-button: var(--vscode-button-background);
      --fm-button-hover: var(--vscode-button-hoverBackground, var(--vscode-button-background));
      --fm-button-text: var(--vscode-button-foreground);
      --fm-focus: var(--vscode-focusBorder);
      --fm-link: var(--vscode-textLink-foreground, var(--vscode-focusBorder));
      --fm-ok: var(--vscode-testing-iconPassed, #2ea043);
      --fm-warn: var(--vscode-testing-iconQueued, var(--vscode-warningForeground, #d29922));
      --fm-error: var(--vscode-errorForeground, #f85149);
      --fm-info: var(--vscode-charts-blue, var(--vscode-focusBorder));
      --fm-scrollbar: var(--vscode-scrollbarSlider-background, color-mix(in srgb, var(--fm-text) 28%, transparent));
      --fm-ok-bg: color-mix(in srgb, var(--fm-ok) 14%, var(--fm-bg));
      --fm-warn-bg: color-mix(in srgb, var(--fm-warn) 14%, var(--fm-bg));
      --fm-error-bg: color-mix(in srgb, var(--fm-error) 13%, var(--fm-bg));
      --fm-info-bg: color-mix(in srgb, var(--fm-info) 14%, var(--fm-bg));
      --fm-focus-bg: color-mix(in srgb, var(--fm-focus) 14%, var(--fm-bg));
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: var(--fm-bg); color: var(--fm-text); font-family: var(--vscode-font-family); height: 100vh; overflow: hidden; }
    #root { height: 100vh; min-height: 0; display: flex; flex-direction: column; }
    * { scrollbar-width: thin; scrollbar-color: var(--fm-scrollbar) transparent; }
    ::-webkit-scrollbar { width: 8px; height: 8px; }
    ::-webkit-scrollbar-thumb { background: var(--fm-scrollbar); border-radius: 999px; }
    ::-webkit-scrollbar-track { background: transparent; }
    .bg-zinc-950, .bg-zinc-950\\/70 { background-color: var(--fm-bg) !important; }
    .bg-zinc-900, .bg-zinc-900\\/80, .bg-zinc-900\\/70, .bg-zinc-900\\/60, .bg-zinc-900\\/50, .bg-zinc-900\\/40, .bg-zinc-900\\/30 { background-color: var(--fm-surface) !important; }
    .bg-zinc-800, .bg-zinc-800\\/90 { background-color: var(--fm-surface-muted) !important; }
    .border-zinc-900, .border-zinc-800, .border-zinc-800\\/70, .border-zinc-700 { border-color: var(--fm-border) !important; }
    .bg-indigo-600 { background-color: var(--fm-button) !important; color: var(--fm-button-text) !important; }
    .hover\\:bg-indigo-500:hover { background-color: var(--fm-button-hover) !important; }
    .bg-indigo-950\\/40, .bg-indigo-950\\/35, .bg-indigo-950\\/30, .bg-indigo-950\\/25, .bg-blue-950\\/35, .bg-blue-950\\/30 { background-color: var(--fm-info-bg) !important; }
    .bg-emerald-950\\/35, .bg-emerald-950\\/30, .bg-emerald-950\\/20 { background-color: var(--fm-ok-bg) !important; }
    .bg-amber-950\\/40, .bg-amber-950\\/30, .bg-amber-950\\/25, .bg-amber-900\\/50 { background-color: var(--fm-warn-bg) !important; }
    .bg-red-950\\/30 { background-color: var(--fm-error-bg) !important; }
    .border-indigo-500\\/60, .border-indigo-500\\/50, .border-indigo-500\\/40, .border-indigo-500\\/30, .border-blue-500\\/60, .border-blue-800\\/50, .border-blue-700\\/40 { border-color: var(--fm-focus) !important; }
    .border-emerald-500\\/60, .border-emerald-500\\/50, .border-emerald-700\\/50, .border-emerald-800\\/50, .border-emerald-600\\/60 { border-color: var(--fm-ok) !important; }
    .border-amber-500\\/60, .border-amber-500\\/50, .border-amber-500\\/40, .border-amber-700\\/40 { border-color: var(--fm-warn) !important; }
    .border-red-500\\/60, .border-red-500\\/40, .border-red-600\\/60, .border-red-800\\/50 { border-color: var(--fm-error) !important; }
    .text-zinc-100, .text-zinc-200, .text-zinc-300, .text-white { color: var(--fm-text) !important; }
    .text-zinc-400, .text-zinc-500, .text-zinc-600, .text-zinc-700, .placeholder-zinc-600::placeholder { color: var(--fm-muted) !important; }
    .text-indigo-100, .text-indigo-300, .text-indigo-400, .text-blue-300, .text-blue-400 { color: var(--fm-link) !important; }
    .text-emerald-200, .text-emerald-300, .text-emerald-400, .text-emerald-500 { color: var(--fm-ok) !important; }
    .text-amber-300, .text-amber-400 { color: var(--fm-warn) !important; }
    .text-red-300, .text-red-400 { color: var(--fm-error) !important; }
    .bg-emerald-500 { background-color: var(--fm-ok) !important; }
    .bg-amber-400 { background-color: var(--fm-warn) !important; }
    .bg-indigo-400 { background-color: var(--fm-focus) !important; }
    select, textarea, input { background-color: var(--fm-input) !important; color: var(--fm-text) !important; }
    .focus\\:border-indigo-500:focus { border-color: var(--fm-focus) !important; }
    .focus\\:ring-indigo-500\\/30:focus { --tw-ring-color: color-mix(in srgb, var(--fm-focus) 35%, transparent) !important; }
  </style>
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}" src="${scriptUri.toString()}"></script>
</body>
</html>`;
  }

  dispose(): void {
    FermataPanel._instance = undefined;
    for (const d of this._disposables) d.dispose();
    this._panel.dispose();
  }
}

async function persistMcpServerSetting(server: {
  id: string;
  name: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
}): Promise<void> {
  const config = vscode.workspace.getConfiguration('fermata');
  const servers = config.get<(typeof server)[]>('mcpServers', []);
  const next = [...servers.filter((item) => item.id !== server.id), server];
  await config.update('mcpServers', next, vscode.ConfigurationTarget.Workspace);
}

async function removeMcpServerSetting(serverId: string): Promise<void> {
  const config = vscode.workspace.getConfiguration('fermata');
  const servers = config.get<Array<{ id: string }>>('mcpServers', []);
  await config.update(
    'mcpServers',
    servers.filter((item) => item.id !== serverId),
    vscode.ConfigurationTarget.Workspace,
  );
}

async function persistAgentMcpSetting(agentId: string, serverIds: string[]): Promise<void> {
  const config = vscode.workspace.getConfiguration('fermata');
  const assignments = config.get<Record<string, string[]>>('agentMcpServers', {});
  await config.update(
    'agentMcpServers',
    { ...assignments, [agentId]: serverIds },
    vscode.ConfigurationTarget.Workspace,
  );
}

function generateNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from({ length: 32 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

function looksLikeApiKey(value: string): boolean {
  return /^sk-[A-Za-z0-9_-]{20,}$/.test(value.trim());
}

function cleanBinPathSetting(value: string): string {
  const trimmed = value.trim();
  if (looksLikeApiKey(trimmed) || /^[A-Z_][A-Z0-9_]*$/.test(trimmed)) return '';
  return trimmed;
}
