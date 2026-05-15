import * as vscode from 'vscode';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FermataCore } from '@fermata/core';
import type { AgentPoolStatus, McpServerDefinition, Task, VsCodeLMProvider } from '@fermata/core';
import { Logger, type LogEntry } from '@fermata/logging';
import { InProcessBridge } from './ipc/bridge.js';
import { FermataPanel } from './panels/webview-panel.js';
import { FermataSidebarViewProvider } from './panels/sidebar-webview-view.js';
import { AgentTreeProvider } from './views/agent-tree-provider.js';
import { TaskTreeProvider } from './views/task-tree-provider.js';
import { registerCommands } from './commands/index.js';
import { metaPromptFilePath, readMetaPromptFile } from './meta-prompt-file.js';

const log = Logger.create('extension');
const output = vscode.window.createOutputChannel('Fermata');

let _core: FermataCore | undefined;
let _bridge: InProcessBridge | undefined;

const AGENT_POOL_STATE_KEY = 'fermata.agentPool.v1';
const OPENCODE_GO_API_KEY_SECRET = 'fermata.openCodeGoApiKey';

interface SavedAgentPoolEntry {
  readonly catalogId: string;
  readonly role: 'leader' | 'worker';
  readonly isMainLeader?: boolean;
  readonly categories: string[];
  readonly mcpServerIds?: string[];
}

