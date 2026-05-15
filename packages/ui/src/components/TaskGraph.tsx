import { motion } from 'framer-motion';
import type { Task, TaskStatus } from '@fermata/shared';

interface TaskGraphProps {
  tasks: Task[];
  onTaskClick?: (task: Task) => void;
}

export function TaskGraph({ tasks, onTaskClick }: TaskGraphProps) {
  if (tasks.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-48 text-zinc-600 text-sm">
        <span className="text-2xl mb-2 opacity-30">◎</span>
        <p>No active task graph</p>
      </div>
    );
  }

  // Group tasks by depth (BFS from root)
  const levels = computeLevels(tasks);

  return (
    <div className="flex flex-col gap-2 p-2 overflow-auto">
      {levels.map((level, depth) => (
        <div key={depth} className="flex gap-2 justify-center flex-wrap">
          {level.map((task) => (
            <TaskNode key={task.id} task={task} onClick={() => onTaskClick?.(task)} />
          ))}
        </div>
      ))}
    </div>
  );
}

function TaskNode({ task, onClick }: { task: Task; onClick: () => void }) {
  return (
    <motion.button
      onClick={onClick}
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      whileHover={{ scale: 1.03 }}
      whileTap={{ scale: 0.97 }}
      transition={{ duration: 0.15 }}
      className={`
        rounded border px-2 py-1.5 text-left w-32 min-w-0 text-[11px]
        cursor-pointer transition-colors
        ${statusStyles[task.status]}
      `}
    >
      <div className="flex items-center justify-between mb-0.5">
        <StatusIcon status={task.status} />
        <span className="text-[10px] text-zinc-500">{task.estimatedComplexity}/100</span>
      </div>
      <p className="font-medium leading-tight text-zinc-200 truncate">{task.title}</p>
      <p className="text-[10px] text-zinc-500 truncate">{task.category}</p>
      {task.assignedAgentId && (
        <p className="text-indigo-400 truncate text-[9px]">{task.assignedAgentId}</p>
      )}
    </motion.button>
  );
}

function StatusIcon({ status }: { status: TaskStatus }) {
  const icons: Record<TaskStatus, string> = {
    pending: '○',
    queued: '◎',
    running: '●',
    completed: '✓',
    failed: '✗',
    cancelled: '⊘',
    blocked: '⊖',
  };

  const colors: Record<TaskStatus, string> = {
    pending: 'text-zinc-500',
    queued: 'text-blue-400',
    running: 'text-indigo-400 animate-pulse',
    completed: 'text-emerald-400',
    failed: 'text-red-400',
    cancelled: 'text-zinc-600',
    blocked: 'text-orange-400',
  };

  return <span className={`font-mono ${colors[status]}`}>{icons[status]}</span>;
}

const statusStyles: Record<TaskStatus, string> = {
  pending: 'border-zinc-800 bg-zinc-900/60',
  queued: 'border-blue-800/50 bg-blue-950/30',
  running: 'border-indigo-500/40 bg-indigo-950/40 shadow-indigo-900/20 shadow-sm',
  completed: 'border-emerald-800/50 bg-emerald-950/30',
  failed: 'border-red-800/50 bg-red-950/30',
  cancelled: 'border-zinc-800 bg-zinc-900/30 opacity-50',
  blocked: 'border-orange-800/50 bg-orange-950/30',
};

function computeLevels(tasks: Task[]): Task[][] {
  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const levels = new Map<string, number>();

  function getLevel(taskId: string, visited = new Set<string>()): number {
    if (levels.has(taskId)) return levels.get(taskId)!;
    if (visited.has(taskId)) return 0;

    const task = taskMap.get(taskId);
    if (!task || task.dependencies.length === 0) {
      levels.set(taskId, 0);
      return 0;
    }

    visited.add(taskId);
    const depLevels = task.dependencies.map((d) => getLevel(d, visited));
    const level = Math.max(...depLevels) + 1;
    levels.set(taskId, level);
    return level;
  }

  for (const task of tasks) getLevel(task.id);

  const maxLevel = Math.max(...levels.values(), 0);
  const result: Task[][] = Array.from({ length: maxLevel + 1 }, () => []);

  for (const task of tasks) {
    const level = levels.get(task.id) ?? 0;
    result[level].push(task);
  }

  return result;
}
