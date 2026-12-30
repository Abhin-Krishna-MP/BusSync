import type { EventEnvelope } from '@busync/contracts';
import { newId, type Transaction } from '../users/storage.js';

type Delivery = {
  publish(event: EventEnvelope): Promise<void>;
  stage?(event: EventEnvelope, session: Transaction): Promise<void>;
};

export function createAccessEvents(delivery?: Delivery) {
  async function stage(
    input: {
      institutionId: string;
      userId: string;
      reason: 'account' | 'assignment' | 'community';
      serviceId?: string;
      communityId?: string;
      version?: number;
    },
    session: Transaction,
  ) {
    if (!delivery) return undefined;
    const { institutionId, userId, reason, serviceId, communityId, version = 1 } = input;
    const event: EventEnvelope = {
      eventId: newId(),
      type: 'access.changed',
      version,
      occurredAt: new Date().toISOString(),
      scope: {
        institutionId,
        ...(serviceId && { serviceId }),
        ...(communityId && { communityId }),
      },
      data: { userId, reason },
    };
    await delivery.stage?.(event, session);
    return event;
  }

  async function committed(event?: EventEnvelope) {
    if (event && delivery && !delivery.stage) await delivery.publish(event);
  }

  return { stage, committed };
}

export type AccessEvents = ReturnType<typeof createAccessEvents>;
