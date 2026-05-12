import type { TokenUsage, TokenBudget } from '@fermata/shared';
import { estimateCostUsd } from '@fermata/shared';
import { Logger } from '@fermata/logging';

const log = Logger.create('token-tracker');

export class TokenTracker {
  private readonly _usages: TokenUsage[] = [];
  private _budget: TokenBudget = {
    totalBudget: Infinity,
    used: 0,
    remaining: Infinity,
    byAgent: {},
  };

  setBudget(totalBudget: number): void {
    this._budget = {
      totalBudget,
      used: this._budget.used,
      remaining: totalBudget - this._budget.used,
      byAgent: { ...this._budget.byAgent },
    };
  }

  record(usage: Omit<TokenUsage, 'timestamp'>): void {
    const entry: TokenUsage = { ...usage, timestamp: Date.now() };
    this._usages.push(entry);

    this._budget.used += usage.totalTokens;
    this._budget.remaining = Math.max(0, this._budget.totalBudget - this._budget.used);
    this._budget.byAgent[usage.agentId] =
      (this._budget.byAgent[usage.agentId] ?? 0) + usage.totalTokens;

    log.debug('tokens recorded', {
      agentId: usage.agentId,
      tokens: usage.totalTokens,
      cost: usage.costUsd,
      totalUsed: this._budget.used,
    });

    if (this._budget.remaining < this._budget.totalBudget * 0.1) {
      log.warn('token budget below 10%', { remaining: this._budget.remaining });
    }
  }

  getBudget(): Readonly<TokenBudget> {
    return this._budget;
  }

  getTotalCost(): number {
    return this._usages.reduce((sum, u) => sum + u.costUsd, 0);
  }

  getUsageByAgent(): Record<string, { tokens: number; costUsd: number }> {
    const result: Record<string, { tokens: number; costUsd: number }> = {};
    for (const u of this._usages) {
      if (!result[u.agentId]) result[u.agentId] = { tokens: 0, costUsd: 0 };
      result[u.agentId].tokens += u.totalTokens;
      result[u.agentId].costUsd += u.costUsd;
    }
    return result;
  }

  getHistory(): readonly TokenUsage[] {
    return this._usages;
  }

  reset(): void {
    this._usages.length = 0;
    this._budget = { totalBudget: this._budget.totalBudget, used: 0, remaining: this._budget.totalBudget, byAgent: {} };
  }
}