export function activate(context: vscode.ExtensionContext): void {
  Logger.addHandler((entry) => writeOutputLog(entry));
  log.info('Fermata activating');

  const config = vscode.workspace.getConfiguration('fermata');
  const workspaceRoot = getWorkspaceRoot();

  // Initialise core
  _core = new FermataCore({
    debugMode: config.get<boolean>('debugMode', false),
    ...(workspaceRoot !== undefined && { workspaceRoot }),
    openCodeGoApiKeyEnvName: config.get<string>('openCodeGoApiKeyEnvName', 'OPENCODE_API_KEY'),
    orchestrator: {
      maxConcurrentTasks: config.get<number>('maxConcurrentTasks', 4),
      promptAnalysisMode: config.get<'heuristic' | 'meta-prompt'>(
        'promptAnalysisMode',
        'heuristic',
      ),
    },
  });

  void readMetaPromptFile().then((prompt) => {
    if (prompt?.trim()) {
      _core?.updateOrchestratorConfig({ promptIntentMetaPrompt: prompt });
    }
  });

  process.env['FERMATA_OPENCODE_GO_API_KEY_ENV_NAME'] = config.get<string>(
    'openCodeGoApiKeyEnvName',
    'OPENCODE_API_KEY',
  );
  if (looksLikeApiKey(process.env['OPENCODE_BIN'] ?? '')) {
    delete process.env['OPENCODE_BIN'];
  }

  const openCodeGoBinPath = config.get<string>('openCodeGoBinPath', '').trim();
  if (looksLikeApiKey(openCodeGoBinPath)) {
    void context.secrets
      .store(OPENCODE_GO_API_KEY_SECRET, openCodeGoBinPath)
      .then(() => writeOpenCodeGoAuth(openCodeGoBinPath))
      .then(() => config.update('openCodeGoBinPath', '', vscode.ConfigurationTarget.Workspace));
  } else if (openCodeGoBinPath === 'OPENCODE_BIN') {
    void config.update('openCodeGoBinPath', '', vscode.ConfigurationTarget.Workspace);
  } else if (openCodeGoBinPath) {
    process.env['OPENCODE_BIN'] = openCodeGoBinPath;
  }

  // Load API keys from settings (optional — CLI agents work without them)
  const anthropicKey = config.get<string>('anthropicApiKey', '');
  if (anthropicKey) process.env['ANTHROPIC_API_KEY'] = anthropicKey;

  const openaiKey = config.get<string>('openAiApiKey', '');
  if (openaiKey) process.env['OPENAI_API_KEY'] = openaiKey;

  void context.secrets.get(OPENCODE_GO_API_KEY_SECRET).then((apiKey) => {
    _core?.setOpenCodeGoApiKey(apiKey);
  });

  restoreMcpServers(config, _core);
  _core.registerDefaultAgents();
  restoreAgentPool(context, _core);
  restoreAgentMcpAssignments(config, _core);

  // Register GitHub Copilot if available (uses user's Copilot subscription, no API key)
  void vscode.lm.selectChatModels({ vendor: 'copilot' }).then((models) => {
    if (models.length > 0) {
      _core!.registerVsCodeLM(createVsCodeLMProvider());
      log.info('GitHub Copilot registered as agent');
    }
  });

  _bridge = new InProcessBridge(_core, {
    async getOpenCodeGoApiKeyConfigured() {
      return (await context.secrets.get(OPENCODE_GO_API_KEY_SECRET)) !== undefined;
    },
    async setOpenCodeGoApiKey(apiKey) {
      const trimmed = apiKey?.trim();
      if (trimmed) {
        await context.secrets.store(OPENCODE_GO_API_KEY_SECRET, trimmed);
        await writeOpenCodeGoAuth(trimmed);
        return;
      }

      await context.secrets.delete(OPENCODE_GO_API_KEY_SECRET);
      await writeOpenCodeGoAuth(undefined);
    },
  });

  // Tree view providers
  const agentProvider = new AgentTreeProvider();
  // Two separate, always-visible task providers — no toggle needed.
  const currentTaskProvider = new TaskTreeProvider();
  const finishedTaskProvider = new TaskTreeProvider();
  finishedTaskProvider.setMode('finished');
  const sidebarViewProvider = new FermataSidebarViewProvider(context.extensionUri, _bridge);

  context.subscriptions.push(
    output,
    sidebarViewProvider,
    vscode.window.createTreeView('fermata.tasksView', {
      treeDataProvider: currentTaskProvider,
      showCollapseAll: true,
    }),
    vscode.window.createTreeView('fermata.finishedTasksView', {
      treeDataProvider: finishedTaskProvider,
      showCollapseAll: false,
    }),
    vscode.window.registerWebviewViewProvider(
      FermataSidebarViewProvider.VIEW_ID,
      sidebarViewProvider,
      {
        webviewOptions: { retainContextWhenHidden: true },
      },
    ),
    vscode.window.registerTreeDataProvider('fermata.agentsView', agentProvider),
    vscode.commands.registerCommand('fermata.tasks.showDetail', (task: Task) => {
      showTaskDetail(task);
    }),
  );

  // Wire up core events → tree view updates
  _bridge.on('agent:registered', (_) => {
    void _bridge!.getAgentPoolStatus().then((agents) => agentProvider.update(agents));
    void persistAgentPool(context, _bridge!);
  });

  _bridge.on('agent:enabled', (_) => {
    void _bridge!.getAgentPoolStatus().then((agents) => agentProvider.update(agents));
    void persistAgentPool(context, _bridge!);
  });

  _bridge.on('agent:disabled', (_) => {
    void _bridge!.getAgentPoolStatus().then((agents) => agentProvider.update(agents));
    void persistAgentPool(context, _bridge!);
  });

  _bridge.on('agent:unregistered', (_) => {
    void _bridge!.getAgentPoolStatus().then((agents) => agentProvider.update(agents));
    void persistAgentPool(context, _bridge!);
  });

  _bridge.on('agent:status', (_) => {
    void _bridge!.getAgentPoolStatus().then((agents) => agentProvider.update(agents));
    void persistAgentPool(context, _bridge!);
  });

  _bridge.on('agent:busy', ({ agentId }) => {
    agentProvider.setAgentBusy(agentId, true);
  });

  _bridge.on('agent:free', ({ agentId }) => {
    agentProvider.setAgentBusy(agentId, false);
  });

  function updateTaskProviders(task: Task): void {
    currentTaskProvider.updateTask(task);
    finishedTaskProvider.updateTask(task);
    agentProvider.updateTask(task);
  }

  _bridge.on('task:started', ({ task }) => {
    updateTaskProviders(task);
  });
  _bridge.on('task:completed', ({ task }) => {
    updateTaskProviders(task);
  });
  _bridge.on('task:failed', ({ task }) => {
    updateTaskProviders(task);
  });
  _bridge.on('task:cancelled', ({ task }) => {
    updateTaskProviders(task);
  });

  // Initialise agents list
  void _bridge.getAgentPoolStatus().then((agents) => agentProvider.update(agents));

  // Panel factory
  function getOrCreatePanel(): FermataPanel {
    return FermataPanel.createOrShow(context.extensionUri, _bridge!);
  }

  // Register commands
  registerCommands(context, _bridge, getOrCreatePanel);
  context.subscriptions.push(
    vscode.commands.registerCommand('fermata.openSidebarView', async () => {
      await vscode.commands.executeCommand(`${FermataSidebarViewProvider.VIEW_ID}.focus`);
    }),
    vscode.commands.registerCommand('fermata.showLogs', () => {
      output.show(true);
    }),
    // Legacy commands kept for command-palette compatibility (no-ops now that views are separate)
    vscode.commands.registerCommand('fermata.tasks.showCurrent', () => {
      /* noop */
    }),
    vscode.commands.registerCommand('fermata.tasks.showFinished', () => {
      /* noop */
    }),
  );

  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument((document) => {
      const promptPath = metaPromptFilePath();
      if (!promptPath || document.uri.fsPath !== promptPath) return;
      _core?.updateOrchestratorConfig({ promptIntentMetaPrompt: document.getText() });
      vscode.window.setStatusBarMessage('Fermata meta prompt updated', 2500);
    }),
  );

  // Notify webview of task progress
  _bridge.on('task:progress', ({ taskId, agentId, delta }) => {
    FermataPanel._instance?.['_post']('task:progress', { taskId, agentId, delta });
  });

  log.info('Fermata activated');
}

