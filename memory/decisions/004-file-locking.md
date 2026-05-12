# ADR-004: File Locking with LockTokens

## Status
Accepted

## Context
Multiple agents may attempt to write to the same file concurrently. Without coordination, writes will race and produce corrupted or overwritten output.

## Decision
Implement a **`FileLockManager`** that issues `LockToken`s before any agent can write to a file. The token has a TTL (default 5 minutes). When the agent finishes, it calls `token.release()`. If the TTL expires, the lock auto-releases to prevent deadlocks.

- Acquiring a lock on an already-locked file throws `FileLockConflictError`
- The orchestrator wraps all agent `executeTask()` calls with lock acquisition/release
- Agents declare `filePaths` in their task; the orchestrator locks all of them upfront

## Consequences
- **Good**: No concurrent write conflicts
- **Good**: TTL prevents permanent deadlocks from crashed agents
- **Good**: Lock ownership is visible in the UI (task graph shows which agent holds which file)
- **Trade-off**: Tasks that touch many files may queue up; parallel execution is reduced
- **TODO**: Implement lock queuing (tasks wait for lock rather than failing immediately)
- **TODO**: Snapshot files before locking for rollback support
