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

export interface AgentPoolState {
  readonly agent: IAgent;
  readonly enabled: boolean;
  readonly available: boolean;
  readonly role: 'leader' | 'worker';
  readonly isMainLeader: boolean;
  readonly categories: string[];
  readonly disabledReason?: string;
}

const log = Logger.create('agent-registry');

export class AgentRegistry {
  private readonly _agents = new Map<string, IAgent>();
  private readonly _disabled = new Map<string, string | undefined>();
  private readonly _roles = new Map<string, 'leader' | 'worker'>();
  private readonly _categories = new Map<string, string[]>();
  private _mainLeaderId: string | undefined;

  register(agent: IAgent): void {
    if (this._agents.has(agent.metadata.id)) {
      log.warn('agent already registered, overwriting', { agentId: agent.metadata.id });
    }
    this._agents.set(agent.metadata.id, agent);
    if (!this._roles.has(agent.metadata.id)) {
      this._roles.set(agent.metadata.id, defaultRole(agent));
    }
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
    this._disabled.delete(agentId);
    this._roles.delete(agentId);
    this._categories.delete(agentId);
    if (this._mainLeaderId === agentId) this._mainLeaderId = undefined;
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

  setEnabled(agentId: string, enabled: boolean, reason?: string): void {
    if (!this._agents.has(agentId)) throw new AgentNotFoundError(agentId);

    if (enabled) {
      this._disabled.delete(agentId);
      log.info('agent enabled', { agentId });
      return;
    }

    this._disabled.set(agentId, reason);
    log.info('agent disabled', { agentId, reason });
  }

  isEnabled(agentId: string): boolean {
    if (!this._agents.has(agentId)) throw new AgentNotFoundError(agentId);
    return !this._disabled.has(agentId);
  }

  getDisabledReason(agentId: string): string | undefined {
    if (!this._agents.has(agentId)) throw new AgentNotFoundError(agentId);
    return this._disabled.get(agentId);
  }

  setRole(agentId: string, role: 'leader' | 'worker'): void {
    if (!this._agents.has(agentId)) throw new AgentNotFoundError(agentId);
    this._roles.set(agentId, role);
    if (role === 'worker' && this._mainLeaderId === agentId) {
      this._mainLeaderId = undefined;
    }
  }

  getRole(agentId: string): 'leader' | 'worker' {
    if (!this._agents.has(agentId)) throw new AgentNotFoundError(agentId);
    return this._roles.get(agentId) ?? 'worker';
  }

  setMainLeader(agentId: string | undefined): void {
    if (agentId !== undefined) {
      if (!this._agents.has(agentId)) throw new AgentNotFoundError(agentId);
      this._roles.set(agentId, 'leader');
    }

    this._mainLeaderId = agentId;
  }

  getMainLeaderId(): string | undefined {
    return this._mainLeaderId;
  }

  isMainLeader(agentId: string): boolean {
    if (!this._agents.has(agentId)) throw new AgentNotFoundError(agentId);
    return this._mainLeaderId === agentId;
  }

  setCategories(agentId: string, categories: string[]): void {
    if (!this._agents.has(agentId)) throw new AgentNotFoundError(agentId);
    this._categories.set(agentId, categories);
  }

  getCategories(agentId: string): string[] {
    if (!this._agents.has(agentId)) throw new AgentNotFoundError(agentId);
    return this._categories.get(agentId) ?? [];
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
      agents = agents.filter((a) => !this._disabled.has(a.metadata.id) && a.isAvailable());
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

  listPoolState(): AgentPoolState[] {
    return [...this._agents.values()].map((agent) => {
      const disabledReason = this._disabled.get(agent.metadata.id);
      return {
        agent,
        enabled: !this._disabled.has(agent.metadata.id),
        available: !this._disabled.has(agent.metadata.id) && agent.isAvailable(),
        role: this._roles.get(agent.metadata.id) ?? 'worker',
        isMainLeader: this._mainLeaderId === agent.metadata.id,
        categories: this._categories.get(agent.metadata.id) ?? [],
        ...(disabledReason !== undefined && { disabledReason }),
      };
    });
  }

  clear(): void {
    this._agents.clear();
    this._disabled.clear();
    this._roles.clear();
    this._categories.clear();
    this._mainLeaderId = undefined;
  }
}

function defaultRole(agent: IAgent): 'leader' | 'worker' {
  const [minComplexity, maxComplexity] = agent.metadata.complexityRange;
  if (maxComplexity >= 80) return 'leader';
  if (agent.metadata.capabilities.includes('architecture') && minComplexity >= 50) return 'leader';
  return 'worker';
}
