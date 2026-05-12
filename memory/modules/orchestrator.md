# Module: @fermata/orchestrator

## Responsibility
Central event bus and task scheduler. Does NOT implement business logic — it wires together the other packages and drives execution order.

## Key Exports
- `EventBus` — typed eventemitter3 wrapper
- `Orchestrator` — manages task queue, dispatches to agents, handles concurrency

## EventBus Event Map
See `@fermata/shared` → `src/types/events.ts` for the full `FermataEventMap`.

Key events:
- `task:queued` → task entered queue
- `task:started` → agent picked up task
- `task:completed` → task succeeded with result
- `task:failed` → task failed with error
- `agent:busy` / `agent:free` → availability tracking
- `file:locked` / `file:unlocked` → lock tracking for UI

## Orchestrator Flow
1. `orchestrator.submitGraph(taskGraph)` — accepts a TaskGraph
2. Builds a topological execution order
3. Dispatches ready tasks (no pending dependencies) to the router
4. Listens for `task:completed` / `task:failed` to advance the graph
5. Emits `orchestrator:idle` when queue is empty
