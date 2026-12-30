import type { EventEnvelope } from '@busync/contracts';
import type { ApiConfig } from '../../config/env.js';

type EventHandler = (event: EventEnvelope) => void | Promise<void>;

export interface EventBus {
  publish(event: EventEnvelope): Promise<void>;
  subscribe(handler: EventHandler): () => void;
}

export function createEventBus(
  adapter: Exclude<ApiConfig['EVENT_ADAPTER'], 'mongo'>,
): EventBus | undefined {
  if (adapter === 'disabled') return undefined;

  const handlers = new Map<symbol, EventHandler>();
  return {
    async publish(event) {
      await Promise.all([...handlers.values()].map(async (handler) => handler(event)));
    },
    subscribe(handler) {
      const id = Symbol();
      handlers.set(id, handler);
      return () => handlers.delete(id);
    },
  };
}
