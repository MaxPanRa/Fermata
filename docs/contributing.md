# Contributing to Fermata

## Prerequisites

- Node.js >= 20
- pnpm >= 9 (`npm i -g pnpm`)

## Setup

```bash
git clone <repo>
cd fermata
pnpm install
pnpm build
```

## Development

```bash
# Watch all packages
pnpm dev

# Build once
pnpm build

# Type-check all packages
pnpm typecheck

# Lint
pnpm lint

# Format
pnpm format
```

## Running the Extension

1. Open this repo in VSCode
2. Press `F5` — launches Extension Development Host
3. Open the Fermata panel from the Activity Bar (music note icon)

## Adding a New Package

1. Create `packages/<name>/package.json` with name `@fermata/<name>`
2. Create `packages/<name>/tsconfig.json` extending `../../tsconfig.base.json`
3. Create `packages/<name>/tsconfig.build.json` excluding test files
4. Create `packages/<name>/src/index.ts`
5. Add to the dependency graph in `memory/architecture.md`

## Adding a New Agent Provider

See `memory/modules/agents.md` for the full guide.

## Commit Style

```
feat: add Gemini provider
fix: release locks on agent timeout
docs: add MCP integration guide
refactor: split orchestrator into scheduler + dispatcher
test: add task graph cycle detection tests
```

## Pull Requests

- Keep PRs focused — one feature or fix per PR
- Update `memory/current_tasks.md` if you close a task
- Add an ADR in `memory/decisions/` for significant architectural changes
