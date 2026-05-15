# Decision 005: No-API-Key Agents First

## Status

Accepted.

## Context

The user wants Fermata to run useful agents without requiring API keys or per-token billing. They already use tools such as Codex, Claude Code, OpenCode GO, and VS Code/Copilot.

## Decision

Fermata should prioritize agents that use existing login/subscription flows:

- Codex CLI
- Claude CLI
- OpenCode GO
- OpenCode CLI
- VS Code LM / GitHub Copilot

API-key providers may remain implemented but should be hidden from the normal Add catalog unless intentionally exposed later.

## Consequences

- Provider diagnostics matter more because external CLIs can fail for install/login/model-name reasons.
- The UI should include Test/Verify controls.
- Model catalog entries must distinguish display names from actual CLI model IDs.
- Persistent pool settings are important because users will curate which logged-in agents are currently usable.
