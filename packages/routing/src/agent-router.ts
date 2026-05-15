import type { AgentCapability, Task } from '@fermata/shared';
import { NoAgentAvailableError } from '@fermata/shared';
import { Logger } from '@fermata/logging';
import type { AgentRegistry, IAgent } from '@fermata/agents';

const log = Logger.create('agent-router');

export interface RoutingDecision {
  readonly agent: IAgent;
  readonly score: number;
  readonly reason: string;
}

export interface RoutingOptions {
  readonly disallowWorkers?: boolean;
  readonly preferLeaders?: boolean;
  readonly preferWorkers?: boolean;
}

export class AgentRouter {
  constructor(private readonly _registry: AgentRegistry) {}

  route(
    task: Task,
    excludeAgentIds: ReadonlySet<string> = new Set(),
    options: RoutingOptions = {},
  ): RoutingDecision {
    const complexity = task.estimatedComplexity;
    const required = task.requiredCapabilities ?? [];
    const restrictToLeaders = this._shouldRestrictToLeaders(excludeAgentIds, options);

    const available = this._registry
      .list({ availableOnly: true })
      .filter((agent) => !excludeAgentIds.has(agent.metadata.id))
      .filter(
        (agent) => !restrictToLeaders || this._registry.getRole(agent.metadata.id) === 'leader',
      );

    let candidates = available;

    const categoryLeaderMatches = available.filter((agent) => {
      const categories = this._registry.getCategories(agent.metadata.id);
      return (
        this._registry.getRole(agent.metadata.id) === 'leader' && categories.includes(task.category)
      );
    });
    const categoryWorkerMatches = available.filter((agent) => {
      const categories = this._registry.getCategories(agent.metadata.id);
      return (
        this._registry.getRole(agent.metadata.id) === 'worker' && categories.includes(task.category)
      );
    });
    const workerMatches = available.filter(
      (agent) => this._registry.getRole(agent.metadata.id) === 'worker',
    );
    const mainLeader = available.find((agent) => this._registry.isMainLeader(agent.metadata.id));
    let preferAdvancedLeader = categoryLeaderMatches.length > 0;
    let matchedMainLeader = false;
    let matchedWorkerCategory = false;

    if (options.preferWorkers === true && workerMatches.length > 0) {
      candidates = categoryWorkerMatches.length > 0 ? categoryWorkerMatches : workerMatches;
      matchedWorkerCategory = categoryWorkerMatches.length > 0;
      preferAdvancedLeader = false;
    } else if (preferAdvancedLeader) {
      candidates = categoryLeaderMatches;
    } else if (mainLeader) {
      candidates = [mainLeader];
      matchedMainLeader = true;
    } else {
      const leaderMatches = available.filter(
        (agent) => this._registry.getRole(agent.metadata.id) === 'leader',
      );
      if (leaderMatches.length > 0) {
        candidates = leaderMatches;
        preferAdvancedLeader = true;
      }

      if (leaderMatches.length === 0 && categoryWorkerMatches.length > 0)
        candidates = categoryWorkerMatches;
    }

    if (candidates.length === 0) {
      return this._fallbackToMostAdvanced(
        task,
        required,
        excludeAgentIds,
        options,
        'all filters removed every candidate',
      );
    }

    const scored = candidates
      .map((agent) => ({ agent, score: this._score(agent, complexity, required) }))
      .filter((candidate) => candidate.score > 0)
      .sort((a, b) => {
        if (preferAdvancedLeader || matchedMainLeader) {
          const maxComplexity =
            b.agent.metadata.complexityRange[1] - a.agent.metadata.complexityRange[1];
          if (maxComplexity !== 0) return maxComplexity;

          const minComplexity =
            b.agent.metadata.complexityRange[0] - a.agent.metadata.complexityRange[0];
          if (minComplexity !== 0) return minComplexity;

          const cost = a.agent.metadata.tokenCostPer1k - b.agent.metadata.tokenCostPer1k;
          if (cost !== 0) return cost;
        }

        if (Math.abs(a.score - b.score) < 0.01) {
          return tierOrder(a.agent.metadata.tier) - tierOrder(b.agent.metadata.tier);
        }
        return b.score - a.score;
      });

    if (scored.length === 0) {
      return this._fallbackToMostAdvanced(
        task,
        required,
        excludeAgentIds,
        options,
        'no candidate matched strict complexity/capability scoring',
      );
    }

    const best = scored[0];
    matchedWorkerCategory =
      this._registry.getRole(best.agent.metadata.id) === 'worker' &&
      this._registry.getCategories(best.agent.metadata.id).includes(task.category);
    const reason = buildReason(
      best.agent,
      complexity,
      required,
      best.score,
      preferAdvancedLeader
        ? task.category
        : matchedWorkerCategory
          ? `worker:${task.category}`
          : matchedMainLeader
            ? 'main-leader'
            : undefined,
    );

    log.info('agent selected', {
      taskId: task.id,
      agentId: best.agent.metadata.id,
      score: best.score.toFixed(3),
      complexity,
      category: task.category,
      matchedLeaderCategory: preferAdvancedLeader,
      matchedWorkerCategory,
      matchedMainLeader,
    });

    return { agent: best.agent, score: best.score, reason };
  }

