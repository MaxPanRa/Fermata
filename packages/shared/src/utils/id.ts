import { randomBytes } from 'node:crypto';

/** Generates a URL-safe random ID with optional prefix. */
export function generateId(prefix?: string): string {
  const random = randomBytes(8).toString('hex');
  return prefix ? `${prefix}_${random}` : random;
}

export function generateTaskId(): string {
  return generateId('task');
}

export function generateGraphId(): string {
  return generateId('graph');
}

export function generateLockId(): string {
  return generateId('lock');
}

export function generateAgentSessionId(): string {
  return generateId('session');
}
