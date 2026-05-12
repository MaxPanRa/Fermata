import { motion, AnimatePresence } from 'framer-motion';
import type { AgentMetadata, AgentStatus } from '@fermata/shared';

interface AgentPanelProps {
  agents: AgentMetadata[];
  statuses?: Record<string, AgentStatus>;
}

export function AgentPanel({ agents, statuses = {} }: AgentPanelProps) {
  return (
    <div className="flex flex-col gap-2 p-4">
      <h2 className="text-xs font-semibold uppercase tracking-widest text-zinc-500">
        Agents ({agents.length})
      </h2>
      <AnimatePresence initial={false}>
        {agents.map((agent) => (
          <AgentCard key={agent.id} agent={agent} status={statuses[agent.id]} />
        ))}
      </AnimatePresence>
      {agents.length === 0 && (
        <p className="text-xs text-zinc-600 italic">No agents registered</p>
      )}
    </div>
  );
}

function AgentCard({ agent, status }: { agent: AgentMetadata; status?: AgentStatus }) {
  const busy = status && !status.available;

  return (
    <motion.div
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.15 }}
      className={`
        rounded-lg border px-3 py-2 text-sm
        ${busy
          ? 'border-indigo-500/30 bg-indigo-950/40'
          : 'border-zinc-800 bg-zinc-900/60'
        }
      `}
    >
      <div className="flex items-center justify-between">
        <span className="font-medium text-zinc-100">{agent.name}</span>
        <StatusBadge busy={busy ?? false} />
      </div>
      <div className="mt-1 flex items-center gap-2">
        <TierBadge tier={agent.tier} />
        <span className="text-xs text-zinc-500">
          ${agent.tokenCostPer1k.toFixed(4)}/1k
        </span>
        <span className="text-xs text-zinc-600">
          complexity {agent.complexityRange[0]}–{agent.complexityRange[1]}
        </span>
      </div>
      {busy && status?.currentTaskId && (
        <p className="mt-1 text-xs text-indigo-400 truncate">
          Running task {status.currentTaskId}
        </p>
      )}
    </motion.div>
  );
}

function StatusBadge({ busy }: { busy: boolean }) {
  return (
    <span className={`flex items-center gap-1 text-xs ${busy ? 'text-indigo-400' : 'text-emerald-500'}`}>
      <span
        className={`h-1.5 w-1.5 rounded-full ${busy ? 'bg-indigo-400 animate-pulse' : 'bg-emerald-500'}`}
      />
      {busy ? 'busy' : 'ready'}
    </span>
  );
}

function TierBadge({ tier }: { tier: AgentMetadata['tier'] }) {
  const colors = {
    premium: 'bg-amber-900/50 text-amber-300 border-amber-700/40',
    standard: 'bg-blue-900/50 text-blue-300 border-blue-700/40',
    local: 'bg-zinc-800 text-zinc-400 border-zinc-700',
  };

  return (
    <span className={`rounded border px-1.5 py-px text-xs ${colors[tier]}`}>
      {tier}
    </span>
  );
}
