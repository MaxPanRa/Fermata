import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useMemo, useState } from 'react';
import type { AgentCatalogEntry, AgentPoolStatus, AgentVerificationResult } from '@fermata/shared';

interface AgentPanelProps {
  agents: AgentPoolStatus[];
  catalog?: AgentCatalogEntry[];
  onAddAgent?: (
    catalogId: string,
    options?: {
      openCodeGoApiKey?: string;
      openCodeGoBinPath?: string;
      openCodeGoApiKeyEnvName?: string;
    },
  ) => void;
  onRemoveAgent?: (agentId: string) => void;
  onSetRole?: (agentId: string, role: 'leader' | 'worker') => void;
  onSetMainLeader?: (agentId: string | undefined) => void;
  onSetCategories?: (agentId: string, categories: string[]) => void;
  onAutoAssignCategories?: () => void;
  onOpenMcp?: (agentId: string) => void;
  onVerifyAgent?: (agentId: string) => void;
  openCodeGoApiKeyConfigured?: boolean;
  verification?: Record<
    string,
    AgentVerificationResult | { status: 'checking'; message: string; checkedAt: number }
  >;
}

const TASK_CATEGORIES = [
  'design',
  'implementation',
  'refactoring',
  'testing',
  'documentation',
  'analysis',
  'boilerplate',
  'review',
  'architecture',
  'planning',
];

export function AgentPanel({
  agents,
  catalog = [],
  onAddAgent,
  onRemoveAgent,
  onSetRole,
  onSetMainLeader,
  onSetCategories,
  onAutoAssignCategories,
  onOpenMcp,
  onVerifyAgent,
  openCodeGoApiKeyConfigured = false,
  verification = {},
}: AgentPanelProps) {
  const [view, setView] = useState<'pool' | 'catalog'>('pool');
  const [provider, setProvider] = useState<string>('all');
  const [catalogGroup, setCatalogGroup] = useState<string>('all');
  const enabledCount = agents.filter((agent) => agent.enabled).length;
  const providers = useMemo(
    () => ['all', ...Array.from(new Set(catalog.map((entry) => entry.provider)))],
    [catalog],
  );
  const providerCatalog =
    provider === 'all' ? catalog : catalog.filter((entry) => entry.provider === provider);
  const catalogGroups = useMemo(
    () => ['all', ...Array.from(new Set(providerCatalog.map((entry) => catalogGroupFor(entry))))],
    [providerCatalog],
  );
  const filteredCatalog =
    catalogGroup === 'all'
      ? providerCatalog
      : providerCatalog.filter((entry) => catalogGroupFor(entry) === catalogGroup);

  return (
    <div className="flex flex-col gap-2 p-3">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-widest text-zinc-500">Agents</h2>
        <span className="text-xs text-zinc-600">
          {enabledCount}/{agents.length} active
        </span>
      </div>

      <div className="grid grid-cols-2 rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
        <button
          type="button"
          onClick={() => setView('pool')}
          className={`rounded px-3 py-1.5 text-xs font-medium ${view === 'pool' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}`}
        >
          Pool
        </button>
        <button
          type="button"
          onClick={() => setView('catalog')}
          className={`rounded px-3 py-1.5 text-xs font-medium ${view === 'catalog' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}`}
        >
          Add
        </button>
      </div>

      {view === 'pool' && (
        <>
          {agents.length > 0 && (
            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={() => onAutoAssignCategories?.()}
                className="rounded border border-indigo-500/50 bg-indigo-950/25 px-2 py-1 text-xs font-medium text-indigo-300 hover:border-indigo-400"
                title="Assign task types from the active agent model profiles"
              >
                Auto types
              </button>
            </div>
          )}
          <AnimatePresence initial={false}>
            {agents.map((agent) => (
              <AgentCard
                key={agent.metadata.id}
                agent={agent}
                {...(onRemoveAgent !== undefined && { onRemoveAgent })}
                {...(onSetRole !== undefined && { onSetRole })}
                {...(onSetMainLeader !== undefined && { onSetMainLeader })}
                {...(onSetCategories !== undefined && { onSetCategories })}
                {...(onOpenMcp !== undefined && { onOpenMcp })}
                {...(onVerifyAgent !== undefined && { onVerifyAgent })}
                verification={verification[agent.metadata.id]}
              />
            ))}
          </AnimatePresence>

          {agents.length === 0 && (
            <p className="text-xs text-zinc-600 italic">No agents registered</p>
          )}
        </>
      )}

      {view === 'catalog' && (
        <>
          <div className="flex gap-1 overflow-x-auto pb-1">
            {providers.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => {
                  setProvider(item);
                  setCatalogGroup('all');
                }}
                className={`shrink-0 rounded border px-2 py-1 text-xs capitalize ${provider === item ? 'border-indigo-500/50 bg-indigo-950/40 text-indigo-300' : 'border-zinc-800 text-zinc-500 hover:text-zinc-300'}`}
              >
                {item}
              </button>
            ))}
          </div>

          <div className="flex gap-1 overflow-x-auto pb-1">
            {catalogGroups.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setCatalogGroup(item)}
                className={`shrink-0 rounded border px-2 py-1 text-xs ${catalogGroup === item ? 'border-emerald-500/50 bg-emerald-950/30 text-emerald-300' : 'border-zinc-800 text-zinc-500 hover:text-zinc-300'}`}
              >
                {catalogGroupLabel(item)}
              </button>
            ))}
          </div>

          <AnimatePresence initial={false}>
            {filteredCatalog.map((entry) => (
              <CatalogCard
                key={entry.id}
                entry={entry}
                openCodeGoApiKeyConfigured={openCodeGoApiKeyConfigured}
                verification={verification[agentIdForCatalogEntry(entry)]}
                {...(onAddAgent !== undefined && { onAddAgent })}
              />
            ))}
          </AnimatePresence>

          {filteredCatalog.length === 0 && (
            <p className="text-xs text-zinc-600 italic">
              All matching agents are already in the pool
            </p>
          )}
        </>
      )}
    </div>
  );
}

