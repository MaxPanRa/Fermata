# ADR-003: IAgent Interface with Tiered Routing

## Status
Accepted

## Context
Different AI providers have different APIs, costs, capabilities, and context window sizes. The system must select the right agent without hard-coding decisions.

## Decision
Define a **`IAgent` interface** that all providers implement. Agents declare their own metadata (`tier`, `capabilities`, `tokenCostPer1k`, `complexityRange`). The `AgentRouter` uses this metadata to score and select agents per task.

Three tiers:
- `premium` — high capability, high cost (Claude, GPT-4)
- `standard` — mid capability, mid cost (Codex, Mistral)
- `local` — low/variable capability, near-zero cost (Ollama, OpenCode)

Routing formula weights: capability match (40%), complexity match (35%), inverse cost (25%).

## Consequences
- **Good**: Adding a new provider = implementing one interface
- **Good**: Routing logic is independent of any specific provider
- **Good**: Token cost tracking is automatic (all results include `tokensUsed`)
- **Trade-off**: Accurate `complexityRange` and `capabilities` metadata depends on provider authors
- **Trade-off**: Complexity estimation requires a calibration step per provider