function writeOutputLog(entry: LogEntry): void {
  const ts = new Date(entry.timestamp).toLocaleTimeString();
  const context = entry.context ? ` ${JSON.stringify(entry.context)}` : '';
  output.appendLine(
    `${ts} [${entry.level.toUpperCase()}] ${entry.namespace}: ${entry.message}${context}`,
  );
  if (entry.error) {
    output.appendLine(entry.error.stack ?? entry.error.message);
  }
}

function getWorkspaceRoot(): string | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

async function writeOpenCodeGoAuth(apiKey: string | undefined): Promise<void> {
  const authPath = path.join(os.homedir(), '.local', 'share', 'opencode', 'auth.json');
  let auth: Record<string, unknown> = {};

  try {
    const raw = await readFile(authPath, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      auth = parsed as Record<string, unknown>;
    }
  } catch {
    auth = {};
  }

  if (apiKey?.trim()) {
    auth['opencode-go'] = { type: 'api', key: apiKey.trim() };
  } else {
    delete auth['opencode-go'];
  }

  await mkdir(path.dirname(authPath), { recursive: true });
  await writeFile(authPath, `${JSON.stringify(auth, null, 2)}\n`, 'utf8');
}

export function deactivate(): void {
  log.info('Fermata deactivating');
  _bridge?.dispose();
  _core = undefined;
  _bridge = undefined;
}

function createVsCodeLMProvider(): VsCodeLMProvider {
  return {
    async selectChatModels(selector) {
      const models = await vscode.lm.selectChatModels(selector);

      return models.map((model) => ({
        id: model.id,
        name: model.name,
        vendor: model.vendor,
        family: model.family,
        async sendRequest(messages, options, token) {
          const source = new vscode.CancellationTokenSource();
          token.onCancellationRequested(() => source.cancel());

          if (token.isCancellationRequested) {
            source.cancel();
          }

          const response = await model.sendRequest(
            messages.map((message) =>
              message.role === 'assistant'
                ? vscode.LanguageModelChatMessage.Assistant(messageContentToString(message.content))
                : vscode.LanguageModelChatMessage.User(messageContentToString(message.content)),
            ),
            options,
            source.token,
          );

          return {
            stream: mapLanguageModelStream(response.stream),
          };
        },
      }));
    },
  };
}

function restoreAgentPool(context: vscode.ExtensionContext, core: FermataCore): void {
  const saved = context.globalState.get<SavedAgentPoolEntry[]>(AGENT_POOL_STATE_KEY);
  if (!saved || saved.length === 0) return;

  const wanted = new Set(saved.map((entry) => entry.catalogId));
  for (const agent of core.getAgentPoolStatus()) {
    if (agent.catalogId && !wanted.has(agent.catalogId)) {
      core.removeAgentFromPool(agent.metadata.id);
    }
  }

  for (const entry of saved) {
    if (isApiCatalogId(entry.catalogId)) {
      log.info('skipping API-key agent from saved pool', { catalogId: entry.catalogId });
      continue;
    }

    try {
      const current = core
        .getAgentPoolStatus()
        .find((agent) => agent.catalogId === entry.catalogId);
      const agent = current ?? core.registerAgentFromCatalog(entry.catalogId);
      const agentId = current?.metadata.id ?? agent.metadata.id;
      core.setAgentRole(agentId, restoredRole(entry));
      core.setAgentCategories(agentId, entry.categories);
      core.setAgentMcpServers(agentId, entry.mcpServerIds ?? []);
      if (entry.isMainLeader === true) {
        core.setMainLeader(agentId);
      }
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      log.warn('skipping stale saved agent pool entry', { catalogId: entry.catalogId }, error);
    }
  }
}

