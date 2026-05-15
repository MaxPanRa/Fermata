# Current Tasks

> Updated: 2026-05-13

## Recently Completed

- [x] Implemented no-API-key agent providers:
  - Codex CLI
  - Claude CLI
  - OpenCode GO
  - OpenCode CLI
  - VS Code LM / Copilot
- [x] Hid API-key agents from normal Add catalog.
- [x] Added user-managed persistent agent pool.
- [x] Added Pool/Add split in Agents UI.
- [x] Added Leader/Worker role controls.
- [x] Added Main Leader selection.
- [x] Added task-type/category assignment per agent.
- [x] Added routing preference for category-matching leaders.
- [x] Added fallback to the most advanced available agent when strict matching fails.
- [x] Prevented worker-to-worker fallback loops.
- [x] Added task stop controls and stop-all.
- [x] Added agent verification/test flow with richer diagnostics.
- [x] Added chat conversation context forwarding.
- [x] Made chat scroll and compact layout work better.
- [x] Moved Run Tree above chat and kept Tasks tab as active flow diagram.
- [x] Added active task tree/diagram with visible connector lines.
- [x] Added chat status bubbles that show step, agent, type, and complexity.
- [x] Added VS Code theme color mapping for the webview.
- [~] Attempted OpenCode/Codex visible CMD window fixes by hiding spawns and resolving native executables, but Codex still opens a visible CMD in the Extension Development Host as of 2026-05-13.
- [x] Stabilized Codex CLI provider output: run `codex exec` with JSON events, disabled plugin/shell snapshot startup noise, ignored stdin, and parsed final `agent_message` text. Direct provider verification returns `OK`.

## In Progress / Next

- [ ] Verify every OpenCode GO model ID against actual `opencode` behavior.
- [ ] Fix agent Test/Verify flow. Codex direct provider verification now passes; re-test the VS Code UI and continue with Claude/OpenCode.
- [ ] Fix Codex CLI Windows console behavior. Codex still opens a visible CMD/conhost window.
- [ ] Fix root prompt routing leak: top-level chat prompts still fall from leaders to workers such as OpenCode GO / Big Pickle even when this should not happen.
- [ ] Improve Output channel logging so failed agents show exact command/exit/stderr details.
- [ ] Make the Test button surface more provider-specific details in the UI.
- [ ] Confirm Codex CLI model names for `gpt-5.5`, `gpt-5.4`, `gpt-5.4-mini`, `gpt-5.3-codex`, `gpt-5.2`.
- [ ] Keep refining routing so new prompts choose idle leaders until all leaders are busy.
- [ ] Persist/restore chat and task state if desired.
- [ ] Add tests for router fallback, no worker-to-worker routing, and leader availability behavior.

## Known Problem Areas

- Agent Test buttons previously failed broadly. Codex direct provider execution now returns clean output, but the VS Code UI and the visible CMD behavior still need re-test.
- Chat prompts such as "hola!", "Hola!", "Holo!", "como se llama el papa de AMLO?", and math/counting prompts all fail with "No agent available..." after trying Claude Sonnet CLI, OpenCode GO, Codex, and Big Pickle.
- A root prompt can still travel from Claude leader to OpenCode GO / Big Pickle workers; this violates the intended leader-first routing policy.
- Big Pickle appears to wait for Codex/leader failure and then the task can bounce back toward leaders; investigate orchestrator retry state and `preferLeaders`/worker fallback semantics.
- OpenCode GO model display names can differ from run IDs.
- Some CLI providers can exit code 0 with no useful output; diagnostics should treat empty output as failure.
- Codex CLI wrapper opens visible console on Windows if launched via `codex.js`; Fermata resolves native `codex.exe` and now parses JSON output, but the visible CMD issue in VS Code still needs confirmation after rebuild.
- VS Code webviews should keep using theme variables, not hardcoded dark palettes.