function catalogGroupFor(entry: AgentCatalogEntry): string {
  if (entry.auth === 'cli-login') return 'cli';
  if (entry.auth === 'api-key') return 'models';
  if (entry.auth === 'opencode-go') return 'go';
  return entry.auth;
}

function catalogGroupLabel(group: string): string {
  const labels: Record<string, string> = {
    all: 'All',
    cli: 'CLI',
    models: 'Models',
    go: 'GO',
    vscode: 'VS Code',
  };
  return labels[group] ?? group;
}

function AgentCard({
  agent,
  onRemoveAgent,
  onSetRole,
  onSetMainLeader,
  onSetCategories,
  onOpenMcp,
  onVerifyAgent,
  verification,
}: {
  agent: AgentPoolStatus;
  onRemoveAgent?: (agentId: string) => void;
  onSetRole?: (agentId: string, role: 'leader' | 'worker') => void;
  onSetMainLeader?: (agentId: string | undefined) => void;
  onSetCategories?: (agentId: string, categories: string[]) => void;
  onOpenMcp?: (agentId: string) => void;
  onVerifyAgent?: (agentId: string) => void;
  verification?:
    | AgentVerificationResult
    | { status: 'checking'; message: string; checkedAt: number };
}) {
  const unavailable = agent.enabled && !agent.available;
  const unassignedCategories = TASK_CATEGORIES.filter(
    (category) => !agent.categories.includes(category),
  );
  const checking = verification?.status === 'checking';

  return (
    <motion.div
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: agent.enabled ? 1 : 0.58, y: 0 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.15 }}
      className={`
        rounded-md border px-2.5 py-2 text-sm
        ${
          agent.enabled
            ? unavailable
              ? 'border-indigo-500/30 bg-indigo-950/40'
              : 'border-zinc-800 bg-zinc-900/60'
            : 'border-zinc-800/70 bg-zinc-950/70'
        }
      `}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="truncate text-sm font-medium text-zinc-100">{agent.metadata.name}</div>
          <div className="flex shrink-0 items-center gap-1.5">
            <StatusBadge enabled={agent.enabled} available={agent.available} />
            <TierBadge tier={agent.metadata.tier} />
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            title="Configure MCP servers"
            onClick={() => onOpenMcp?.(agent.metadata.id)}
            className={`rounded border px-1.5 py-0.5 text-[11px] font-medium ${
              agent.mcpServerIds.length > 0
                ? 'border-indigo-600/60 text-indigo-300'
                : 'border-zinc-700 text-zinc-400 hover:border-indigo-500/60 hover:text-indigo-300'
            }`}
          >
            MCP{agent.mcpServerIds.length > 0 ? ` ${agent.mcpServerIds.length}` : ''}
          </button>
          <button
            type="button"
            disabled={checking}
            title={verification?.message ?? 'Test agent'}
            onClick={() => onVerifyAgent?.(agent.metadata.id)}
            className={`rounded border px-1.5 py-0.5 text-[11px] font-medium ${
              verification?.status === 'ok'
                ? 'border-emerald-600/60 text-emerald-300'
                : verification?.status === 'failed'
                  ? 'border-red-600/60 text-red-300'
                  : 'border-emerald-700/50 text-emerald-300 hover:border-emerald-500'
            } disabled:cursor-wait disabled:opacity-60`}
          >
            {checking
              ? '...'
              : verification?.status === 'ok'
                ? 'OK'
                : verification?.status === 'failed'
                  ? '!'
                  : 'T'}
          </button>
          <button
            type="button"
            title="Remove from pool"
            onClick={() => onRemoveAgent?.(agent.metadata.id)}
            className="rounded border border-zinc-700 px-1.5 py-0.5 text-[11px] font-medium text-zinc-400 hover:border-red-500/60 hover:text-red-300"
          >
            x
          </button>
        </div>
      </div>

      {verification && verification.status === 'failed' && (
        <div className="mt-1 truncate text-[11px] text-red-300" title={verification.message}>
          {verification.message}
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() =>
            onSetRole?.(agent.metadata.id, agent.role === 'leader' ? 'worker' : 'leader')
          }
          className={`flex h-7 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-medium ${
            agent.role === 'leader'
              ? 'border-amber-500/60 bg-amber-950/40 text-amber-300'
              : 'border-blue-500/60 bg-blue-950/35 text-blue-300'
          }`}
          title={
            agent.role === 'leader' ? 'Click to switch to worker' : 'Click to switch to leader'
          }
        >
          <span aria-hidden="true">{agent.role === 'leader' ? 'L' : 'W'}</span>
          {agent.role === 'leader' ? 'Leader' : 'Worker'}
        </button>

        <button
          type="button"
          disabled={agent.role !== 'leader'}
          title={agent.isMainLeader ? 'Unset main leader' : 'Set as main leader'}
          onClick={() => onSetMainLeader?.(agent.isMainLeader ? undefined : agent.metadata.id)}
          className={`h-7 shrink-0 rounded border px-2 text-[11px] ${
            agent.isMainLeader
              ? 'border-emerald-500/60 bg-emerald-950/35 text-emerald-300'
              : agent.role === 'leader'
                ? 'border-zinc-800 text-zinc-500 hover:text-zinc-300'
                : 'border-zinc-900 text-zinc-700'
          }`}
        >
          * Main
        </button>

        <select
          className="h-7 min-w-[150px] flex-1 rounded border border-zinc-800 bg-zinc-950 px-2 text-xs text-zinc-300 outline-none"
          value=""
          onChange={(event) => {
            const category = event.currentTarget.value;
            if (!category) return;
            onSetCategories?.(agent.metadata.id, [...agent.categories, category]);
          }}
        >
          <option value="">Assign task type...</option>
          {unassignedCategories.map((category) => (
            <option key={category} value={category}>
              {category}
            </option>
          ))}
        </select>

        {agent.categories.length > 0 && (
          <button
            type="button"
            onClick={() => onSetCategories?.(agent.metadata.id, [])}
            className="h-7 rounded border border-zinc-800 px-2 text-[11px] text-zinc-500 hover:text-zinc-300"
          >
            clr
          </button>
        )}

        {agent.categories.map((category) => (
          <button
            key={category}
            type="button"
            onClick={() => {
              const next = agent.categories.filter((item) => item !== category);
              onSetCategories?.(agent.metadata.id, next);
            }}
            className="h-6 rounded border border-indigo-500/60 bg-indigo-950/40 px-1.5 text-[11px] text-indigo-300"
          >
            {category} x
          </button>
        ))}
      </div>

      <div className="mt-1 flex items-center gap-2 text-[11px] text-zinc-600">
        <span>
          {agent.metadata.complexityRange[0]}-{agent.metadata.complexityRange[1]}/100
        </span>
        <span>{agent.metadata.provider}</span>
        <span>${agent.metadata.tokenCostPer1k.toFixed(4)}/1k</span>
      </div>

      {!agent.enabled && agent.disabledReason && (
        <p className="mt-1 truncate text-[11px] text-zinc-500">{agent.disabledReason}</p>
      )}
    </motion.div>
  );
}

