# Current Tasks

> Updated: 2026-05-12

## In Progress

- [x] Monorepo scaffolding (pnpm + Turborepo)
- [x] Root config (TypeScript, ESLint, Prettier, Husky)
- [x] Shared memory system (/memory/)
- [ ] packages/shared — types and Zod schemas
- [ ] packages/logging — structured logger
- [ ] packages/agents — IAgent, registry, providers
- [ ] packages/tasks — TaskGraph, TaskDecomposer
- [ ] packages/locks — FileLockManager
- [ ] packages/routing — AgentRouter, ComplexityEstimator
- [ ] packages/orchestrator — EventBus, Orchestrator
- [ ] packages/context — ContextManager, TokenTracker
- [ ] packages/memory — MemoryStore
- [ ] packages/core — FermataCore facade
- [ ] packages/mcp — MCP client stub
- [ ] packages/ui — React components (TaskGraph, AgentPanel, ChatPanel)
- [ ] apps/vscode-extension — extension entry, webview, commands, tree views

## Next Up (Post-Scaffold)

- [ ] Claude provider implementation (packages/agents/src/providers/claude.agent.ts)
- [ ] Streaming UI in webview
- [ ] Task decomposition heuristics
- [ ] Complexity estimation (local heuristic + optional LLM)
- [ ] Token tracking integration
- [ ] File lock tests
- [ ] Task graph tests
- [ ] E2E test: "generate Angular table" → task decomposition → agent routing

## Blocked

_(none)_

## Completed

- [x] Initial project concept and architecture design (2026-05-12)
- [x] README.md and README_AI.md
