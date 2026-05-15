---
name: project-fermata
description: Fermata VSCode extension - multi-agent AI orchestration, stack, architecture, agent roster, current state
metadata:
  type: project
  updated: 2026-05-13
---

# Fermata - VSCode Multi-Agent AI Orchestration

## Stack

- Monorepo: pnpm workspaces + Turborepo
- Strict TypeScript with `exactOptionalPropertyTypes`
- `apps/vscode-extension`: VSCode extension, esbuild to CJS, React webview bundle
- `packages/agents`: agent providers, registry, CLI spawn helpers
- `packages/core`: `FermataCore` facade, no direct VS Code imports
- `packages/orchestrator`: EventBus + DAG executor
- `packages/tasks`: task graph/decomposer/complexity heuristics
- `packages/routing`: `AgentRouter`
- `packages/shared`: types and Zod schemas
- `packages/ui`: React UI components for chat, agents, and tasks

## User Preference

- Primary goal: run useful agents without API keys.
- Prefer CLI/login/subscription flows:
  - Codex CLI via existing Codex/ChatGPT login
  - Claude CLI via Claude Code login
  - OpenCode GO via `OPENCODE_BIN`
  - VS Code LM via GitHub Copilot
- API-key agents should stay hidden from the Add UI unless explicitly re-enabled later.

## Current Agent Providers

| Provider           | File                                                  | Auth                  | Notes                                                                                                 |
| ------------------ | ----------------------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------- |
| `CodexCliAgent`    | `packages/agents/src/providers/codex-cli.agent.ts`    | Codex CLI login       | Intended to use native Windows `codex.exe`, but visible CMD still appears in VS Code as of 2026-05-13 |
| `ClaudeCliAgent`   | `packages/agents/src/providers/claude-cli.agent.ts`   | Claude CLI login      | Spawns `claude -p ... --output-format stream-json`                                                    |
| `OpenCodeGoAgent`  | `packages/agents/src/providers/opencode-go.agent.ts`  | OpenCode GO login/API | Starts/attaches `opencode serve`, runs `opencode run`                                                 |
| `OpenCodeCliAgent` | `packages/agents/src/providers/opencode-cli.agent.ts` | OpenCode login        | Basic CLI run provider                                                                                |
| `VsCodeLMAgent`    | `packages/agents/src/providers/vscode-lm.agent.ts`    | Copilot subscription  | Uses injected `vscode.lm.selectChatModels()`                                                          |
| API agents         | OpenAI/Claude/OpenCode API files                      | API keys              | Implemented but hidden from normal catalog                                                            |

## OpenCode GO Model IDs

Known valid model IDs use OpenCode GO names such as:

- `opencode-go/glm-5.1`
- `opencode-go/glm-5`
- `opencode-go/kimi-k2.6`
- `opencode-go/kimi-k2.5`
- `opencode-go/deepseek-v4-pro`
- `opencode-go/deepseek-v4-flash`
- `opencode-go/mimo-v2.5-pro`
- `opencode-go/mimo-v2.5`
- `opencode-go/minimax-m2.7`
- `opencode-go/minimax-m2.5`
- `opencode-go/qwen3.6-plus`
- `opencode-go/qwen3.5-plus`

Important: display names may differ from model IDs. Do not derive run IDs from labels like "Big Pickle" unless verified.

## Pool and Routing Behavior

- Agents live in a user-managed pool persisted between sessions.
- The Agent tab has Pool/Add views.
- Agents can be removed from the pool and added back from catalog.
- Agents have roles:
  - `leader`: can receive new top-level prompts and decide/execute.
  - `worker`: executes delegated/routed work.
- A Main Leader can be selected.
- Workers must not talk to other workers. If a worker attempt fails, fallback should prefer leaders only.
- If no agent matches by complexity, route to the most advanced available fallback instead of hanging.
- If one leader is busy and another leader is idle, the chat input should remain usable; new prompts should go to another idle leader until all leaders are busy.
- If all leaders are busy, the chat input is temporarily disabled with an "all leaders are working" placeholder.

## UI State

- Fermata has a VS Code activity bar container and can also appear as a webview panel.
- Chat tab:
  - Run Tree is above chat, taking about 1/3 vertical space.
  - Chat remains compact/minimal.
  - Chat bubbles now show task status, current step, assigned agent, type, and complexity.
  - Assistant output shows readable agent names, not only internal IDs.
- Tasks tab:
  - Shows active prompt flow as a tree/diagram with connection lines.
  - Empty when there are no active prompts.
  - Includes Stop controls for running tasks.
- Agents tab:
  - Compact pool cards.
  - Role switch/toggle for Leader vs Worker.
  - Main leader selector.
  - Category/task-type assignment.
  - Agent verification/test button with diagnostic details.
- Theme:
  - Webviews map Tailwind-like UI colors to VS Code CSS variables.
  - Uses variables such as `--vscode-editor-background`, `--vscode-foreground`, `--vscode-descriptionForeground`, `--vscode-panel-border`, `--vscode-button-background`, `--vscode-focusBorder`, and status colors.

## CLI Spawn Notes

- Use `resolveBinArgs()` in `packages/agents/src/utils/spawn-bin.ts`.
- On Windows, visible console windows were a recurring issue.
- `windowsHide: true` is set in provider spawns.
- Codex required a special fix attempt: launching `codex.js` opened a child native console because the wrapper used `stdio: "inherit"` without `windowsHide`. Fermata resolves Codex directly to native `@openai/codex-win32-x64/.../codex.exe`, runs `codex exec` with JSON events and startup-noise features disabled, and parses the final agent message. Direct provider verification returns `OK`; the visible CMD behavior still needs a VS Code Extension Development Host re-test.
- OpenCode GO should also spawn with `windowsHide: true`.

## Diagnostics

- `verifyAgent()` exists for testing agents from the UI.
- Agent task results can carry metadata/diagnostic details.
- CLI providers should include command, args with prompt redacted, exit code, signal, stderr preview, and spawn errors.
- Output panel should show useful Fermata logs, not only activation messages.

## Build and Verification

Use:

```powershell
pnpm --dir .\apps\vscode-extension typecheck
pnpm --dir .\apps\vscode-extension build
```

Both commands have been used successfully after recent webview/provider changes.

## Known Risks / Follow-ups

- All agent Test buttons are still failing as of 2026-05-13; fix verification before trusting provider health.
- Root prompt routing still falls through to workers like OpenCode GO / Big Pickle after leader failures, even when workers should not handle top-level prompts while leaders exist.
- Verify all OpenCode GO display labels against actual model IDs.
- Confirm Codex model names accepted by installed CLI; retry-with-default-model exists for unsupported model errors.
- Improve logs in VS Code Output for provider failures.
- Keep chat follow-up context stable across messages and across same/different leaders.
- Continue making UI more compact and aligned to VS Code theme.