function CatalogCard({
  entry,
  openCodeGoApiKeyConfigured,
  verification,
  onAddAgent,
}: {
  entry: AgentCatalogEntry;
  openCodeGoApiKeyConfigured: boolean;
  verification?:
    | AgentVerificationResult
    | { status: 'checking'; message: string; checkedAt: number };
  onAddAgent?: (
    catalogId: string,
    options?: {
      openCodeGoApiKey?: string;
      openCodeGoBinPath?: string;
      openCodeGoApiKeyEnvName?: string;
    },
  ) => void;
}) {
  const [adding, setAdding] = useState(false);
  const isOpenCodeGo = entry.auth === 'opencode-go';
  const checking = adding || verification?.status === 'checking';

  useEffect(() => {
    if (verification?.status === 'ok' || verification?.status === 'failed') {
      setAdding(false);
    }
  }, [verification?.status]);

  return (
    <motion.div
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.15 }}
      className="rounded-md border border-zinc-800 bg-zinc-900/50 px-2.5 py-2 text-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate font-medium text-zinc-100">{entry.name}</div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <TierBadge tier={entry.tier} />
            <span className="text-xs text-zinc-500">{entry.auth}</span>
            <span className="text-xs text-zinc-600">{entry.provider}</span>
          </div>
        </div>
        <button
          type="button"
          disabled={checking}
          onClick={() => {
            setAdding(true);
            onAddAgent?.(entry.id);
          }}
          className="shrink-0 rounded border border-emerald-700/50 px-2 py-1 text-xs font-medium text-emerald-300 hover:border-emerald-500 hover:text-emerald-200 disabled:cursor-wait disabled:opacity-60"
        >
          {checking ? 'Testing...' : 'Add'}
        </button>
      </div>
      {verification?.status === 'failed' && (
        <div className="mt-1 truncate text-[11px] text-red-300" title={verification.message}>
          {verification.message}
        </div>
      )}
      <div className="mt-1 text-xs text-zinc-600">
        complexity {entry.complexityRange[0]}-{entry.complexityRange[1]}/100
        {entry.requiresApiKey ? ' - API key' : ''}
      </div>
      {isOpenCodeGo && (
        <div className="mt-2 rounded border border-zinc-800 bg-zinc-950/70 px-2 py-1 text-[11px] text-zinc-500">
          OpenCode GO auth is configured globally from the settings menu.
          <span
            className={openCodeGoApiKeyConfigured ? 'ml-1 text-emerald-400' : 'ml-1 text-amber-300'}
          >
            {openCodeGoApiKeyConfigured ? 'API key saved.' : 'API key not saved.'}
          </span>
        </div>
      )}
    </motion.div>
  );
}

