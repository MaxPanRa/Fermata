import * as vscode from 'vscode';
import { FermataCore } from '@fermata/core';
import { Logger } from '@fermata/logging';
import { InProcessBridge } from './ipc/bridge.js';
import { FermataPanel } from './panels/webview-panel.js';
import { AgentTreeProvider } from './views/agent-tree-provider.js';
import { TaskTreeProvider } from './views/task-tree-provider.js';
import { registerCommands } from './commands/index.js';

const log = Logger.create('extension');

let _core: FermataCore | undefined;
let _bridge: InProcessBridge | undefined;

export function activate(context: vscode.ExtensionContext): void {
  log.info('Fermata activating');

  const config = vscode.workspace.getConfiguration('fermata');

  // Initialise core
  _core = new FermataCore({
    debugMode: config.get<boolean>('debugMode', false),
    orchestrator: {
      maxConcurrentTasks: config.get<number>('maxConcurrentTasks', 4),
    },
  });

  _core.registerDefaultAgents();

  // Set API key if configured
  const apiKey = config.get<string>('anthropicApiKey', '');
  if (apiKey) {
    process.env['ANTHROPIC_API_KEY'] = apiKey;
  }

  _bridge = new InProcessBridge(_core);

  // Tree view providers
  const agentProvider = new AgentTreeProvider();
  const taskProvider = new TaskTreeProvider();

  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('fermata.agentsView', agentProvider),
    vscode.window.registerTreeDataProvider('fermata.tasksView', taskProvider),
  );

  // Wire up core events → tree view updates
  _bridge.on('agent:registered', ({ metadata }) => {
    void _bridge!.getAgents().then((agents) => agentProvider.update(agents));
  });

  _bridge.on('agent:busy', ({ agentId }) => {
    agentProvider.setAgentBusy(agentId, true);
  });

  _bridge.on('agent:free', ({ agentId }) => {
    agentProvider.setAgentBusy(agentId, false);
  });

  _bridge.on('task:started', ({ task }) => {
    taskProvider.updateTask(task);
  });

  _bridge.on('task:completed', ({ task }) => {
    taskProvider.updateTask(task);
  });

  _bridge.on('task:failed', ({ task }) => {
    taskProvider.updateTask(task);
  });

  // Initialise agents list
  void _bridge.getAgents().then((agents) => agentProvider.update(agents));

  // Panel factory
  function getOrCreatePanel(): FermataPanel {
    return FermataPanel.createOrShow(context.extensionUri, _bridge!);
  }

  // Register commands
  registerCommands(context, _bridge, getOrCreatePanel);

  // Notify webview of task progress
  _bridge.on('task:progress', ({ taskId, agentId, delta }) => {
    FermataPanel._instance?.['_post']('task:progress', { taskId, agentId, delta });
  });

  log.info('Fermata activated');
}

export function deactivate(): void {
  log.info('Fermata deactivating');
  _bridge?.dispose();
  _core = undefined;
  _bridge = undefined;
}
