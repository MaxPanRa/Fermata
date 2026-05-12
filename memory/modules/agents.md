# Module: @fermata/agents

## Responsibility
Defines the `IAgent` interface, `AgentRegistry`, and provider implementations. All AI model interactions go through this package.

## Key Exports
- `IAgent` — the interface every provider must implement
- `BaseAgent` — abstract class with shared utilities (token estimation, error wrapping)
- `AgentRegistry` — singleton that holds registered agents
- `ClaudeAgent` — Anthropic Claude provider
- `OpenCodeAgent` — OpenCode/local provider stub

## AgentMetadata Fields
| Field | Description |
|-------|-------------|
| `id` | Unique string, e.g. `claude-3-5-sonnet` |
| `tier` | `premium \| standard \| local` |
| `capabilities` | Array of `AgentCapability` values |
| `tokenCostPer1k` | USD cost per 1000 tokens (input+output average) |
| `complexityRange` | `[min, max]` on 0-10 scale — tasks outside range are not routed here |
| `contextWindow` | Max tokens the model accepts |

## Adding a Provider
1. Extend `BaseAgent`
2. Implement `executeTask()` and `executeTaskStream()`
3. Set accurate `metadata`
4. Register in `@fermata/core`
