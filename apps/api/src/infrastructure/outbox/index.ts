import type { EventEnvelope } from '@busync/contracts';
import { newId, type TransportMongo } from '../mongo/transport.js';

export function createOutbox(
  store: TransportMongo,
  deliver: (event: EventEnvelope) => Promise<void>,
) {
  async function drain(limit = 25) {
    const { collection } = await store.open();
    const queue = collection('outbox');
    let delivered = 0;
    for (let index = 0; index < limit; index++) {
      const now = new Date();
      const lease = newId();
      const row = await queue.findOneAndUpdate(
        { deliveredAt: { $exists: false }, availableAt: { $lte: now } },
        { $set: { lease, availableAt: new Date(+now + 60_000) }, $inc: { attempts: 1 } },
        { sort: { availableAt: 1 }, returnDocument: 'after' },
      );
      if (!row) break;
      const key = { _id: row._id, lease };
      try {
        await deliver(row.event);
      } catch {
        const retryMs = Math.min(3600, 2 ** Math.min(row.attempts, 12)) * 1000;
        await queue.updateOne(key, {
          $set: { availableAt: new Date(Date.now() + retryMs) },
          $unset: { lease: '' },
        });
        continue;
      }
      const completed = await queue.updateOne(key, {
        $set: { deliveredAt: new Date(), expiresAt: new Date(Date.now() + 7 * 86_400_000) },
        $unset: { lease: '' },
      });
      delivered += completed.modifiedCount;
    }
    return delivered;
  }
  return { drain };
}
