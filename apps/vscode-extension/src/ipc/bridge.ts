import type { FermataCore, FermataEventMap, FermataEventName } from '@fermata/core';
import type { FermataEventPayload } from '@fermata/shared';

/**
 * IPCBridge abstracts communication between the extension and FermataCore.
 * MVP uses InProcessBridge (same Node.js process).
 * Future: ChildProcessBridge (spawned process) or WebSocketBridge (remote).
 */
export interface IPCBridge {
  executeRequest(userRequest: string): Promise<string>;
  registerAgent(agentId: string, config: Record<string, unknown>): Promise<void>;
  getAgents(): Promise<FermataEventMap['agent:registered']['metadata'][]>;
  clearMemory(): Promise<void>;
  on<K extends FermataEventName>(
    event: K,
    listener: (payload: FermataEventPayload<K>) => void,
  ): () => void;
  dispose(): void;
}

/**
 * In-process bridge — FermataCore runs directly in the extension host process.
 * Simple, zero-overhead, sufficient for MVP.
 */
export class InProcessBridge implements IPCBridge {
  constructor(private readonly _core: FermataCore) {}

  async executeRequest(userRequest: string): Promise<string> {
    return this._core.executeRequest(userRequest);
  }

  async registerAgent(_agentId: string, _config: Record<string, unknown>): Promise<void> {
    // TODO: Dynamically create and register agent based on config
  }

  getAgents(): Promise<FermataEventMap['agent:registered']['metadata'][]> {
    return Promise.resolve(this._core.registry.list().map((a) => a.metadata));
  }

  async clearMemory(): Promise<void> {
    // TODO: expose clearMemory on FermataCore
  }

  on<K extends FermataEventName>(
    event: K,
    listener: (payload: FermataEventPayload<K>) => void,
  ): () => void {
    return this._core.on(event, listener);
  }

  dispose(): void {
    this._core.dispose();
  }
}