function agentIdForCatalogEntry(entry: AgentCatalogEntry): string {
  const separator = entry.id.indexOf(':');
  if (separator === -1) return entry.id;
  const kind = entry.id.slice(0, separator);
  const model = entry.id.slice(separator + 1);
  switch (kind) {
    case 'codex-cli':
      return `codex-cli-${model}`;
    case 'openai':
      return `openai-${model}`;
    case 'claude-cli':
      return `claude-cli-${model}`;
    case 'claude-api':
      return model;
    case 'opencode-go':
      return `opencode-go-${model
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')}`;
    default:
      return entry.id;
  }
}

function StatusBadge({ enabled, available }: { enabled: boolean; available: boolean }) {
  const label = enabled ? (available ? 'ready' : 'unavailable') : 'disabled';
  const color = enabled ? (available ? 'text-emerald-500' : 'text-amber-400') : 'text-zinc-500';
  const dot = enabled ? (available ? 'bg-emerald-500' : 'bg-amber-400') : 'bg-zinc-600';

  return (
    <span className={`flex items-center gap-1 text-xs ${color}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

function TierBadge({ tier }: { tier: AgentPoolStatus['metadata']['tier'] }) {
  const colors = {
    premium: 'bg-amber-900/50 text-amber-300 border-amber-700/40',
    standard: 'bg-blue-900/50 text-blue-300 border-blue-700/40',
    local: 'bg-zinc-800 text-zinc-400 border-zinc-700',
  };

  return <span className={`rounded border px-1.5 py-px text-xs ${colors[tier]}`}>{tier}</span>;
}
