import * as vscode from 'vscode';
import type { IPCBridge } from '../ipc/bridge.js';

type WebviewMessage =
  | { type: 'executeRequest'; payload: { userRequest: string } }
  | { type: 'clearMemory' }
  | { type: 'getAgents' }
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
      { dispose: _bridge.on('agent:busy', (p) => this._post('agent:busy', p)) },
      { dispose: _bridge.on('agent:free', (p) => this._post('agent:free', p)) },
      { dispose: _bridge.on('task:progress', (p) => this._post('task:progress', p)) },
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
        const agents = await this._bridge.getAgents();
        this._post('agents:list', agents);
        break;
      }
      case 'executeRequest': {
        try {
          const graphId = await this._bridge.executeRequest(msg.payload.userRequest);
          this._post('graph:submitted', { graphId });
        } catch (err) {
          const error = err instanceof Error ? err : new Error(String(err));
          this._post('error', { message: error.message });
        }
        break;
      }
      case 'clearMemory': {
        await this._bridge.clearMemory();
        this._post('memory:cleared', {});
        break;
      }
      case 'getAgents': {
        const agents = await this._bridge.getAgents();
        this._post('agents:list', agents);
        break;
      }
    }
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
  <script nonce="${nonce}" src="https://cdn.tailwindcss.com"></script>
  <script nonce="${nonce}">
    tailwind.config = {
      theme: {
        extend: {
          colors: {
            zinc: { 950: '#09090b' }
          }
        }
      }
    }
  </script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #09090b; color: #e4e4e7; font-family: var(--vscode-font-family); height: 100vh; overflow: hidden; }
    #root { height: 100vh; display: flex; flex-direction: column; }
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

function generateNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from({ length: 32 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}
