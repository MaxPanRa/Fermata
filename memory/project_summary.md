# Fermata — Project Summary

## What

A VSCode extension for multi-agent AI orchestration. It coordinates premium, standard, and local AI agents to execute software development tasks efficiently.

## Why

Premium AI models waste tokens on mechanical work. Fermata routes tasks by complexity and capability, reserving expensive models for reasoning and using cheap/local models for boilerplate, parsing, and transforms.

## Core Value Proposition

- Tasks decomposed into a DAG and executed in dependency order
- Each task routed to the optimal agent (by complexity, cost, capability)
- File locking prevents concurrent write conflicts
- Shared memory compressed by cheap agents, consumed by premium agents
- Zero waste: right agent, right task, right context

## MVP Milestone

- [ ] Agent registry (register, list, get by capability)
- [ ] Task graph creation and execution
- [ ] File lock manager
- [ ] Basic agent router (complexity scoring)
- [ ] Shared memory store (hot + warm layers)
- [ ] VSCode extension panel with task list
- [ ] Streaming output in webview
- [ ] Claude provider implementation
- [ ] OpenCode/local provider stub

## Project State

**Status**: Scaffolding phase — architecture established, implementations in progress.
**Started**: 2026-05-12
**Stack**: pnpm monorepo, TypeScript strict, Turborepo, React + Tailwind (webview), eventemitter3 (event bus), Zod (schemas)
