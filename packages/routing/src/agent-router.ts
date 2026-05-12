import type { Task, AgentCapability } from '@fermata/shared';
import { NoAgentAvailableError } from '@fermata/shared';
import { Logger } from '@fermata/logging';
import type { IAgent } from '@fermata/agents';
import type { AgentRegistry } from '@fermata/agents';

const log = Logger.create('agent-router');

export interface RoutingDecision {
  readonly agent: IAgent;
  readonly score: number;
  readonly reason: string;
}

/**
 * Selects the best agent for a task using a weighted scoring algorithm.
 *
 * Score = capabilityMatch × 0.40
 *       + complexityMatch × 0.35
 *       + inverseCostNormalized × 0.25
 *
 * Ties broken by tier preference: local > standard > premium (prefer cheaper).
 */
export class AgentRouter {
  constructor(private readonly _registry: AgentRegistry) {}

  route(task: Task): RoutingDecision {
    const complexity = task.estimatedComplexity;
    const required = task.requiredCapabilities ?? [];

    const candidates = this._registry.list({ availableOnly: true });

    if (candidates.length === 0) {
      throw new NoAgentAvailableError(task.id, complexity);
    }

    const scored = candidates
      .map((agent) => ({ agent, score: this._score(agent, complexity, required) }))
      .filter((c) => c.score > 0)
      .sort((a, b) => {
        if (Math.abs(a.score - b.score) < 0.01) {
          return tierOrder(a.agent.metadata.tier) - tierOrder(b.agent.metadata.tier);
        }
        return b.score - a.score;
      });

    if (scored.length === 0) {
      throw new NoAgentAvailableError(task.id, complexity);
    }

    const best = scored[0];
    const reason = buildReason(best.agent, complexity, required, best.score);

    log.info('agent selected', {
      taskId: task.id,
      agentId: best.agent.metadata.id,
      score: best.score.toFixed(3),
      complexity,
    });

    return { agent: best.agent, score: best.score, reason };
  }

  private _score(agent: IAgent, complexity: number, required: AgentCapability[]): number {
    const meta = agent.metadata;
    const [minC, maxC] = meta.complexityRange;

    // Hard filter: if the task complexity is outside the agent's range, exclude
    if (complexity < minC - 1 || complexity > maxC + 1) return 0;

    // Capability match: fraction of required capabilities this agent has
    const capabilityMatch =
      required.length === 0
        ? 1
        : required.filter((c) => meta.capabilities.includes(c)).length / required.length;

    if (capabilityMatch < 0.5) return 0; // must cover at least half

    // Complexity match: how well the task fits the agent's sweet spot
    const complexityMatch = 1 - Math.abs(complexity - (minC + maxC) / 2) / 5;

    // Inverse cost: normalize to 0–1; free agents score 1
    const MAX_COST = 0.02; // $0.02/1k tokens as practical ceiling
    const inverseCost = meta.tokenCostPer1k === 0 ? 1 : Math.max(0, 1 - meta.tokenCostPer1k / MAX_COST);

    return capabilityMatch * 0.4 + complexityMatch * 0.35 + inverseCost * 0.25;
  }
}

function tierOrder(tier: string): number {
  return { local: 0, standard: 1, premium: 2 }[tier] ?? 3;
}

function buildReason(
  agent: IAgent,
  complexity: number,
  required: AgentCapability[],
  score: number,
): string {
  const meta = agent.metadata;
  const caps = required.length
    ? `covers ${required.filter((c) => meta.capabilities.includes(c)).length}/${required.length} required capabilities`
    : 'no specific capabilities required';
  return `${meta.name} (${meta.tier}) — ${caps}, complexity ${complexity}/10 fits range [${meta.complexityRange[0]},${meta.complexityRange[1]}], score ${score.toFixed(3)}`;
}
