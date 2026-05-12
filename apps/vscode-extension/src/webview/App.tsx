import { useState, useEffect, useCallback } from 'react';
import type { AgentMetadata, Task } from '@fermata/core';
import { AgentPanel } from '@fermata/ui';
import { TaskGraph } from '@fermata/ui';
import { ChatPanel } from '@fermata/ui';
import type { ChatMessage } from '@fermata/ui';

/** VSCode API acquired once — must not be called again after first acquisition */
declare function acquireVsCodeApi(): {
  postMessage(msg: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
};

const vscode = acquireVsCodeApi();

type Tab = 'chat' | 'tasks' | 'agents';

export function App() {
  const [activeTab, setActiveTab] = useState<Tab>('chat');
  const [agents, setAgents] = useState<AgentMetadata[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'system',
      content: 'Fermata is ready. Describe what you want to build.',
      timestamp: Date.now(),
    },
  ]);
  const [processing, setProcessing] = useState(false);

  useEffect(() => {
    vscode.postMessage({ type: 'ready' });

    function handleMessage(event: MessageEvent<{ type: string; payload: unknown }>) {
      const { type, payload } = event.data;

      switch (type) {
        case 'agents:list':
          setAgents(payload as AgentMetadata[]);
          break;

        case 'graph:submitted':
          setProcessing(true);
          addSystemMessage('Task graph created — agents are working...');
          break;

        case 'task:started': {
          const { task } = payload as { task: Task };
          setTasks((prev) => {
            const idx = prev.findIndex((t) => t.id === task.id);
            return idx !== -1 ? prev.with(idx, task) : [...prev, task];
          });
          break;
        }

        case 'task:completed': {
          const { task } = payload as { task: Task };
          setTasks((prev) => {
            const idx = prev.findIndex((t) => t.id === task.id);
            return idx !== -1 ? prev.with(idx, task) : prev;
          });
          break;
        }

        case 'task:failed': {
          const { task } = payload as { task: Task };
          setTasks((prev) => {
            const idx = prev.findIndex((t) => t.id === task.id);
            return idx !== -1 ? prev.with(idx, task) : prev;
          });
          setProcessing(false);
          break;
        }

        case 'task:progress': {
          const { taskId, agentId, delta } = payload as { taskId: string; agentId: string; delta: string };
          // Stream agent output into chat
          setMessages((prev) => {
            const last = prev[prev.length - 1];
            if (last?.role === 'assistant' && last.agentId === agentId && !last.content.endsWith('\n')) {
              return prev.with(prev.length - 1, { ...last, content: last.content + delta });
            }
            return [
              ...prev,
              {
                id: `stream_${taskId}_${Date.now()}`,
                role: 'assistant',
                content: delta,
                timestamp: Date.now(),
                agentId,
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
      }
    }

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  function addSystemMessage(content: string) {
    setMessages((prev) => [
      ...prev,
      { id: `sys_${Date.now()}`, role: 'system', content, timestamp: Date.now() },
    ]);
  }

  const handleSubmit = useCallback((request: string) => {
    setMessages((prev) => [
      ...prev,
      { id: `user_${Date.now()}`, role: 'user', content: request, timestamp: Date.now() },
    ]);
    setProcessing(true);
    vscode.postMessage({ type: 'executeRequest', payload: { userRequest: request } });
  }, []);

  const tabs: { id: Tab; label: string }[] = [
    { id: 'chat', label: 'Chat' },
    { id: 'tasks', label: `Tasks${tasks.length ? ` (${tasks.length})` : ''}` },
    { id: 'agents', label: `Agents${agents.length ? ` (${agents.length})` : ''}` },
  ];

  return (
    <div className="flex flex-col h-screen bg-zinc-950 text-zinc-100 font-sans">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-2 border-b border-zinc-800 shrink-0">
        <span className="text-sm font-semibold tracking-wide text-zinc-300">Fermata</span>
        <span className="text-xs text-zinc-600">multi-agent orchestration</span>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-zinc-800 shrink-0">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`
              px-4 py-2 text-xs font-medium transition-colors
              ${activeTab === tab.id
                ? 'border-b-2 border-indigo-500 text-indigo-400'
                : 'text-zinc-500 hover:text-zinc-300'
              }
            `}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 min-h-0">
        {activeTab === 'chat' && (
          <ChatPanel
            messages={messages}
            onSubmit={handleSubmit}
            isProcessing={processing}
          />
        )}
        {activeTab === 'tasks' && (
          <div className="h-full overflow-auto">
            <TaskGraph tasks={tasks} />
          </div>
        )}
        {activeTab === 'agents' && (
          <div className="h-full overflow-auto">
            <AgentPanel agents={agents} />
          </div>
        )}
      </div>
    </div>
  );
}
