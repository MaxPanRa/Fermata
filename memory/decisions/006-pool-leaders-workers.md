# Decision 006: User-Managed Pool with Leaders and Workers

## Status

Accepted.

## Context

The user wants to enable/disable and remove/add agents from a pool through the sidepanel. They also want large models vs small models, and leaders vs workers, with task-type assignment.

## Decision

Fermata uses a persistent user-managed pool:

- Agents can be added from catalog or removed from pool.
- Agents have role `leader` or `worker`.
- One optional Main Leader can be selected.
- Agents can be assigned task categories such as design, planning, analysis, implementation, testing, documentation, review, refactoring, architecture, boilerplate.
- Top-level prompts should prefer matching leaders.
- If a leader is busy, new prompts can go to other idle leaders.
- Workers do not hand off to other workers.
- If strict complexity matching fails, router falls back to the most advanced available eligible agent.

## Consequences

- Chat input should only block when all leaders are busy.
- UI must show active agent/task state clearly.
- Router tests should cover category leader selection, main leader selection, fallback, and no worker-to-worker loops.
