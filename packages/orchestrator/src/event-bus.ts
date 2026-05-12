import EventEmitter from 'eventemitter3';
import type { FermataEventMap, FermataEventName, FermataEventPayload } from '@fermata/shared';
import { Logger } from '@fermata/logging';

const log = Logger.create('event-bus');

/**
 * Typed event bus — the communication spine of the Fermata system.
 * All inter-package messages pass through here, never via direct imports.
 */
export class EventBus {
  private readonly _emitter = new EventEmitter<FermataEventMap>();
  private _recordHistory = false;
  private readonly _history: Array<{ name: FermataEventName; payload: unknown; at: number }> = [];

  on<K extends FermataEventName>(
    event: K,
    listener: (payload: FermataEventPayload<K>) => void,
  ): () => void {
    this._emitter.on(event, listener as never);
    return () => this._emitter.off(event, listener as never);
  }

  once<K extends FermataEventName>(
    event: K,
    listener: (payload: FermataEventPayload<K>) => void,
  ): void {
    this._emitter.once(event, listener as never);
  }

  off<K extends FermataEventName>(
    event: K,
    listener: (payload: FermataEventPayload<K>) => void,
  ): void {
    this._emitter.off(event, listener as never);
  }

  emit<K extends FermataEventName>(event: K, payload: FermataEventPayload<K>): void {
    log.debug(`event: ${event}`);

    if (this._recordHistory) {
      this._history.push({ name: event, payload, at: Date.now() });
    }

    this._emitter.emit(event, payload as never);
  }

  /** Enable event history recording for replay/debugging. */
  enableHistory(): void {
    this._recordHistory = true;
  }

  getHistory(): ReadonlyArray<{ name: FermataEventName; payload: unknown; at: number }> {
    return this._history;
  }

  clearHistory(): void {
    this._history.length = 0;
  }

  removeAllListeners(): void {
    this._emitter.removeAllListeners();
  }
}
