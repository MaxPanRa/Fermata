export class FermataError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly context?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'FermataError';
  }
}

export class AgentNotFoundError extends FermataError {
  constructor(agentId: string) {
    super(`Agent not found: ${agentId}`, 'AGENT_NOT_FOUND', { agentId });
    this.name = 'AgentNotFoundError';
  }
}

export class NoAgentAvailableError extends FermataError {
  constructor(taskId: string, complexity: number, detail?: string) {
    super(
      `No agent available for task ${taskId} with complexity ${complexity}${detail ? `. ${detail}` : ''}`,
      'NO_AGENT_AVAILABLE',
      { taskId, complexity, ...(detail !== undefined && { detail }) },
    );
    this.name = 'NoAgentAvailableError';
  }
}

export class FileLockConflictError extends FermataError {
  constructor(filePath: string, ownerAgentId: string, requestingAgentId: string) {
    super(`File ${filePath} is locked by agent ${ownerAgentId}`, 'FILE_LOCK_CONFLICT', {
      filePath,
      ownerAgentId,
      requestingAgentId,
    });
    this.name = 'FileLockConflictError';
  }
}

export class TaskGraphCycleError extends FermataError {
  constructor(cycleIds: string[]) {
    super(`Task graph contains a cycle: ${cycleIds.join(' → ')}`, 'TASK_GRAPH_CYCLE', { cycleIds });
    this.name = 'TaskGraphCycleError';
  }
}

export class TaskNotFoundError extends FermataError {
  constructor(taskId: string) {
    super(`Task not found: ${taskId}`, 'TASK_NOT_FOUND', { taskId });
    this.name = 'TaskNotFoundError';
  }
}

export class AgentExecutionError extends FermataError {
  constructor(agentId: string, taskId: string, cause: Error) {
    super(`Agent ${agentId} failed on task ${taskId}: ${cause.message}`, 'AGENT_EXECUTION_ERROR', {
      agentId,
      taskId,
      cause: cause.message,
    });
    this.name = 'AgentExecutionError';
    this.cause = cause;
  }
}