async function persistAgentPool(
  context: vscode.ExtensionContext,
  bridge: InProcessBridge,
): Promise<void> {
  const agents = await bridge.getAgentPoolStatus();
  const saved = agents
    .filter(
      (agent): agent is AgentPoolStatus & { catalogId: string } =>
        agent.catalogId !== undefined && !isApiCatalogId(agent.catalogId),
    )
    .map((agent) => ({
      catalogId: agent.catalogId,
      role: agent.role,
      ...(agent.isMainLeader && { isMainLeader: true }),
      categories: agent.categories,
      mcpServerIds: agent.mcpServerIds,
    }));

  await context.globalState.update(AGENT_POOL_STATE_KEY, saved);
}

function restoreMcpServers(config: vscode.WorkspaceConfiguration, core: FermataCore): void {
  const servers = config.get<McpServerDefinition[]>('mcpServers', []);
  for (const server of servers) {
    try {
      core.upsertMcpServer(server);
    } catch (err) {
      log.warn(
        'skipping invalid MCP server setting',
        { serverId: server.id },
        err instanceof Error ? err : new Error(String(err)),
      );
    }
  }
}

function restoreAgentMcpAssignments(
  config: vscode.WorkspaceConfiguration,
  core: FermataCore,
): void {
  const assignments = config.get<Record<string, string[]>>('agentMcpServers', {});
  for (const [agentId, serverIds] of Object.entries(assignments)) {
    if (!core.registry.has(agentId)) continue;
    core.setAgentMcpServers(agentId, Array.isArray(serverIds) ? serverIds : []);
  }
}

function isApiCatalogId(catalogId: string): boolean {
  return catalogId.startsWith('openai:') || catalogId.startsWith('claude-api:');
}

function looksLikeApiKey(value: string): boolean {
  return /^sk-[A-Za-z0-9_-]{20,}$/.test(value.trim());
}

function restoredRole(entry: SavedAgentPoolEntry): 'leader' | 'worker' {
  if (entry.isMainLeader === true) return 'leader';
  if (entry.catalogId === 'claude-cli:claude-haiku-4-5-20251001') return 'worker';
  return entry.role;
}

function messageContentToString(content: string | Array<{ type: 'text'; value: string }>): string {
  if (typeof content === 'string') return content;
  return content.map((part) => part.value).join('');
}

function showTaskDetail(task: Task): void {
  const lines: string[] = [];

  if (task.status === 'failed' && task.error) {
    lines.push(`❌ FAILED: ${task.title}`, '', task.error);
  } else if (task.status === 'completed' && task.result) {
    lines.push(`✅ COMPLETED: ${task.title}`, '', String(task.result).slice(0, 600));
  } else {
    lines.push(`${task.status.toUpperCase()}: ${task.title}`);
  }

  const routeAttempts = task.metadata?.['routeAttempts'];
  if (Array.isArray(routeAttempts) && routeAttempts.length > 0) {
    lines.push('', '— Route attempts —');
    for (const a of routeAttempts as Array<{
      agentName: string;
      role: string;
      status: string;
      error?: string;
    }>) {
      const icon = a.status === 'completed' ? '✓' : a.status === 'failed' ? '✗' : '▶';
      lines.push(`${icon} ${a.agentName} (${a.role})${a.error ? `: ${a.error}` : ''}`);
    }
  }

  void vscode.window.showInformationMessage(
    lines.join('\n'),
    { modal: true, detail: lines.slice(1).join('\n') },
    'OK',
  );
}

async function* mapLanguageModelStream(
  stream: AsyncIterable<unknown>,
): AsyncGenerator<{ value: string }> {
  for await (const chunk of stream) {
    if (chunk instanceof vscode.LanguageModelTextPart) {
      yield { value: chunk.value };
    }
  }
}
