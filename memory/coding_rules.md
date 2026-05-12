# Fermata — Coding Rules

## TypeScript

- Strict mode always on (`strict: true` in tsconfig)
- No `any` — use `unknown` + type narrowing
- `exactOptionalPropertyTypes: true` — no `undefined` sneaking through optional fields
- Prefer `type` over `interface` for unions and mapped types; use `interface` for extendable contracts (IAgent, etc.)
- Use `const` assertions for literal types: `as const`
- Zod schemas are the source of truth for runtime types; TypeScript types are inferred via `z.infer<>`

## Imports

- Barrel imports (`index.ts`) from each package only
- No circular imports — follow the dependency order in architecture.md
- Use `type` keyword for type-only imports: `import type { Task } from '@fermata/shared'`
- Path aliases configured in each package's `tsconfig.json`

## Error Handling

- Use typed error classes extending `FermataError` base from `@fermata/shared`
- Never swallow errors silently — log at minimum
- Async functions must either `await` and handle, or propagate via `throw`
- EventBus events have corresponding `*:error` variants for failures

## Naming Conventions

- Classes: `PascalCase`
- Interfaces: `IPascalCase` (prefix I for injectable/implementable contracts)
- Types: `PascalCase`
- Files: `kebab-case.ts`
- Constants: `SCREAMING_SNAKE_CASE`
- Private class members: `_camelCase` prefix
- Zod schemas: `camelCaseSchema` (e.g., `taskSchema`, `agentMetadataSchema`)

## Comments

- No inline comments explaining *what* — code should be self-explanatory
- Comments only for *why*: non-obvious constraints, workarounds, subtle invariants
- Every exported function/class gets a JSDoc `@param` + `@returns` if non-obvious

## Testing

- Unit tests co-located: `src/foo.ts` → `src/foo.test.ts`
- Integration tests in `tests/` at package root
- Use real implementations, not mocks, for `@fermata/*` internals
- Mock only external API calls (AI providers)

## Async Patterns

- Prefer `async/await` over `.then()` chains
- Use `Promise.all()` for concurrent independent operations
- Use `Promise.allSettled()` when partial failure is acceptable
- Never `await` in a loop when operations are independent — batch them

## React (packages/ui + webview)

- Functional components only
- Custom hooks for shared logic
- No prop drilling > 2 levels — use context or component composition
- Tailwind for all styling — no inline styles, no CSS modules
- shadcn/ui components as the base; customize via Tailwind variants
- Framer Motion for animations — keep durations under 300ms

## What to Avoid

- No `console.log` in production code — use `@fermata/logging`
- No `require()` — ESM only (`import`/`export`)
- No default exports in packages — only named exports
- No VSCode imports in `packages/` — only in `apps/vscode-extension`
- No direct file system access outside `@fermata/locks` workflow
