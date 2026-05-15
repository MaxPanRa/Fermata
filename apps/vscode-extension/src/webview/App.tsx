import { useState, useEffect, useCallback, useRef } from 'react';
import type { ReactNode } from 'react';
import type {
  AgentCatalogEntry,
  AgentPoolStatus,
  AgentVerificationResult,
  McpServerStatus,
  Task,
} from '@fermata/core';
import { AgentPanel, ChatPanel } from '@fermata/ui';
import type { ChatMessage } from '@fermata/ui';

declare function acquireVsCodeApi(): {
  postMessage(msg: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
};

const vscode = acquireVsCodeApi();

type Tab = 'chat' | 'tasks' | 'agents' | 'mcp';
type VerificationState =
  | AgentVerificationResult
  | { status: 'checking'; message: string; checkedAt: number };
type PromptAnalysisMode = 'heuristic' | 'meta-prompt';
interface RuntimeSettings {
  readonly promptAnalysisMode: PromptAnalysisMode;
  readonly openCodeGoApiKeyConfigured: boolean;
  readonly openCodeGoBinPath: string;
  readonly openCodeGoApiKeyEnvName: string;
}

export function App() {
  const [activeTab, setActiveTab] = useState<Tab>('chat');
  const [agents, setAgents] = useState<AgentPoolStatus[]>([]);
  const [agentCatalog, setAgentCatalog] = useState<AgentCatalogEntry[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServerStatus[]>([]);
  const [selectedMcpAgentId, setSelectedMcpAgentId] = useState<string | undefined>();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [promptAnalysisMode, setPromptAnalysisMode] = useState<PromptAnalysisMode>('heuristic');
  const [openCodeGoApiKeyConfigured, setOpenCodeGoApiKeyConfigured] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [openCodeGoApiKeyInput, setOpenCodeGoApiKeyInput] = useState('');
  const [openCodeGoBinPathInput, setOpenCodeGoBinPathInput] = useState('');
  const [openCodeGoApiKeyEnvNameInput, setOpenCodeGoApiKeyEnvNameInput] =
    useState('OPENCODE_API_KEY');
  const [selectedTaskId, setSelectedTaskId] = useState<string | undefined>();
  const [verification, setVerification] = useState<Record<string, VerificationState>>({});
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'system',
      content: 'Fermata is ready. Describe what you want to build.',
      timestamp: Date.now(),
    },
  ]);
  const agentsRef = useRef<AgentPoolStatus[]>([]);
  const [processing, setProcessing] = useState(false);
  const hasActiveTasks = tasks.some(isActiveTask);
  const hasWorkInFlight = processing || hasActiveTasks;
  const idleLeaderCount = agents.filter(
    (agent) => agent.enabled && agent.available && agent.role === 'leader',
  ).length;
  const reservedLeaderCount = processing && !hasActiveTasks ? 1 : 0;
  const effectiveIdleLeaderCount = Math.max(0, idleLeaderCount - reservedLeaderCount);
  const canSubmitChat = !hasWorkInFlight || effectiveIdleLeaderCount > 0;
  const chatPlaceholder =
    hasWorkInFlight && effectiveIdleLeaderCount === 0
      ? 'All leaders are working...'
      : 'Ask Fermata anything...';

  useEffect(() => {
    vscode.postMessage({ type: 'ready' });

    function handleMessage(event: MessageEvent<{ type: string; payload: unknown }>) {
      const { type, payload } = event.data;

      switch (type) {
        case 'agents:list':
          {
            const nextAgents = payload as AgentPoolStatus[];
            agentsRef.current = nextAgents;
            setAgents(nextAgents);
          }
          break;
        case 'agents:catalog':
          setAgentCatalog(payload as AgentCatalogEntry[]);
          break;
        case 'mcp:servers':
          setMcpServers(payload as McpServerStatus[]);
          break;
        case 'promptAnalysisMode': {
          const { mode } = payload as { mode: PromptAnalysisMode };
          setPromptAnalysisMode(mode);
          break;
        }
        case 'settings': {
          const settings = payload as RuntimeSettings;
          setPromptAnalysisMode(settings.promptAnalysisMode);
          setOpenCodeGoApiKeyConfigured(settings.openCodeGoApiKeyConfigured);
          setOpenCodeGoBinPathInput(cleanBinPath(settings.openCodeGoBinPath));
          setOpenCodeGoApiKeyEnvNameInput(settings.openCodeGoApiKeyEnvName);
          break;
        }
        case 'agent:enabled':
        case 'agent:disabled':
        case 'agent:unregistered':
        case 'agent:status':
          vscode.postMessage({ type: 'getAgents' });
          vscode.postMessage({ type: 'getAgentCatalog' });
          vscode.postMessage({ type: 'getMcpServers' });
          break;
        case 'agent:busy': {
          const { agentId } = payload as { agentId: string };
          setAgents((prev) => {
            const nextAgents = prev.map((agent) =>
              agent.metadata.id === agentId ? { ...agent, available: false } : agent,
            );
            agentsRef.current = nextAgents;
            return nextAgents;
          });
          break;
        }
        case 'agent:free': {
          const { agentId } = payload as { agentId: string };
          setAgents((prev) => {
            const nextAgents = prev.map((agent) =>
              agent.metadata.id === agentId ? { ...agent, available: agent.enabled } : agent,
            );
            agentsRef.current = nextAgents;
            return nextAgents;
          });
          break;
        }
        case 'graph:submitted':
          setProcessing(true);
          break;
        case 'task:started': {
          const { task, agentId } = payload as { task: Task; agentId?: string };
          const startedTask = agentId ? { ...task, assignedAgentId: agentId } : task;
          upsertTask(startedTask);
          upsertTaskStatusMessage(startedTask);
          break;
        }
        case 'task:completed': {
          const { task, result } = payload as {
            task: Task;
            result?: { output?: string; agentId?: string };
          };
          const completedTask = result?.agentId
            ? { ...task, assignedAgentId: result.agentId }
            : task;
          upsertTask(completedTask);
          upsertTaskStatusMessage(completedTask);
          if (result?.output) {
            setMessages((prev) => {
              return [
                ...prev,
                {
                  id: `result_${task.id}_${Date.now()}`,
                  role: 'assistant',
                  content: result.output,
                  timestamp: Date.now(),
                  ...(result.agentId !== undefined && { agentId: result.agentId }),
                  ...(result.agentId !== undefined && {
                    agentName: agentDisplayName(result.agentId),
                  }),
                  header: formatTaskHeader(
                    completedTask,
                    agentDisplayName(result.agentId ?? completedTask.assignedAgentId ?? ''),
                    'done',
                  ),
                  taskId: task.id,
                },
              ];
            });
          }
          setProcessing(false);
          break;
        }
        case 'task:failed': {
          const { task, error } = payload as { task: Task; error?: { message?: string } };
          upsertTask(task);
          upsertTaskStatusMessage(task, error?.message ?? task.error ?? 'Unknown error');
          setProcessing(false);
          break;
        }
        case 'task:cancelled': {
          const { task } = payload as { task: Task };
          upsertTask(task);
          upsertTaskStatusMessage(task);
          setProcessing(false);
          break;
        }
        case 'tasks:stopped': {
          const { count } = payload as { count: number };
          addSystemMessage(
            count > 0
              ? `Stopped ${count} task${count === 1 ? '' : 's'}.`
              : 'No running tasks to stop.',
          );
          setProcessing(false);
          break;
        }
        case 'agent:verification': {
          const { result } = payload as { result: AgentVerificationResult };
          setVerification((prev) => ({ ...prev, [result.agentId]: result }));
          break;
        }
        case 'task:progress': {
          const { taskId, agentId, delta } = payload as {
            taskId: string;
            agentId: string;
            delta: string;
          };
          setMessages((prev) => {
            const last = prev[prev.length - 1];
            if (
              last?.role === 'assistant' &&
              last.agentId === agentId &&
              !last.content.endsWith('\n')
            ) {
              return replaceAt(prev, prev.length - 1, { ...last, content: last.content + delta });
            }
            return [
              ...prev,
              {
                id: `stream_${taskId}_${Date.now()}`,
                role: 'assistant',
                content: delta,
                timestamp: Date.now(),
                agentId,
                agentName: agentDisplayName(agentId),
              },
            ];
          });
          break;
        }
        case 'orchestrator:idle':
          setProcessing(false);
          break;
        case 'error': {
          const { message } = payload as { message: string };
          addSystemMessage(`Error: ${message}`);
          setProcessing(false);
          break;
        }
        case 'system:notice': {
          const { message } = payload as { message: string };
          addSystemMessage(message);
          break;
        }
      }
    }

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  function upsertTask(task: Task) {
    setTasks((prev) => {
      const idx = prev.findIndex((item) => item.id === task.id);
      return idx !== -1 ? replaceAt(prev, idx, task) : [...prev, task];
    });
  }

  function addSystemMessage(content: string) {
    setMessages((prev) => [
      ...prev,
      { id: `sys_${Date.now()}`, role: 'system', content, timestamp: Date.now() },
    ]);
  }

  function upsertTaskStatusMessage(task: Task, error?: string) {
    const agentId = task.assignedAgentId;
    const agentName = agentId ? agentDisplayName(agentId) : undefined;
    const step = taskStep(task);
    const message: ChatMessage = {
      id: `status_${task.id}`,
      role: 'system',
      content: error ? shorten(error, 220) : '',
      timestamp: Date.now(),
      variant: task.status === 'failed' || task.status === 'blocked' ? 'error' : 'status',
      ...(agentId !== undefined && { agentId }),
      ...(agentName !== undefined && { agentName }),
      header: formatTaskHeader(task, agentName, step),
      taskId: task.id,
    };

    setMessages((prev) => {
      const idx = prev.findIndex((item) => item.id === message.id);
      return idx !== -1 ? replaceAt(prev, idx, message) : [...prev, message];
    });
  }

  function agentDisplayName(agentId: string): string {
    return (
      agentsRef.current.find((agent) => agent.metadata.id === agentId)?.metadata.name ?? agentId
    );
  }

  const handleSubmit = useCallback(
    (request: string) => {
      const conversationContext = buildConversationContext(messages);
      setMessages((prev) => [
        ...prev,
        { id: `user_${Date.now()}`, role: 'user', content: request, timestamp: Date.now() },
      ]);
      setProcessing(true);
      vscode.postMessage({
        type: 'executeRequest',
        payload: {
          userRequest: request,
          ...(conversationContext !== undefined && { conversationContext }),
        },
      });
    },
    [messages],
  );

  const handleAddAgent = useCallback(
    (
      catalogId: string,
      options?: {
        openCodeGoApiKey?: string;
        openCodeGoBinPath?: string;
        openCodeGoApiKeyEnvName?: string;
      },
    ) => {
      if (
        options?.openCodeGoApiKey ||
        options?.openCodeGoBinPath ||
        options?.openCodeGoApiKeyEnvName
      ) {
        vscode.postMessage({
          type: 'setOpenCodeGoRuntimeConfig',
          payload: {
            ...(options.openCodeGoApiKey !== undefined && { apiKey: options.openCodeGoApiKey }),
            ...(options.openCodeGoBinPath !== undefined && { binPath: options.openCodeGoBinPath }),
            ...(options.openCodeGoApiKeyEnvName !== undefined && {
              apiKeyEnvName: options.openCodeGoApiKeyEnvName,
            }),
          },
        });
      }
      vscode.postMessage({ type: 'addAgentFromCatalog', payload: { catalogId } });
    },
    [],
  );

  const handleRemoveAgent = useCallback((agentId: string) => {
    vscode.postMessage({ type: 'removeAgentFromPool', payload: { agentId } });
  }, []);

  const handleSetAgentRole = useCallback((agentId: string, role: 'leader' | 'worker') => {
    vscode.postMessage({ type: 'setAgentRole', payload: { agentId, role } });
  }, []);

  const handleSetMainLeader = useCallback((agentId: string | undefined) => {
    vscode.postMessage({
      type: 'setMainLeader',
      payload: { ...(agentId !== undefined && { agentId }) },
    });
  }, []);

  const handleSetAgentCategories = useCallback((agentId: string, categories: string[]) => {
    vscode.postMessage({ type: 'setAgentCategories', payload: { agentId, categories } });
  }, []);

  const handleAutoAssignAgentCategories = useCallback(() => {
    vscode.postMessage({ type: 'autoAssignAgentCategories' });
  }, []);

  const handleOpenMcp = useCallback((agentId: string) => {
    setSelectedMcpAgentId(agentId);
    setActiveTab('mcp');
  }, []);

  const handleUpsertMcpServer = useCallback(
    (server: {
      id: string;
      name: string;
      command: string;
      args: string[];
      env?: Record<string, string>;
    }) => {
      vscode.postMessage({ type: 'upsertMcpServer', payload: server });
    },
    [],
  );

  const handleRemoveMcpServer = useCallback((serverId: string) => {
    vscode.postMessage({ type: 'removeMcpServer', payload: { serverId } });
  }, []);

  const handleSetAgentMcpServers = useCallback((agentId: string, serverIds: string[]) => {
    vscode.postMessage({ type: 'setAgentMcpServers', payload: { agentId, serverIds } });
  }, []);

  const handleVerifyAgent = useCallback((agentId: string) => {
    setVerification((prev) => ({
      ...prev,
      [agentId]: { status: 'checking', message: 'Checking...', checkedAt: Date.now() },
    }));
    vscode.postMessage({ type: 'verifyAgent', payload: { agentId } });
  }, []);

  const handleCancelTask = useCallback((taskId: string) => {
    vscode.postMessage({ type: 'cancelTask', payload: { taskId } });
  }, []);

  const handleCancelAllTasks = useCallback(() => {
    vscode.postMessage({ type: 'cancelAllTasks' });
  }, []);

  const handleOpenTask = useCallback((taskId: string) => {
    setSelectedTaskId(taskId);
    setActiveTab('tasks');
  }, []);

  const handleSetPromptAnalysisMode = useCallback((mode: PromptAnalysisMode) => {
    setPromptAnalysisMode(mode);
    vscode.postMessage({ type: 'setPromptAnalysisMode', payload: { mode } });
  }, []);

  const handleOpenMetaPromptFile = useCallback(() => {
    vscode.postMessage({ type: 'openMetaPromptFile' });
  }, []);

  const handleResetMetaPromptFile = useCallback(() => {
    vscode.postMessage({ type: 'resetMetaPromptFile' });
  }, []);

  const handleSaveOpenCodeGoApiKey = useCallback(() => {
    vscode.postMessage({
      type: 'setOpenCodeGoRuntimeConfig',
      payload: {
        ...(openCodeGoApiKeyInput.trim() !== '' && { apiKey: openCodeGoApiKeyInput.trim() }),
        binPath: openCodeGoBinPathInput.trim(),
        apiKeyEnvName: openCodeGoApiKeyEnvNameInput.trim(),
      },
    });
    setOpenCodeGoApiKeyInput('');
  }, [openCodeGoApiKeyEnvNameInput, openCodeGoApiKeyInput, openCodeGoBinPathInput]);

  const handleClearOpenCodeGoApiKey = useCallback(() => {
    vscode.postMessage({ type: 'setOpenCodeGoApiKey', payload: {} });
    setOpenCodeGoApiKeyInput('');
  }, []);

  const tabs: { id: Tab; label: string }[] = [
    { id: 'chat', label: 'Chat' },
    { id: 'tasks', label: `Tasks${tasks.length ? ` (${tasks.length})` : ''}` },
    { id: 'agents', label: `Agents${agents.length ? ` (${agents.length})` : ''}` },
    { id: 'mcp', label: `MCP${mcpServers.length ? ` (${mcpServers.length})` : ''}` },
  ];

  return (
    <div className="flex h-screen min-h-0 flex-col overflow-hidden bg-zinc-950 text-zinc-100 font-sans">
      <div className="flex shrink-0 items-center justify-between border-b border-zinc-800 px-3 py-1.5">
        <span className="text-xs font-semibold tracking-wide text-zinc-300">Fermata</span>
        <div className="relative flex items-center gap-2">
          <span className="hidden text-xs text-zinc-600 sm:inline">multi-agent orchestration</span>
          <button
            type="button"
            aria-label="Settings"
            onClick={() => setSettingsOpen((open) => !open)}
            className="rounded border border-zinc-800 bg-zinc-900/40 px-2 py-0.5 text-xs text-zinc-400 hover:text-zinc-100"
          >
            ...
          </button>
          {settingsOpen && (
            <SettingsMenu
              promptAnalysisMode={promptAnalysisMode}
              openCodeGoApiKeyConfigured={openCodeGoApiKeyConfigured}
              openCodeGoApiKeyInput={openCodeGoApiKeyInput}
              openCodeGoBinPathInput={openCodeGoBinPathInput}
              openCodeGoApiKeyEnvNameInput={openCodeGoApiKeyEnvNameInput}
              onApiKeyInputChange={setOpenCodeGoApiKeyInput}
              onBinPathInputChange={setOpenCodeGoBinPathInput}
              onApiKeyEnvNameInputChange={setOpenCodeGoApiKeyEnvNameInput}
              onSetPromptAnalysisMode={handleSetPromptAnalysisMode}
              onOpenMetaPromptFile={handleOpenMetaPromptFile}
              onResetMetaPromptFile={handleResetMetaPromptFile}
              onSaveOpenCodeGoApiKey={handleSaveOpenCodeGoApiKey}
              onClearOpenCodeGoApiKey={handleClearOpenCodeGoApiKey}
            />
          )}
        </div>
      </div>

      <div className="flex shrink-0 border-b border-zinc-800">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium transition-colors ${
              activeTab === tab.id
                ? 'border-b-2 border-indigo-500 text-indigo-400'
                : 'text-zinc-500 hover:text-zinc-300'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        {activeTab === 'chat' && (
          <div className="flex h-full min-h-0 flex-col overflow-hidden">
            <div className="h-1/3 min-h-[120px] shrink-0 border-b border-zinc-800">
              <RunTreePanel agents={agents} tasks={tasks} onCancelAllTasks={handleCancelAllTasks} />
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              <ChatPanel
                messages={messages}
                onSubmit={handleSubmit}
                isProcessing={hasWorkInFlight}
                canSubmit={canSubmitChat}
                placeholder={chatPlaceholder}
                onOpenTask={handleOpenTask}
              />
            </div>
          </div>
        )}
        {activeTab === 'tasks' && (
          <TasksPanel
            tasks={tasks}
            agents={agents}
            selectedTaskId={selectedTaskId}
            onCancelTask={handleCancelTask}
            onCancelAllTasks={handleCancelAllTasks}
          />
        )}
        {activeTab === 'agents' && (
          <div className="h-full min-h-0 overflow-auto">
            <AgentPanel
              agents={agents}
              catalog={agentCatalog}
              onAddAgent={handleAddAgent}
              onRemoveAgent={handleRemoveAgent}
              onSetRole={handleSetAgentRole}
              onSetMainLeader={handleSetMainLeader}
              onSetCategories={handleSetAgentCategories}
              onAutoAssignCategories={handleAutoAssignAgentCategories}
              onOpenMcp={handleOpenMcp}
              onVerifyAgent={handleVerifyAgent}
              openCodeGoApiKeyConfigured={openCodeGoApiKeyConfigured}
              verification={verification}
            />
          </div>
        )}
        {activeTab === 'mcp' && (
          <McpPanel
            agents={agents}
            servers={mcpServers}
            selectedAgentId={selectedMcpAgentId}
            onSelectAgent={setSelectedMcpAgentId}
            onUpsertServer={handleUpsertMcpServer}
            onRemoveServer={handleRemoveMcpServer}
            onSetAgentServers={handleSetAgentMcpServers}
          />
        )}
      </div>
    </div>
  );
}

function McpPanel({
  agents,
  servers,
  selectedAgentId,
  onSelectAgent,
  onUpsertServer,
  onRemoveServer,
  onSetAgentServers,
}: {
  agents: AgentPoolStatus[];
  servers: McpServerStatus[];
  selectedAgentId?: string;
  onSelectAgent: (agentId: string | undefined) => void;
  onUpsertServer: (server: {
    id: string;
    name: string;
    command: string;
    args: string[];
    env?: Record<string, string>;
  }) => void;
  onRemoveServer: (serverId: string) => void;
  onSetAgentServers: (agentId: string, serverIds: string[]) => void;
}) {
  const selectedAgent = agents.find((agent) => agent.metadata.id === selectedAgentId) ?? agents[0];
  const [id, setId] = useState('unity');
  const [name, setName] = useState('Unity MCP');
  const [command, setCommand] = useState('');
  const [args, setArgs] = useState('');
  const [env, setEnv] = useState('');

  const selectedServerIds = selectedAgent?.mcpServerIds ?? [];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-auto p-3">
      <div className="grid gap-3 lg:grid-cols-[minmax(220px,0.7fr)_minmax(320px,1.3fr)]">
        <section className="rounded-md border border-zinc-800 bg-zinc-900/40 p-3">
          <h2 className="text-xs font-semibold uppercase tracking-widest text-zinc-500">
            Agent MCP
          </h2>
          <select
            value={selectedAgent?.metadata.id ?? ''}
            onChange={(event) => onSelectAgent(event.currentTarget.value || undefined)}
            className="mt-2 w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-sm text-zinc-200 outline-none focus:border-indigo-500"
          >
            {agents.map((agent) => (
              <option key={agent.metadata.id} value={agent.metadata.id}>
                {agent.metadata.name}
              </option>
            ))}
          </select>

          <div className="mt-3 space-y-1">
            {servers.map((server) => {
              const checked = selectedServerIds.includes(server.id);
              return (
                <label
                  key={server.id}
                  className="flex items-center justify-between gap-2 rounded border border-zinc-800 bg-zinc-950/70 px-2 py-1.5 text-sm"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-zinc-200">{server.name}</span>
                    <span className="block truncate text-[11px] text-zinc-600">
                      {server.command}
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!selectedAgent}
                    onChange={(event) => {
                      if (!selectedAgent) return;
                      const nextIds = event.currentTarget.checked
                        ? [...selectedServerIds, server.id]
                        : selectedServerIds.filter((id) => id !== server.id);
                      onSetAgentServers(selectedAgent.metadata.id, nextIds);
                    }}
                    className="h-4 w-4 accent-indigo-500"
                  />
                </label>
              );
            })}
            {servers.length === 0 && (
              <p className="text-xs text-zinc-600">No MCP servers configured.</p>
            )}
          </div>
        </section>

        <section className="rounded-md border border-zinc-800 bg-zinc-900/40 p-3">
          <h2 className="text-xs font-semibold uppercase tracking-widest text-zinc-500">Servers</h2>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <input
              value={id}
              onChange={(event) => setId(event.currentTarget.value)}
              placeholder="id, e.g. unity"
              className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-sm outline-none focus:border-indigo-500"
            />
            <input
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
              placeholder="name"
              className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-sm outline-none focus:border-indigo-500"
            />
            <input
              value={command}
              onChange={(event) => setCommand(event.currentTarget.value)}
              placeholder="command or full server path"
              className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-sm outline-none focus:border-indigo-500 sm:col-span-2"
            />
            <input
              value={args}
              onChange={(event) => setArgs(event.currentTarget.value)}
              placeholder="args, space separated"
              className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-sm outline-none focus:border-indigo-500 sm:col-span-2"
            />
            <textarea
              value={env}
              onChange={(event) => setEnv(event.currentTarget.value)}
              placeholder="ENV=value, one per line"
              rows={3}
              className="resize-none rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-sm outline-none focus:border-indigo-500 sm:col-span-2"
            />
          </div>
          <button
            type="button"
            onClick={() =>
              onUpsertServer({ id, name, command, args: splitArgs(args), ...envObject(env) })
            }
            className="mt-2 rounded border border-emerald-700/50 px-2 py-1 text-xs font-medium text-emerald-300 hover:border-emerald-500"
          >
            Save MCP Server
          </button>

          <div className="mt-3 space-y-2">
            {servers.map((server) => (
              <div
                key={server.id}
                className="rounded border border-zinc-800 bg-zinc-950/70 px-2.5 py-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-zinc-100">{server.name}</div>
                    <div className="truncate text-xs text-zinc-600">
                      {server.id} - {server.command} {server.args.join(' ')}
                    </div>
                    {server.envKeys.length > 0 && (
                      <div className="truncate text-[11px] text-zinc-600">
                        env: {server.envKeys.join(', ')}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemoveServer(server.id)}
                    className="rounded border border-zinc-700 px-1.5 py-0.5 text-[11px] text-zinc-400 hover:border-red-500/60 hover:text-red-300"
                  >
                    x
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function replaceAt<T>(items: readonly T[], index: number, value: T): T[] {
  return items.map((item, currentIndex) => (currentIndex === index ? value : item));
}

function SettingsMenu({
  promptAnalysisMode,
  openCodeGoApiKeyConfigured,
  openCodeGoApiKeyInput,
  openCodeGoBinPathInput,
  openCodeGoApiKeyEnvNameInput,
  onApiKeyInputChange,
  onBinPathInputChange,
  onApiKeyEnvNameInputChange,
  onSetPromptAnalysisMode,
  onOpenMetaPromptFile,
  onResetMetaPromptFile,
  onSaveOpenCodeGoApiKey,
  onClearOpenCodeGoApiKey,
}: {
  promptAnalysisMode: PromptAnalysisMode;
  openCodeGoApiKeyConfigured: boolean;
  openCodeGoApiKeyInput: string;
  openCodeGoBinPathInput: string;
  openCodeGoApiKeyEnvNameInput: string;
  onApiKeyInputChange: (value: string) => void;
  onBinPathInputChange: (value: string) => void;
  onApiKeyEnvNameInputChange: (value: string) => void;
  onSetPromptAnalysisMode: (mode: PromptAnalysisMode) => void;
  onOpenMetaPromptFile: () => void;
  onResetMetaPromptFile: () => void;
  onSaveOpenCodeGoApiKey: () => void;
  onClearOpenCodeGoApiKey: () => void;
}) {
  return (
    <div className="absolute right-0 top-7 z-20 w-80 rounded border border-zinc-800 bg-zinc-950 p-3 shadow-xl">
      <div className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
        Settings
      </div>

      <div className="space-y-2">
        <div>
          <div className="mb-1 text-[10px] uppercase tracking-wide text-zinc-500">
            Prompt analysis
          </div>
          <div className="grid grid-cols-2 overflow-hidden rounded border border-zinc-800 bg-zinc-900/40 text-[10px]">
            <button
              type="button"
              onClick={() => onSetPromptAnalysisMode('heuristic')}
              className={`px-2 py-1 ${promptAnalysisMode === 'heuristic' ? 'bg-indigo-950/35 text-indigo-300' : 'text-zinc-500 hover:text-zinc-300'}`}
            >
              heuristic
            </button>
            <button
              type="button"
              onClick={() => onSetPromptAnalysisMode('meta-prompt')}
              className={`px-2 py-1 ${promptAnalysisMode === 'meta-prompt' ? 'bg-indigo-950/35 text-indigo-300' : 'text-zinc-500 hover:text-zinc-300'}`}
            >
              meta-prompt
            </button>
          </div>
          <div className="mt-1 grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={onOpenMetaPromptFile}
              className="rounded border border-zinc-800 px-2 py-1 text-left text-xs text-zinc-300 hover:border-indigo-500/60 hover:text-indigo-200"
            >
              Edit file
            </button>
            <button
              type="button"
              onClick={onResetMetaPromptFile}
              className="rounded border border-zinc-800 px-2 py-1 text-left text-xs text-zinc-300 hover:border-amber-500/60 hover:text-amber-200"
            >
              Revert
            </button>
          </div>
        </div>

        <div className="border-t border-zinc-800 pt-2">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="text-[10px] uppercase tracking-wide text-zinc-500">
              OpenCode GO API key
            </span>
            <span
              className={`text-[10px] ${openCodeGoApiKeyConfigured ? 'text-emerald-400' : 'text-zinc-600'}`}
            >
              {openCodeGoApiKeyConfigured ? 'saved' : 'not set'}
            </span>
          </div>
          <div className="flex gap-1">
            <input
              type="password"
              value={openCodeGoApiKeyInput}
              onChange={(event) => onApiKeyInputChange(event.currentTarget.value)}
              placeholder={
                openCodeGoApiKeyConfigured ? 'Enter a new key to replace' : 'OpenCode GO API key'
              }
              className="min-w-0 flex-1 rounded border border-zinc-800 bg-zinc-900/80 px-2 py-1 text-xs text-zinc-100 placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={onSaveOpenCodeGoApiKey}
              className="rounded border border-emerald-500/40 px-2 py-1 text-[10px] text-emerald-300 hover:border-emerald-400/70"
            >
              Save
            </button>
            <button
              type="button"
              onClick={onClearOpenCodeGoApiKey}
              disabled={!openCodeGoApiKeyConfigured}
              className="rounded border border-red-500/40 px-2 py-1 text-[10px] text-red-300 disabled:opacity-30"
            >
              Clear
            </button>
          </div>
          <input
            type="text"
            value={openCodeGoBinPathInput}
            onChange={(event) => onBinPathInputChange(event.currentTarget.value)}
            placeholder="opencode binary path, optional"
            className="mt-1 w-full rounded border border-zinc-800 bg-zinc-900/80 px-2 py-1 text-xs text-zinc-100 placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
          />
          <input
            type="text"
            value={openCodeGoApiKeyEnvNameInput}
            onChange={(event) => onApiKeyEnvNameInputChange(event.currentTarget.value)}
            placeholder="API key env var"
            className="mt-1 w-full rounded border border-zinc-800 bg-zinc-900/80 px-2 py-1 text-xs text-zinc-100 placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
          />
        </div>
      </div>
    </div>
  );
}

function buildConversationContext(messages: ChatMessage[]): string | undefined {
  const conversational = messages
    .filter((message) => message.role === 'user' || message.role === 'assistant')
    .slice(-12);
  if (conversational.length === 0) return undefined;

  return [
    'Previous chat context. Use this to answer follow-up messages and resolve references like "that", "the previous one", or "same as before".',
    ...conversational.map((message) => {
      const role =
        message.role === 'user'
          ? 'User'
          : `Assistant${message.agentId ? ` (${message.agentId})` : ''}`;
      return `${role}: ${message.content.trim()}`;
    }),
  ].join('\n');
}

function formatTaskHeader(task: Task, currentAgentName: string | undefined, step: string): string {
  return `${currentAgentName ?? 'selecting agent...'} - ${step} - ${task.category} - ${task.estimatedComplexity}/100`;
}

function taskStep(task: Task): string {
  const status = task.status;
  if (status === 'completed') return 'done';
  if (status === 'failed' || status === 'blocked') return 'needs attention';
  if (status === 'cancelled') return 'cancelled';
  return task.assignedAgentId ? 'running' : 'routing';
}

function shorten(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : `${value.slice(0, maxLength - 1)}...`;
}

function RunTreePanel({
  agents,
  tasks,
  onCancelAllTasks,
}: {
  agents: AgentPoolStatus[];
  tasks: Task[];
  onCancelAllTasks: () => void;
}) {
  const [activeSubTab, setActiveSubTab] = useState<'current' | 'finished'>('current');
  const activeTasks = tasks.filter(
    (task) => task.status === 'running' || task.status === 'queued' || task.status === 'pending',
  );
  const attentionTasks = tasks.filter(
    (task) => task.status === 'blocked' || task.status === 'failed',
  );
  const finishedTasks = tasks
    .filter((t) => t.status === 'completed' || t.status === 'failed' || t.status === 'cancelled')
    .sort((a, b) => (b.completedAt ?? b.createdAt) - (a.completedAt ?? a.createdAt));
  const hierarchy = buildAgentHierarchy(agents, tasks);

  return (
    <aside className="flex h-full min-h-0 flex-col overflow-hidden bg-zinc-950/70">
      <div className="flex shrink-0 items-center justify-between border-b border-zinc-800 px-2 pt-1.5">
        <div className="flex items-center gap-0">
          <button
            type="button"
            onClick={() => setActiveSubTab('current')}
            className={`px-2.5 pb-1.5 text-[11px] font-medium transition-colors ${
              activeSubTab === 'current'
                ? 'border-b-2 border-indigo-500 text-indigo-400'
                : 'text-zinc-500 hover:text-zinc-300'
            }`}
          >
            Current{activeTasks.length > 0 ? ` (${activeTasks.length})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('finished')}
            className={`px-2.5 pb-1.5 text-[11px] font-medium transition-colors ${
              activeSubTab === 'finished'
                ? 'border-b-2 border-indigo-500 text-indigo-400'
                : 'text-zinc-500 hover:text-zinc-300'
            }`}
          >
            Finished{finishedTasks.length > 0 ? ` (${finishedTasks.length})` : ''}
          </button>
        </div>
        <div className="flex items-center gap-1 pb-1.5 pr-1">
          {attentionTasks.length > 0 && (
            <span className="rounded border border-amber-500/40 bg-amber-950/30 px-1.5 py-0.5 text-[10px] text-amber-300">
              decision
            </span>
          )}
          {activeTasks.length > 0 && (
            <button
              type="button"
              onClick={onCancelAllTasks}
              className="rounded border border-red-500/40 bg-red-950/30 px-1.5 py-0.5 text-[10px] text-red-300 hover:border-red-400"
            >
              Stop all
            </button>
          )}
        </div>
      </div>

      {activeSubTab === 'current' && (
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          <div className="mb-1 text-[10px] uppercase tracking-wider text-zinc-600">Models</div>
          <div className="grid grid-cols-1 gap-1 md:grid-cols-2 xl:grid-cols-3">
            {hierarchy.map((group) => (
              <AgentHierarchyCard key={group.leader.metadata.id} group={group} />
            ))}
          </div>
        </div>
      )}

      {activeSubTab === 'finished' && (
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {finishedTasks.length === 0 ? (
            <div className="text-[11px] text-zinc-600">No finished tasks yet.</div>
          ) : (
            <div className="space-y-1">
              {finishedTasks.map((task) => (
                <FinishedTaskRow key={task.id} task={task} agents={agents} />
              ))}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}

// ── Combined Tasks panel (active flow + finished list) ────────────────────────

function TasksPanel({
  tasks,
  agents,
  selectedTaskId,
  onCancelTask,
  onCancelAllTasks,
}: {
  tasks: Task[];
  agents: AgentPoolStatus[];
  selectedTaskId: string | undefined;
  onCancelTask: (taskId: string) => void;
  onCancelAllTasks: () => void;
}) {
  const activeTasks = tasks.filter(isActiveTask);
  const finishedTasks = tasks
    .filter((t) => t.status === 'completed' || t.status === 'failed' || t.status === 'cancelled')
    .sort((a, b) => (b.completedAt ?? b.createdAt) - (a.completedAt ?? a.createdAt));

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {activeTasks.length > 0 && (
        <div className="min-h-0 flex-1 overflow-auto">
          <ActiveTaskDiagram
            tasks={tasks}
            agents={agents}
            selectedTaskId={selectedTaskId}
            onCancelTask={onCancelTask}
            onCancelAllTasks={onCancelAllTasks}
          />
        </div>
      )}
      {finishedTasks.length > 0 && (
        <div
          className={`shrink-0 border-t border-zinc-800 ${activeTasks.length > 0 ? 'max-h-[40%]' : 'flex-1'} overflow-auto`}
        >
          <FinishedTaskList tasks={finishedTasks} agents={agents} />
        </div>
      )}
      {activeTasks.length === 0 &&
        selectedTaskId !== undefined &&
        tasks.some((task) => task.id === selectedTaskId) && (
          <div className="min-h-0 flex-1 overflow-auto">
            <ActiveTaskDiagram
              tasks={tasks}
              agents={agents}
              selectedTaskId={selectedTaskId}
              onCancelTask={onCancelTask}
              onCancelAllTasks={onCancelAllTasks}
            />
          </div>
        )}
      {activeTasks.length === 0 && selectedTaskId === undefined && finishedTasks.length === 0 && (
        <div className="h-full bg-zinc-950" />
      )}
    </div>
  );
}

function FinishedTaskList({ tasks, agents }: { tasks: Task[]; agents: AgentPoolStatus[] }) {
  return (
    <div className="bg-zinc-950 p-3">
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-widest text-zinc-500">
        Finished
      </h2>
      <div className="space-y-1">
        {tasks.map((task) => (
          <FinishedTaskRow key={task.id} task={task} agents={agents} />
        ))}
      </div>
    </div>
  );
}

function FinishedTaskRow({ task, agents }: { task: Task; agents: AgentPoolStatus[] }) {
  const [expanded, setExpanded] = useState(false);
  const agentName = task.assignedAgentId
    ? (agents.find((a) => a.metadata.id === task.assignedAgentId)?.metadata.name ??
      task.assignedAgentId)
    : undefined;
  const attempts = routeAttemptsFor(task);
  const chainLabel =
    attempts.length > 0
      ? attempts
          .map(
            (a) =>
              `${a.status === 'completed' ? '✓' : a.status === 'failed' ? '✗' : '▶'}${a.agentName}`,
          )
          .join(' → ')
      : agentName;

  const statusColor =
    task.status === 'completed'
      ? 'text-emerald-400'
      : task.status === 'failed'
        ? 'text-red-400'
        : 'text-zinc-500';

  return (
    <div className="rounded border border-zinc-800 bg-zinc-900/40">
      <button
        type="button"
        className="flex w-full items-start gap-2 px-2 py-1 text-left"
        onClick={() => setExpanded((prev) => !prev)}
      >
        <span className={`shrink-0 text-[10px] font-semibold uppercase ${statusColor}`}>
          {task.status === 'completed' ? '✓' : task.status === 'failed' ? '✗' : '—'}
        </span>
        <span className="min-w-0 flex-1 truncate text-xs text-zinc-300">{task.title}</span>
        {chainLabel && (
          <span className="shrink-0 max-w-[40%] truncate text-[10px] text-zinc-500">
            {chainLabel}
          </span>
        )}
        <span className="shrink-0 text-[10px] text-zinc-600">{expanded ? '▲' : '▼'}</span>
      </button>
      {expanded && (
        <div className="border-t border-zinc-800/60 px-2 py-1.5 text-[11px] text-zinc-400 space-y-0.5">
          <div>
            Category: <span className="text-zinc-300">{task.category}</span> · Complexity:{' '}
            <span className="text-zinc-300">{task.estimatedComplexity}/100</span>
          </div>
          {task.error && (
            <div className="text-red-400 whitespace-pre-wrap break-words">
              {shorten(task.error, 400)}
            </div>
          )}
          {task.result && task.status === 'completed' && (
            <div className="text-emerald-300 whitespace-pre-wrap break-words">
              {shorten(String(task.result), 400)}
            </div>
          )}
          {attempts.length > 1 && (
            <div className="mt-1 space-y-0.5">
              {attempts.map((a) => (
                <div key={`${a.agentId}_${String(a.at)}`} className="flex gap-1">
                  <span
                    className={
                      a.status === 'completed'
                        ? 'text-emerald-400'
                        : a.status === 'failed'
                          ? 'text-red-400'
                          : 'text-zinc-500'
                    }
                  >
                    {a.status === 'completed' ? '✓' : a.status === 'failed' ? '✗' : '▶'}
                  </span>
                  <span>{a.agentName}</span>
                  <span className="text-zinc-600">({a.role})</span>
                  {a.error && <span className="text-red-400">{shorten(a.error, 120)}</span>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Active task flow diagram ───────────────────────────────────────────────────

function ActiveTaskDiagram({
  tasks,
  agents,
  selectedTaskId,
  onCancelTask,
  onCancelAllTasks,
}: {
  tasks: Task[];
  agents: AgentPoolStatus[];
  selectedTaskId: string | undefined;
  onCancelTask: (taskId: string) => void;
  onCancelAllTasks: () => void;
}) {
  const activeTasks = tasks.filter(isActiveTask);
  const activeGraphIds = new Set(activeTasks.map((task) => task.graphId));
  const selectedTask = selectedTaskId
    ? tasks.find((task) => task.id === selectedTaskId)
    : undefined;
  if (selectedTask) activeGraphIds.add(selectedTask.graphId);
  const graphGroups = Array.from(activeGraphIds).map((graphId) =>
    tasks.filter((task) => task.graphId === graphId),
  );

  if (graphGroups.length === 0) {
    return <div className="h-full bg-zinc-950" />;
  }

  return (
    <div className="h-full min-h-0 overflow-auto bg-zinc-950 p-3">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-widest text-zinc-500">
            Active Task Flow
          </h2>
          <p className="mt-1 text-[11px] text-zinc-600">Routing path for running prompts only</p>
        </div>
        <button
          type="button"
          onClick={onCancelAllTasks}
          className="rounded border border-red-500/40 bg-red-950/30 px-2 py-1 text-[11px] text-red-300 hover:border-red-400"
        >
          Stop all
        </button>
      </div>

      <div className="space-y-5">
        {graphGroups.map((graphTasks) => (
          <TaskFlowGraph
            key={graphTasks[0]?.graphId}
            tasks={graphTasks}
            agents={agents}
            selectedTaskId={selectedTaskId}
            onCancelTask={onCancelTask}
          />
        ))}
      </div>
    </div>
  );
}

function TaskFlowGraph({
  tasks,
  agents,
  selectedTaskId,
  onCancelTask,
}: {
  tasks: Task[];
  agents: AgentPoolStatus[];
  selectedTaskId: string | undefined;
  onCancelTask: (taskId: string) => void;
}) {
  const roots = tasks.filter(
    (task) => task.dependencies.length === 0 && task.parentId === undefined,
  );
  const graphRoots =
    roots.length > 0 ? roots : [tasks[0]].filter((task): task is Task => task !== undefined);

  return (
    <div className="min-w-max rounded border border-zinc-800 bg-zinc-950/70 p-3">
      <div className="flex flex-wrap gap-3">
        {graphRoots.map((root) => (
          <PromptFlow
            key={root.id}
            task={root}
            tasks={tasks}
            agents={agents}
            selectedTaskId={selectedTaskId}
            onCancelTask={onCancelTask}
          />
        ))}
      </div>
    </div>
  );
}

function PromptFlow({
  task,
  tasks,
  agents,
  selectedTaskId,
  onCancelTask,
}: {
  task: Task;
  tasks: Task[];
  agents: AgentPoolStatus[];
  selectedTaskId: string | undefined;
  onCancelTask: (taskId: string) => void;
}) {
  const children = tasks.filter(
    (item) => item.parentId === task.id || item.dependencies.includes(task.id),
  );
  const attempts = routeAttemptsFor(task);

  return (
    <div className="flex flex-col items-center">
      <TaskDiagramNode
        task={task}
        selected={task.id === selectedTaskId}
        onCancelTask={onCancelTask}
      />
      <CompactConnector />
      <FlowStepNode
        tone="muted"
        title="Analyze prompt"
        details={[
          `${task.category} - complexity ${task.estimatedComplexity}/100`,
          task.requiredCapabilities?.length
            ? `needs ${task.requiredCapabilities.join(', ')}`
            : 'no special capability required',
        ]}
      />
      <CompactConnector />
      <FlowStepNode
        tone={attempts.length > 0 ? 'info' : 'muted'}
        title="Route"
        details={[
          attempts.length > 0 ? 'agent selected from pool' : 'waiting for an available leader',
          typeof task.metadata?.['routeReason'] === 'string'
            ? shorten(task.metadata['routeReason'], 110)
            : 'leader/category/capability/availability/cost',
        ]}
      />
      {attempts.map((attempt) => (
        <div
          key={`${task.id}_${attempt.agentId}_${String(attempt.at)}`}
          className="flex flex-col items-center"
        >
          <CompactConnector />
          <AgentAttemptNode attempt={attempt} agents={agents} tasks={tasks} />
        </div>
      ))}
      {(task.status === 'completed' ||
        task.status === 'failed' ||
        task.status === 'blocked' ||
        task.status === 'cancelled') && (
        <>
          <CompactConnector />
          <FlowStepNode
            tone={
              task.status === 'completed'
                ? 'success'
                : task.status === 'cancelled'
                  ? 'muted'
                  : 'warn'
            }
            title={
              task.status === 'completed'
                ? 'Done'
                : task.status === 'cancelled'
                  ? 'Stopped'
                  : 'Needs attention'
            }
            details={[
              task.result
                ? shorten(task.result, 120)
                : task.error
                  ? shorten(task.error, 120)
                  : task.status,
            ]}
          />
        </>
      )}
      {children.length > 0 && (
        <>
          <CompactConnector />
          <BranchConnector childCount={children.length}>
            {children.map((child, index) => (
              <div key={child.id} className="relative flex flex-col items-center pt-3">
                <ChildElbow index={index} count={children.length} />
                <PromptFlow
                  task={child}
                  tasks={tasks}
                  agents={agents}
                  selectedTaskId={selectedTaskId}
                  onCancelTask={onCancelTask}
                />
              </div>
            ))}
          </BranchConnector>
        </>
      )}
    </div>
  );
}

function TaskDiagramNode({
  task,
  selected,
  onCancelTask,
}: {
  task: Task;
  selected: boolean;
  onCancelTask: (taskId: string) => void;
}) {
  return (
    <div className={`w-72 rounded border px-2.5 py-1.5 ${taskNodeClass(task, selected)}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-xs font-semibold text-zinc-100">{task.title}</div>
          <div className="text-[9px] uppercase tracking-wide text-zinc-500">Prompt initial</div>
        </div>
        <span className="shrink-0 text-[10px] text-zinc-500">{task.estimatedComplexity}/100</span>
      </div>
      <div className="mt-1 line-clamp-2 text-[10px] text-zinc-400">{task.description}</div>
      <div className="mt-1 flex items-center justify-between gap-2">
        <span className="truncate text-[10px] text-zinc-500">
          {task.status} - {task.category}
        </span>
        {isActiveTask(task) && (
          <button
            type="button"
            onClick={() => onCancelTask(task.id)}
            className="rounded border border-red-500/40 px-1.5 py-0.5 text-[10px] text-red-300 hover:border-red-400"
          >
            Stop
          </button>
        )}
      </div>
    </div>
  );
}

interface RouteAttemptView {
  readonly agentId: string;
  readonly agentName: string;
  readonly role: 'leader' | 'worker';
  readonly status: 'selected' | 'failed' | 'completed';
  readonly reason: string;
  readonly error?: string;
  readonly at: number;
}

function FlowStepNode({
  title,
  details,
  tone,
}: {
  title: string;
  details: string[];
  tone: 'muted' | 'info' | 'success' | 'warn';
}) {
  return (
    <div className={`w-72 rounded border px-2.5 py-1.5 ${flowNodeClass(tone)}`}>
      <div className="truncate text-[11px] font-semibold text-zinc-100">{title}</div>
      {details.filter(Boolean).map((detail) => (
        <div key={detail} className="mt-0.5 truncate text-[10px] text-zinc-500">
          {detail}
        </div>
      ))}
    </div>
  );
}

function AgentAttemptNode({
  attempt,
  agents,
  tasks,
}: {
  attempt: RouteAttemptView;
  agents: AgentPoolStatus[];
  tasks: Task[];
}) {
  const agent = agents.find((item) => item.metadata.id === attempt.agentId);
  const state = agentStatusLabel(agent, tasks);
  const title = `${attempt.agentName} - ${state}`;
  const tone =
    attempt.status === 'completed' ? 'success' : attempt.status === 'failed' ? 'warn' : 'info';

  return (
    <FlowStepNode
      title={title}
      tone={tone}
      details={[
        `${attempt.role} - ${attempt.status}`,
        shorten(attempt.reason, 112),
        attempt.error ? `error: ${shorten(attempt.error, 100)}` : '',
      ]}
    />
  );
}

function CompactConnector() {
  return (
    <div className="flex h-3 w-8 items-center justify-center">
      <div className="h-full w-px bg-zinc-700" />
    </div>
  );
}

function BranchConnector({ childCount, children }: { childCount: number; children: ReactNode }) {
  return (
    <div className="relative flex items-start justify-center gap-6 px-3">
      {childCount > 1 && <div className="absolute left-3 right-3 top-0 h-px bg-zinc-700" />}
      {children}
    </div>
  );
}

function ChildElbow({ index, count }: { index: number; count: number }) {
  if (count === 1) {
    return <div className="absolute left-1/2 top-0 h-4 w-px bg-zinc-700" />;
  }

  const sideClass =
    index === 0 ? 'left-1/2 right-0' : index === count - 1 ? 'left-0 right-1/2' : 'left-0 right-0';

  return (
    <>
      <div className={`absolute top-0 h-px bg-zinc-700 ${sideClass}`} />
      <div className="absolute left-1/2 top-0 h-4 w-px bg-zinc-700" />
      <div className="absolute left-1/2 top-3 h-2 w-2 rounded-bl border-b border-l border-zinc-700" />
    </>
  );
}

function isActiveTask(task: Task): boolean {
  return task.status === 'running' || task.status === 'queued' || task.status === 'pending';
}

function taskNodeClass(task: Task, selected = false): string {
  if (selected) return 'border-indigo-500/60 bg-indigo-950/35';
  if (task.status === 'failed' || task.status === 'blocked')
    return 'border-amber-500/50 bg-amber-950/25';
  if (task.status === 'running') return 'border-indigo-500/50 bg-indigo-950/25';
  if (task.status === 'queued' || task.status === 'pending')
    return 'border-zinc-700 bg-zinc-900/50';
  return 'border-emerald-800/50 bg-emerald-950/20';
}

function flowNodeClass(tone: 'muted' | 'info' | 'success' | 'warn'): string {
  if (tone === 'info') return 'border-indigo-500/40 bg-indigo-950/25';
  if (tone === 'success') return 'border-emerald-800/50 bg-emerald-950/20';
  if (tone === 'warn') return 'border-amber-500/50 bg-amber-950/25';
  return 'border-zinc-800 bg-zinc-900/40';
}

function routeAttemptsFor(task: Task): RouteAttemptView[] {
  const value = task.metadata?.['routeAttempts'];
  if (!Array.isArray(value)) return [];

  return value.filter(isRouteAttemptView);
}

function isRouteAttemptView(value: unknown): value is RouteAttemptView {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record['agentId'] === 'string' &&
    typeof record['agentName'] === 'string' &&
    (record['role'] === 'leader' || record['role'] === 'worker') &&
    (record['status'] === 'selected' ||
      record['status'] === 'failed' ||
      record['status'] === 'completed') &&
    typeof record['reason'] === 'string' &&
    typeof record['at'] === 'number'
  );
}

function agentStatusLabel(agent: AgentPoolStatus | undefined, tasks: Task[]): string {
  if (!agent) return 'unknown';
  if (currentTaskFor(agent, tasks)) return 'busy';
  if (agent.enabled && agent.available) return 'ready';
  if (agent.enabled) return 'busy';
  return 'disabled';
}

interface AgentHierarchyGroup {
  leader: AgentPoolStatus;
  leaderTask: Task | undefined;
  workers: Array<{ agent: AgentPoolStatus; task: Task | undefined }>;
}

function buildAgentHierarchy(agents: AgentPoolStatus[], tasks: Task[]): AgentHierarchyGroup[] {
  const leaders = agents.filter((agent) => agent.role === 'leader');
  const workers = agents.filter((agent) => agent.role === 'worker');
  const assignedWorkers = new Set<string>();

  const groups = leaders.map((leader) => {
    const leaderCategories = leader.categories;
    const groupWorkers = workers
      .filter(
        (worker) =>
          leaderCategories.length > 0 &&
          worker.categories.some((category) => leaderCategories.includes(category)),
      )
      .map((worker) => {
        assignedWorkers.add(worker.metadata.id);
        return { agent: worker, task: currentTaskFor(worker, tasks) };
      });

    return {
      leader,
      leaderTask: currentTaskFor(leader, tasks),
      workers: groupWorkers,
    };
  });

  const orphanWorkers = workers.filter((worker) => !assignedWorkers.has(worker.metadata.id));
  if (orphanWorkers.length > 0) {
    groups.push({
      leader: {
        metadata: {
          id: 'unassigned-workers',
          name: 'Workers without leader',
          provider: 'fermata',
          tier: 'local',
          capabilities: [],
          tokenCostPer1k: 0,
          complexityRange: [1, 100],
          contextWindow: 0,
          supportsStreaming: false,
        },
        enabled: true,
        available: true,
        role: 'leader',
        isMainLeader: false,
        categories: [],
        mcpServerIds: [],
      },
      leaderTask: undefined,
      workers: orphanWorkers.map((agent) => ({ agent, task: currentTaskFor(agent, tasks) })),
    });
  }

  return groups;
}

function splitArgs(value: string): string[] {
  return value
    .split(/\s+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function cleanBinPath(value: string): string {
  const trimmed = value.trim();
  return /^sk-[A-Za-z0-9_-]{20,}$/.test(trimmed) || /^[A-Z_][A-Z0-9_]*$/.test(trimmed) ? '' : value;
}

function envObject(value: string): { env?: Record<string, string> } {
  const env: Record<string, string> = {};
  for (const line of value.split(/\r?\n/)) {
    const separator = line.indexOf('=');
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim();
    const val = line.slice(separator + 1).trim();
    if (key) env[key] = val;
  }
  return Object.keys(env).length > 0 ? { env } : {};
}

function currentTaskFor(agent: AgentPoolStatus, tasks: Task[]): Task | undefined {
  return tasks.find(
    (task) => task.status === 'running' && task.assignedAgentId === agent.metadata.id,
  );
}

function AgentHierarchyCard({ group }: { group: AgentHierarchyGroup }) {
  const leaderWorking = group.leaderTask !== undefined;
  return (
    <div
      className={`rounded border px-2 py-1 ${leaderWorking ? 'border-indigo-500/40 bg-indigo-950/30' : 'border-zinc-800 bg-zinc-900/40'}`}
    >
      <AgentRow
        agent={group.leader}
        task={group.leaderTask}
        marker={group.leader.isMainLeader ? 'M' : 'L'}
      />
      {group.workers.length > 0 && (
        <div className="mt-1 space-y-1 border-l border-zinc-800 pl-2">
          {group.workers.map(({ agent, task }) => (
            <AgentRow key={agent.metadata.id} agent={agent} task={task} marker="W" nested />
          ))}
        </div>
      )}
    </div>
  );
}

function AgentRow({
  agent,
  task,
  marker,
  nested = false,
}: {
  agent: AgentPoolStatus;
  task: Task | undefined;
  marker: 'M' | 'L' | 'W';
  nested?: boolean;
}) {
  return (
    <div className={nested ? 'opacity-90' : ''}>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-xs text-zinc-200">
          {marker} {agent.metadata.name}
        </span>
        <span className={`shrink-0 text-[10px] ${task ? 'text-indigo-300' : 'text-zinc-500'}`}>
          {task
            ? 'working'
            : agent.available
              ? 'ready'
              : agent.enabled
                ? 'unavailable'
                : 'disabled'}
        </span>
      </div>
      {task && <div className="mt-0.5 truncate text-[10px] text-zinc-500">{task.title}</div>}
    </div>
  );
}
