# Decision 007: Hide Windows CLI Consoles

## Status

Accepted.

## Context

OpenCode and Codex opened visible CMD/conhost windows during execution on Windows. This is disruptive inside VS Code.

## Decision

All CLI providers should spawn processes with `windowsHide: true` and avoid shell wrappers when possible.

Use `resolveBinArgs()` to prefer native executables on Windows:

- OpenCode GO: native `opencode.exe`
- Codex CLI: native `@openai/codex-win32-x64/.../codex.exe`
- Claude CLI: native `claude.exe` where available

Codex specifically must avoid launching `codex.js` because that wrapper spawns the native binary with inherited stdio and can show a visible console even if the parent Node process is hidden.

## Consequences

- Diagnostics should record the resolved binary path and redacted args.
- New CLI providers must go through the spawn helper.
- Avoid `.cmd`, `.bat`, `.ps1`, or `shell: true` unless there is no native/script-safe alternative.
