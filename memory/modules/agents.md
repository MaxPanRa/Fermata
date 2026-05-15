# Module: @fermata/agents

## Responsibility

Defines agent abstractions, provider implementations, registry state, roles, categories, and CLI spawn helpers.

## Key Files

- `src/base-agent.ts`
- `src/agent-registry.ts`
- `src/providers/codex-cli.agent.ts`
- `src/providers/claude-cli.agent.ts`
- `src/providers/opencode-go.agent.ts`
- `src/providers/opencode-cli.agent.ts`
- `src/providers/vscode-lm.agent.ts`
- `src/utils/spawn-bin.ts`

## Important Types

- `IAgent`
- `BaseAgent`
- `AgentRegistry`
- `AgentPoolState`
- `AgentTaskResult`
- `AgentStreamChunk`

## Agent Metadata

Important fields:

- `id`
- `name`
- `provider`
- `tier`
- `capabilities`
- `tokenCostPer1k`
- `complexityRange` on 1-100 scale
- `contextWindow`
- `supportsStreaming`
- `description`

## Registry State

`AgentRegistry` tracks:

- registered agents
- enabled/disabled state
- disabled reason
- role: `leader` or `worker`
- optional main leader
- assigned task categories
- availability from `agent.isAvailable()`

Default role:

- agents with high max complexity or architecture capability become leaders
- others default to workers

## Providers

### Codex CLI

- Uses existing Codex login; no API key.
- Models in catalog include `gpt-5.5`, `gpt-5.4`, `gpt-5.4-mini`, `gpt-5.3-codex`, `gpt-5.2`.
- On Windows, an attempt was made to resolve directly to native `@openai/codex-win32-x64/.../codex.exe` to avoid visible console windows, but the user still observes a visible CMD when Codex runs in VS Code.
- Runs `codex exec` with `--json --color never`, disables Codex `plugins` and `shell_snapshot` startup features, ignores stdin, and parses `item.completed` / `agent_message` events so stdout process cleanup lines do not pollute chat output.
- Retry with default model if a requested model is rejected by the CLI.
- Current observed problem: direct provider verification returns `OK`, but the VS Code UI and visible CMD behavior still need re-test.

### Claude CLI

- Uses existing Claude Code login; no API key.
- Spawns `claude -p <prompt> --model <model> --output-format stream-json`.
- Current observed problem: Claude CLI agent tests still fail. Verify CLI flags, stdin handling, model IDs, PATH resolution, and JSON parsing.

### OpenCode GO

- Uses `OPENCODE_BIN` if provided.
- Starts/attaches `opencode serve`.
- Runs `opencode run` with selected OpenCode GO model.
- Must use exact model IDs, not display labels.
- Add `--print-logs` / diagnostic args where useful.
- Current observed problem: OpenCode GO tests still fail and may output logs instead of final assistant text. Verify `--format json`, stdout/stderr parsing, attach server health, and model IDs.

### VS Code LM

- Uses injected VS Code LM provider.
- Uses GitHub Copilot subscription.
- No API key.

## Diagnostics

Provider failures should include:

- provider name
- binary path
- redacted args
- model
- exit code
- signal
- stderr preview
- stdout char count
- spawn error if any

`verifyAgent()` should be available from the UI and return enough details for debugging.

Current verification status (2026-05-13):

- All visible agent tests are failing.
- The UI shows short red messages but the VS Code Output channel has not been sufficiently useful.
- The next debugging pass should make verification capture exact command, cwd, env-relevant values, resolved binary, args, stdout preview, stderr preview, exit code, signal, timeout/cancel state, and parsed output.

## Spawn Rules

Use `resolveBinArgs()`:

- Prefer native `.exe` over `.cmd`/`.ps1` on Windows.
- Use `process.execPath` for JS entrypoints only when a native executable is not preferable.
- Always use `windowsHide: true` in provider `spawn` calls.
- Avoid shells unless absolutely necessary.
