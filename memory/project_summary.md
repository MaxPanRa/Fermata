# Fermata - Project Summary

## What

Fermata is a VS Code extension for multi-agent AI orchestration. It lets the user maintain a pool of local/login/subscription agents, route prompts by task type and complexity, and monitor active work from a compact sidepanel/webview.

## Why

The user wants practical multi-agent work without relying on API keys or per-token billing. Fermata should use existing CLI logins and local/subscription tools where possible, while still allowing sophisticated leader/worker routing.

## Core Value

- Use no-API-key agents by default.
- Let the user add/remove agents from a pool.
- Assign leaders, workers, categories, and a main leader.
- Route new prompts to idle leaders while other leaders work.
- Prevent workers from bouncing tasks to other workers.
- Show exactly what each task is doing and which agent is working.
- Provide stop controls and agent verification.
- Keep UI compact and visually aligned with VS Code theme.

## Current State

Status: active MVP implementation, not just scaffolding.

Implemented:

- CLI/login providers for Codex, Claude, OpenCode GO, OpenCode CLI, VS Code LM.
- Persistent user-managed pool.
- Pool/Add UI.
- Leader/Worker roles and Main Leader.
- Task categories per agent.
- Routing/fallback improvements.
- Stopper controls.
- Agent verification.
- Chat context forwarding.
- Compact chat and task tree UI.
- VS Code theme color mapping.
- Windows CLI spawn fixes for visible console windows.

Main next risks:

- Model ID correctness for OpenCode GO and Codex.
- Better Output channel diagnostics.
- Automated tests for routing and fallback behavior.
