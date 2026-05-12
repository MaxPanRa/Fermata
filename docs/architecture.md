# Fermata Architecture Guide

For the canonical architecture reference, see `memory/architecture.md`.

This document contains supplementary details for contributors.

## Package Dependency Graph

```
                    ┌─────────────┐
                    │   shared    │  types, schemas, errors, utils
                    └──────┬──────┘
                           │ (all packages depend on shared)
                    ┌──────┴──────┐
                    │   logging   │  Logger
                    └──────┬──────┘
           ┌───────────────┼───────────────┐
    ┌──────┴──────┐  ┌─────┴──────┐  ┌───┴────┐
    │   context   │  │   memory   │  │  locks │
    └─────────────┘  └────────────┘  └───┬────┘
    ┌─────────────┐  ┌────────────┐      │
    │    tasks    │  │    mcp     │      │
    └──────┬──────┘  └────────────┘      │
    ┌──────┴──────┐                      │
    │   agents    │                      │
    └──────┬──────┘                      │
    ┌──────┴──────┐                      │
    │   routing   │                      │
    └──────┬──────┘                      │
    ┌──────┴──────────────────────────────┘
    │           orchestrator              │
    │   EventBus + Orchestrator           │
    └──────────────┬──────────────────────┘
    ┌──────────────┴──────────────────────┐
    │              core                   │
    │   FermataCore (public API facade)   │
    └─────────────────────────────────────┘
           │                    │
    ┌──────┴──────┐      ┌──────┴──────┐
    │ vscode-ext  │      │     ui      │
    │ (extension) │      │  (React)    │
    └─────────────┘      └─────────────┘
```

## Data Flow: User Request → Task Execution

```
1. User types in ChatPanel
2. Webview sends { type: 'executeRequest', payload: { userRequest } } to extension host
3. Extension host calls bridge.executeRequest(userRequest)
4. InProcessBridge delegates to FermataCore.executeRequest()
5. Core calls Orchestrator.submitRequest()
6. Orchestrator calls TaskDecomposer.decompose() → TaskGraphSerialized
7. Orchestrator calls TaskGraphManager.create() → TaskGraph
8. Orchestrator emits 'graph:submitted' on EventBus
9. Orchestrator.advance() finds ready tasks (topological sort, no pending deps)
10. For each ready task:
    a. AgentRouter.route(task) → picks best agent by score
    b. FileLockManager.acquireAll(task.filePaths) → LockTokens
    c. EventBus.emit('task:started')
    d. agent.executeTask(task, context) → AgentTaskResult
    e. EventBus.emit('task:completed' | 'task:failed')
    f. LockTokens.release()
    g. EventBus.emit('agent:free')
11. Advance again — run next batch of unblocked tasks
12. When all tasks done: EventBus.emit('graph:completed')
13. EventBus events flow back to VSCode extension → tree views + webview update
```

## Event Flow

All events are typed in `FermataEventMap` (`packages/shared/src/types/events.ts`).

The extension subscribes to events via `bridge.on()`.
The webview receives events via `FermataPanel._post()` (postMessage to webview).
The webview's `App.tsx` listens on `window.addEventListener('message', ...)`.

## File Locking Sequence

```
Orchestrator                FileLockManager              Agent
    │                            │                         │
    │ acquireAll(files)          │                         │
    │──────────────────────────▶ │                         │
    │                            │ isLocked? no → issue token │
    │◀──────────────────────────  │                         │
    │ [LockToken array]           │                         │
    │                             │                         │
    │ agent.executeTask()         │                         │
    │──────────────────────────────────────────────────────▶│
    │                             │                         │ writes files
    │◀────────────────────────────────────────────────────── │
    │ AgentTaskResult             │                         │
    │                             │                         │
    │ token.release() × N         │                         │
    │──────────────────────────▶  │                         │
    │                             │ lock removed            │
```
