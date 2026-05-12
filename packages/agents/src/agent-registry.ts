import type { AgentCapability, AgentTier } from '@fermata/shared';
import { AgentNotFoundError } from '@fermata/shared';
import { Logger } from '@fermata/logging';
import type { IAgent } from './base-agent.js';

export interface AgentFilter {
  tier?: AgentTier;
  capabilities?: AgentCapability[];
  availableOnly?: boolean;
  minComplexity?: number;
  maxComplexity?: number;
}

const log = Logger.create('agent-registry');

export class AgentRegistry {
  private readonly _agents = new Map<string, IAgent>();

  register(agent: IAgent): void {
    if (this._agents.has(agent.metadata.id)) {
      log.warn('agent already registered, overwriting', { agentId: agent.metadata.id });
    }
    this._agents.set(agent.metadata.id, agent);
    log.info('agent registered', {
      agentId: agent.metadata.id,
      tier: agent.metadata.tier,
      capabilities: agent.metadata.capabilities,
    });
  }

  unregister(agentId: string): void {
    if (!this._agents.delete(agentId)) {
      throw new AgentNotFoundError(agentId);
    }
    log.info('agent unregistered', { agentId });
  }

  get(agentId: string): IAgent {
    const agent = this._agents.get(agentId);
    if (!agent) throw new AgentNotFoundError(agentId);
    return agent;
  }

  has(agentId: string): boolean {
    return this._agents.has(agentId);
  }

  list(filter?: AgentFilter): IAgent[] {
    let agents = [...this._agents.values()];

    if (filter?.tier) {
      agents = agents.filter((a) => a.metadata.tier === filter.tier);
    }

    if (filter?.capabilities?.length) {
      agents = agents.filter((a) =>
        filter.capabilities!.every((cap) => a.metadata.capabilities.includes(cap)),
      );
    }

    if (filter?.availableOnly) {
      agents = agents.filter((a) => a.isAvailable());
    }

    if (filter?.minComplexity !== undefined) {
      agents = agents.filter((a) => a.metadata.complexityRange[1] >= filter.minComplexity!);
    }

    if (filter?.maxComplexity !== undefined) {
      agents = agents.filter((a) => a.metadata.complexityRange[0] <= filter.maxComplexity!);
    }

    return agents;
  }

  count(): number {
    return this._agents.size;
  }

  clear(): void {
    this._agents.clear();
  }
}
