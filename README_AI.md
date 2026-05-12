# README_AI — Fermata Agent Context

> This file is the entry point for AI agents working on the Fermata codebase.
> Start here, then load specific memory files as needed.

## What is Fermata

Fermata is a **VSCode extension for multi-agent AI orchestration**. It coordinates multiple AI agents (premium, standard, local) to execute development tasks efficiently — routing complex reasoning to expensive models and mechanical work to cheap/local ones.

## Repository Layout

```
fermata/
├── apps/vscode-extension/     # The VSCode extension (UI layer only)
├── packages/
│   ├── core/                  # Public API (imports from all packages)
│   ├── orchestrator/          # Event bus, task scheduler
│   ├── agents/                # IAgent interface, registry, provider impls
│   ├── routing/               # Complexity scorer, agent router
│   ├── tasks/                 # TaskGraph (DAG), task decomposer
│   ├── memory/                # MemoryStore (hot/warm/cold layers)
│   ├── context/               # ContextManager, TokenTracker
│   ├── locks/                 # FileLockManager, LockToken
│   ├── mcp/                   # MCP protocol client
│   ├── shared/                # All shared TypeScript types + Zod schemas
│   ├── logging/               # Logger (structured, leveled)
│   └── ui/                    # Shared React components (shadcn-based)
└── memory/                    # AI-readable memory files
```

## Memory Index

Load these files for context on specific areas:

| File | When to load |
|------|-------------|
| `memory/architecture.md` | Structural decisions, package boundaries |
| `memory/coding_rules.md` | Conventions, patterns, what to avoid |
| `memory/current_tasks.md` | What's being worked on right now |
| `memory/decisions/` | ADRs — why things are the way they are |
| `memory/modules/*.md` | Deep-dive on a specific package |

## Critical Rules

1. **The VSCode extension imports ONLY from `@fermata/core`** — never from individual packages directly.
2. **`@fermata/core` has zero `vscode` dependency** — keep it pure Node.js.
3. **All cross-package communication goes through the EventBus** in `@fermata/orchestrator`.
4. **File writes require a `LockToken`** from `@fermata/locks` — never bypass this.
5. **Types live in `@fermata/shared`** — never duplicate type definitions across packages.
6. **Zod schemas are the source of truth** for runtime validation; TypeScript types are inferred from them.

## Key Interfaces

```typescript
// The agent contract (packages/agents/src/base-agent.ts)
interface IAgent {
  readonly metadata: AgentMetadata;
  executeTask(task: Task, context: string, opts?: AgentExecutionOptions): Promise<AgentTaskResult>;
  executeTaskStream(task: Task, context: string, opts?: AgentExecutionOptions): AsyncGenerator<AgentStreamChunk>;
  summarize(content: string, maxTokens: number): Promise<string>;
  estimateComplexity(description: string): Promise<number>;
  estimateTokens(content: string): number;
  isAvailable(): boolean;
}

// The task graph node (packages/shared/src/types/task.ts)
interface Task {
  id: string;
  parentId?: string;
  title: string;
  description: string;
  category: TaskCategory;
  status: TaskStatus;
  estimatedComplexity: number; // 0-10
  dependencies: string[];      // other task IDs
  filePaths?: string[];        // files this task will touch
}

// File locking (packages/locks/src/file-lock-manager.ts)
interface LockToken {
  id: string;
  filePath: string;
  agentId: string;
  taskId: string;
  expiresAt: number;
  release(): void;
}
```

## Package Dependency Order (bottom-up)

```
shared → logging → context / memory / tasks / locks → agents → routing → orchestrator → core → vscode-extension
                                                                                          └──── ui ──────────────┘
```

## Tech Stack

- **Monorepo**: pnpm workspaces + Turborepo
- **Language**: TypeScript 5.5, strict mode
- **Schemas**: Zod (all runtime validation)
- **Events**: eventemitter3 (typed EventBus)
- **UI**: React 18 + Tailwind CSS + shadcn/ui + Framer Motion
- **Build**: esbuild (extension + webview), tsc (packages)
- **Quality**: ESLint + Prettier + Husky + lint-staged

## Adding a New Agent Provider

1. Create `packages/agents/src/providers/<name>.agent.ts` implementing `IAgent`
2. Add `AgentMetadata` with accurate `tokenCostPer1k`, `complexityRange`, `capabilities`
3. Register via `AgentRegistry.register()` in `packages/core/src/index.ts`
4. Add a Zod schema to `packages/shared/src/schemas/agent.schema.ts` if it has custom config

## Adding a New Task Type

1. Add the category to `TaskCategory` in `packages/shared/src/types/task.ts`
2. Add decomposition hints to `packages/tasks/src/task-decomposer.ts`
3. Add routing weights to `packages/routing/src/agent-router.ts`

## Current MVP State

See `memory/current_tasks.md` for what's done and what's next.
The MVP milestone is tracked at `memory/project_summary.md`.
