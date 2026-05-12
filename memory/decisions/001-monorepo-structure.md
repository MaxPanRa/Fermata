# ADR-001: Monorepo with pnpm + Turborepo

## Status
Accepted

## Context
Fermata has a VSCode extension (UI layer) and a backend core that must remain decoupled. Multiple packages need to share types without circular dependencies.

## Decision
Use a **pnpm workspace monorepo** with **Turborepo** for task orchestration.

- pnpm: symlink-based `node_modules`, strict isolation, fast installs, `workspace:*` protocol
- Turborepo: incremental builds, caching, parallel task execution across packages
- All packages under `packages/`, all apps under `apps/`

## Consequences
- **Good**: Single repo, unified TypeScript config, shared tooling, easy cross-package refactors
- **Good**: Turborepo caching means `pnpm build` only rebuilds changed packages
- **Good**: `workspace:*` makes cross-package imports type-safe and refactor-friendly
- **Trade-off**: Initial setup complexity vs. a flat project
- **Trade-off**: All contributors need pnpm (not npm/yarn)