  private _score(agent: IAgent, complexity: number, required: AgentCapability[]): number {
    const meta = agent.metadata;
    const [minC, maxC] = meta.complexityRange;

    if (complexity < minC - 10 || complexity > maxC + 10) return 0;

    const capabilityMatch =
      required.length === 0
        ? 1
        : required.filter((capability) => meta.capabilities.includes(capability)).length /
          required.length;

    if (capabilityMatch < 0.5) return 0;

    const complexityMatch = 1 - Math.abs(complexity - (minC + maxC) / 2) / 50;
    const maxCost = 0.02;
    const inverseCost =
      meta.tokenCostPer1k === 0 ? 1 : Math.max(0, 1 - meta.tokenCostPer1k / maxCost);

    return capabilityMatch * 0.4 + complexityMatch * 0.35 + inverseCost * 0.25;
  }

  private _fallbackToMostAdvanced(
    task: Task,
    required: AgentCapability[],
    excludeAgentIds: ReadonlySet<string>,
    options: RoutingOptions,
    reason: string,
  ): RoutingDecision {
    const fallback = this._registry
      .list({ availableOnly: true })
      .filter((agent) => !excludeAgentIds.has(agent.metadata.id))
      .filter(
        (agent) =>
          !this._shouldRestrictToLeaders(excludeAgentIds, options) ||
          this._registry.getRole(agent.metadata.id) === 'leader',
      )
      .map((agent) => ({ agent, score: this._fallbackScore(agent, required) }))
      .sort((a, b) => {
        const role =
          roleRank(
            this._registry.getRole(b.agent.metadata.id),
            this._registry.isMainLeader(b.agent.metadata.id),
            options.preferWorkers === true,
          ) -
          roleRank(
            this._registry.getRole(a.agent.metadata.id),
            this._registry.isMainLeader(a.agent.metadata.id),
            options.preferWorkers === true,
          );
        if (role !== 0) return role;

        const maxComplexity =
          b.agent.metadata.complexityRange[1] - a.agent.metadata.complexityRange[1];
        if (maxComplexity !== 0) return maxComplexity;

        const capability = b.score - a.score;
        if (capability !== 0) return capability;

        return a.agent.metadata.tokenCostPer1k - b.agent.metadata.tokenCostPer1k;
      });

    const best = fallback[0];
    if (!best) {
      throw new NoAgentAvailableError(
        task.id,
        task.estimatedComplexity,
        this._poolAvailabilitySummary(excludeAgentIds),
      );
    }

    log.warn('falling back to most advanced available agent', {
      taskId: task.id,
      agentId: best.agent.metadata.id,
      complexity: task.estimatedComplexity,
      category: task.category,
      reason,
      disallowWorkers: options.disallowWorkers === true,
      preferLeaders: options.preferLeaders === true,
      preferWorkers: options.preferWorkers === true,
    });

    return {
      agent: best.agent,
      score: best.score,
      reason: `${best.agent.metadata.name} selected as fallback: ${reason}`,
    };
  }

  private _fallbackScore(agent: IAgent, required: AgentCapability[]): number {
    if (required.length === 0) return 1;
    return (
      required.filter((capability) => agent.metadata.capabilities.includes(capability)).length /
      required.length
    );
  }

  private _shouldRestrictToLeaders(
    excludeAgentIds: ReadonlySet<string>,
    options: RoutingOptions,
  ): boolean {
    if (options.disallowWorkers === true) return true;
    if (options.preferLeaders !== true) return false;

    // Only restrict to leaders when at least one leader is both enabled AND actually reachable
    // (available = not busy and binary found). An enabled-but-unavailable leader (e.g. opencode not on
    // PATH) must not block worker fallback once all reachable leaders have been tried.
    return this._registry
      .listPoolState()
      .some(
        (item) =>
          item.enabled &&
          item.available &&
          item.role === 'leader' &&
          !excludeAgentIds.has(item.agent.metadata.id),
      );
  }

  private _poolAvailabilitySummary(excludeAgentIds: ReadonlySet<string>): string {
    const pool = this._registry.listPoolState();
    const enabled = pool.filter((item) => item.enabled);
    if (enabled.length === 0) return 'The active pool is empty.';

    const available = enabled.filter((item) => item.available);
    const unavailable = enabled.filter((item) => !item.available);
    const unavailableNames = unavailable.map((item) => item.agent.metadata.name).join(', ');
    const excludedNames = enabled
      .filter((item) => excludeAgentIds.has(item.agent.metadata.id))
      .map((item) => item.agent.metadata.name)
      .join(', ');

    return [
      `Enabled agents: ${enabled.length}`,
      `available: ${available.length}`,
      excludedNames ? `already failed this task: ${excludedNames}` : '',
      unavailableNames ? `unavailable or busy: ${unavailableNames}` : '',
    ]
      .filter(Boolean)
      .join('; ');
  }
}

function tierOrder(tier: string): number {
  return { local: 0, standard: 1, premium: 2 }[tier] ?? 3;
}

function roleRank(role: 'leader' | 'worker', isMainLeader: boolean, preferWorkers = false): number {
  if (preferWorkers) return role === 'worker' ? 3 : isMainLeader ? 2 : 1;
  if (isMainLeader) return 3;
  return role === 'leader' ? 2 : 1;
}

function buildReason(
  agent: IAgent,
  complexity: number,
  required: AgentCapability[],
  score: number,
  matchedRouteHint?: string,
): string {
  const meta = agent.metadata;
  const caps = required.length
    ? `covers ${required.filter((capability) => meta.capabilities.includes(capability)).length}/${required.length} required capabilities`
    : 'no specific capabilities required';
  const category = matchedRouteHint ? `, matched ${matchedRouteHint}` : '';
  return `${meta.name} (${meta.tier}) - ${caps}${category}, complexity ${complexity}/100 fits range [${meta.complexityRange[0]},${meta.complexityRange[1]}], score ${score.toFixed(3)}`;
}
