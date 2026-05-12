import { FileLockConflictError, generateLockId } from '@fermata/shared';
import { Logger } from '@fermata/logging';

const DEFAULT_TTL_MS = 5 * 60 * 1000; // 5 minutes

export interface LockToken {
  readonly id: string;
  readonly filePath: string;
  readonly agentId: string;
  readonly taskId: string;
  readonly acquiredAt: number;
  readonly expiresAt: number;
  release(): void;
}

interface LockEntry {
  token: LockToken;
  timer: ReturnType<typeof setTimeout>;
}

const log = Logger.create('locks');

export class FileLockManager {
  private readonly _locks = new Map<string, LockEntry>();

  /**
   * Acquire an exclusive write lock on a file.
   * Throws FileLockConflictError if the file is already locked.
   */
  acquire(filePath: string, agentId: string, taskId: string, ttlMs = DEFAULT_TTL_MS): LockToken {
    this._evictExpired();

    const existing = this._locks.get(filePath);
    if (existing) {
      throw new FileLockConflictError(filePath, existing.token.agentId, agentId);
    }

    const now = Date.now();
    let released = false;

    const token: LockToken = {
      id: generateLockId(),
      filePath,
      agentId,
      taskId,
      acquiredAt: now,
      expiresAt: now + ttlMs,
      release: () => {
        if (!released) {
          released = true;
          this._release(filePath, token.id);
        }
      },
    };

    const timer = setTimeout(() => {
      log.warn('lock TTL expired — auto-releasing', { filePath, agentId, taskId });
      token.release();
    }, ttlMs);

    // Don't block process exit waiting for timers
    if (typeof timer === 'object' && 'unref' in timer) {
      timer.unref();
    }

    this._locks.set(filePath, { token, timer });

    log.debug('lock acquired', { filePath, agentId, taskId, lockId: token.id });
    return token;
  }

  /**
   * Acquire locks on multiple files atomically.
   * If any file is already locked, ALL acquisitions are rolled back.
   */
  acquireAll(
    filePaths: string[],
    agentId: string,
    taskId: string,
    ttlMs = DEFAULT_TTL_MS,
  ): LockToken[] {
    const acquired: LockToken[] = [];

    try {
      for (const filePath of filePaths) {
        acquired.push(this.acquire(filePath, agentId, taskId, ttlMs));
      }
      return acquired;
    } catch (err) {
      // Roll back any locks we successfully acquired
      for (const token of acquired) {
        token.release();
      }
      throw err;
    }
  }

  isLocked(filePath: string): boolean {
    const entry = this._locks.get(filePath);
    if (!entry) return false;
    if (Date.now() > entry.token.expiresAt) {
      this._release(filePath, entry.token.id);
      return false;
    }
    return true;
  }

  getOwner(filePath: string): Readonly<Pick<LockToken, 'agentId' | 'taskId' | 'expiresAt'>> | null {
    const entry = this._locks.get(filePath);
    if (!entry) return null;
    if (Date.now() > entry.token.expiresAt) {
      this._release(filePath, entry.token.id);
      return null;
    }
    return { agentId: entry.token.agentId, taskId: entry.token.taskId, expiresAt: entry.token.expiresAt };
  }

  lockedFiles(): string[] {
    this._evictExpired();
    return [...this._locks.keys()];
  }

  releaseAllByAgent(agentId: string): void {
    for (const [filePath, entry] of this._locks) {
      if (entry.token.agentId === agentId) {
        this._release(filePath, entry.token.id);
      }
    }
  }

  releaseAllByTask(taskId: string): void {
    for (const [filePath, entry] of this._locks) {
      if (entry.token.taskId === taskId) {
        this._release(filePath, entry.token.id);
      }
    }
  }

  private _release(filePath: string, lockId: string): void {
    const entry = this._locks.get(filePath);
    if (!entry || entry.token.id !== lockId) return;
    clearTimeout(entry.timer);
    this._locks.delete(filePath);
    log.debug('lock released', { filePath, lockId });
  }

  private _evictExpired(): void {
    const now = Date.now();
    for (const [filePath, entry] of this._locks) {
      if (now > entry.token.expiresAt) {
        log.warn('evicting expired lock', { filePath, agentId: entry.token.agentId });
        clearTimeout(entry.timer);
        this._locks.delete(filePath);
      }
    }
  }
}
