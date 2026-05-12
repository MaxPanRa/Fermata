# Fermata — Architecture

## Package Boundaries

```
[vscode-extension]
      │  imports only @fermata/core + @fermata/ui
      │  no direct imports from other packages
      ▼
[@fermata/core]  ← public API facade
      │  composes all backend packages
      │  exposes FermataCore class
      ▼
[@fermata/orchestrator]  ← event bus + scheduler
      │
      ├── [@fermata/agents]     ← IAgent, AgentRegistry, providers
      ├── [@fermata/routing]    ← ComplexityEstimator, AgentRouter
      ├── [@fermata/tasks]      ← TaskGraph, TaskDecomposer
      ├── [@fermata/memory]     ← MemoryStore (hot/warm/cold)
      ├── [@fermata/context]    ← ContextManager, TokenTracker
      └── [@fermata/locks]      ← FileLockManager, LockToken

[@fermata/shared]  ← types + Zod schemas (no deps)
[@fermata/logging] ← Logger (depends on shared)
[@fermata/mcp]     ← MCP protocol client
[@fermata/ui]      ← React components (no backend deps)
```

## Communication Pattern

All inter-package communication flows through the **EventBus** in `@fermata/orchestrator`.
Packages emit typed events; other packages subscribe. No direct method calls across package boundaries except through `@fermata/core`.

```typescript
// Good — emit an event
eventBus.emit('task:completed', result);

// Bad — direct cross-package call
import { MemoryStore } from '@fermata/memory'; // only allowed in core
```

## IPC Bridge (Extension ↔ Core)

The VSCode extension communicates with core through `IPCBridge`:

```
VSCode Extension
    │
    ▼
IPCBridge (interface)
    ├── InProcessBridge   ← MVP: direct EventEmitter calls (same process)
    ├── ChildProcessBridge ← TODO: spawn core as child process
    └── WebSocketBridge   ← TODO: remote core (distributed future)
```

## Task Graph

Tasks form a **Directed Acyclic Graph (DAG)**:
- Nodes = Tasks
- Edges = dependencies (A → B means B depends on A)
- Execution via topological sort
- Parallel execution for tasks with no remaining blocked dependencies
- Failed task → all downstream tasks become `blocked`

## Memory Layers

```
Hot    (in-memory Map)  → current session, instant access, ~10k tokens max
Warm   (disk JSON)      → current project, fast reads, ~100k tokens max
Cold   (archived MD)    → compressed by cheap agents, ~1M tokens, slow
```

Cheap agents run `MemoryCompressor.compress(warm → cold)` periodically.
Premium agents receive only Hot memory + a summary of Warm.

## File Locking

```
agent.acquireLock(filePath)
    │
    ▼
FileLockManager
    ├── Check: is file locked?
    │       yes → reject / queue (configurable)
    │       no  → issue LockToken (id, filePath, agentId, taskId, TTL)
    ▼
agent writes to file
    │
    ▼
token.release()  (or auto-release on TTL expiry)
```

## Agent Routing Algorithm

```
1. Filter: capabilities ⊇ task.requiredCapabilities
2. Filter: complexityRange includes task.estimatedComplexity
3. Score each candidate:
   score = (capabilityMatch * 0.4)
         + (complexityMatch * 0.35)
         + (inverseCost * 0.25)    ← prefer cheaper when equal
4. Pick highest score; break ties by tier (local > standard > premium)
```
