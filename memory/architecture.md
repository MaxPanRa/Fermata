# Fermata - Architecture

## Package Boundaries

```text
[apps/vscode-extension]
      |
      v
[@fermata/core]  public facade, no VS Code imports
      |
      +--> [@fermata/orchestrator]  EventBus + TaskGraph executor
      |       +--> [@fermata/routing]  AgentRouter
      |       +--> [@fermata/tasks]    TaskGraph + TaskDecomposer
      |       +--> [@fermata/locks]    FileLockManager
      |
      +--> [@fermata/agents]  AgentRegistry + providers
      +--> [@fermata/shared]  types/schemas
      +--> [@fermata/logging]
      +--> [@fermata/context]
      +--> [@fermata/memory]
      +--> [@fermata/mcp]

[@fermata/ui] React components consumed by the VS Code webview bundle
```

Rules:

- `packages/core` must not import `vscode`.
- `VsCodeLMAgent` receives a provider interface injected from the extension host.
- `packages/ui` should stay backend-agnostic.
- Respect `exactOptionalPropertyTypes`: use conditional spread for optional props.
- Stub promise methods should use `Promise.resolve()` rather than `async` with no await.

## Extension/Webview Flow

```text
VS Code command/view
  -> IPCBridge
  -> FermataCore
  -> Orchestrator
  -> AgentRouter
  -> Agent provider
  -> EventBus events
  -> IPCBridge
  -> Webview React state
```

Key webview events:

- `agents:list`
- `agents:catalog`
- `agent:busy`
- `agent:free`
- `agent:verification`
- `task:started`
- `task:progress`
- `task:completed`
- `task:failed`
- `task:cancelled`
- `orchestrator:idle`

## Task Graph

Tasks are a DAG:

- Nodes: `Task`
- Edges: `dependencies`
- Ready tasks run when dependencies are complete.
- Downstream work is blocked/cancelled if upstream fails.
- Active tasks are shown in the Tasks tab as a connected tree/diagram.

## Routing Model

Inputs:

- agent enabled/available state
- role: leader or worker
- optional main leader
- task category/type
- task complexity, now 1-100
- agent capability list
- agent complexity range
- token cost/tier
- exclude list for failed attempts

Behavior:

- Prefer category-matching leaders.
- If no category leader matches, prefer available main leader.
- If no main leader is available, prefer available leaders.
- If no leader is available and workers are allowed, workers may be used.
- Workers must not hand off to other workers. After a worker attempt fails, fallback disallows workers.
- If strict capability/complexity scoring finds nothing, fallback to the most advanced available eligible agent.
- If one leader is busy, a new chat prompt may use another idle leader.

## Agent Pool

The pool is user-managed and persisted:

- Add/remove agents from catalog.
- Assign Leader/Worker.
- Assign task categories.
- Select optional Main Leader.
- Verify/test an agent.

API-key agents exist in code but are hidden from the standard Add catalog because the product preference is no API keys.

## CLI Execution

Providers use `resolveBinArgs()` to resolve npm wrappers/native binaries.

Windows notes:

- Always pass `windowsHide: true` to `spawn`.
- Avoid `.cmd`/`.ps1` when possible.
- Codex must launch native `codex.exe` directly. The JS wrapper spawns a child native process with inherited stdio and can show a console window.
- OpenCode GO should use hidden spawns for both server and run commands.

## UI Layout

Chat tab:

- Header/tabs.
- Run Tree above chat, about one third vertical.
- Chat below.
- Chat input remains usable while a task is running if another leader is idle.
- Chat status bubbles show current step and assigned agent.

Tasks tab:

- Active task flow only.
- Shows prompt/root node and connected agent/task nodes.
- Empty when nothing is active.

Agents tab:

- Compact Pool/Add panel.
- Role switch and main leader controls.
- Category assignment chips/select.
- Test/verification control.

## Theme

The webview should not hardcode a separate color scheme.
Use VS Code CSS variables:

- `--vscode-editor-background`
- `--vscode-foreground`
- `--vscode-descriptionForeground`
- `--vscode-panel-border`
- `--vscode-input-background`
- `--vscode-button-background`
- `--vscode-focusBorder`
- status colors such as error/warning/testing icons

The HTML host maps existing Tailwind utility classes to these variables.
