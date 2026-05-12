# Fermata

> Advanced multi-agent AI orchestration for Visual Studio Code.

Fermata is a VSCode extension that coordinates multiple AI agents to tackle complex development tasks. It separates **intelligence** from **execution** — premium agents plan and validate, while local/cheap agents handle the heavy lifting.

---

## The Problem

Modern AI coding tools waste expensive tokens on boilerplate. A $0.015/1k-token model writing 500 lines of Angular scaffolding is expensive, slow, and unnecessary. Fermata routes tasks to the right agent at the right cost.

## How It Works

```
User Request
    │
    ▼
┌───────────────┐    complexity < 4    ┌─────────────┐
│   Fermata     │──────────────────────▶  OpenCode   │  local / cheap
│  Orchestrator │                      └─────────────┘
│               │    complexity 4-7    ┌─────────────┐
│  Task Graph   │──────────────────────▶   Codex     │  standard
│  + Router     │                      └─────────────┘
│               │    complexity > 7    ┌─────────────┐
└───────────────┘──────────────────────▶   Claude    │  premium
                                       └─────────────┘
```

1. **Decompose** — the orchestrator breaks your request into a task graph (DAG)
2. **Route** — each task is scored against agent capabilities, tier, and token cost
3. **Lock** — files are claimed before writing; no two agents touch the same file
4. **Execute** — agents run concurrently where dependencies allow
5. **Integrate** — results are merged and shared memory is updated

---

## Architecture

```
fermata/
├── apps/
│   └── vscode-extension/      # VSCode UI, commands, webview panels
├── packages/
│   ├── core/                  # Public API — composes all packages
│   ├── orchestrator/          # Task scheduling, event bus
│   ├── agents/                # Agent interface, registry, providers
│   ├── routing/               # Complexity estimation, agent selection
│   ├── tasks/                 # Task graph (DAG), decomposition
│   ├── memory/                # Shared memory, compression
│   ├── context/               # Context building, token tracking
│   ├── locks/                 # File ownership, deadlock prevention
│   ├── mcp/                   # Model Context Protocol client
│   ├── shared/                # Types, schemas, utilities
│   ├── logging/               # Structured logging, observability
│   └── ui/                    # Shared React components
└── memory/                    # Shared AI memory (markdown)
```

The extension communicates with `@fermata/core` through an `IPCBridge`. The core has **zero VSCode dependencies** — it can run standalone, in a CLI, or as a server.

---

## Quick Start

```bash
# Prerequisites: Node >=20, pnpm >=9
pnpm install
pnpm build

# Development (watch mode)
pnpm dev
```

To run the extension in VSCode:
1. Open this repo in VSCode
2. Press `F5` to launch the Extension Development Host
3. Open the Fermata panel from the Activity Bar

---

## Agent Tiers

| Tier | Examples | Best For |
|------|----------|----------|
| `premium` | Claude, GPT-4, Gemini Ultra | Architecture, reasoning, validation, UX decisions |
| `standard` | Codex, GPT-3.5, Mistral | Refactoring, optimization, integration |
| `local` | Ollama, OpenCode, local LLMs | Boilerplate, parsing, transforms, summaries |

---

## Shared Memory

Memory lives in `/memory/` as structured markdown files, readable by any agent:

- `project_summary.md` — what this project is
- `architecture.md` — structural decisions
- `coding_rules.md` — conventions and constraints
- `current_tasks.md` — active work
- `decisions/` — ADRs (Architecture Decision Records)
- `modules/` — per-package documentation

Cheap agents can compress and summarize memory to reduce token cost for premium agents.

---

## Contributing

See [docs/contributing.md](docs/contributing.md).

---

## License

MIT
