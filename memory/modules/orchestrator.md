# Module: @fermata/orchestrator

## Responsibility

Central event bus and task scheduler. It owns task execution state, dispatches ready tasks to the router, handles retries/fallbacks, cancellation, and emits UI events.

## Key Exports

- `EventBus`
- `Orchestrator`

## Key Events

- `graph:submitted`
- `graph:completed`
- `task:started`
- `task:progress`
- `task:completed`
- `task:failed`
- `task:cancelled`
- `agent:busy`
- `agent:free`
- `agent:enabled`
- `agent:disabled`
- `agent:unregistered`
- `agent:status`
- `agent:verification`
- `orchestrator:idle`
- `file:locked`
- `file:unlocked`

## Execution Flow

1. `submitRequest(userRequest, conversationContext?)`
2. `TaskDecomposer` creates a serialized graph.
3. `TaskGraphManager` stores graph and tasks.
4. `_advance(graphId)` finds ready tasks.
5. `_executeTask()` marks running and asks `AgentRouter` for an agent.
6. `_executeTaskAttempt()`:
   - creates `AbortController`
   - acquires file locks
   - emits `agent:busy`
   - emits `task:started` with assigned agent
   - runs provider with timeout and signal
   - releases locks
   - emits `agent:free`
7. Successful output marks task completed and emits result.
8. Failed attempts are retried with another eligible agent.
9. If routing is exhausted, task fails with detailed previous attempts.

## Cancellation

- `cancelTask(taskId)` aborts running task if present.
- `cancelAllTasks()` stops every non-terminal task.
- UI exposes task stop and stop-all.
- Cancelled tasks emit `task:cancelled`.

## Retry/Fallback Rules

- Maintain `excludedAgentIds` per task so failed agents are not retried on the same task.
- Track attempt errors and include them in final failure details.
- If a worker has attempted a task and fails, future fallback for that task disallows workers.
- This enforces "workers do not talk to workers."
- Router fallback should choose the most advanced available eligible agent instead of hanging on complexity mismatch.

Current bug observed 2026-05-13:

- Top-level chat prompts still fall from leaders to workers such as OpenCode GO / Big Pickle after leader failures.
- This violates the desired policy: root prompts should prefer leaders and should not fall to workers while any eligible/enabled leader remains, unless the user explicitly configures worker-only behavior.
- Example observed chain: Claude leader -> OpenCode GO worker -> Big Pickle worker -> waits for/falls back around Codex leader.
- Investigate whether `preferLeaders` is being set on the correct task, whether root tasks have `parentId === undefined`, whether fallback checks enabled leaders vs available leaders incorrectly, and whether stale built `dist` code is being used by the Extension Development Host.

## Chat UX

The webview receives task events and displays status bubbles:

- routing/selecting agent
- working with assigned agent
- completed
- failed/needs attention
- stopped

The chat input is allowed while work is active if at least one leader remains idle.
