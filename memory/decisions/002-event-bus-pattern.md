# ADR-002: Event Bus as the Communication Spine

## Status
Accepted

## Context
Multiple packages need to react to actions in other packages (e.g., memory updates when tasks complete, UI updates when agents are busy). Direct imports create circular dependencies and tight coupling.

## Decision
Use a **typed EventBus** (built on `eventemitter3`) as the single communication channel between packages at runtime.

- All events are typed in `FermataEventMap` in `@fermata/shared`
- Packages only emit and subscribe; they never import each other's classes directly
- The EventBus instance is created by `@fermata/orchestrator` and injected into all packages

## Consequences
- **Good**: Zero circular dependencies — packages only depend on `@fermata/shared` for event types
- **Good**: Easy to add new listeners without modifying emitters
- **Good**: EventBus calls can be recorded for replay/debugging
- **Trade-off**: Harder to trace event chains vs. direct calls (use structured logging to compensate)
- **Trade-off**: Type safety requires keeping `FermataEventMap` up to date
